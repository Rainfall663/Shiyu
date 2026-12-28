import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AuthError, generateTotp } from '@shiyu/auth';
import { createNestApp } from '../dist/nest/bootstrap.js';
import { ApiContextService } from '../dist/nest/context.service.js';

// Read workspace .env for SQL Server credentials (never echoed).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..', '..', '..');
const envText = fs.readFileSync(path.join(root, '.env'), 'utf8');
const env = {};
for (const line of envText.split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
const password = env.MSSQL_SA_PASSWORD || env.DB_PASSWORD;
if (!password) {
  console.log('SKIP: MSSQL_SA_PASSWORD/DB_PASSWORD not configured');
  process.exit(0);
}

process.env.AUTH_PHONE_ENCRYPTION_KEY_HEX = env.AUTH_PHONE_ENCRYPTION_KEY_HEX || '01'.repeat(32);
process.env.AUTH_PHONE_INDEX_KEY_HEX = env.AUTH_PHONE_INDEX_KEY_HEX || '02'.repeat(32);
process.env.AUTH_JWT_SECRET = env.AUTH_JWT_SECRET || 'nest-api-listing-sql-test-secret-01234567890123456789';
process.env.ADMIN_LOGIN = 'admin@example.test';
process.env.ADMIN_PASSWORD = 'CorrectHorseBattery12!';
process.env.ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
process.env.ADMIN_USER_ID = '00000000-0000-4000-8000-000000000010';
process.env.AUTH_STATE_STORE = 'memory';
process.env.USER_STORE = 'sqlserver';
process.env.DB_HOST = env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = env.DB_PORT || '1433';
process.env.DB_NAME = env.DB_NAME || 'shiyu';
process.env.DB_USER = env.DB_USER || 'sa';
process.env.MSSQL_SA_PASSWORD = password;

const app = await createNestApp();
await app.listen(0, '127.0.0.1');
const address = app.getHttpServer().address();
const base = `http://127.0.0.1:${address.port}`;
const context = app.get(ApiContextService).get();

const request = (method, path, body, token) => fetch(`${base}${path}`, {
  method,
  headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) })
});
const get = (path, token) => request('GET', path, undefined, token);
const post = (path, body, token) => request('POST', path, body, token);
const patch = (path, body, token) => request('PATCH', path, body, token);

async function register(phone, role) {
  const requested = await post('/auth/request-code', { phone });
  assert.equal(requested.status, 201);
  const registered = await post('/auth/register', {
    phone, code: '123456', role,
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

// Unique phone numbers per run to avoid colliding with existing SQL rows.
const stamp = String(Date.now()).slice(-8);
const parentPhone = `138${stamp}`;
const teacherPhone = `139${stamp}`;

let parentUserId;
let teacherUserId;
try {
  const parent = await register(parentPhone, '家长');
  const teacher = await register(teacherPhone, '教员');
  parentUserId = parent.userId;
  teacherUserId = teacher.userId;

  const adminLogin = await post('/admin/login', { login: 'admin@example.test', password: 'CorrectHorseBattery12!', totpCode: generateTotp('JBSWY3DPEHPK3PXP') });
  assert.equal(adminLogin.status, 201);
  const adminToken = (await adminLogin.json()).data.accessToken;

  // 未登录 / 家长角色保护
  assert.equal((await get('/teacher/listing-status')).status, 401);
  assert.equal((await get('/teacher/listing-status', parent.token)).status, 403);

  // 新教员：SQL Server 上状态可查询并列出缺失字段
  const fresh = await get('/teacher/listing-status', teacher.token);
  assert.equal(fresh.status, 200);
  const freshBody = (await fresh.json()).data;
  assert.equal(freshBody.listed, false);
  assert.equal(freshBody.accountStatus, '正常');
  assert.equal(freshBody.certificationStatus, '未提交');
  assert.deepEqual(freshBody.missingProfileFields, ['subjects', 'gradeRange', 'serviceModes', 'availability', 'regionCode', 'education', 'experience']);
  assert.deepEqual(freshBody.reasons.map((r) => r.code), ['CERTIFICATION_NOT_APPROVED', 'PROFILE_INCOMPLETE']);

  // 未上架时需求大厅被阻止
  const freshHall = await get('/teacher/requirements/hall', teacher.token);
  assert.equal(freshHall.status, 403);
  assert.match((await freshHall.json()).message, /认证尚未通过/);

  // 提交认证 → 待审；管理员通过 → 仍因简历缺失未上架
  const certification = await post('/teacher/certification', { realName: '李同学', school: '临江大学', major: '数学', degree: '硕士', idCardHash: 'ab'.repeat(32), idCardKey: 'private/teacher/id-card-sql' }, teacher.token);
  assert.equal(certification.status, 201);
  const pending = (await (await get('/teacher/listing-status', teacher.token)).json()).data;
  assert.equal(pending.certificationStatus, '待审');
  const certificationId = (await certification.json()).data.id;
  const reviewResponse = await post(`/admin/teacher-certifications/${certificationId}/review`, { decision: '通过' }, adminToken);
  if (reviewResponse.status !== 201) console.error('review failed', reviewResponse.status, await reviewResponse.clone().text());
  assert.equal(reviewResponse.status, 201);
  const approved = (await (await get('/teacher/listing-status', teacher.token)).json()).data;
  assert.equal(approved.certificationStatus, '通过');
  assert.deepEqual(approved.reasons.map((r) => r.code), ['PROFILE_INCOMPLETE']);

  // 补齐简历后上架，进入需求大厅（200）
  assert.equal((await patch('/teacher/profile', completeProfile, teacher.token)).status, 200);
  const listed = (await (await get('/teacher/listing-status', teacher.token)).json()).data;
  assert.equal(listed.listed, true);
  assert.deepEqual(listed.reasons, []);
  assert.equal((await get('/teacher/requirements/hall', teacher.token)).status, 200);

  // 管理员可见性 + 非教员 404
  const adminView = (await (await get(`/admin/teachers/${teacher.userId}/listing-status`, adminToken)).json()).data;
  assert.equal(adminView.listed, true);
  assert.equal((await get(`/admin/teachers/${parent.userId}/listing-status`, adminToken)).status, 404);

  // 动态下架：清空科目 → 未上架并阻止浏览
  assert.equal((await patch('/teacher/profile', { subjects: [] }, teacher.token)).status, 200);
  const delisted = (await (await get('/teacher/listing-status', teacher.token)).json()).data;
  assert.equal(delisted.listed, false);
  assert.deepEqual(delisted.missingProfileFields, ['subjects']);
  const delistedHall = await get('/teacher/requirements/hall', teacher.token);
  assert.equal(delistedHall.status, 403);
  assert.equal((await delistedHall.json()).code, 'TEACHER_NOT_LISTED');

  // 恢复上架
  assert.equal((await patch('/teacher/profile', completeProfile, teacher.token)).status, 200);
  assert.equal((await (await get('/teacher/listing-status', teacher.token)).json()).data.listed, true);

  console.log('S02-05 SQL Server integration test passed');
} finally {
  // Clean up test rows (best-effort) so the real DB is not polluted.
  if (context.pool && parentUserId) {
    for (const userId of [parentUserId, teacherUserId].filter(Boolean)) {
      await context.pool.request()
        .input('userId', userId)
        .query('DELETE FROM dbo.teacher_profile WHERE user_id = CONVERT(uniqueidentifier, @userId)').catch(() => {});
      await context.pool.request()
        .input('userId', userId)
        .query('DELETE FROM dbo.teacher_certification WHERE user_id = CONVERT(uniqueidentifier, @userId)').catch(() => {});
      await context.pool.request()
        .input('userId', userId)
        .query('DELETE FROM dbo.[user] WHERE id = CONVERT(uniqueidentifier, @userId)').catch(() => {});
    }
  }
  await app.close();
}
