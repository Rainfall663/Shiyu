import assert from 'node:assert/strict';
import { AuthError, generateTotp } from '@shiyu/auth';
import { assertTeacherListed, evaluateTeacherListing } from '../dist/nest/teacher-listing.js';
import { createNestApp } from '../dist/nest/bootstrap.js';
import { ApiContextService } from '../dist/nest/context.service.js';

process.env.AUTH_PHONE_ENCRYPTION_KEY_HEX = '01'.repeat(32);
process.env.AUTH_PHONE_INDEX_KEY_HEX = '02'.repeat(32);
process.env.AUTH_JWT_SECRET = 'nest-api-listing-test-secret-01234567890123456789';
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
const context = app.get(ApiContextService).get();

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

const completeProfile = {
  subjects: ['subject_math', 'subject_english'],
  gradeRange: ['初中', '高中'],
  serviceModes: ['上门', '网络'],
  availability: ['周六上午', '周日下午'],
  regionCode: 'region_tianjin_nankai',
  education: '临江大学 数学 硕士',
  experience: '3年经验'
};

try {
  const parent = await register('13800000061', '家长');
  const teacher = await register('13800000062', '教员');

  const adminLogin = await post('/admin/login', {
    login: 'admin@example.test',
    password: 'CorrectHorseBattery12!',
    totpCode: generateTotp('JBSWY3DPEHPK3PXP')
  });
  assert.equal(adminLogin.status, 201);
  const adminToken = (await adminLogin.json()).data.accessToken;

  // 未登录
  assert.equal((await get('/teacher/listing-status')).status, 401);
  // 家长角色
  const parentDenied = await get('/teacher/listing-status', parent.token);
  assert.equal(parentDenied.status, 403);
  assert.equal((await parentDenied.json()).code, 'FORBIDDEN');

  // 新教员：账号正常、认证未提交、简历 7 项全缺，状态可查询且明确列出原因
  const fresh = await get('/teacher/listing-status', teacher.token);
  assert.equal(fresh.status, 200);
  const freshBody = (await fresh.json()).data;
  assert.equal(freshBody.listed, false);
  assert.equal(freshBody.accountStatus, '正常');
  assert.equal(freshBody.certificationStatus, '未提交');
  assert.deepEqual(freshBody.missingProfileFields, ['subjects', 'gradeRange', 'serviceModes', 'availability', 'regionCode', 'education', 'experience']);
  assert.deepEqual(freshBody.missingProfileFieldLabels, ['科目', '年级范围', '服务方式', '可授课时段', '常驻区域', '教育背景', '教学经验']);
  assert.deepEqual(freshBody.reasons.map((reason) => reason.code), ['CERTIFICATION_NOT_APPROVED', 'PROFILE_INCOMPLETE']);
  // 未上架时浏览需求大厅被阻止
  const freshHall = await get('/teacher/requirements/hall', teacher.token);
  assert.equal(freshHall.status, 403);
  assert.match((await freshHall.json()).message, /认证尚未通过/);

  // 提交认证后仍待审
  const certification = await post('/teacher/certification', {
    realName: '李同学',
    school: '临江大学',
    major: '数学',
    degree: '硕士',
    idCardHash: 'ab'.repeat(32),
    idCardKey: 'private/teacher/id-card-001'
  }, teacher.token);
  assert.equal(certification.status, 201);
  const pending = (await (await get('/teacher/listing-status', teacher.token)).json()).data;
  assert.equal(pending.certificationStatus, '待审');
  assert.ok(pending.reasons.some((reason) => reason.code === 'CERTIFICATION_NOT_APPROVED'));

  // 管理员审核通过后仍因简历缺失未上架
  const certificationId = (await certification.json()).data.id;
  assert.equal((await post(`/admin/teacher-certifications/${certificationId}/review`, { decision: '通过' }, adminToken)).status, 201);
  const approved = (await (await get('/teacher/listing-status', teacher.token)).json()).data;
  assert.equal(approved.certificationStatus, '通过');
  assert.deepEqual(approved.reasons.map((reason) => reason.code), ['PROFILE_INCOMPLETE']);

  // 补齐部分字段：缺「可授课时段」与「教学经验」
  const partial = await patch('/teacher/profile', {
    subjects: completeProfile.subjects,
    gradeRange: completeProfile.gradeRange,
    serviceModes: completeProfile.serviceModes,
    regionCode: completeProfile.regionCode,
    education: completeProfile.education
  }, teacher.token);
  assert.equal(partial.status, 200);
  const partialStatus = (await (await get('/teacher/listing-status', teacher.token)).json()).data;
  assert.equal(partialStatus.listed, false);
  assert.deepEqual(partialStatus.missingProfileFields, ['availability', 'experience']);
  assert.deepEqual(partialStatus.missingProfileFieldLabels, ['可授课时段', '教学经验']);

  // 补齐全部字段后上架
  assert.equal((await patch('/teacher/profile', completeProfile, teacher.token)).status, 200);
  const listed = (await (await get('/teacher/listing-status', teacher.token)).json()).data;
  assert.equal(listed.listed, true);
  assert.deepEqual(listed.reasons, []);
  assert.deepEqual(listed.missingProfileFields, []);
  assert.equal((await get('/teacher/requirements/hall', teacher.token)).status, 200);

  // 管理员可见性：可查看任意教员状态；非教员返回 404
  const adminView = (await (await get(`/admin/teachers/${teacher.userId}/listing-status`, adminToken)).json()).data;
  assert.equal(adminView.listed, true);
  assert.equal((await get(`/admin/teachers/${parent.userId}/listing-status`, adminToken)).status, 404);
  assert.equal((await get('/admin/teachers/00000000-0000-4000-8000-000000000099/listing-status', adminToken)).status, 404);

  // 动态下架：清空科目后实时进入未上架状态并阻止浏览
  assert.equal((await patch('/teacher/profile', { subjects: [] }, teacher.token)).status, 200);
  const delisted = (await (await get('/teacher/listing-status', teacher.token)).json()).data;
  assert.equal(delisted.listed, false);
  assert.deepEqual(delisted.missingProfileFields, ['subjects']);
  const delistedHall = await get('/teacher/requirements/hall', teacher.token);
  assert.equal(delistedHall.status, 403);
  const delistedHallBody = await delistedHall.json();
  assert.equal(delistedHallBody.code, 'TEACHER_NOT_LISTED');
  assert.match(delistedHallBody.message, /未上架/);

  // 恢复后重新上架
  assert.equal((await patch('/teacher/profile', completeProfile, teacher.token)).status, 200);
  assert.equal((await (await get('/teacher/listing-status', teacher.token)).json()).data.listed, true);

  // 账号状态异常：封禁后返回明确原因并阻止浏览，且不返回 403 隐藏原因
  const teacherUser = await context.auth.findUserById(teacher.userId);
  teacherUser.status = '封禁';
  await context.auth.users.save(teacherUser);
  const banned = (await (await get('/teacher/listing-status', teacher.token)).json()).data;
  assert.equal(banned.accountStatus, '封禁');
  assert.equal(banned.reasons[0].code, 'ACCOUNT_STATUS_ABNORMAL');
  const bannedHall = await get('/teacher/requirements/hall', teacher.token);
  assert.equal(bannedHall.status, 403);
  const bannedHallBody = await bannedHall.json();
  assert.equal(bannedHallBody.code, 'ACCOUNT_BANNED');
  assert.match(bannedHallBody.message, /账号状态异常/);
  teacherUser.status = '正常';
  await context.auth.users.save(teacherUser);

  // 上架断言可直接复用于投递/推荐池等后续流程
  const unlistedForApply = evaluateTeacherListing({ accountStatus: '正常', certificationStatus: '待审', profile: completeProfile });
  assert.throws(() => assertTeacherListed(unlistedForApply, 'apply'), (error) => error instanceof AuthError && error.code === 'TEACHER_NOT_LISTED');
  assert.doesNotThrow(() => assertTeacherListed(evaluateTeacherListing({ accountStatus: '正常', certificationStatus: '通过', profile: completeProfile }), 'apply'));

  console.log('Teacher listing Nest API tests passed');
} finally {
  await app.close();
}
