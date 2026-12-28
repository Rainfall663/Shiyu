import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { createClient, type RedisClientType } from 'redis';
import { AdminSecurityService, AuthService, GrantAuthorizer, MockSmsProvider, PermissionService, PhoneProtector, RedisOtpStore, RedisSessionService, SessionService, TokenService } from '@shiyu/auth';
import { calculateRecordHash } from '@shiyu/audit';
import { createSqlServerPool, SqlServerAdminGrantRepository, SqlServerAuditLogRepository, SqlServerChildConsentRepository, SqlServerOperationRulesRepository, SqlServerRequirementRepository, SqlServerTeacherCertificationRepository, SqlServerTeacherProfileRepository, SqlServerUserRepository } from '@shiyu/db';
import { MockAsrProvider, MockLlmProvider, type AsrProvider } from '@shiyu/providers';

class MemoryGrantRepository {
  private readonly grants = new Map<string, any>();
  async find(adminUserId: string, orgId: string) { return this.grants.get(`${adminUserId}:${orgId}`); }
  async save(grant: any) { this.grants.set(`${grant.adminUserId}:${grant.orgId}`, grant); }
  async revoke(grantId: string, orgId: string) { for (const grant of this.grants.values()) if (grant.id === grantId && grant.orgId === orgId) grant.status = '已撤销'; }
}

class MemoryAuditRepository {
  private readonly entries: any[] = [];
  async lastHash() { return this.entries.at(-1)?.recordHash ?? null; }
  async append(entry: any) { this.entries.push(entry); }
}

class MemoryChildConsentRepository {
  private readonly children: any[] = [];
  private readonly consents: any[] = [];
  async createChild(parentId: string, displayNameEnc: string, ageScope: string) { const child = { id: randomUUID(), parentId, displayNameEnc, ageScope, status: '有效', createdAt: Math.floor(Date.now() / 1000) }; this.children.push(child); return child; }
  async listChildren(parentId: string) { return this.children.filter((child) => child.parentId === parentId); }
  async createConsent(childProfileId: string, guardianUserId: string, textVersion: string, consentScope: Record<string, unknown>) { const child = this.children.find((item) => item.id === childProfileId && item.parentId === guardianUserId && item.status === '有效'); if (!child) throw new Error('CHILD_NOT_FOUND'); const consent = { id: randomUUID(), childProfileId, guardianUserId, textVersion, consentScope, status: '有效', confirmedAt: Math.floor(Date.now() / 1000) }; this.consents.push(consent); return consent; }
  async listConsents(childProfileId: string, guardianUserId: string) { return this.consents.filter((consent) => consent.childProfileId === childProfileId && consent.guardianUserId === guardianUserId); }
  async withdrawConsent(childProfileId: string, consentId: string, guardianUserId: string, reason: string) { const consent = this.consents.find((item) => item.id === consentId && item.childProfileId === childProfileId && item.guardianUserId === guardianUserId && item.status === '有效'); if (!consent) throw new Error('CONSENT_NOT_FOUND'); consent.status = '已撤回'; consent.withdrawnAt = Math.floor(Date.now() / 1000); consent.withdrawReason = reason; return consent; }
}

class MemoryRequirementRepository {
  private readonly drafts: any[] = [];
  constructor(private readonly children: MemoryChildConsentRepository) {}
  async createDraft(parentId: string, childProfileId: string, guardianConsentId: string, learnerAgeScope: string) { const id = randomUUID(); const draft = { id, parentId, childProfileId, guardianConsentId, guardianConsentVersion: 'guardian-consent-v1', learnerAgeScope, sourceType: '家长直发', status: '草稿', createdAt: Math.floor(Date.now() / 1000), updatedAt: Math.floor(Date.now() / 1000) }; this.drafts.push(draft); return draft; }
  async listDrafts(parentId: string) { return this.drafts.filter((draft) => draft.parentId === parentId && draft.status === '草稿'); }
  async listByParent(parentId: string) { return this.drafts.filter((draft) => draft.parentId === parentId); }
  async listHall(filters: Record<string, string | undefined> = {}) {
    const required = ['subjectCode', 'grade', 'regionCode', 'serviceMode', 'listType', 'hourlyRate', 'sessionHours', 'weeklyFreq', 'totalSessions'];
    return this.drafts
      .filter((draft) => draft.status === '已发布'
        && required.every((key) => draft[key] !== undefined && draft[key] !== null && draft[key] !== '')
        && (!filters.subjectCode || draft.subjectCode === filters.subjectCode)
        && (!filters.regionCode || draft.regionCode === filters.regionCode)
        && (!filters.grade || draft.grade === filters.grade)
        && (!filters.serviceMode || draft.serviceMode === filters.serviceMode)
        && (!filters.listType || draft.listType === filters.listType))
      .sort((left, right) => right.updatedAt - left.updatedAt || String(left.id).localeCompare(String(right.id)))
      .map((draft) => ({
        id: draft.id,
        status: draft.status,
        subjectCode: draft.subjectCode,
        grade: draft.grade,
        regionCode: draft.regionCode,
        serviceMode: draft.serviceMode,
        listType: draft.listType,
        hourlyRate: draft.hourlyRate,
        sessionHours: draft.sessionHours,
        weeklyFreq: draft.weeklyFreq,
        totalSessions: draft.totalSessions,
        createdAt: draft.createdAt,
        updatedAt: draft.updatedAt
      }));
  }
  async updateDraft(parentId: string, requirementId: string, fields: Record<string, unknown>) { const draft = this.drafts.find((item) => item.id === requirementId && item.parentId === parentId && item.status === '草稿'); if (!draft) throw new Error('DRAFT_NOT_FOUND'); if (Object.keys(fields).length === 0) throw new Error('NO_DRAFT_FIELDS'); Object.assign(draft, fields, { updatedAt: Math.floor(Date.now() / 1000) }); return draft; }
  async getRequirement(requirementId: string) { return this.drafts.find((draft) => draft.id === requirementId); }
  async publishDraft(parentId: string, requirementId: string) { const draft = this.drafts.find((item) => item.id === requirementId && item.parentId === parentId && item.status === '草稿'); if (!draft) throw new Error('DRAFT_NOT_FOUND'); draft.status = '已发布'; draft.updatedAt = Math.floor(Date.now() / 1000); return draft; }
  async closeRequirement(parentId: string, requirementId: string) { const draft = this.drafts.find((item) => item.id === requirementId && item.parentId === parentId); if (!draft) throw new Error('REQUIREMENT_NOT_FOUND'); if (!['草稿', '已发布'].includes(draft.status)) throw new Error('REQUIREMENT_NOT_CLOSABLE'); Object.assign(draft, { status: '已关闭', childProfileId: null, guardianConsentId: null, detail: null, subjectCode: null, grade: null, regionCode: null, serviceMode: null, listType: null, hourlyRate: null, sessionHours: null, weeklyFreq: null, totalSessions: null, updatedAt: Math.floor(Date.now() / 1000) }); return draft; }
  async closeByChild(childProfileId: string) { let count = 0; for (const draft of this.drafts) if (draft.childProfileId === childProfileId && ['草稿', '已发布'].includes(draft.status)) { await this.closeRequirement(draft.parentId, draft.id); count += 1; } return count; }
}

class MemoryOperationRulesRepository {
  private readonly rules = new Map<string, any>();
  async list() { return [...this.rules.values()]; }
  async set(regionCode: string, subjectCode: string, enabled: boolean, updatedBy: string) { const rule = { regionCode, subjectCode, enabled, updatedBy, updatedAt: Math.floor(Date.now() / 1000) }; this.rules.set(`${regionCode}:${subjectCode}`, rule); return rule; }
  async assertEnabled(regionCode: string, subjectCode: string) { const rule = this.rules.get(`${regionCode}:${subjectCode}`); if (rule && !rule.enabled) throw new Error('REGION_SUBJECT_DISABLED'); return true; }
}

class MemoryTeacherCertificationRepository {
  private readonly certifications = new Map<string, any>();
  async submit(userId: string, input: any) { const existing = this.certifications.get(userId); if (existing?.status === '待审') throw new Error('CERTIFICATION_PENDING'); const certification = { id: randomUUID(), userId, ...input, status: '待审', createdAt: Math.floor(Date.now() / 1000) }; this.certifications.set(userId, certification); return certification; }
  async get(userId: string) { return this.certifications.get(userId); }
  async list(status?: string) { return [...this.certifications.values()].filter((item) => !status || item.status === status); }
  async review(certificationId: string, reviewerId: string, decision: '通过' | '拒绝', reason: string) { const item = [...this.certifications.values()].find((value) => value.id === certificationId); if (!item) throw new Error('CERTIFICATION_NOT_FOUND'); if (item.status !== '待审') throw new Error('CERTIFICATION_NOT_PENDING'); item.status = decision; item.reviewerId = reviewerId; item.rejectReason = decision === '拒绝' ? reason : undefined; item.reviewedAt = Math.floor(Date.now() / 1000); return item; }
}

class MemoryTeacherProfileRepository {
  private readonly profiles = new Map<string, any>();
  async get(userId: string) { return this.profiles.get(userId) ?? null; }
  async save(userId: string, fields: Record<string, unknown>) { const profile = { userId, videoKey: null, videoStatus: '无', videoAsrSkipped: false, ...(this.profiles.get(userId) || {}), ...fields, updatedAt: Math.floor(Date.now() / 1000) }; this.profiles.set(userId, profile); return profile; }
}

export interface ApiContext {
  auth: AuthService;
  protector: PhoneProtector;
  tokens: TokenService;
  sessions: SessionService | RedisSessionService;
  otpStore: RedisOtpStore | null;
  adminSecurity: AdminSecurityService;
  permissions: PermissionService;
  grantAuthorizer: GrantAuthorizer;
  grants: any;
  audit: { lastHash(): Promise<string | null>; append(entry: any): Promise<void> };
  users?: any;
  childConsentRepository: any;
  requirementRepository: any;
  operationRules: any;
  teacherCertificationRepository: any;
  teacherProfileRepository: any;
  asr: AsrProvider;
  llm: MockLlmProvider;
  pool?: { close(): Promise<void> };
}

@Injectable()
export class ApiContextService implements OnModuleInit, OnModuleDestroy {
  private context!: ApiContext;
  private redis?: RedisClientType;

  async onModuleInit(): Promise<void> {
    const encryptionKey = process.env.AUTH_PHONE_ENCRYPTION_KEY_HEX || '00'.repeat(32);
    const indexKey = process.env.AUTH_PHONE_INDEX_KEY_HEX || '01'.repeat(32);
    const jwtSecret = process.env.AUTH_JWT_SECRET || 'local-nest-api-secret-012345678901234567890123';
    const sms = new MockSmsProvider();
    const protector = new PhoneProtector(Buffer.from(encryptionKey, 'hex'), Buffer.from(indexKey, 'hex'));
    const tokens = new TokenService(jwtSecret);
    let users: any;
    let grants: any = new MemoryGrantRepository();
    let audit: any = new MemoryAuditRepository();
    let childConsentRepository: any = new MemoryChildConsentRepository();
    let requirementRepository: any = new MemoryRequirementRepository(childConsentRepository);
    let operationRules: any = new MemoryOperationRulesRepository();
    let teacherCertificationRepository: any = new MemoryTeacherCertificationRepository();
    let teacherProfileRepository: any = new MemoryTeacherProfileRepository();
    let pool: any;
    if ((process.env.USER_STORE || 'memory') === 'sqlserver') {
      const password = process.env.MSSQL_SA_PASSWORD || process.env.DB_PASSWORD;
      if (!password) throw new Error('SQL Server password is required when USER_STORE=sqlserver');
      const createdPool = await import('@shiyu/db').then(({ createSqlServerPool: createPool }) => createPool({
        server: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 1433),
        database: process.env.DB_NAME || 'shiyu',
        user: process.env.DB_USER || 'sa',
        password
      }));
      pool = createdPool;
      users = new SqlServerUserRepository(pool);
      grants = new SqlServerAdminGrantRepository(pool);
      audit = new SqlServerAuditLogRepository(pool);
      childConsentRepository = new SqlServerChildConsentRepository(pool);
      requirementRepository = new SqlServerRequirementRepository(pool);
      operationRules = new SqlServerOperationRulesRepository(pool);
      teacherCertificationRepository = new SqlServerTeacherCertificationRepository(pool);
      teacherProfileRepository = new SqlServerTeacherProfileRepository(pool);
    }
    const auth = new AuthService(protector, sms, tokens, users);
    const adminSecurity = new AdminSecurityService(tokens);
    const seededAdmins: Array<{ id: string; login: string; adminLevel: '主管理员' | '副管理员' }> = [];
    if (process.env.ADMIN_LOGIN && process.env.ADMIN_PASSWORD && process.env.ADMIN_TOTP_SECRET) {
      const id = process.env.ADMIN_USER_ID || randomUUID();
      adminSecurity.seedAdmin({ id, login: process.env.ADMIN_LOGIN, passwordHash: adminSecurity.createPasswordHash(process.env.ADMIN_PASSWORD), totpSecret: process.env.ADMIN_TOTP_SECRET, status: '正常', adminLevel: '主管理员' });
      seededAdmins.push({ id, login: process.env.ADMIN_LOGIN, adminLevel: '主管理员' });
    }
    if (process.env.ADMIN_DEPUTY_LOGIN && process.env.ADMIN_DEPUTY_PASSWORD && process.env.ADMIN_TOTP_SECRET) {
      const id = process.env.ADMIN_DEPUTY_USER_ID || randomUUID();
      adminSecurity.seedAdmin({ id, login: process.env.ADMIN_DEPUTY_LOGIN, passwordHash: adminSecurity.createPasswordHash(process.env.ADMIN_DEPUTY_PASSWORD), totpSecret: process.env.ADMIN_TOTP_SECRET, status: '正常', adminLevel: '副管理员' });
      seededAdmins.push({ id, login: process.env.ADMIN_DEPUTY_LOGIN, adminLevel: '副管理员' });
    }
    if ((process.env.USER_STORE || 'memory') === 'sqlserver') {
      for (const admin of seededAdmins) {
        if (await users.findById(admin.id)) continue;
        const phoneHash = createHash('sha256').update(`admin:${admin.login}:${admin.id}`, 'utf8').digest('hex');
        if (await users.findByPhoneHash(phoneHash)) continue;
        await users.save({ id: admin.id, phoneEnc: `v1:admin:${admin.login}`, phoneHash, role: '管理员', status: '正常', adminLevel: admin.adminLevel, name: admin.login, createdAt: Math.floor(Date.now() / 1000) });
      }
    }
    const context: ApiContext = { auth, protector, tokens, sessions: new SessionService(tokens), otpStore: null, adminSecurity, permissions: new PermissionService(), grantAuthorizer: new GrantAuthorizer(grants), grants, audit, users, childConsentRepository, requirementRepository, operationRules, teacherCertificationRepository, teacherProfileRepository, asr: new MockAsrProvider(), llm: new MockLlmProvider(), pool };
    if ((process.env.AUTH_STATE_STORE || 'memory') === 'redis' && process.env.REDIS_URL) {
      this.redis = createClient({ url: process.env.REDIS_URL });
      await this.redis.connect();
      context.otpStore = new RedisOtpStore(this.redis as any, sms);
      context.sessions = new RedisSessionService(this.redis as any, tokens);
    }
    this.context = context;
  }

  get(): ApiContext { return this.context; }

  async onModuleDestroy(): Promise<void> {
    if (this.redis?.isOpen) await this.redis.quit();
    if (this.context?.pool) await this.context.pool.close();
  }
}

export async function appendAudit(context: ApiContext, input: any): Promise<void> {
  const prevHash = await context.audit.lastHash();
  const recordHash = calculateRecordHash(input, prevHash);
  await context.audit.append({ operatorId: input.operatorId ?? null, operatorRole: input.operatorRole ?? null, permissionSnapshot: JSON.stringify(input.permissionSnapshot), action: input.action, targetType: input.targetType, targetId: input.targetId ?? null, requestId: input.requestId ?? null, afterVal: input.afterVal ? JSON.stringify(input.afterVal) : null, reason: input.reason ?? null, prevHash, recordHash });
}
