import assert from 'node:assert/strict';
import { createApiServer } from '../src/server.mjs';
import { generateTotp } from '@shiyu/auth';

process.env.AUTH_PHONE_ENCRYPTION_KEY_HEX = '01'.repeat(32);
process.env.AUTH_PHONE_INDEX_KEY_HEX = '02'.repeat(32);
process.env.AUTH_JWT_SECRET = 'test-api-jwt-secret-012345678901234567890123';
process.env.ADMIN_LOGIN = 'admin@example.test';
process.env.ADMIN_PASSWORD = 'CorrectHorseBattery12!';
process.env.ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
process.env.ADMIN_USER_ID = '00000000-0000-4000-8000-000000000010';
process.env.ADMIN_DEPUTY_LOGIN = 'deputy@example.test';
process.env.ADMIN_DEPUTY_PASSWORD = 'DeputyPassword12!';
process.env.ADMIN_DEPUTY_USER_ID = '00000000-0000-4000-8000-000000000030';

const server = createApiServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;
const json = (value) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });

try {
  const requestCode = await fetch(`${baseUrl}/auth/request-code`, json({ phone: '13800000011' }));
  assert.equal(requestCode.status, 200);
  assert.equal((await requestCode.json()).data.sent, true);

  const repeatedRequest = await fetch(`${baseUrl}/auth/request-code`, json({ phone: '13800000011' }));
  assert.equal(repeatedRequest.status, 429);

  const register = await fetch(`${baseUrl}/auth/register`, json({
    phone: '13800000011',
    code: '123456',
    role: '家教',
    consent: { userAgreement: true, privacyPolicy: true, disclaimer: true }
  }));
  assert.equal(register.status, 200);
  const registerBody = await register.json();
  assert.equal(registerBody.data.user.role, '家教');
  assert.equal(typeof registerBody.data.accessToken, 'string');
  assert.equal('phoneEnc' in registerBody.data.user, false);

  const refresh = await fetch(`${baseUrl}/auth/refresh`, json({ refreshToken: registerBody.data.refreshToken }));
  assert.equal(refresh.status, 200);
  const refreshBody = await refresh.json();
  assert.equal(typeof refreshBody.data.refreshToken, 'string');

  const replay = await fetch(`${baseUrl}/auth/refresh`, json({ refreshToken: registerBody.data.refreshToken }));
  assert.equal(replay.status, 401);

  const logout = await fetch(`${baseUrl}/auth/logout`, json({ refreshToken: refreshBody.data.refreshToken }));
  assert.equal(logout.status, 200);

  const afterLogout = await fetch(`${baseUrl}/auth/refresh`, json({ refreshToken: refreshBody.data.refreshToken }));
  assert.equal(afterLogout.status, 401);

  const deactivate = await fetch(`${baseUrl}/auth/deactivate`, {
    method: 'POST',
    headers: { authorization: `Bearer ${registerBody.data.accessToken}` }
  });
  assert.equal(deactivate.status, 200);
  const restoreCodeRequest = await fetch(`${baseUrl}/auth/request-code`, json({ phone: '13800000011' }));
  assert.equal(restoreCodeRequest.status, 200);
  const restore = await fetch(`${baseUrl}/auth/restore`, json({ phone: '13800000011', code: '123456' }));
  assert.equal(restore.status, 200);
  assert.equal((await restore.json()).data.restored, true);

  const adminLogin = await fetch(`${baseUrl}/admin/login`, json({
    login: 'admin@example.test',
    password: 'CorrectHorseBattery12!',
    totpCode: generateTotp('JBSWY3DPEHPK3PXP')
  }));
  assert.equal(adminLogin.status, 200);
  const adminBody = await adminLogin.json();
  const grant = await fetch(`${baseUrl}/admin/orgs/00000000-0000-4000-8000-000000000020/grants`, {
    ...json({
      adminUserId: '00000000-0000-4000-8000-000000000030',
      permissions: ['ORG_REQUIREMENT_CREATE'],
      dataScope: { regionCodes: ['fixture_region_demo'], requirementIds: [], batchIds: [], allowAllOrgData: false },
      reason: 'API integration test'
    }),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${adminBody.data.accessToken}` }
  });
  assert.equal(grant.status, 200);
  const grantBody = await grant.json();
  assert.equal(grantBody.data.grant.permissions[0], 'ORG_REQUIREMENT_CREATE');
  const listedGrants = await fetch(`${baseUrl}/admin/orgs/00000000-0000-4000-8000-000000000020/grants`, {
    headers: { authorization: `Bearer ${adminBody.data.accessToken}` }
  });
  assert.equal(listedGrants.status, 200);
  assert.equal((await listedGrants.json()).data.items.length, 1);
  const grantDetail = await fetch(`${baseUrl}/admin/orgs/00000000-0000-4000-8000-000000000020/grants/${grantBody.data.grant.id}`, {
    headers: { authorization: `Bearer ${adminBody.data.accessToken}` }
  });
  assert.equal(grantDetail.status, 200);
  assert.equal((await grantDetail.json()).data.id, grantBody.data.grant.id);

  const revoke = await fetch(`${baseUrl}/admin/orgs/00000000-0000-4000-8000-000000000020/grants/${grantBody.data.grant.id}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${adminBody.data.accessToken}` }
  });
  assert.equal(revoke.status, 200);

  const grantAfterRevoke = await fetch(`${baseUrl}/admin/orgs/00000000-0000-4000-8000-000000000020/grants`, {
    ...json({
      adminUserId: '00000000-0000-4000-8000-000000000030',
      permissions: ['ORG_REQUIREMENT_EDIT'],
      dataScope: { regionCodes: [], requirementIds: [], batchIds: [], allowAllOrgData: true },
      reason: 'seat release test'
    }),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${adminBody.data.accessToken}` }
  });
  assert.equal(grantAfterRevoke.status, 200);

  const deputyLogin = await fetch(`${baseUrl}/admin/login`, json({
    login: 'deputy@example.test',
    password: 'DeputyPassword12!',
    totpCode: generateTotp('JBSWY3DPEHPK3PXP')
  }));
  assert.equal(deputyLogin.status, 200);
  const deputyBody = await deputyLogin.json();
  const allowedCheck = await fetch(`${baseUrl}/admin/orgs/00000000-0000-4000-8000-000000000020/permission-check`, {
    ...json({ permission: 'ORG_REQUIREMENT_EDIT', scope: { allowAllOrgData: true } }),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${deputyBody.data.accessToken}` }
  });
  assert.equal(allowedCheck.status, 200);
  const deniedCheck = await fetch(`${baseUrl}/admin/orgs/00000000-0000-4000-8000-000000000020/permission-check`, {
    ...json({ permission: 'ORG_EXPORT', scope: { allowAllOrgData: true } }),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${deputyBody.data.accessToken}` }
  });
  assert.equal(deniedCheck.status, 403);
  const deputyGrantList = await fetch(`${baseUrl}/admin/orgs/00000000-0000-4000-8000-000000000020/grants`, {
    headers: { authorization: `Bearer ${deputyBody.data.accessToken}` }
  });
  assert.equal(deputyGrantList.status, 403);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const failedAdminLogin = await fetch(`${baseUrl}/admin/login`, {
      ...json({
        login: 'admin@example.test',
        password: 'wrong-password',
        totpCode: '000000'
      }),
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.42' }
    });
    assert.equal(failedAdminLogin.status, 401);
  }
  const lockedAdminLogin = await fetch(`${baseUrl}/admin/login`, {
    ...json({
      login: 'admin@example.test',
      password: 'CorrectHorseBattery12!',
      totpCode: generateTotp('JBSWY3DPEHPK3PXP')
    }),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.42' }
  });
  assert.equal(lockedAdminLogin.status, 429);

} finally {
  await new Promise((resolve) => server.close(resolve));
}

console.log('API auth route tests passed');
