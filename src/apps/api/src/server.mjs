import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createClient } from 'redis';
import { calculateRecordHash } from '@shiyu/audit';
import {
  AdminSecurityService,
  AuthError,
  AuthService,
  FIXED_DEPUTY_PERMISSIONS,
  GrantAuthorizer,
  MockSmsProvider,
  PermissionService,
  PhoneProtector,
  RedisOtpStore,
  RedisSessionService,
  SessionService,
  TokenService
} from '@shiyu/auth';
import { createSqlServerPool, SqlServerAdminGrantRepository, SqlServerAuditLogRepository, SqlServerUserRepository } from '@shiyu/db';

let authContextPromise;

class MemoryGrantRepository {
  constructor() { this.grants = new Map(); this.seatLimits = new Map(); }
  async find(adminUserId, orgId) { return this.grants.get(`${adminUserId}:${orgId}`); }
  async list(orgId) { return [...this.grants.values()].filter((grant) => grant.orgId === orgId).map((grant) => ({ ...grant })); }
  async getById(grantId, orgId) { const grant = [...this.grants.values()].find((item) => item.id === grantId && item.orgId === orgId); return grant ? { ...grant } : undefined; }
  async save(grant) {
    const active = [...this.grants.values()].filter((item) => item.orgId === grant.orgId && ['待生效', '生效中'].includes(item.status));
    if (active.length >= (this.seatLimits.get(grant.orgId) ?? 1)) throw new Error('ADMIN_SEAT_LIMIT_REACHED');
    this.grants.set(`${grant.adminUserId}:${grant.orgId}`, grant);
  }
  async revoke(grantId, orgId) {
    for (const grant of this.grants.values()) {
      if (grant.id === grantId && grant.orgId === orgId) grant.status = '已撤销';
    }
  }
}

class MemoryAuditRepository {
  constructor() { this.entries = []; }
  async lastHash() { return this.entries.at(-1)?.recordHash ?? null; }
  async append(entry) { this.entries.push(entry); }
}

function writeJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AuthError('VALIDATION_ERROR', '请求体必须是有效 JSON');
  }
}

async function getAuthContext() {
  if (authContextPromise) return authContextPromise;
  authContextPromise = (async () => {
  const encryptionKey = process.env.AUTH_PHONE_ENCRYPTION_KEY_HEX;
  const indexKey = process.env.AUTH_PHONE_INDEX_KEY_HEX;
  const jwtSecret = process.env.AUTH_JWT_SECRET;
  if (!encryptionKey || !indexKey || !jwtSecret) {
    throw new AuthError('CONFIGURATION_ERROR', '账号安全密钥未配置');
  }
  if (!/^[0-9a-fA-F]{64}$/.test(encryptionKey) || !/^[0-9a-fA-F]{64}$/.test(indexKey)) {
    throw new AuthError('CONFIGURATION_ERROR', '手机号密钥必须是 32 字节十六进制值');
  }
  const sms = new MockSmsProvider();
  const protector = new PhoneProtector(Buffer.from(encryptionKey, 'hex'), Buffer.from(indexKey, 'hex'));
  const tokens = new TokenService(jwtSecret);
  let users;
  let pool;
  let grants = new MemoryGrantRepository();
  let audit = new MemoryAuditRepository();
  if ((process.env.USER_STORE || 'memory') === 'sqlserver') {
    const password = process.env.MSSQL_SA_PASSWORD || process.env.DB_PASSWORD;
    if (!password) throw new AuthError('CONFIGURATION_ERROR', 'SQL Server 密码未配置');
    pool = await createSqlServerPool({
      server: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT || 1433),
      database: process.env.DB_NAME || 'shiyu',
      user: process.env.DB_USER || 'sa',
      password
    });
    users = new SqlServerUserRepository(pool);
    grants = new SqlServerAdminGrantRepository(pool);
    audit = new SqlServerAuditLogRepository(pool);
  }
  const auth = new AuthService(
    protector,
    sms,
    tokens,
    users
  );
  const adminSecurity = new AdminSecurityService(tokens);
  if (process.env.ADMIN_LOGIN && process.env.ADMIN_PASSWORD && process.env.ADMIN_TOTP_SECRET) {
    adminSecurity.seedAdmin({
      id: process.env.ADMIN_USER_ID || randomUUID(),
      login: process.env.ADMIN_LOGIN,
      passwordHash: adminSecurity.createPasswordHash(process.env.ADMIN_PASSWORD),
      totpSecret: process.env.ADMIN_TOTP_SECRET,
      status: '正常',
      adminLevel: '主管理员'
    });
  }
  if (process.env.ADMIN_DEPUTY_LOGIN && process.env.ADMIN_DEPUTY_PASSWORD && process.env.ADMIN_TOTP_SECRET) {
    adminSecurity.seedAdmin({
      id: process.env.ADMIN_DEPUTY_USER_ID || randomUUID(),
      login: process.env.ADMIN_DEPUTY_LOGIN,
      passwordHash: adminSecurity.createPasswordHash(process.env.ADMIN_DEPUTY_PASSWORD),
      totpSecret: process.env.ADMIN_TOTP_SECRET,
      status: '正常',
      adminLevel: '副管理员'
    });
  }
  const context = {
    auth,
    protector,
    permissions: new PermissionService(),
    grantAuthorizer: new GrantAuthorizer(grants),
    grants,
    audit,
    adminSecurity,
    users,
    tokens,
    sessions: new SessionService(tokens),
    otpStore: null
  };
  if ((process.env.AUTH_STATE_STORE || 'memory') === 'redis') {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) throw new AuthError('CONFIGURATION_ERROR', 'Redis URL 未配置');
    const redis = createClient({ url: redisUrl });
    await redis.connect();
    context.otpStore = new RedisOtpStore(redis, sms);
    context.sessions = new RedisSessionService(redis, tokens);
  }
  return context;
  })();
  return authContextPromise;
}

function safeUser(user) {
  return {
    id: user.id,
    role: user.role,
    status: user.status,
    adminLevel: user.adminLevel ?? null,
    createdAt: user.createdAt
  };
}

async function appendAuditEvent(context, input) {
  const prevHash = await context.audit.lastHash();
  const recordHash = calculateRecordHash(input, prevHash);
  await context.audit.append({
    operatorId: input.operatorId,
    operatorRole: input.operatorRole,
    permissionSnapshot: JSON.stringify(input.permissionSnapshot),
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    requestId: input.requestId,
    afterVal: input.afterVal ? JSON.stringify(input.afterVal) : null,
    reason: input.reason ?? null,
    prevHash,
    recordHash
  });
}

function bearerClaims(request, context) {
  const claims = userBearerClaims(request, context);
  if (claims.role !== '管理员' || claims.status !== '正常') throw new AuthError('FORBIDDEN', '仅管理员可执行此操作');
  return claims;
}

function userBearerClaims(request, context) {
  const authorization = request.headers.authorization || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
  const claims = context.tokens.verify(token);
  return claims;
}

async function handleRequest(request, response) {
  const requestId = request.headers['x-request-id'] || `req_${randomUUID()}`;
  const url = new URL(request.url || '/', 'http://localhost');

  try {
    if (request.method === 'GET' && url.pathname === '/healthz') {
      writeJson(response, 200, { code: 'OK', data: { status: 'UP' }, requestId });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/auth/request-code') {
      const body = await readJson(request);
      const context = await getAuthContext();
      const phone = String(body.phone || '');
      if (context.otpStore) {
        context.auth.assertPhoneForExternalUse?.(phone);
        await context.otpStore.requestCode(phone, context.protector.hash(phone), request.socket.remoteAddress || 'unknown');
      } else {
        context.auth.requestCode(phone, request.socket.remoteAddress || 'unknown');
      }
      writeJson(response, 200, { code: 'OK', data: { sent: true, expiresInSeconds: 300 }, requestId });
      return;
    }

    if (request.method === 'POST' && ['/auth/register', '/auth/login'].includes(url.pathname)) {
      const body = await readJson(request);
      const context = await getAuthContext();
      const now = Math.floor(Date.now() / 1000);
      const phone = String(body.phone || '');
      const verification = context.otpStore
        ? await context.otpStore.verifyCode(context.protector.hash(phone), String(body.code || ''), now)
        : context.auth.verifyCode(phone, String(body.code || ''), now);
      const result = await context.auth.registerOrLogin(
        phone,
        body.role,
        verification,
        body.consent,
        now
      );
      writeJson(response, 200, {
        code: 'OK',
        data: {
          user: safeUser(result.user),
          accessToken: result.accessToken,
          refreshToken: result.refreshToken
        },
        requestId
      });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/auth/refresh') {
      const body = await readJson(request);
      const result = await (await getAuthContext()).sessions.refresh(String(body.refreshToken || ''));
      writeJson(response, 200, { code: 'OK', data: result, requestId });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/auth/logout') {
      const body = await readJson(request);
      await (await getAuthContext()).sessions.logout(String(body.refreshToken || ''));
      writeJson(response, 200, { code: 'OK', data: { loggedOut: true }, requestId });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/auth/deactivate') {
      const context = await getAuthContext();
      const claims = userBearerClaims(request, context);
      if (claims.role === '管理员') throw new AuthError('FORBIDDEN', '管理员账号不使用用户注销流程');
      await context.auth.requestDeactivation(claims.userId);
      writeJson(response, 200, { code: 'OK', data: { status: '注销中', cooldownDays: 30 }, requestId });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/auth/restore') {
      const body = await readJson(request);
      const context = await getAuthContext();
      const now = Math.floor(Date.now() / 1000);
      const phone = String(body.phone || '');
      const verification = context.otpStore
        ? await context.otpStore.verifyCode(context.protector.hash(phone), String(body.code || ''), now)
        : context.auth.verifyCode(phone, String(body.code || ''), now);
      const user = await context.auth.restoreByPhone(phone, verification);
      writeJson(response, 200, { code: 'OK', data: { user: safeUser(user), restored: true }, requestId });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/admin/login') {
      const body = await readJson(request);
      const context = await getAuthContext();
      if (!context.adminSecurity.hasLogin(String(body.login || '')) && context.users?.findAdminByLogin) {
        const storedAdmin = await context.users.findAdminByLogin(String(body.login || ''));
        if (storedAdmin && process.env.ADMIN_TOTP_SECRET) {
          context.adminSecurity.seedAdmin({
            id: storedAdmin.id,
            login: String(body.login),
            passwordHash: storedAdmin.passwordHash,
            totpSecret: process.env.ADMIN_TOTP_SECRET,
            status: storedAdmin.status,
            adminLevel: storedAdmin.adminLevel
          });
        }
      }
      let result;
      try {
        result = context.adminSecurity.login(
          String(body.login || ''),
          String(body.password || ''),
          String(body.totpCode || ''),
          request.socket.remoteAddress || 'unknown'
        );
      } catch (error) {
        if (error instanceof AuthError && ['UNAUTHORIZED', 'RATE_LIMITED'].includes(error.code)) {
          try {
            await appendAuditEvent(context, {
              operatorId: null,
              operatorRole: '管理员',
              permissionSnapshot: { event: 'ADMIN_LOGIN_FAILURE' },
              action: 'ADMIN_LOGIN_FAILURE',
              targetType: 'admin_account',
              targetId: String(body.login || ''),
              requestId,
              afterVal: { code: error.code },
              reason: '管理员登录失败或被锁定',
              createdAt: new Date().toISOString()
            });
          } catch {
            // Keep the authentication error when audit storage is unavailable.
          }
        }
        throw error;
      }
      writeJson(response, 200, { code: 'OK', data: result, requestId });
      return;
    }

    const grantMatch = url.pathname.match(/^\/admin\/orgs\/([^/]+)\/grants$/);
    if (request.method === 'GET' && grantMatch) {
      const context = await getAuthContext();
      const claims = bearerClaims(request, context);
      if (context.adminSecurity.getAdminLevel(claims.userId) !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以查看副管理员授权');
      writeJson(response, 200, { code: 'OK', data: { items: await context.grants.list(grantMatch[1]) }, requestId });
      return;
    }
    if (request.method === 'POST' && grantMatch) {
      const context = await getAuthContext();
      const claims = bearerClaims(request, context);
      const adminLevel = context.adminSecurity.getAdminLevel(claims.userId);
      if (!adminLevel) throw new AuthError('FORBIDDEN', '管理员身份未登记');
      if (adminLevel !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以授权副管理员');
      const body = await readJson(request);
      const permissions = Array.isArray(body.permissions) ? body.permissions : [];
      if (permissions.some((permission) => !FIXED_DEPUTY_PERMISSIONS.includes(permission))) {
        throw new AuthError('VALIDATION_ERROR', '存在未定义的副管理员权限代码');
      }
      const now = Math.floor(Date.now() / 1000);
      const sensitiveReauth = context.adminSecurity.assertSensitiveReauth(
        claims.userId,
        String(body.totpCode || ''),
        now
      );
      if (sensitiveReauth.reauthenticated) {
        await appendAuditEvent(context, {
          operatorId: claims.userId,
          operatorRole: '管理员',
          permissionSnapshot: { permissions: ['ADMIN_SENSITIVE_REAUTH'] },
          action: 'ADMIN_SENSITIVE_REAUTH',
          targetType: 'admin_account',
          targetId: claims.userId,
          requestId,
          afterVal: { verifiedUntil: sensitiveReauth.verifiedUntil },
          reason: '副管理员授权前 TOTP 重新验证',
          createdAt: new Date().toISOString()
        });
      }
      const grant = {
        id: randomUUID(),
        adminUserId: String(body.adminUserId || ''),
        orgId: grantMatch[1],
        grantedBy: claims.userId,
        permissions,
        dataScope: body.dataScope || { regionCodes: [], requirementIds: [], batchIds: [], allowAllOrgData: false },
        status: '生效中',
        effectiveAt: Number(body.effectiveAt || now),
        ...(body.expireAt ? { expireAt: Number(body.expireAt) } : {})
      };
      if (!grant.adminUserId) throw new AuthError('VALIDATION_ERROR', 'adminUserId 不能为空');
      const auditInput = {
        operatorId: claims.userId,
        operatorRole: '管理员',
        permissionSnapshot: { permissions: ['ADMIN_GRANT_CREATE'] },
        action: 'ADMIN_GRANT_CREATE',
        targetType: 'admin_grant',
        targetId: grant.id,
        requestId,
        afterVal: grant,
        reason: body.reason || null,
        createdAt: new Date().toISOString()
      };
      const prevHash = await context.audit.lastHash();
      const recordHash = calculateRecordHash(auditInput, prevHash);
      const auditEntry = {
        operatorId: claims.userId,
        operatorRole: '管理员',
        permissionSnapshot: JSON.stringify(auditInput.permissionSnapshot),
        action: auditInput.action,
        targetType: auditInput.targetType,
        targetId: grant.id,
        requestId,
        afterVal: JSON.stringify(grant),
        reason: auditInput.reason,
        prevHash,
        recordHash
      };
      if (typeof context.grants.saveWithAudit === 'function') {
        await context.grants.saveWithAudit(grant, auditEntry);
      } else {
        await context.grants.save(grant);
        await context.audit.append(auditEntry);
      }
      writeJson(response, 200, { code: 'OK', data: { grant }, requestId });
      return;
    }

    const permissionMatch = url.pathname.match(/^\/admin\/orgs\/([^/]+)\/permission-check$/);
    if (request.method === 'POST' && permissionMatch) {
      const context = await getAuthContext();
      const claims = bearerClaims(request, context);
      const adminLevel = context.adminSecurity.getAdminLevel(claims.userId);
      if (!adminLevel) throw new AuthError('FORBIDDEN', '管理员身份未登记');
      const body = await readJson(request);
      if (!FIXED_DEPUTY_PERMISSIONS.includes(body.permission)) throw new AuthError('VALIDATION_ERROR', '权限代码无效');
      try {
        await context.grantAuthorizer.assertAllowed(adminLevel, claims.userId, permissionMatch[1], body.permission, body.scope || {});
      } catch (error) {
        if (error instanceof AuthError && error.code === 'FORBIDDEN') {
          try {
            await appendAuditEvent(context, {
              operatorId: claims.userId,
              operatorRole: '管理员',
              permissionSnapshot: { permission: body.permission },
              action: 'ADMIN_PERMISSION_DENIED',
              targetType: 'organization',
              targetId: permissionMatch[1],
              requestId,
              afterVal: { scope: body.scope || {} },
              reason: error.message,
              createdAt: new Date().toISOString()
            });
          } catch {
            // Keep the authorization error when audit storage is unavailable.
          }
        }
        throw error;
      }
      writeJson(response, 200, { code: 'OK', data: { allowed: true }, requestId });
      return;
    }

    const revokeMatch = url.pathname.match(/^\/admin\/orgs\/([^/]+)\/grants\/([^/]+)$/);
    if (request.method === 'GET' && revokeMatch) {
      const context = await getAuthContext();
      const claims = bearerClaims(request, context);
      if (context.adminSecurity.getAdminLevel(claims.userId) !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以查看副管理员授权');
      const grant = await context.grants.getById(revokeMatch[2], revokeMatch[1]);
      if (!grant) throw new AuthError('NOT_FOUND', '副管理员授权不存在');
      writeJson(response, 200, { code: 'OK', data: grant, requestId });
      return;
    }
    if (request.method === 'DELETE' && revokeMatch) {
      const context = await getAuthContext();
      const claims = bearerClaims(request, context);
      const adminLevel = context.adminSecurity.getAdminLevel(claims.userId);
      if (adminLevel !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以撤销副管理员授权');
      const body = await readJson(request);
      const now = Math.floor(Date.now() / 1000);
      const sensitiveReauth = context.adminSecurity.assertSensitiveReauth(
        claims.userId,
        String(body.totpCode || ''),
        now
      );
      if (sensitiveReauth.reauthenticated) {
        await appendAuditEvent(context, {
          operatorId: claims.userId,
          operatorRole: '管理员',
          permissionSnapshot: { permissions: ['ADMIN_SENSITIVE_REAUTH'] },
          action: 'ADMIN_SENSITIVE_REAUTH',
          targetType: 'admin_account',
          targetId: claims.userId,
          requestId,
          afterVal: { verifiedUntil: sensitiveReauth.verifiedUntil },
          reason: '副管理员撤销前 TOTP 重新验证',
          createdAt: new Date().toISOString()
        });
      }
      const auditInput = {
        operatorId: claims.userId,
        operatorRole: '管理员',
        permissionSnapshot: { permissions: ['ADMIN_GRANT_REVOKE'] },
        action: 'ADMIN_GRANT_REVOKE',
        targetType: 'admin_grant',
        targetId: revokeMatch[2],
        requestId,
        afterVal: { status: '已撤销' },
        reason: '主管理员撤销授权',
        createdAt: new Date().toISOString()
      };
      const prevHash = await context.audit.lastHash();
      const recordHash = calculateRecordHash(auditInput, prevHash);
      const auditEntry = {
        operatorId: claims.userId,
        operatorRole: '管理员',
        permissionSnapshot: JSON.stringify(auditInput.permissionSnapshot),
        action: auditInput.action,
        targetType: auditInput.targetType,
        targetId: revokeMatch[2],
        requestId,
        afterVal: JSON.stringify(auditInput.afterVal),
        reason: auditInput.reason,
        prevHash,
        recordHash
      };
      if (typeof context.grants.revokeWithAudit === 'function') {
        await context.grants.revokeWithAudit(revokeMatch[2], revokeMatch[1], auditEntry);
      } else {
        await context.grants.revoke(revokeMatch[2], revokeMatch[1]);
        await context.audit.append(auditEntry);
      }
      writeJson(response, 200, { code: 'OK', data: { revoked: true }, requestId });
      return;
    }

    writeJson(response, 404, {
      code: 'NOT_FOUND',
      message: '接口不存在',
      details: [],
      requestId
    });
  } catch (error) {
    const conflictCodes = new Set(['ADMIN_SEAT_LIMIT_REACHED', 'ORG_NOT_FOUND', 'GRANT_NOT_ACTIVE', 'AUDIT_CHAIN_CONFLICT', 'USER_HAS_ACTIVE_REQUIREMENTS', 'USER_HAS_ACTIVE_ASSIGNMENTS', 'USER_HAS_ACTIVE_TRIAL', 'USER_HAS_ACTIVE_DEPOSIT', 'ACCOUNT_STATE_CONFLICT', 'ACCOUNT_RECOVERY_NOT_ALLOWED']);
    const rawCode = error instanceof Error ? error.message : '';
    const authError = error instanceof AuthError ? error : conflictCodes.has(rawCode) ? new AuthError('CONFLICT', rawCode) : new AuthError('INTERNAL_ERROR', '服务暂时不可用');
    const statusCode = conflictCodes.has(rawCode) || authError.code === 'CONFLICT' ? 409 : authError.code === 'RATE_LIMITED' ? 429 : authError.code === 'UNAUTHORIZED' ? 401 : authError.code === 'FORBIDDEN' || authError.code === 'MFA_REQUIRED' ? 403 : authError.code === 'INTERNAL_ERROR' || authError.code === 'CONFIGURATION_ERROR' ? 500 : 400;
    writeJson(response, statusCode, {
      code: authError.code,
      message: authError.message,
      details: [],
      requestId
    });
  }
}

export function createApiServer() {
  return createServer((request, response) => {
    void handleRequest(request, response);
  });
}
