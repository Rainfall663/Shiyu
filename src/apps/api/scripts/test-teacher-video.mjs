import assert from 'node:assert/strict';
import { ApiContextService } from '../dist/nest/context.service.js';
import { createNestApp } from '../dist/nest/bootstrap.js';

process.env.AUTH_PHONE_ENCRYPTION_KEY_HEX = '01'.repeat(32);
process.env.AUTH_PHONE_INDEX_KEY_HEX = '02'.repeat(32);
process.env.AUTH_JWT_SECRET = 'nest-api-video-test-secret-012345678901234567890';
process.env.AUTH_STATE_STORE = 'memory';
process.env.USER_STORE = 'memory';

const app = await createNestApp();
await app.listen(0, '127.0.0.1');
const address = app.getHttpServer().address();
const base = `http://127.0.0.1:${address.port}`;
const context = app.get(ApiContextService).get();
const originalAsr = context.asr;
const asrCalls = [];
context.asr = {
  async transcribe(input) {
    const result = await originalAsr.transcribe(input);
    asrCalls.push({ input, result });
    return result;
  }
};

const request = (method, path, body, token) => fetch(`${base}${path}`, {
  method,
  headers: {
    'content-type': 'application/json',
    ...(token ? { authorization: `Bearer ${token}` } : {})
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) })
});
const post = (path, body, token) => request('POST', path, body, token);
const patch = (path, body, token) => request('PATCH', path, body, token);

async function register(phone, role) {
  const requested = await post('/auth/request-code', { phone });
  assert.equal(requested.status, 201);
  const registered = await post('/auth/register', {
    phone,
    code: '123456',
    role,
    consent: { userAgreement: true, privacyPolicy: true, disclaimer: true }
  });
  assert.equal(registered.status, 201);
  return (await registered.json()).data.accessToken;
}

try {
  const teacherToken = await register('13800000044', '教员');
  const validVideo = {
    videoKey: 'private/teacher/video-001',
    durationSeconds: 180,
    sizeBytes: 100 * 1024 * 1024,
    format: 'mp4'
  };

  const mockUpload = await post('/teacher/profile/video', validVideo, teacherToken);
  assert.equal(mockUpload.status, 201);
  const mockBody = await mockUpload.json();
  assert.deepEqual(mockBody.data, {
    ...validVideo,
    videoStatus: '人工复核',
    videoAsrSkipped: true,
    asrStatus: 'MANUAL_REVIEW',
    asrText: null
  });
  assert.equal(asrCalls.length, 1, 'upload must invoke the existing MockAsrProvider');
  assert.equal(asrCalls[0].input.mediaKey, validVideo.videoKey);
  assert.equal(typeof asrCalls[0].input.requestId, 'string');
  assert.equal(asrCalls[0].result.status, 'MANUAL_REVIEW');

  const afterMock = await request('GET', '/teacher/profile', undefined, teacherToken);
  assert.equal(afterMock.status, 200);
  const afterMockProfile = (await afterMock.json()).data;
  assert.equal(afterMockProfile.videoKey, validVideo.videoKey);
  assert.equal(afterMockProfile.videoStatus, '人工复核');
  assert.equal(afterMockProfile.videoAsrSkipped, true);

  context.asr = {
    async transcribe() {
      throw new Error('ASR unavailable');
    }
  };
  const unavailableVideo = {
    ...validVideo,
    videoKey: 'private/teacher/video-002',
    durationSeconds: 12.5,
    sizeBytes: 2048
  };
  const unavailable = await post('/teacher/profile/video', unavailableVideo, teacherToken);
  assert.equal(unavailable.status, 201);
  const unavailableBody = await unavailable.json();
  assert.equal(unavailableBody.data.videoStatus, '人工复核');
  assert.equal(unavailableBody.data.videoAsrSkipped, true);
  assert.equal(unavailableBody.data.asrStatus, 'MANUAL_REVIEW');
  assert.equal(unavailableBody.data.asrText, null);

  const afterUnavailable = await request('GET', '/teacher/profile', undefined, teacherToken);
  assert.equal(afterUnavailable.status, 200);
  const afterUnavailableProfile = (await afterUnavailable.json()).data;
  assert.equal(afterUnavailableProfile.videoKey, unavailableVideo.videoKey);
  assert.equal(afterUnavailableProfile.videoStatus, '人工复核');
  assert.equal(afterUnavailableProfile.videoAsrSkipped, true);

  context.asr = {
    async transcribe(input) {
      return {
        requestId: input.requestId,
        mediaKey: input.mediaKey,
        status: 'SUCCEEDED',
        text: '大家好，我擅长数学教学'
      };
    }
  };
  const successVideo = {
    ...validVideo,
    videoKey: 'private/teacher/video-003',
    durationSeconds: 60,
    sizeBytes: 4096
  };
  const asrSuccess = await post('/teacher/profile/video', successVideo, teacherToken);
  assert.equal(asrSuccess.status, 201);
  const asrSuccessBody = await asrSuccess.json();
  assert.equal(asrSuccessBody.data.videoStatus, '待审核');
  assert.equal(asrSuccessBody.data.videoAsrSkipped, false);
  assert.equal(asrSuccessBody.data.asrStatus, 'SUCCEEDED');
  assert.equal(asrSuccessBody.data.asrText, '大家好，我擅长数学教学');

  const invalidCases = [
    { name: 'missing videoKey', override: { videoKey: undefined }, message: 'videoKey 不能为空' },
    { name: 'videoKey too long', override: { videoKey: 'a'.repeat(513) }, message: '不能超过 512' },
    { name: 'public video URL', override: { videoKey: 'https://cdn.example/video.mp4' }, message: '私有存储对象键' },
    { name: 'videoKey traversal', override: { videoKey: 'private/../secret.mp4' }, message: '私有存储对象键' },
    { name: 'duration over 180 seconds', override: { durationSeconds: 180.01 }, message: '180' },
    { name: 'zero duration', override: { durationSeconds: 0 }, message: '大于 0' },
    { name: 'non-number duration', override: { durationSeconds: '180' }, message: '有限数字' },
    { name: 'size over 100MB', override: { sizeBytes: 100 * 1024 * 1024 + 1 }, message: '100MB' },
    { name: 'zero sizeBytes', override: { sizeBytes: 0 }, message: '大于 0' },
    { name: 'fractional sizeBytes', override: { sizeBytes: 1.5 }, message: '整数' },
    { name: 'non-mp4 format', override: { format: 'avi' }, message: 'mp4' },
    { name: 'client supplied status', override: { videoStatus: '已上架' }, message: '服务端生成' }
  ];
  for (const invalid of invalidCases) {
    const response = await post('/teacher/profile/video', { ...validVideo, ...invalid.override }, teacherToken);
    assert.equal(response.status, 400, invalid.name);
    const error = await response.json();
    assert.equal(error.code, 'VALIDATION_ERROR', invalid.name);
    assert.ok(error.message.includes(invalid.message), `${invalid.name}: ${error.message}`);
  }

  const afterInvalid = await request('GET', '/teacher/profile', undefined, teacherToken);
  assert.equal(afterInvalid.status, 200);
  const afterInvalidProfile = (await afterInvalid.json()).data;
  assert.equal(afterInvalidProfile.videoKey, successVideo.videoKey, 'invalid upload must not overwrite saved video');
  assert.equal(afterInvalidProfile.videoStatus, '待审核');
  assert.equal(afterInvalidProfile.videoAsrSkipped, false);

  const tampered = await patch('/teacher/profile', { videoStatus: '已上架' }, teacherToken);
  assert.equal(tampered.status, 400);
  const tamperedError = await tampered.json();
  assert.equal(tamperedError.code, 'VALIDATION_ERROR');
  assert.ok(tamperedError.message.includes('POST /teacher/profile/video'));

  const profileUpdate = await patch('/teacher/profile', { bio: '更新后的自我介绍' }, teacherToken);
  assert.equal(profileUpdate.status, 200);
  const profileUpdateBody = await profileUpdate.json();
  assert.equal(profileUpdateBody.data.bio, '更新后的自我介绍');
  assert.equal(profileUpdateBody.data.videoKey, successVideo.videoKey);
  assert.equal(profileUpdateBody.data.videoStatus, '待审核');
  assert.equal(profileUpdateBody.data.videoAsrSkipped, false);

  const parentToken = await register('13800000043', '家长');
  const forbidden = await post('/teacher/profile/video', validVideo, parentToken);
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).code, 'FORBIDDEN');

  const unauthenticated = await post('/teacher/profile/video', validVideo);
  assert.equal(unauthenticated.status, 401);
  assert.equal((await unauthenticated.json()).code, 'UNAUTHORIZED');
} finally {
  context.asr = originalAsr;
  await app.close();
}

console.log('Nest teacher profile video integration tests passed');
