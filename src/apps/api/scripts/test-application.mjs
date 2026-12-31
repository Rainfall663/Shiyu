import assert from 'node:assert/strict';
import { generateTotp } from '@shiyu/auth';
import { createNestApp } from '../dist/nest/bootstrap.js';

process.env.AUTH_PHONE_ENCRYPTION_KEY_HEX = '01'.repeat(32);
process.env.AUTH_PHONE_INDEX_KEY_HEX = '02'.repeat(32);
process.env.AUTH_JWT_SECRET = 'nest-api-application-test-secret-0123456789012345678';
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

const request = (method, path, body, token, headers = {}) => fetch(`${base}${path}`, {
  method,
  headers: {
    'content-type': 'application/json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...headers
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) })
});
const get = (path, token) => request('GET', path, undefined, token);
const post = (path, body, token, headers) => request('POST', path, body, token, headers);
const patch = (path, body, token) => request('PATCH', path, body, token);

async function expectError(response, status, code) {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  if (code) assert.equal(body.code, code, JSON.stringify(body));
  return body;
}

async function register(phone, role) {
  const requested = await post('/auth/request-code', { phone });
  if (requested.status !== 201) throw new Error(`request-code ${phone} failed: ${requested.status} ${await requested.text()}`);
  const registered = await post('/auth/register', {
    phone,
    code: '123456',
    role,
    consent: { userAgreement: true, privacyPolicy: true, disclaimer: true }
  });
  if (registered.status !== 201) throw new Error(`register ${phone} failed: ${registered.status} ${await registered.text()}`);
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
  assert.equal(updated.status, 200, JSON.stringify(await updated.clone().json()));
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

async function onboardTeacher(phone, realName, idCardHash) {
  const teacher = await register(phone, '教员');
  const certification = await post('/teacher/certification', {
    realName,
    school: '临江大学',
    major: '数学',
    degree: '硕士',
    idCardHash,
    idCardKey: `private/teacher/${phone}`
  }, teacher.token);
  assert.equal(certification.status, 201);
  const certificationBody = await certification.json();
  const reviewed = await post(`/admin/teacher-certifications/${certificationBody.data.id}/review`, { decision: '通过' }, adminToken);
  assert.equal(reviewed.status, 201);
  return teacher;
}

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

let adminToken = '';

try {
  const parent = await register('13800000101', '家长');
  const adminLogin = await post('/admin/login', {
    login: 'admin@example.test',
    password: 'CorrectHorseBattery12!',
    totpCode: generateTotp('JBSWY3DPEHPK3PXP')
  });
  assert.equal(adminLogin.status, 201);
  adminToken = (await adminLogin.json()).data.accessToken;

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
    detail: '家长手机 13800000101，孩子称呼敏感称呼，住址敏感地址'
  };
  const reqA = await createRequirement(parent.token, '甲', baseFields);
  const reqB = await createRequirement(parent.token, '乙', { ...baseFields, hourlyRate: 13000 });
  const reqQuote = await createRequirement(parent.token, '丙', { ...baseFields, hourlyRate: null });
  const reqDraft = await createRequirement(parent.token, '丁', baseFields, false);
  const reqClosed = await createRequirement(parent.token, '戊', baseFields);
  const closed = await post(`/requirements/${reqClosed.id}/close`, {}, parent.token);
  assert.equal(closed.status, 201);
  assert.equal((await closed.json()).data.status, '已关闭');

  const teacher = await register('13800000102', '教员');
  const teacher2 = await register('13800000103', '教员');
  const bogusId = '11111111-1111-4111-8111-111111111111';

  // 权限与上架断言：匿名、非教员、未认证、未补齐资料均不能投递。
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'anon-1' }), 401, 'UNAUTHORIZED');
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'parent-1' }, parent.token), 403, 'FORBIDDEN');
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'uncertified-1' }, teacher.token), 403, 'TEACHER_NOT_LISTED');
  assert.equal(teacher2.token.length > 0, true);
  await expectError(await get('/teacher/applications', teacher.token), 403, 'TEACHER_NOT_LISTED');

  await onboardTeacher('13800000102', '李老师', 'ab'.repeat(32));
  await onboardTeacher('13800000103', '王老师', 'cd'.repeat(32));
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'noprofile-1' }, teacher.token), 403, 'TEACHER_NOT_LISTED');
  assert.equal((await patch('/teacher/profile', profile, teacher.token)).status, 200);
  assert.equal((await patch('/teacher/profile', profile, teacher2.token)).status, 200);
  assert.equal((await get('/teacher/requirements/hall', teacher.token)).status, 200);

  // 带价单首次投递成功。
  const applied = await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'apply-1', message: '  数学硕士，耐心负责  ' }, teacher.token);
  assert.equal(applied.status, 201);
  const appliedBody = await applied.json();
  const appA = appliedBody.data;
  assert.equal(appA.status, '待审');
  assert.equal(appA.requirementId, reqA.id);
  assert.equal(appA.teacherId, teacher.userId);
  assert.equal(appA.quotedRate, null);
  assert.equal(appA.message, '数学硕士，耐心负责');
  assert.equal(appA.requirement.subjectName, '数学');
  assert.equal(appA.requirement.regionName, '南开区');
  assert.equal(appA.requirement.hourlyRate, 12000);

  // 查询本人投递：仅返回自己的投递，且不泄露家长/孩子敏感信息。
  const mine = await get('/teacher/applications', teacher.token);
  assert.equal(mine.status, 200);
  const mineBody = await mine.json();
  assert.equal(mineBody.data.total, 1);
  assert.equal(mineBody.data.items[0].id, appA.id);
  assert.equal(mineBody.data.items[0].status, '待审');
  assert.ok(!('parentId' in mineBody.data.items[0].requirement));
  assert.ok(!('detail' in mineBody.data.items[0].requirement));
  const rawMine = JSON.stringify(mineBody);
  for (const forbiddenKey of ['parentId', 'childProfileId', 'guardianConsentId', 'learnerAgeScope', 'detail', '13800000101', '敏感称呼', '敏感地址']) {
    assert.ok(!rawMine.includes(forbiddenKey), `application response must not expose ${forbiddenKey}`);
  }

  // 其他教员可同时投递同一需求；重复活跃投递必须拒绝。
  const applied2 = await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'apply-t2' }, teacher2.token);
  assert.equal(applied2.status, 201);
  const appA2 = (await applied2.json()).data;
  assert.equal(appA2.status, '待审');
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'apply-2' }, teacher.token), 409, 'QUOTA_EXCEEDED');
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'apply-2b' }, teacher.token), 409, 'QUOTA_EXCEEDED');

  // 幂等：同 key 同 payload 返回首次结果且不新增记录；同 key 不同 payload 拒绝。
  const replay = await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'apply-1', message: '数学硕士，耐心负责' }, teacher.token);
  assert.equal(replay.status, 201);
  assert.equal((await replay.json()).data.id, appA.id);
  assert.equal((await (await get('/teacher/applications', teacher.token)).json()).data.total, 1);
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'apply-1', message: '换了推荐语' }, teacher.token), 409, 'IDEMPOTENCY_HIT');
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { message: '缺少幂等键' }, teacher.token), 400, 'VALIDATION_ERROR');
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'apply-x', quotedRate: 12000 }, teacher.token), 400, 'VALIDATION_ERROR');
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'apply-y', message: '好'.repeat(51) }, teacher.token), 400, 'VALIDATION_ERROR');

  // 幂等键也可通过 X-Client-Request-Id 请求头传递。
  const headerApplied = await post(`/teacher/requirements/${reqB.id}/applications`, { message: '通过请求头传幂等键' }, teacher.token, { 'x-client-request-id': 'hdr-apply-1' });
  assert.equal(headerApplied.status, 201);
  const appB = (await headerApplied.json()).data;
  assert.equal(appB.status, '待审');

  // 报价单：必须报价、价格区间校验，成功后记录报价。
  await expectError(await post(`/teacher/requirements/${reqQuote.id}/applications`, { clientRequestId: 'quote-missing' }, teacher.token), 400, 'VALIDATION_ERROR');
  await expectError(await post(`/teacher/requirements/${reqQuote.id}/applications`, { clientRequestId: 'quote-low', quotedRate: 1999 }, teacher.token), 400, 'VALIDATION_ERROR');
  await expectError(await post(`/teacher/requirements/${reqQuote.id}/applications`, { clientRequestId: 'quote-high', quotedRate: 50001 }, teacher.token), 400, 'VALIDATION_ERROR');
  const quoteApplied = await post(`/teacher/requirements/${reqQuote.id}/applications`, { clientRequestId: 'quote-1', quotedRate: 15000, message: '可试听' }, teacher.token);
  assert.equal(quoteApplied.status, 201);
  const quoteApp = (await quoteApplied.json()).data;
  assert.equal(quoteApp.status, '待审');
  assert.equal(quoteApp.quotedRate, 15000);
  assert.equal(quoteApp.requirement.hourlyRate, null);

  // 需求必须已发布：草稿、已关闭均拒绝，不存在的需求返回 404。
  await expectError(await post(`/teacher/requirements/${reqDraft.id}/applications`, { clientRequestId: 'draft-1' }, teacher.token), 409, 'APPLICATION_STATE_CONFLICT');
  await expectError(await post(`/teacher/requirements/${reqClosed.id}/applications`, { clientRequestId: 'closed-1' }, teacher.token), 409, 'APPLICATION_STATE_CONFLICT');
  await expectError(await post(`/teacher/requirements/${bogusId}/applications`, { clientRequestId: 'missing-1' }, teacher.token), 404, 'NOT_FOUND');

  // 区域 × 科目运营开关关闭时不能投递；关闭后重新打开可恢复。
  const disabled = await post('/admin/region-subject-rules', { regionCode: 'region_tianjin_nankai', subjectCode: 'subject_math', enabled: false, reason: 'S04-02 application test' }, adminToken);
  assert.equal(disabled.status, 201);
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'rule-off-1' }, teacher2.token), 409, 'CONFLICT');
  assert.equal((await post('/admin/region-subject-rules', { regionCode: 'region_tianjin_nankai', subjectCode: 'subject_math', enabled: true, reason: 'S04-02 restore' }, adminToken)).status, 201);

  // 归属隔离：其他教员不能撤回或退出不属于自己的投递。
  await expectError(await post(`/teacher/applications/${appA.id}/withdraw`, { clientRequestId: 't2-withdraw' }, teacher2.token), 404, 'NOT_FOUND');
  await expectError(await post(`/teacher/applications/${appA.id}/exit-candidate`, { clientRequestId: 't2-exit' }, teacher2.token), 404, 'NOT_FOUND');

  // 撤回：仅待审可撤回，撤回后报价作废；同 key 重放返回原结果；新 key 再次撤回冲突；撤回后允许重投。
  const withdrawn = await post(`/teacher/applications/${appA.id}/withdraw`, { clientRequestId: 'withdraw-1' }, teacher.token);
  assert.equal(withdrawn.status, 201);
  const withdrawnBody = (await withdrawn.json()).data;
  assert.equal(withdrawnBody.status, '已撤回');
  assert.equal(withdrawnBody.quotedRate, null);
  const withdrawReplay = await post(`/teacher/applications/${appA.id}/withdraw`, { clientRequestId: 'withdraw-1' }, teacher.token);
  assert.equal(withdrawReplay.status, 201);
  const withdrawReplayBody = (await withdrawReplay.json()).data;
  assert.equal(withdrawReplayBody.id, appA.id);
  assert.equal(withdrawReplayBody.status, '已撤回');
  await expectError(await post(`/teacher/applications/${appA.id}/withdraw`, { clientRequestId: 'withdraw-2' }, teacher.token), 409, 'APPLICATION_STATE_CONFLICT');
  await expectError(await post(`/teacher/applications/${appA.id}/exit-candidate`, { clientRequestId: 'exit-withdrawn' }, teacher.token), 409, 'APPLICATION_STATE_CONFLICT');

  const reapplied = await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'apply-1b', message: '撤回后重投' }, teacher.token);
  assert.equal(reapplied.status, 201);
  const appRe = (await reapplied.json()).data;
  assert.notEqual(appRe.id, appA.id);
  assert.equal(appRe.status, '待审');

  // 管理员审核：非管理员拒绝；拒绝必须带理由；被拒后该教员不可再投同一需求。
  await expectError(await post(`/admin/applications/${appRe.id}/review`, { clientRequestId: 'review-forbidden', decision: '通过' }, teacher.token), 403, 'FORBIDDEN');
  await expectError(await post(`/admin/applications/${appRe.id}/review`, { clientRequestId: 'review-parent', decision: '通过' }, parent.token), 403, 'FORBIDDEN');
  await expectError(await post(`/admin/applications/${appRe.id}/review`, { clientRequestId: 'reject-noreason', decision: '拒绝' }, adminToken), 400, 'VALIDATION_ERROR');
  const rejected = await post(`/admin/applications/${appRe.id}/review`, { clientRequestId: 'review-reject', decision: '拒绝', reason: '教学经验与需求不匹配' }, adminToken);
  assert.equal(rejected.status, 201);
  const rejectedBody = (await rejected.json()).data;
  assert.equal(rejectedBody.status, '拒绝');
  assert.equal(rejectedBody.rejectReason, '教学经验与需求不匹配');
  assert.notEqual(rejectedBody.reviewedAt, null);
  const rejectReplay = await post(`/admin/applications/${appRe.id}/review`, { clientRequestId: 'review-reject', decision: '拒绝', reason: '教学经验与需求不匹配' }, adminToken);
  assert.equal(rejectReplay.status, 201);
  const rejectReplayBody = (await rejectReplay.json()).data;
  assert.equal(rejectReplayBody.id, appRe.id);
  assert.equal(rejectReplayBody.status, '拒绝');
  await expectError(await post(`/admin/applications/${appRe.id}/review`, { clientRequestId: 'review-again', decision: '通过' }, adminToken), 409, 'APPLICATION_STATE_CONFLICT');
  await expectError(await post(`/teacher/requirements/${reqA.id}/applications`, { clientRequestId: 'apply-after-reject' }, teacher.token), 409, 'APPLICATION_STATE_CONFLICT');

  // 报价单审核通过后锁定报价；通过后只能退出候选，退出后报价作废并允许重投。
  const approved = await post(`/admin/applications/${quoteApp.id}/review`, { clientRequestId: 'quote-approve', decision: '通过' }, adminToken);
  assert.equal(approved.status, 201);
  const approvedBody = (await approved.json()).data;
  assert.equal(approvedBody.status, '通过');
  assert.equal(approvedBody.quotedRate, 15000);
  await expectError(await post(`/teacher/applications/${quoteApp.id}/withdraw`, { clientRequestId: 'quote-withdraw' }, teacher.token), 409, 'APPLICATION_STATE_CONFLICT');
  const exited = await post(`/teacher/applications/${quoteApp.id}/exit-candidate`, { clientRequestId: 'exit-quote-1' }, teacher.token);
  assert.equal(exited.status, 201);
  const exitedBody = (await exited.json()).data;
  assert.equal(exitedBody.status, '已退出');
  assert.equal(exitedBody.quotedRate, null);
  const exitReplay = await post(`/teacher/applications/${quoteApp.id}/exit-candidate`, { clientRequestId: 'exit-quote-1' }, teacher.token);
  assert.equal(exitReplay.status, 201);
  assert.equal((await exitReplay.json()).data.status, '已退出');
  await expectError(await post(`/teacher/applications/${quoteApp.id}/exit-candidate`, { clientRequestId: 'exit-quote-2' }, teacher.token), 409, 'APPLICATION_STATE_CONFLICT');
  await expectError(await post(`/teacher/applications/${quoteApp.id}/withdraw`, { clientRequestId: 'quote-withdraw-2' }, teacher.token), 409, 'APPLICATION_STATE_CONFLICT');
  const quoteReapply = await post(`/teacher/requirements/${reqQuote.id}/applications`, { clientRequestId: 'quote-reapply', quotedRate: 16000 }, teacher.token);
  assert.equal(quoteReapply.status, 201);
  const quoteReapplyBody = (await quoteReapply.json()).data;
  assert.equal(quoteReapplyBody.status, '待审');
  assert.equal(quoteReapplyBody.quotedRate, 16000);

  // 并发：同一教员对同一需求同时发起两次不同幂等键的投递，只能成功一次。
  const teacher3 = await onboardTeacher('13800000104', '赵老师', 'ef'.repeat(32));
  assert.equal((await patch('/teacher/profile', profile, teacher3.token)).status, 200);
  const [race1, race2] = await Promise.all([
    post(`/teacher/requirements/${reqB.id}/applications`, { clientRequestId: 'race-1' }, teacher3.token),
    post(`/teacher/requirements/${reqB.id}/applications`, { clientRequestId: 'race-2' }, teacher3.token)
  ]);
  const raceStatuses = [race1.status, race2.status].sort();
  assert.deepEqual(raceStatuses, [201, 409]);
  const loser = race1.status === 409 ? race1 : race2;
  assert.equal((await loser.json()).code, 'QUOTA_EXCEEDED');

  // 下架后所有 S04-02 路由都被拒绝。
  assert.equal((await patch('/teacher/profile', { subjects: [] }, teacher.token)).status, 200);
  await expectError(await get('/teacher/applications', teacher.token), 403, 'TEACHER_NOT_LISTED');
  await expectError(await post(`/teacher/applications/${appB.id}/withdraw`, { clientRequestId: 'delisted-withdraw' }, teacher.token), 403, 'TEACHER_NOT_LISTED');

  console.log('Teacher application Nest API tests passed');
} finally {
  await app.close();
}
