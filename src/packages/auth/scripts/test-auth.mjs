import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { AdminSecurityService, AuthError, AuthService, FIXED_DEPUTY_PERMISSIONS, InMemoryUserRepository, MockSmsProvider, PermissionService, PhoneProtector, SessionService, TokenService, generateTotp } from '../dist/index.js';

const key = Buffer.alloc(32, 1);
const indexKey = Buffer.alloc(32, 2);
const sms = new MockSmsProvider();
const tokens = new TokenService('test-token-secret-012345678901234567890123');
const auth = new AuthService(new PhoneProtector(key, indexKey), sms, tokens);
const now = 1_735_689_600;
const consent = { userAgreement: true, privacyPolicy: true, disclaimer: true };

auth.requestCode('13800000001', '127.0.0.1', now);
assert.equal(sms.sentCodes.at(-1).code, '123456');
const verification = auth.verifyCode('13800000001', '123456', now + 1);
const result = await auth.registerOrLogin('13800000001', '家长', verification, consent, now + 1);
assert.equal(result.user.role, '家长');
assert.equal(tokens.verify(result.accessToken, now + 2).userId, result.user.id);
const sessions = new SessionService(tokens);
const rotated = sessions.refresh(result.refreshToken, now + 2);
assert.equal(tokens.verify(rotated.accessToken, now + 3).userId, result.user.id);
assert.throws(() => sessions.refresh(result.refreshToken, now + 3), (error) => error.code === 'UNAUTHORIZED');
sessions.logout(rotated.refreshToken);
assert.throws(() => sessions.refresh(rotated.refreshToken, now + 4), (error) => error.code === 'UNAUTHORIZED');

auth.requestCode('13800000001', '127.0.0.1', now + 61);
const secondVerification = auth.verifyCode('13800000001', '123456', now + 62);
await assert.rejects(
  () => auth.registerOrLogin('13800000001', '教员', secondVerification, consent, now + 62),
  (error) => error instanceof AuthError && error.code === 'ROLE_IMMUTABLE'
);

auth.requestCode('13800000002', '127.0.0.1', now);
for (let attempt = 0; attempt < 5; attempt += 1) {
  assert.throws(() => auth.verifyCode('13800000002', '000000', now + 1), AuthError);
}
assert.throws(() => auth.verifyCode('13800000002', '123456', now + 2), (error) => error.code === 'CODE_EXPIRED');

const permissions = new PermissionService();
permissions.setGrant({
  adminUserId: 'admin_1',
  orgId: 'org_1',
  permissions: [FIXED_DEPUTY_PERMISSIONS[0]],
  dataScope: { regionCodes: ['fixture_region_demo'], requirementIds: [], batchIds: [], allowAllOrgData: false },
  status: '生效中',
  effectiveAt: now
});
permissions.assertAllowed('副管理员', 'admin_1', 'org_1', 'ORG_REQUIREMENT_CREATE', { regionCode: 'fixture_region_demo' }, now + 1);
assert.throws(
  () => permissions.assertAllowed('副管理员', 'admin_1', 'org_1', 'ORG_EXPORT', { regionCode: 'fixture_region_demo' }, now + 1),
  (error) => error.code === 'FORBIDDEN'
);

const adminTokens = new TokenService('admin-test-token-secret-012345678901234567890123');
const adminSecurity = new AdminSecurityService(adminTokens);
adminSecurity.seedAdmin({
  id: 'admin_1',
  login: 'admin@example.test',
  passwordHash: adminSecurity.createPasswordHash('CorrectHorseBattery12!'),
  totpSecret: 'JBSWY3DPEHPK3PXP',
  status: '正常',
  adminLevel: '主管理员'
});
const adminResult = adminSecurity.login('admin@example.test', 'CorrectHorseBattery12!', generateTotp('JBSWY3DPEHPK3PXP', now), '127.0.0.1', now);
assert.equal(adminTokens.verify(adminResult.accessToken, now + 1).role, '管理员');
assert.equal(adminSecurity.assertSensitiveReauth('admin_1', '', now + 9).reauthenticated, false);
assert.throws(
  () => adminSecurity.assertSensitiveReauth('admin_1', '', now + 600),
  (error) => error.code === 'MFA_REQUIRED'
);
assert.equal(
  adminSecurity.assertSensitiveReauth('admin_1', generateTotp('JBSWY3DPEHPK3PXP', now + 600), now + 600).reauthenticated,
  true
);
assert.equal(adminSecurity.assertSensitiveReauth('admin_1', '', now + 601).reauthenticated, false);
for (let attempt = 0; attempt < 5; attempt += 1) {
  assert.throws(() => adminSecurity.login('admin@example.test', 'wrong-password', '000000', '127.0.0.2', now + attempt + 2), AuthError);
}
assert.throws(() => adminSecurity.login('admin@example.test', 'CorrectHorseBattery12!', generateTotp('JBSWY3DPEHPK3PXP', now), '127.0.0.2', now + 10), (error) => error.code === 'RATE_LIMITED');

const expiredUserRepository = new InMemoryUserRepository();
await expiredUserRepository.save({
  id: 'expired_user',
  phoneEnc: 'v1:old-phone',
  phoneHash: 'f'.repeat(64),
  role: '家长',
  status: '注销中',
  createdAt: now - 86400,
  deactivatedAt: now - 1
});
const expiredAuth = new AuthService(new PhoneProtector(key, indexKey), new MockSmsProvider(), tokens, expiredUserRepository);
assert.equal(await expiredAuth.anonymizeExpiredAccounts(now), 1);
assert.equal(await expiredUserRepository.findByPhoneHash('f'.repeat(64)), undefined);
const anonymizedHash = createHash('sha256').update('anonymized:expired_user', 'utf8').digest('hex');
const anonymizedUser = await expiredUserRepository.findByPhoneHash(anonymizedHash);
assert.equal(anonymizedUser?.phoneEnc, 'v1:anonymized');
assert.equal(anonymizedUser?.status, '注销中');
assert.equal(anonymizedUser?.deactivatedAt, undefined);

console.log('Auth and permission tests passed');
