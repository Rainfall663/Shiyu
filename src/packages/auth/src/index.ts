import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

export type UserRole = '家长' | '教员';
export type UserStatus = '正常' | '注销中' | '封禁';
export type AdminLevel = '主管理员' | '副管理员';

const PHONE_PATTERN = /^1[3-9]\d{9}$/;
const CODE_PATTERN = /^\d{6}$/;
const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;
const CODE_TTL_SECONDS = 5 * 60;
const CODE_MAX_ATTEMPTS = 5;
const CODE_INTERVAL_SECONDS = 60;
export const SENSITIVE_REAUTH_TTL_SECONDS = 10 * 60;

export const FIXED_DEPUTY_PERMISSIONS = [
  'ORG_REQUIREMENT_CREATE',
  'ORG_REQUIREMENT_EDIT',
  'ORG_BATCH_IMPORT',
  'ORG_AI_PARSE',
  'ORG_REVIEW_QUEUE',
  'ORG_ORDER_VIEW',
  'ORG_EXPORT'
] as const;

export type DeputyPermission = (typeof FIXED_DEPUTY_PERMISSIONS)[number];

export interface ProtocolConsent {
  userAgreement: boolean;
  privacyPolicy: boolean;
  disclaimer: boolean;
}

export interface AuthUser {
  id: string;
  phoneEnc: string;
  phoneHash: string;
  role: UserRole;
  status: UserStatus;
  adminLevel?: AdminLevel;
  name?: string;
  createdAt: number;
  deactivatedAt?: number;
}

export interface UserRepository {
  findByPhoneHash(phoneHash: string): Promise<AuthUser | undefined>;
  findById(userId: string): Promise<AuthUser | undefined>;
  save(user: AuthUser): Promise<void>;
  requestDeactivation(userId: string): Promise<void>;
  restore(userId: string): Promise<void>;
  anonymizeExpiredAccounts(now: number): Promise<number>;
}

export class InMemoryUserRepository implements UserRepository {
  private readonly usersByPhoneHash = new Map<string, AuthUser>();

  async findByPhoneHash(phoneHash: string): Promise<AuthUser | undefined> {
    return this.usersByPhoneHash.get(phoneHash);
  }

  async findById(userId: string): Promise<AuthUser | undefined> {
    return [...this.usersByPhoneHash.values()].find((item) => item.id === userId);
  }

  async save(user: AuthUser): Promise<void> {
    this.usersByPhoneHash.set(user.phoneHash, user);
  }

  async requestDeactivation(userId: string): Promise<void> {
    const user = [...this.usersByPhoneHash.values()].find((item) => item.id === userId);
    if (!user) throw new AuthError('NOT_FOUND', '账号不存在');
    if (user.status !== '正常') throw new AuthError('CONFLICT', '账号当前状态不可注销');
    user.status = '注销中';
    user.deactivatedAt = Math.floor(Date.now() / 1000) + 30 * 86400;
  }

  async restore(userId: string): Promise<void> {
    const user = [...this.usersByPhoneHash.values()].find((item) => item.id === userId);
    if (!user) throw new AuthError('NOT_FOUND', '账号不存在');
    if (user.status !== '注销中') throw new AuthError('CONFLICT', '账号当前状态不可恢复');
    if (user.deactivatedAt && user.deactivatedAt <= Math.floor(Date.now() / 1000)) {
      throw new AuthError('CONFLICT', '账号注销冷却期已结束');
    }
    user.status = '正常';
    user.deactivatedAt = undefined;
  }

  async anonymizeExpiredAccounts(now: number): Promise<number> {
    let count = 0;
    for (const [storedPhoneHash, user] of this.usersByPhoneHash.entries()) {
      if (user.status !== '注销中' || user.deactivatedAt === undefined || user.deactivatedAt > now) continue;
      user.phoneEnc = 'v1:anonymized';
      user.phoneHash = createHash('sha256').update(`anonymized:${user.id}`, 'utf8').digest('hex');
      user.deactivatedAt = undefined;
      this.usersByPhoneHash.delete(storedPhoneHash);
      this.usersByPhoneHash.set(user.phoneHash, user);
      count += 1;
    }
    return count;
  }
}

export interface OtpVerification {
  phoneHash: string;
  verifiedAt: number;
  expiresAt: number;
}

export interface TokenClaims {
  userId: string;
  role: UserRole | '管理员';
  status: UserStatus;
  iat: number;
  exp: number;
  tokenType: 'access' | 'refresh';
}

export interface DataScope {
  regionCodes: string[];
  requirementIds: string[];
  batchIds: string[];
  allowAllOrgData: boolean;
}

export interface PermissionGrant {
  id?: string;
  grantedBy?: string;
  adminUserId: string;
  orgId: string;
  permissions: DeputyPermission[];
  dataScope: DataScope;
  status: '待生效' | '生效中' | '已撤销' | '已过期';
  effectiveAt: number;
  expireAt?: number;
}

export interface AdminGrantRepository {
  find(adminUserId: string, orgId: string): Promise<PermissionGrant | undefined>;
  list(orgId: string): Promise<PermissionGrant[]>;
  getById(grantId: string, orgId: string): Promise<PermissionGrant | undefined>;
  save(grant: PermissionGrant): Promise<void>;
}

export class GrantAuthorizer {
  constructor(private readonly repository: AdminGrantRepository) {}

  async assertAllowed(
    adminLevel: AdminLevel,
    adminUserId: string,
    orgId: string,
    permission: DeputyPermission,
    scope: { regionCode?: string; requirementId?: string; batchId?: string },
    now = Math.floor(Date.now() / 1000)
  ): Promise<void> {
    if (adminLevel === '主管理员') return;
    const grant = await this.repository.find(adminUserId, orgId);
    if (!grant || grant.status !== '生效中' || grant.effectiveAt > now || (grant.expireAt !== undefined && grant.expireAt <= now)) {
      throw new AuthError('FORBIDDEN', '副管理员授权无效或已过期');
    }
    if (!grant.permissions.includes(permission)) throw new AuthError('FORBIDDEN', '副管理员无此操作权限');
    if (grant.dataScope.allowAllOrgData) return;
    const matchesScope =
      (!scope.regionCode || grant.dataScope.regionCodes.includes(scope.regionCode)) &&
      (!scope.requirementId || grant.dataScope.requirementIds.includes(scope.requirementId)) &&
      (!scope.batchId || grant.dataScope.batchIds.includes(scope.batchId));
    if (!matchesScope) throw new AuthError('FORBIDDEN', '副管理员数据范围不允许访问该对象');
  }
}

export class TokenService {
  constructor(private readonly secret: string) {
    if (Buffer.byteLength(secret, 'utf8') < 32) {
      throw new Error('JWT secret must contain at least 32 bytes');
    }
  }

  issue(
    payload: Omit<TokenClaims, 'iat' | 'exp'>,
    now: number,
    ttlSeconds: number
  ): string {
    const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = base64url(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds }));
    const signature = createHmac('sha256', this.secret).update(`${header}.${body}`).digest('base64url');
    return `${header}.${body}.${signature}`;
  }

  verify(token: string, now = Math.floor(Date.now() / 1000)): TokenClaims {
    const [header, body, signature] = token.split('.');
    if (!header || !body || !signature) throw new AuthError('UNAUTHORIZED', 'Token 格式无效');
    const expected = createHmac('sha256', this.secret).update(`${header}.${body}`).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new AuthError('UNAUTHORIZED', 'Token 签名无效');
    }
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenClaims;
    if (claims.exp <= now) throw new AuthError('TOKEN_EXPIRED', 'Token 已过期');
    return claims;
  }

  issuePair(userId: string, role: UserRole | '管理员', status: UserStatus, now: number): { accessToken: string; refreshToken: string } {
    return {
      accessToken: this.issue({ userId, role, status, tokenType: 'access' }, now, ACCESS_TTL_SECONDS),
      refreshToken: this.issue({ userId, role, status, tokenType: 'refresh' }, now, REFRESH_TTL_SECONDS)
    };
  }
}

export class AuthError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

export class PhoneProtector {
  private readonly encryptionKey: Buffer;
  private readonly blindIndexKey: Buffer;

  constructor(encryptionKey: Buffer, blindIndexKey: Buffer) {
    if (encryptionKey.length !== 32 || blindIndexKey.length !== 32) {
      throw new Error('Phone protection keys must be 32 bytes');
    }
    this.encryptionKey = encryptionKey;
    this.blindIndexKey = blindIndexKey;
  }

  encrypt(phone: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    const ciphertext = Buffer.concat([cipher.update(phone, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
  }

  decrypt(value: string): string {
    const [version, ivValue, tagValue, ciphertextValue] = value.split(':');
    if (version !== 'v1' || !ivValue || !tagValue || !ciphertextValue) {
      throw new AuthError('INVALID_PHONE_CIPHERTEXT', '手机号密文格式无效');
    }
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, Buffer.from(ivValue, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextValue, 'base64url')),
      decipher.final()
    ]).toString('utf8');
  }

  hash(phone: string): string {
    return createHmac('sha256', this.blindIndexKey).update(phone, 'utf8').digest('hex');
  }
}

export class MockSmsProvider {
  readonly sentCodes: Array<{ phone: string; code: string; sentAt: number }> = [];

  send(phone: string, now: number): string {
    const code = '123456';
    this.sentCodes.push({ phone, code, sentAt: now });
    return code;
  }
}

interface CodeState {
  code: string;
  sentAt: number;
  expiresAt: number;
  attempts: number;
  dailyCount: number;
  dayKey: string;
}

export class AuthService {
  private readonly codes = new Map<string, CodeState>();
  private readonly protector: PhoneProtector;
  private readonly sms: MockSmsProvider;
  private readonly tokens: TokenService;
  private readonly users: UserRepository;

  constructor(protector: PhoneProtector, sms: MockSmsProvider, tokens: TokenService, users: UserRepository = new InMemoryUserRepository()) {
    this.protector = protector;
    this.sms = sms;
    this.tokens = tokens;
    this.users = users;
  }

  async findUserById(userId: string): Promise<AuthUser | undefined> {
    return this.users.findById(userId);
  }

  requestCode(phone: string, ip: string, now = Math.floor(Date.now() / 1000)): void {
    this.assertPhone(phone);
    if (!ip) throw new AuthError('INVALID_IP', 'IP 地址不能为空');
    const phoneHash = this.protector.hash(phone);
    const existing = this.codes.get(phoneHash);
    if (existing && now - existing.sentAt < CODE_INTERVAL_SECONDS) {
      throw new AuthError('RATE_LIMITED', '验证码发送间隔不足 60 秒');
    }
    const dayKey = new Date(now * 1000).toISOString().slice(0, 10);
    const dailyCount = existing?.dayKey === dayKey ? existing.dailyCount : 0;
    if (dailyCount >= 10) throw new AuthError('RATE_LIMITED', '手机号验证码已达到每日上限');
    this.sms.send(phone, now);
    this.codes.set(phoneHash, {
      code: '123456',
      sentAt: now,
      expiresAt: now + CODE_TTL_SECONDS,
      attempts: 0,
      dailyCount: dailyCount + 1,
      dayKey
    });
  }

  verifyCode(phone: string, code: string, now = Math.floor(Date.now() / 1000)): OtpVerification {
    this.assertPhone(phone);
    if (!CODE_PATTERN.test(code)) throw new AuthError('INVALID_CODE', '验证码必须是 6 位数字');
    const phoneHash = this.protector.hash(phone);
    const state = this.codes.get(phoneHash);
    if (!state || now > state.expiresAt) {
      throw new AuthError('CODE_EXPIRED', '验证码已过期，请重新获取');
    }
    if (state.attempts >= CODE_MAX_ATTEMPTS) {
      this.codes.delete(phoneHash);
      throw new AuthError('CODE_EXPIRED', '验证码错误次数已达上限，请重新获取');
    }
    if (state.code !== code) {
      state.attempts += 1;
      if (state.attempts >= CODE_MAX_ATTEMPTS) this.codes.delete(phoneHash);
      throw new AuthError('INVALID_CODE', '验证码错误');
    }
    this.codes.delete(phoneHash);
    return { phoneHash, verifiedAt: now, expiresAt: now + 60 };
  }

  async registerOrLogin(
    phone: string,
    role: UserRole,
    verification: OtpVerification,
    consent: ProtocolConsent,
    now = Math.floor(Date.now() / 1000)
  ): Promise<{ user: AuthUser; accessToken: string; refreshToken: string }> {
    this.assertPhone(phone);
    this.assertConsent(consent);
    if (verification.expiresAt < now || verification.phoneHash !== this.protector.hash(phone)) {
      throw new AuthError('VERIFICATION_EXPIRED', '手机号验证已失效');
    }
    const phoneHash = verification.phoneHash;
    const current = await this.users.findByPhoneHash(phoneHash);
    if (current && current.role !== role) {
      throw new AuthError('ROLE_IMMUTABLE', '账号角色注册后不可自行切换');
    }
    if (current?.status === '封禁') throw new AuthError('ACCOUNT_BANNED', '账号已封禁');
    if (current?.status === '注销中') throw new AuthError('ACCOUNT_DEACTIVATING', '账号注销冷却中，请先恢复账号');

    const user = current ?? {
      id: randomUUID(),
      phoneEnc: this.protector.encrypt(phone),
      phoneHash,
      role,
      status: '正常' as const,
      name: `用户${phone.slice(-4)}`,
      createdAt: now
    };
    await this.users.save(user);
    return {
      user,
      ...this.tokens.issuePair(user.id, user.role, user.status, now)
    };
  }

  async getUserByPhone(phone: string): Promise<AuthUser | undefined> {
    return this.users.findByPhoneHash(this.protector.hash(phone));
  }

  async requestDeactivation(userId: string): Promise<void> {
    await this.users.requestDeactivation(userId);
  }

  async restore(userId: string): Promise<void> {
    await this.users.restore(userId);
  }

  async anonymizeExpiredAccounts(now = Math.floor(Date.now() / 1000)): Promise<number> {
    return this.users.anonymizeExpiredAccounts(now);
  }

  async restoreByPhone(phone: string, verification: OtpVerification): Promise<AuthUser> {
    this.assertPhone(phone);
    const phoneHash = this.protector.hash(phone);
    if (verification.phoneHash !== phoneHash || verification.expiresAt < Math.floor(Date.now() / 1000)) {
      throw new AuthError('VERIFICATION_EXPIRED', '手机号验证已失效');
    }
    const user = await this.users.findByPhoneHash(phoneHash);
    if (!user) throw new AuthError('NOT_FOUND', '账号不存在');
    await this.users.restore(user.id);
    return { ...user, status: '正常', deactivatedAt: undefined };
  }

  assertPhoneForExternalUse(phone: string): void {
    this.assertPhone(phone);
  }

  private assertPhone(phone: string): void {
    if (!PHONE_PATTERN.test(phone)) throw new AuthError('INVALID_PHONE', '请输入中国大陆 11 位手机号');
  }

  private assertConsent(consent: ProtocolConsent): void {
    if (!consent.userAgreement || !consent.privacyPolicy || !consent.disclaimer) {
      throw new AuthError('CONSENT_REQUIRED', '必须主动同意用户协议、隐私政策和免责声明');
    }
  }
}

function base64url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

export class PermissionService {
  private readonly grants = new Map<string, PermissionGrant>();

  setGrant(grant: PermissionGrant): void {
    if (grant.permissions.some((permission) => !FIXED_DEPUTY_PERMISSIONS.includes(permission))) {
      throw new AuthError('INVALID_PERMISSION', '存在未定义的副管理员权限代码');
    }
    this.grants.set(`${grant.adminUserId}:${grant.orgId}`, grant);
  }

  assertAllowed(
    adminLevel: AdminLevel,
    adminUserId: string,
    orgId: string,
    permission: DeputyPermission,
    scope: { regionCode?: string; requirementId?: string; batchId?: string },
    now = Math.floor(Date.now() / 1000)
  ): void {
    if (adminLevel === '主管理员') return;
    const grant = this.grants.get(`${adminUserId}:${orgId}`);
    if (!grant || grant.status !== '生效中' || grant.effectiveAt > now || (grant.expireAt !== undefined && grant.expireAt <= now)) {
      throw new AuthError('FORBIDDEN', '副管理员授权无效或已过期');
    }
    if (!grant.permissions.includes(permission)) throw new AuthError('FORBIDDEN', '副管理员无此操作权限');
    if (grant.dataScope.allowAllOrgData) return;
    const matchesScope =
      (!scope.regionCode || grant.dataScope.regionCodes.includes(scope.regionCode)) &&
      (!scope.requirementId || grant.dataScope.requirementIds.includes(scope.requirementId)) &&
      (!scope.batchId || grant.dataScope.batchIds.includes(scope.batchId));
    if (!matchesScope) throw new AuthError('FORBIDDEN', '副管理员数据范围不允许访问该对象');
  }
}

export interface AdminAccount {
  id: string;
  login: string;
  passwordHash: string;
  totpSecret: string;
  status: '正常' | '封禁';
  adminLevel: AdminLevel;
}

export interface AdminLoginResult {
  userId: string;
  accessToken: string;
  refreshToken: string;
}

interface FailureState {
  count: number;
  lockedUntil: number;
}

export class AdminSecurityService {
  private readonly accounts = new Map<string, AdminAccount>();
  private readonly accountFailures = new Map<string, FailureState>();
  private readonly ipFailures = new Map<string, FailureState>();
  private readonly sensitiveVerifiedAt = new Map<string, number>();

  constructor(private readonly tokens: TokenService) {}

  seedAdmin(account: AdminAccount): void {
    this.accounts.set(account.login, account);
  }

  hasLogin(login: string): boolean {
    return this.accounts.has(login);
  }

  getAdminLevel(userId: string): AdminLevel | undefined {
    for (const account of this.accounts.values()) {
      if (account.id === userId) return account.adminLevel;
    }
    return undefined;
  }

  createPasswordHash(password: string): string {
    if (password.length < 12) throw new AuthError('WEAK_PASSWORD', '管理员口令至少 12 位');
    const salt = randomBytes(16);
    const hash = scryptSync(password, salt, 64);
    return `scrypt:v1:${salt.toString('base64url')}:${hash.toString('base64url')}`;
  }

  login(login: string, password: string, totpCode: string, ip: string, now = Math.floor(Date.now() / 1000)): AdminLoginResult {
    const account = this.accounts.get(login);
    if (!account || account.status === '封禁') {
      this.recordFailure(login, ip, now);
      throw new AuthError('UNAUTHORIZED', '管理员账号或认证信息无效');
    }
    this.assertNotLocked(login, ip, now);
    if (!verifyPassword(password, account.passwordHash) || !verifyTotp(account.totpSecret, totpCode, now)) {
      this.recordFailure(login, ip, now);
      throw new AuthError('UNAUTHORIZED', '管理员账号或认证信息无效');
    }
    this.accountFailures.delete(login);
    this.ipFailures.delete(ip);
    this.sensitiveVerifiedAt.set(account.id, now);
    return {
      userId: account.id,
      ...this.tokens.issuePair(account.id, '管理员', '正常', now)
    };
  }

  assertSensitiveReauth(userId: string, totpCode: string, now = Math.floor(Date.now() / 1000)): { reauthenticated: boolean; verifiedUntil: number } {
    const account = [...this.accounts.values()].find((item) => item.id === userId);
    if (!account || account.status !== '正常') throw new AuthError('FORBIDDEN', '管理员账号不可执行高敏操作');
    const verifiedAt = this.sensitiveVerifiedAt.get(userId);
    if (verifiedAt !== undefined && now < verifiedAt + SENSITIVE_REAUTH_TTL_SECONDS) {
      return { reauthenticated: false, verifiedUntil: verifiedAt + SENSITIVE_REAUTH_TTL_SECONDS };
    }
    if (!totpCode) throw new AuthError('MFA_REQUIRED', '高敏操作需要重新验证 TOTP');
    if (!verifyTotp(account.totpSecret, totpCode, now)) {
      throw new AuthError('UNAUTHORIZED', 'TOTP 验证失败');
    }
    this.sensitiveVerifiedAt.set(userId, now);
    return { reauthenticated: true, verifiedUntil: now + SENSITIVE_REAUTH_TTL_SECONDS };
  }

  private assertNotLocked(login: string, ip: string, now: number): void {
    const accountState = this.accountFailures.get(login);
    const ipState = this.ipFailures.get(ip);
    if ((accountState?.lockedUntil ?? 0) > now || (ipState?.lockedUntil ?? 0) > now) {
      throw new AuthError('RATE_LIMITED', '管理员登录已锁定，请稍后重试');
    }
  }

  private recordFailure(login: string, ip: string, now: number): void {
    for (const [key, map] of [[login, this.accountFailures], [ip, this.ipFailures]] as const) {
      const current = map.get(key) ?? { count: 0, lockedUntil: 0 };
      current.count += 1;
      if (current.count >= 5) current.lockedUntil = now + 30 * 60;
      map.set(key, current);
    }
  }
}

export class SessionService {
  private readonly revoked = new Set<string>();

  constructor(private readonly tokens: TokenService) {}

  refresh(refreshToken: string, now = Math.floor(Date.now() / 1000)): { accessToken: string; refreshToken: string } {
    const tokenKey = tokenFingerprint(refreshToken);
    if (this.revoked.has(tokenKey)) throw new AuthError('UNAUTHORIZED', 'Refresh Token 已失效');
    const claims = this.tokens.verify(refreshToken, now);
    if (claims.tokenType !== 'refresh') throw new AuthError('UNAUTHORIZED', 'Token 类型无效');
    this.revoked.add(tokenKey);
    return this.tokens.issuePair(claims.userId, claims.role, claims.status, now);
  }

  logout(refreshToken: string): void {
    if (!refreshToken) throw new AuthError('VALIDATION_ERROR', 'Refresh Token 不能为空');
    this.revoked.add(tokenFingerprint(refreshToken));
  }
}

function tokenFingerprint(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function verifyPassword(password: string, encoded: string): boolean {
  const [algorithm, version, saltValue, hashValue] = encoded.split(':');
  if (algorithm !== 'scrypt' || version !== 'v1' || !saltValue || !hashValue) return false;
  const expected = Buffer.from(hashValue, 'base64url');
  const actual = scryptSync(password, Buffer.from(saltValue, 'base64url'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function generateTotp(secret: string, now = Math.floor(Date.now() / 1000)): string {
  const counter = Math.floor(now / 30);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', decodeBase32(secret)).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

function verifyTotp(secret: string, code: string, now: number): boolean {
  return [now - 30, now, now + 30].some((timestamp) => generateTotp(secret, timestamp) === code);
}

function decodeBase32(value: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const normalized = value.toUpperCase().replace(/=+$/, '');
  let bits = '';
  for (const character of normalized) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new AuthError('INVALID_TOTP_SECRET', 'TOTP 密钥格式无效');
    bits += index.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
}

export function phoneHashForTests(phone: string, key: Buffer): string {
  return createHmac('sha256', key).update(phone).digest('hex');
}

export { RedisOtpStore, RedisSessionService } from './redis-store.js';
