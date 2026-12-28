import assert from 'node:assert/strict';
import { generateTotp } from '@shiyu/auth';
import { createNestApp } from '../dist/nest/bootstrap.js';

process.env.AUTH_PHONE_ENCRYPTION_KEY_HEX = '01'.repeat(32);
process.env.AUTH_PHONE_INDEX_KEY_HEX = '02'.repeat(32);
process.env.AUTH_JWT_SECRET = 'nest-api-hall-test-secret-012345678901234567890';
process.env.ADMIN_LOGIN = 'admin@example.test';
process.env.ADMIN_PASSWORD = 'CorrectHorseBattery12!';
process.env.ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
process.env.ADMIN_USER_ID = '00000000-0000-4000-8000-000000000010';
process.env.AUTH_STATE_STORE = 'memory';
process.env.USER_STORE = 'memory';

const app = await createNestApp();
await app.listen(0, '127.0.0.1');
const address = app.getHttpServer().address();
const base = `http://127.0.0.1:${address.port}`;

const request = (method, path, body, token) => fetch(`${base}${path}`, {
  method,
  headers: {
    'content-type': 'application/json',
    ...(token ? { authorization: `Bearer ${token}` } : {})
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) })
});
const get = (path, token) => request('GET', path, undefined, token);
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
  const body = await registered.json();
  return { token: body.data.accessToken, userId: body.data.user.id };
}

async function createRequirement(parentToken, context, fields, publish = true) {
  const child = await post('/children', { displayName: `${context}孩子`, ageScope: '未成年人' }, parentToken);
  assert.equal(child.status, 201);
  const childBody = await child.json();
  const consent = await post(`/children/${childBody.data.id}/consents`, { textVersion: 'guardian-consent-v1', consentScope: { purpose: '需求发布', dataScope: ['需求匹配'] } }, parentToken);
  assert.equal(consent.status, 201);
  const consentBody = await consent.json();
  const draft = await post('/requirements/drafts', { childProfileId: childBody.data.id, guardianConsentId: consentBody.data.id, learnerAgeScope: '未成年人' }, parentToken);
  assert.equal(draft.status, 201);
  const draftBody = await draft.json();
  const updated = await patch(`/requirements/drafts/${draftBody.data.id}`, fields, parentToken);
  assert.equal(updated.status, 200);
  if (publish) {
    const published = await post(`/requirements/drafts/${draftBody.data.id}/publish`, {}, parentToken);
    assert.equal(published.status, 201);
  }
  return {
    id: draftBody.data.id,
    childId: childBody.data.id,
    consentId: consentBody.data.id
  };
}

function idsOf(body) {
  return body.data.items.map((item) => item.id).sort();
}

try {
  const parent = await register('13800000051', '家长');
  const otherParent = await register('13800000052', '家长');
  const teacher = await register('13800000053', '教员');

  const adminLogin = await post('/admin/login', {
    login: 'admin@example.test',
    password: 'CorrectHorseBattery12!',
    totpCode: generateTotp('JBSWY3DPEHPK3PXP')
  });
  assert.equal(adminLogin.status, 201);
  const adminToken = (await adminLogin.json()).data.accessToken;

  const baseFields = {
    subjectCode: 'subject_math',
    grade: '高中',
    regionCode: 'region_tianjin_nankai',
    serviceMode: '上门',
    listType: '频课',
    hourlyRate: 12000,
    sessionHours: 2,
    weeklyFreq: 2,
    totalSessions: 8,
    detail: '家长手机 13800000051，孩子称呼敏感称呼，住址敏感地址'
  };
  const req1 = await createRequirement(parent.token, '甲', baseFields);
  const req2 = await createRequirement(otherParent.token, '乙', {
    ...baseFields,
    subjectCode: 'subject_english',
    grade: '初中',
    serviceMode: '网络',
    listType: '次课',
    hourlyRate: 15000,
    sessionHours: 1.5,
    weeklyFreq: 1,
    totalSessions: 4,
    detail: '其他家长私密备注'
  });
  const req3 = await createRequirement(parent.token, '丙', {
    ...baseFields,
    regionCode: 'region_tianjin'
  });
  const req4 = await createRequirement(parent.token, '丁', baseFields, false);
  const req5 = await createRequirement(parent.token, '戊', baseFields);
  const closed = await post(`/requirements/${req5.id}/close`, {}, parent.token);
  assert.equal(closed.status, 201);
  assert.equal((await closed.json()).data.status, '已关闭');

  const anonymous = await get('/teacher/requirements/hall');
  assert.equal(anonymous.status, 401);
  const parentDenied = await get('/teacher/requirements/hall', parent.token);
  assert.equal(parentDenied.status, 403);
  assert.equal((await parentDenied.json()).code, 'FORBIDDEN');

  const uncertified = await get('/teacher/requirements/hall', teacher.token);
  assert.equal(uncertified.status, 403);
  assert.match((await uncertified.json()).message, /认证尚未通过/);

  const certification = await post('/teacher/certification', {
    realName: '李同学',
    school: '临江大学',
    major: '数学',
    degree: '硕士',
    idCardHash: 'ab'.repeat(32),
    idCardKey: 'private/teacher/id-card-001'
  }, teacher.token);
  assert.equal(certification.status, 201);
  const certificationBody = await certification.json();
  const reviewed = await post(`/admin/teacher-certifications/${certificationBody.data.id}/review`, { decision: '通过' }, adminToken);
  assert.equal(reviewed.status, 201);

  const unlisted = await get('/teacher/requirements/hall', teacher.token);
  assert.equal(unlisted.status, 403);
  assert.match((await unlisted.json()).message, /未上架/);

  const profile = {
    subjects: ['subject_math', 'subject_english'],
    gradeRange: ['初中', '高中'],
    serviceModes: ['上门', '网络'],
    availability: ['周六上午', '周日下午'],
    regionCode: 'region_tianjin_nankai',
    education: '临江大学 数学 硕士',
    experience: '3年经验',
    schoolTags: ['师范类'],
    expectedPrice: 15000,
    bio: '数学与英语教员'
  };
  const profileUpdated = await patch('/teacher/profile', profile, teacher.token);
  assert.equal(profileUpdated.status, 200);

  const all = await get('/teacher/requirements/hall', teacher.token);
  assert.equal(all.status, 200);
  const allBody = await all.json();
  assert.equal(allBody.data.total, 3);
  assert.deepEqual(idsOf(allBody), [req1.id, req2.id, req3.id].sort());
  const expectedKeys = ['id', 'status', 'subjectCode', 'subjectName', 'grade', 'regionCode', 'regionName', 'serviceMode', 'listType', 'hourlyRate', 'sessionHours', 'weeklyFreq', 'totalSessions', 'updatedAt'];
  for (const item of allBody.data.items) {
    assert.deepEqual(Object.keys(item).sort(), [...expectedKeys].sort());
    assert.equal(item.status, '已发布');
  }
  const mathItem = allBody.data.items.find((item) => item.id === req1.id);
  assert.equal(mathItem.subjectName, '数学');
  assert.equal(mathItem.regionName, '南开区');
  assert.equal(mathItem.hourlyRate, 12000);
  assert.equal(mathItem.sessionHours, 2);
  const rawHall = JSON.stringify(allBody);
  for (const forbiddenKey of ['parentId', 'childProfileId', 'guardianConsentId', 'learnerAgeScope', 'detail', 'childName', 'displayName']) {
    assert.ok(!rawHall.includes(forbiddenKey), `hall response must not expose ${forbiddenKey}`);
  }
  for (const sensitive of [parent.userId, otherParent.userId, req1.childId, req1.consentId, '13800000051', '敏感称呼', '敏感地址', '私密备注', req4.id, req5.id]) {
    assert.ok(!rawHall.includes(sensitive), `hall response must not expose ${sensitive}`);
  }

  const query = async (params) => get(`/teacher/requirements/hall?${new URLSearchParams(params)}`, teacher.token);
  assert.deepEqual(idsOf(await (await query({ status: '已发布' })).json()), [req1.id, req2.id, req3.id].sort());
  assert.deepEqual(idsOf(await (await query({ subjectCode: 'subject_math' })).json()), [req1.id, req3.id].sort());
  assert.deepEqual(idsOf(await (await query({ regionCode: 'region_tianjin_nankai' })).json()), [req1.id, req2.id].sort());
  assert.deepEqual(idsOf(await (await query({ grade: '高中' })).json()), [req1.id, req3.id].sort());
  assert.deepEqual(idsOf(await (await query({ serviceMode: '网络' })).json()), [req2.id]);
  assert.deepEqual(idsOf(await (await query({ listType: '次课' })).json()), [req2.id]);
  assert.deepEqual(idsOf(await (await query({ subjectCode: 'subject_math', regionCode: 'region_tianjin_nankai' })).json()), [req1.id]);
  const mismatched = await query({ subjectCode: 'subject_english', grade: '高中' });
  assert.equal(mismatched.status, 200);
  assert.equal((await mismatched.json()).data.total, 0);

  for (const invalid of [{ status: '已关闭' }, { subjectCode: 'fixture_subject_math' }, { regionCode: 'fixture_region_demo' }, { serviceMode: '住家' }, { listType: '月课' }]) {
    const response = await query(invalid);
    assert.equal(response.status, 400, `invalid filter should be rejected: ${JSON.stringify(invalid)}`);
    assert.equal((await response.json()).code, 'VALIDATION_ERROR');
  }

  const disabled = await post('/admin/region-subject-rules', {
    regionCode: 'region_tianjin_nankai',
    subjectCode: 'subject_math',
    enabled: false,
    reason: 'S04-01 hall API test'
  }, adminToken);
  assert.equal(disabled.status, 201);
  assert.deepEqual(idsOf(await (await get('/teacher/requirements/hall', teacher.token)).json()), [req2.id, req3.id].sort());
  assert.deepEqual(idsOf(await (await query({ subjectCode: 'subject_math' })).json()), [req3.id]);
  const reenabled = await post('/admin/region-subject-rules', {
    regionCode: 'region_tianjin_nankai',
    subjectCode: 'subject_math',
    enabled: true,
    reason: 'S04-01 hall API test restore'
  }, adminToken);
  assert.equal(reenabled.status, 201);
  assert.deepEqual(idsOf(await (await get('/teacher/requirements/hall', teacher.token)).json()), [req1.id, req2.id, req3.id].sort());

  const hiddenSubject = await post('/admin/region-subject-rules', {
    regionCode: 'region_tianjin',
    subjectCode: 'subject_math',
    enabled: false
  }, adminToken);
  assert.equal(hiddenSubject.status, 201);
  assert.deepEqual(idsOf(await (await get('/teacher/requirements/hall', teacher.token)).json()), [req1.id, req2.id].sort());
  await post('/admin/region-subject-rules', { regionCode: 'region_tianjin', subjectCode: 'subject_math', enabled: true }, adminToken);

  const delist = await patch('/teacher/profile', { subjects: [] }, teacher.token);
  assert.equal(delist.status, 200);
  const delisted = await get('/teacher/requirements/hall', teacher.token);
  assert.equal(delisted.status, 403);
  assert.match((await delisted.json()).message, /未上架/);
  const relist = await patch('/teacher/profile', profile, teacher.token);
  assert.equal(relist.status, 200);
  assert.equal((await get('/teacher/requirements/hall', teacher.token)).status, 200);

  console.log('Requirement hall Nest API tests passed');
} finally {
  await app.close();
}
