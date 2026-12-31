import sql from 'mssql';
import { createHash, randomUUID } from 'node:crypto';
import type { AdminGrantRepository, AuthUser, PermissionGrant, UserRepository } from '@shiyu/auth';

export interface ChildProfileRecord {
  id: string;
  parentId: string;
  displayNameEnc: string;
  ageScope: '成年人' | '未成年人' | '未确认';
  status: '有效' | '已停用';
  createdAt: number;
}

export interface GuardianConsentRecord {
  id: string;
  childProfileId: string;
  guardianUserId: string;
  textVersion: string;
  consentScope: Record<string, unknown>;
  status: '有效' | '已撤回' | '已失效';
  confirmedAt: number;
  withdrawnAt?: number;
  withdrawReason?: string;
}

export interface ChannelProfileRecord {
  id: string;
  providerCode: string;
  accountRef: string | null;
  environment: 'demo' | 'test' | 'prod';
  capabilities: Record<string, boolean>;
  webhookSecretRef: string | null;
  status: '待接入' | '启用' | '停用' | '已失效';
  effectiveAt: number | null;
  expireAt: number | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: number;
}

export interface DepositAccountRecord {
  id: string;
  requirementId: string;
  parentId: string;
  quotaBaseFen: bigint;
  frozenAmountFen: bigint;
  state: '待冻结' | '已冻结' | '退回中' | '已退回' | '赔付中' | '已赔付';
  updatedAt: number;
}

export interface EscrowRecord {
  assignmentId: string;
  requirementId: string;
  parentId: string;
  teacherId: string;
  escrowState: '未托管' | '托管中' | '已落袋' | '已退款' | '已罚没';
  assignmentStatus: string;
  infoFeeAmountFen: bigint | null;
  idempotencyKey: string | null;
  channelTxnId: string | null;
  parentPhone: string | null;
  teacherPhone: string | null;
  regionCode: string | null;
  addressDetail: string | null;
}

export interface TrialSessionRecord { id: string; assignmentId: string; scheduledAt: number; hourlyRateAnchorFen: bigint; rescheduleCount: number; state: string; retryServiceFeeFen: bigint; createdAt: number; }
export interface TrialSessionEventRecord { id: string; sessionId: string; eventType: string; actorId: string | null; actorRole: string; fromState: string | null; toState: string | null; payload: Record<string, unknown> | null; createdAt: number; }
export interface LessonPaymentRecord { id: string; sessionId: string; parentId: string; teacherId: string; hourlyRateFen: bigint; amountFen: bigint; channelTxnId: string | null; state: string; paidAt: number | null; graceDeadline: number | null; reminderSentAt: number | null; }
export interface ArrearsReviewRecord { sessionId: string; state: string; payState: string; declaredTutor: string | null; arrearsClaimDeadline: number | null; arrearsReviewDeadline: number | null; reviewDecision: string | null; reviewedAt: number | null; }
export interface W1SettlementRecord { sessionId: string; action: 'W1赔付' | '迟到退款'; amountFen: bigint; idempotencyKey: string; state: string; createdAt: number; }
export interface DeclarationRecord { sessionId: string; state: string; declaredParent: string | null; declaredTutor: string | null; counterState: string | null; counterDeadline: number | null; }
export interface R1DisputeRecord { id: string; sessionId: string; state: string; rulingSummary: string | null; evidenceRefs: string[]; ruleBasis: string | null; ruledAt: number | null; }
export interface ReconciliationRecord { sessionId: string; depositAccountId: string | null; requiredAmountFen: bigint; frozenAmountFen: bigint; refundedAmountFen: bigint; settlementCount: number; balanced: boolean; sourceTransactions: Record<string, unknown>[]; }

export interface RequirementDraftRecord {
  id: string;
  parentId: string;
  childProfileId: string | null;
  guardianConsentId: string | null;
  guardianConsentVersion: string;
  learnerAgeScope: string;
  sourceType: string;
  status: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  detail?: string | null;
  subjectCode?: string | null;
  grade?: string | null;
  regionCode?: string | null;
  serviceMode?: string | null;
  listType?: string | null;
  hourlyRate?: number | null;
  sessionHours?: number | null;
  weeklyFreq?: number | null;
  freqMin?: number | null;
  freqMax?: number | null;
  totalSessions?: number | null;
  timeReq?: unknown;
}

export interface RequirementHallFilters {
  subjectCode?: string;
  regionCode?: string;
  grade?: string;
  serviceMode?: string;
  listType?: string;
}

export interface RequirementHallRecord {
  id: string;
  status: string;
  subjectCode: string;
  grade: string;
  regionCode: string;
  serviceMode: string;
  listType: string;
  hourlyRate: number | null;
  sessionHours: number;
  weeklyFreq: number;
  totalSessions: number;
  createdAt: number;
  updatedAt: number;
}

export type ApplicationStatus = '待审' | '通过' | '拒绝' | '已撤回' | '已退出' | '已匹配他人' | '被指派';

export interface ApplicationRecord {
  id: string;
  requirementId: string;
  teacherId: string;
  status: ApplicationStatus;
  quotedRate: number | null;
  message: string | null;
  reviewedBy: string | null;
  reviewedAt: number | null;
  rejectReason: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export interface CreateApplicationRecordInput {
  teacherId: string;
  requirementId: string;
  quotedRate: number | null;
  message: string | null;
}

export type ApplicationReviewDecision = '通过' | '拒绝';

const APPLICATION_SELECT_COLUMNS = 'id, requirement_id, teacher_id, status, quoted_rate, message, reviewed_by, reviewed_at, reject_reason, created_at, updated_at, version';

function shanghaiDayBounds(nowMs: number): [number, number] {
  const offsetMs = 8 * 60 * 60 * 1000;
  const shifted = new Date(nowMs + offsetMs);
  const start = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - offsetMs;
  return [start, start + 24 * 60 * 60 * 1000];
}

export interface SqlServerConnectionOptions {
  server: string;
  port: number;
  database: string;
  user: string;
  password: string;
  encrypt?: boolean;
  trustServerCertificate?: boolean;
}

export async function createSqlServerPool(options: SqlServerConnectionOptions): Promise<sql.ConnectionPool> {
  const pool = new sql.ConnectionPool({
    server: options.server,
    port: options.port,
    database: options.database,
    user: options.user,
    password: options.password,
    options: {
      encrypt: options.encrypt ?? false,
      trustServerCertificate: options.trustServerCertificate ?? true
    },
    pool: { min: 0, max: 10, idleTimeoutMillis: 30000 }
  });
  await pool.connect();
  return pool;
}

export class SqlServerUserRepository implements UserRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async findByPhoneHash(phoneHash: string): Promise<AuthUser | undefined> {
    const result = await this.pool.request()
      .input('phoneHash', sql.Char(64), phoneHash)
      .query(`
        SELECT TOP 1 id, phone_enc, phone_hash, role, status, admin_level, created_at
        FROM dbo.[user]
        WHERE phone_hash = @phoneHash AND deleted_at IS NULL
      `);
    const row = result.recordset[0];
    if (!row) return undefined;
    return {
      id: String(row.id),
      phoneEnc: String(row.phone_enc),
      phoneHash: String(row.phone_hash),
      role: row.role,
      status: row.status,
      ...(row.admin_level ? { adminLevel: row.admin_level } : {}),
      createdAt: Math.floor(new Date(row.created_at).getTime() / 1000),
      ...(row.deactivated_at ? { deactivatedAt: Math.floor(new Date(row.deactivated_at).getTime() / 1000) } : {})
    };
  }

  async findById(userId: string): Promise<AuthUser | undefined> {
    const result = await this.pool.request()
      .input('userId', sql.UniqueIdentifier, userId)
      .query(`
        SELECT TOP 1 id, phone_enc, phone_hash, role, status, admin_level, created_at, deactivated_at
        FROM dbo.[user]
        WHERE id = @userId AND deleted_at IS NULL
      `);
    const row = result.recordset[0];
    if (!row) return undefined;
    return {
      id: String(row.id),
      phoneEnc: String(row.phone_enc),
      phoneHash: String(row.phone_hash),
      role: row.role,
      status: row.status,
      ...(row.admin_level ? { adminLevel: row.admin_level } : {}),
      createdAt: Math.floor(new Date(row.created_at).getTime() / 1000),
      ...(row.deactivated_at ? { deactivatedAt: Math.floor(new Date(row.deactivated_at).getTime() / 1000) } : {})
    };
  }

  async findAdminByLogin(login: string): Promise<{ id: string; passwordHash: string; status: '正常' | '封禁'; adminLevel: '主管理员' | '副管理员' } | undefined> {
    const result = await this.pool.request()
      .input('login', sql.NVarChar(64), login)
      .query(`
        SELECT TOP 1 id, password_hash, status, admin_level
        FROM dbo.[user]
        WHERE name = @login AND role = N'管理员' AND deleted_at IS NULL
      `);
    const row = result.recordset[0];
    if (!row || !row.password_hash || !row.admin_level) return undefined;
    return {
      id: String(row.id),
      passwordHash: String(row.password_hash),
      status: row.status,
      adminLevel: row.admin_level
    };
  }

  async requestDeactivation(userId: string): Promise<void> {
    const transaction = new sql.Transaction(this.pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const activeRequirement = await new sql.Request(transaction)
        .input('userId', sql.UniqueIdentifier, userId)
        .query("SELECT TOP 1 1 AS found FROM dbo.requirement WHERE parent_id = @userId AND status IN (N'草稿', N'已发布', N'已锁定')");
      if (activeRequirement.recordset[0]) throw new Error('USER_HAS_ACTIVE_REQUIREMENTS');
      const activeAssignment = await new sql.Request(transaction)
        .input('userId', sql.UniqueIdentifier, userId)
        .query("SELECT TOP 1 1 AS found FROM dbo.assignment a JOIN dbo.requirement r ON r.id = a.requirement_id WHERE r.parent_id = @userId AND a.status NOT IN (N'已终止', N'已完成')");
      if (activeAssignment.recordset[0]) throw new Error('USER_HAS_ACTIVE_ASSIGNMENTS');
      const activeTrial = await new sql.Request(transaction)
        .input('userId', sql.UniqueIdentifier, userId)
        .query("SELECT TOP 1 1 AS found FROM dbo.trial_session t JOIN dbo.assignment a ON a.id = t.assignment_id JOIN dbo.requirement r ON r.id = a.requirement_id WHERE r.parent_id = @userId AND t.state NOT LIKE N'已结束%' AND t.state <> N'已取消'");
      if (activeTrial.recordset[0]) throw new Error('USER_HAS_ACTIVE_TRIAL');
      const activeDeposit = await new sql.Request(transaction)
        .input('userId', sql.UniqueIdentifier, userId)
        .query("SELECT TOP 1 1 AS found FROM dbo.deposit_account WHERE parent_id = @userId AND state IN (N'已冻结', N'退回中', N'赔付中')");
      if (activeDeposit.recordset[0]) throw new Error('USER_HAS_ACTIVE_DEPOSIT');
      const result = await new sql.Request(transaction)
        .input('userId', sql.UniqueIdentifier, userId)
        .query("UPDATE dbo.[user] SET status = N'注销中', deactivated_at = DATEADD(day, 30, SYSUTCDATETIME()), updated_at = SYSUTCDATETIME() WHERE id = @userId AND status = N'正常'");
      if (result.rowsAffected[0] !== 1) throw new Error('ACCOUNT_STATE_CONFLICT');
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async restore(userId: string): Promise<void> {
    const result = await this.pool.request()
      .input('userId', sql.UniqueIdentifier, userId)
      .query("UPDATE dbo.[user] SET status = N'正常', deactivated_at = NULL, updated_at = SYSUTCDATETIME() WHERE id = @userId AND status = N'注销中' AND deactivated_at > SYSUTCDATETIME()");
    if (result.rowsAffected[0] !== 1) throw new Error('ACCOUNT_RECOVERY_NOT_ALLOWED');
  }

  async anonymizeExpiredAccounts(now: number): Promise<number> {
    const result = await this.pool.request()
      .input('now', sql.DateTime2, new Date(now * 1000))
      .query(`
        UPDATE dbo.[user]
        SET phone_enc = N'v1:anonymized',
            phone_hash = CONVERT(char(64), HASHBYTES('SHA2_256', CONCAT('anonymized:', CONVERT(varchar(36), id))), 2),
            name = N'已注销用户',
            deactivated_at = NULL,
            updated_at = SYSUTCDATETIME()
        WHERE status = N'注销中' AND deactivated_at IS NOT NULL AND deactivated_at <= @now
      `);
    return result.rowsAffected[0] ?? 0;
  }

  async save(user: AuthUser): Promise<void> {
    await this.pool.request()
      .input('id', sql.UniqueIdentifier, user.id)
      .input('phoneEnc', sql.NVarChar(256), user.phoneEnc)
      .input('phoneHash', sql.Char(64), user.phoneHash)
      .input('role', sql.NVarChar(16), user.role)
      .input('status', sql.NVarChar(16), user.status)
      .input('name', sql.NVarChar(64), user.name ?? `用户${user.phoneHash.slice(0, 4)}`)
      .input('adminLevel', sql.NVarChar(16), user.adminLevel ?? null)
      .input('createdAt', sql.DateTime2, new Date(user.createdAt * 1000))
      .query(`
        IF EXISTS (SELECT 1 FROM dbo.[user] WHERE phone_hash = @phoneHash)
        BEGIN
          UPDATE dbo.[user]
          SET status = @status, updated_at = SYSUTCDATETIME()
          WHERE phone_hash = @phoneHash
        END
        ELSE
        BEGIN
          INSERT INTO dbo.[user] (id, phone_enc, phone_hash, role, name, status, admin_level, created_at, updated_at)
          VALUES (@id, @phoneEnc, @phoneHash, @role, @name, @status, @adminLevel, @createdAt, SYSUTCDATETIME())
        END
      `);
  }
}

export class SqlServerChildConsentRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async createChild(parentId: string, displayNameEnc: string, ageScope: ChildProfileRecord['ageScope']): Promise<ChildProfileRecord> {
    const id = randomUUID();
    const result = await this.pool.request()
      .input('id', sql.UniqueIdentifier, id)
      .input('parentId', sql.UniqueIdentifier, parentId)
      .input('displayNameEnc', sql.NVarChar(512), displayNameEnc)
      .input('ageScope', sql.NVarChar(16), ageScope)
      .query(`INSERT INTO dbo.child_profile (id, parent_id, display_name_enc, age_scope) OUTPUT INSERTED.id, INSERTED.parent_id, INSERTED.display_name_enc, INSERTED.age_scope, INSERTED.status, INSERTED.created_at VALUES (@id, @parentId, @displayNameEnc, @ageScope)`);
    return this.mapChild(result.recordset[0]);
  }

  async listChildren(parentId: string): Promise<ChildProfileRecord[]> {
    const result = await this.pool.request().input('parentId', sql.UniqueIdentifier, parentId).query('SELECT id, parent_id, display_name_enc, age_scope, status, created_at FROM dbo.child_profile WHERE parent_id = @parentId ORDER BY created_at DESC');
    return result.recordset.map((row) => this.mapChild(row));
  }

  async createConsent(childProfileId: string, guardianUserId: string, textVersion: string, consentScope: Record<string, unknown>): Promise<GuardianConsentRecord> {
    const child = await this.pool.request().input('childId', sql.UniqueIdentifier, childProfileId).input('parentId', sql.UniqueIdentifier, guardianUserId).query('SELECT TOP 1 id FROM dbo.child_profile WHERE id = @childId AND parent_id = @parentId');
    if (!child.recordset[0]) throw new Error('CHILD_NOT_FOUND');
    const id = randomUUID();
    const result = await this.pool.request()
      .input('id', sql.UniqueIdentifier, id)
      .input('childProfileId', sql.UniqueIdentifier, childProfileId)
      .input('guardianUserId', sql.UniqueIdentifier, guardianUserId)
      .input('textVersion', sql.NVarChar(32), textVersion)
      .input('consentScope', sql.NVarChar(sql.MAX), JSON.stringify(consentScope))
      .input('confirmedAt', sql.DateTime2, new Date())
      .query(`INSERT INTO dbo.guardian_consent (id, child_profile_id, guardian_user_id, text_version, consent_scope, confirmed_at) OUTPUT INSERTED.id, INSERTED.child_profile_id, INSERTED.guardian_user_id, INSERTED.text_version, INSERTED.consent_scope, INSERTED.status, INSERTED.confirmed_at VALUES (@id, @childProfileId, @guardianUserId, @textVersion, @consentScope, @confirmedAt)`);
    return this.mapConsent(result.recordset[0]);
  }

  async listConsents(childProfileId: string, guardianUserId: string): Promise<GuardianConsentRecord[]> {
    const result = await this.pool.request().input('childId', sql.UniqueIdentifier, childProfileId).input('guardianId', sql.UniqueIdentifier, guardianUserId).query('SELECT c.id, c.child_profile_id, c.guardian_user_id, c.text_version, c.consent_scope, c.status, c.confirmed_at, c.withdrawn_at, c.withdraw_reason FROM dbo.guardian_consent c JOIN dbo.child_profile p ON p.id = c.child_profile_id WHERE c.child_profile_id = @childId AND c.guardian_user_id = @guardianId ORDER BY c.confirmed_at DESC');
    return result.recordset.map((row) => this.mapConsent(row));
  }

  async withdrawConsent(childProfileId: string, consentId: string, guardianUserId: string, reason: string): Promise<GuardianConsentRecord> {
    const result = await this.pool.request()
      .input('childId', sql.UniqueIdentifier, childProfileId)
      .input('consentId', sql.UniqueIdentifier, consentId)
      .input('guardianId', sql.UniqueIdentifier, guardianUserId)
      .input('reason', sql.NVarChar(256), reason)
      .query(`UPDATE dbo.guardian_consent SET status = N'已撤回', withdrawn_at = SYSUTCDATETIME(), withdraw_reason = @reason WHERE id = @consentId AND child_profile_id = @childId AND guardian_user_id = @guardianId AND status = N'有效' OUTPUT INSERTED.id, INSERTED.child_profile_id, INSERTED.guardian_user_id, INSERTED.text_version, INSERTED.consent_scope, INSERTED.status, INSERTED.confirmed_at, INSERTED.withdrawn_at, INSERTED.withdraw_reason`);
    if (!result.recordset[0]) throw new Error('CONSENT_NOT_FOUND');
    return this.mapConsent(result.recordset[0]);
  }

  private mapChild(row: any): ChildProfileRecord { return { id: String(row.id), parentId: String(row.parent_id), displayNameEnc: String(row.display_name_enc), ageScope: row.age_scope, status: row.status, createdAt: Math.floor(new Date(row.created_at).getTime() / 1000) }; }
  private mapConsent(row: any): GuardianConsentRecord { return { id: String(row.id), childProfileId: String(row.child_profile_id), guardianUserId: String(row.guardian_user_id), textVersion: String(row.text_version), consentScope: JSON.parse(String(row.consent_scope)), status: row.status, confirmedAt: Math.floor(new Date(row.confirmed_at).getTime() / 1000), ...(row.withdrawn_at ? { withdrawnAt: Math.floor(new Date(row.withdrawn_at).getTime() / 1000) } : {}), ...(row.withdraw_reason ? { withdrawReason: String(row.withdraw_reason) } : {}) }; }
}

export class SqlServerRequirementRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async createDraft(parentId: string, childProfileId: string, guardianConsentId: string, learnerAgeScope: string): Promise<RequirementDraftRecord> {
    const ownership = await this.pool.request()
      .input('parentId', sql.UniqueIdentifier, parentId)
      .input('childId', sql.UniqueIdentifier, childProfileId)
      .input('consentId', sql.UniqueIdentifier, guardianConsentId)
      .query(`SELECT TOP 1 c.text_version FROM dbo.child_profile p JOIN dbo.guardian_consent c ON c.child_profile_id = p.id WHERE p.id = @childId AND p.parent_id = @parentId AND c.id = @consentId AND c.guardian_user_id = @parentId`);
    if (!ownership.recordset[0]) throw new Error('CHILD_CONSENT_NOT_FOUND');
    const id = randomUUID();
    const result = await this.pool.request()
      .input('id', sql.UniqueIdentifier, id)
      .input('parentId', sql.UniqueIdentifier, parentId)
      .input('childId', sql.UniqueIdentifier, childProfileId)
      .input('consentId', sql.UniqueIdentifier, guardianConsentId)
      .input('consentVersion', sql.NVarChar(32), String(ownership.recordset[0].text_version))
      .input('ageScope', sql.NVarChar(16), learnerAgeScope)
      .query(`INSERT INTO dbo.requirement (id, parent_id, child_profile_id, guardian_consent_id, guardian_consent_at, guardian_consent_version, guardian_consent_by, learner_age_scope, source_type, status) OUTPUT INSERTED.id, INSERTED.parent_id, INSERTED.child_profile_id, INSERTED.guardian_consent_id, INSERTED.guardian_consent_version, INSERTED.learner_age_scope, INSERTED.source_type, INSERTED.status, INSERTED.created_at, INSERTED.updated_at VALUES (@id, @parentId, @childId, @consentId, SYSUTCDATETIME(), @consentVersion, @parentId, @ageScope, N'家长直发', N'草稿')`);
    return this.mapDraft(result.recordset[0]);
  }

  async listDrafts(parentId: string): Promise<RequirementDraftRecord[]> {
    const result = await this.pool.request().input('parentId', sql.UniqueIdentifier, parentId).query(`SELECT id, parent_id, child_profile_id, guardian_consent_id, guardian_consent_version, learner_age_scope, source_type, status, detail, subject_code, grade, region_code, service_mode, list_type, hourly_rate, session_hours, weekly_freq, freq_min, freq_max, total_sessions, created_at, updated_at FROM dbo.requirement WHERE parent_id = @parentId AND status = N'草稿' ORDER BY created_at DESC`);
    return result.recordset.map((row) => this.mapDraft(row));
  }

  async listByParent(parentId: string): Promise<RequirementDraftRecord[]> {
    const result = await this.pool.request().input('parentId', sql.UniqueIdentifier, parentId).query(`SELECT id, parent_id, child_profile_id, guardian_consent_id, guardian_consent_version, learner_age_scope, source_type, status, detail, subject_code, grade, region_code, service_mode, list_type, hourly_rate, session_hours, weekly_freq, freq_min, freq_max, total_sessions, created_at, updated_at FROM dbo.requirement WHERE parent_id = @parentId ORDER BY created_at DESC`);
    return result.recordset.map((row) => this.mapDraft(row));
  }

  async listHall(filters: RequirementHallFilters = {}): Promise<RequirementHallRecord[]> {
    const request = this.pool.request();
    const conditions = [
      "status = N'已发布'",
      'subject_code IS NOT NULL',
      'grade IS NOT NULL',
      'region_code IS NOT NULL',
      'service_mode IS NOT NULL',
      'list_type IS NOT NULL',
      'session_hours IS NOT NULL',
      'weekly_freq IS NOT NULL',
      'total_sessions IS NOT NULL'
    ];
    const filterColumns: Array<[keyof RequirementHallFilters, string, string]> = [
      ['subjectCode', 'subject_code', 'NVarChar(64)'],
      ['regionCode', 'region_code', 'NVarChar(64)'],
      ['grade', 'grade', 'NVarChar(200)'],
      ['serviceMode', 'service_mode', 'NVarChar(16)'],
      ['listType', 'list_type', 'NVarChar(16)']
    ];
    for (const [key, column, type] of filterColumns) {
      const value = filters[key];
      if (!value) continue;
      request.input(key, (sql as any)[type], value);
      conditions.push(`${column} = @${key}`);
    }
    // Only public requirement fields are selected: parent ownership, child, consent and free-text detail stay out of the hall query.
    const result = await request.query(`
      SELECT id, status, subject_code, grade, region_code, service_mode, list_type, hourly_rate, session_hours, weekly_freq, total_sessions, created_at, updated_at
      FROM dbo.requirement
      WHERE ${conditions.join(' AND ')}
      ORDER BY updated_at DESC, id ASC
    `);
    return result.recordset.map((row) => this.mapHallRow(row));
  }

  async updateDraft(parentId: string, requirementId: string, fields: Record<string, unknown>): Promise<RequirementDraftRecord> {
    const request = this.pool.request().input('parentId', sql.UniqueIdentifier, parentId).input('id', sql.UniqueIdentifier, requirementId);
    const allowed = ['detail', 'subjectCode', 'grade', 'regionCode', 'serviceMode', 'listType', 'hourlyRate', 'sessionHours', 'weeklyFreq', 'freqMin', 'freqMax', 'totalSessions', 'timeReq'];
    const assignments: string[] = [];
    const columns: Record<string, string> = { detail: 'detail', subjectCode: 'subject_code', grade: 'grade', regionCode: 'region_code', serviceMode: 'service_mode', listType: 'list_type', hourlyRate: 'hourly_rate', sessionHours: 'session_hours', weeklyFreq: 'weekly_freq', freqMin: 'freq_min', freqMax: 'freq_max', totalSessions: 'total_sessions', timeReq: 'time_req_slots' };
    for (const key of allowed) if (fields[key] !== undefined) { assignments.push(`${columns[key]} = @${key}`); request.input(key, ['hourlyRate', 'weeklyFreq', 'freqMin', 'freqMax', 'totalSessions'].includes(key) ? sql.Int : ['sessionHours'].includes(key) ? sql.Decimal(3, 1) : key === 'timeReq' ? sql.NVarChar(sql.MAX) : sql.NVarChar(sql.MAX), key === 'timeReq' ? JSON.stringify(fields[key]) : fields[key]); }
    if (assignments.length === 0) throw new Error('NO_DRAFT_FIELDS');
    const result = await request.query(`UPDATE dbo.requirement SET ${assignments.join(', ')}, updated_at = SYSUTCDATETIME() OUTPUT INSERTED.id, INSERTED.parent_id, INSERTED.child_profile_id, INSERTED.guardian_consent_id, INSERTED.guardian_consent_version, INSERTED.learner_age_scope, INSERTED.source_type, INSERTED.status, INSERTED.detail, INSERTED.subject_code, INSERTED.grade, INSERTED.region_code, INSERTED.service_mode, INSERTED.list_type, INSERTED.hourly_rate, INSERTED.session_hours, INSERTED.weekly_freq, INSERTED.freq_min, INSERTED.freq_max, INSERTED.total_sessions, INSERTED.created_at, INSERTED.updated_at WHERE id = @id AND parent_id = @parentId AND status = N'草稿'`);
    if (!result.recordset[0]) throw new Error('DRAFT_NOT_FOUND');
    return this.mapDraft(result.recordset[0]);
  }

  async getRequirement(requirementId: string): Promise<RequirementDraftRecord | undefined> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, requirementId).query('SELECT TOP 1 id, parent_id, child_profile_id, guardian_consent_id, guardian_consent_version, learner_age_scope, source_type, status, version, detail, subject_code, grade, region_code, service_mode, list_type, hourly_rate, session_hours, weekly_freq, freq_min, freq_max, total_sessions, time_req_slots, created_at, updated_at FROM dbo.requirement WHERE id = @id');
    return result.recordset[0] ? this.mapDraft(result.recordset[0]) : undefined;
  }

  async publishDraft(parentId: string, requirementId: string): Promise<RequirementDraftRecord> {
    const result = await this.pool.request()
      .input('parentId', sql.UniqueIdentifier, parentId)
      .input('id', sql.UniqueIdentifier, requirementId)
      .query(`UPDATE dbo.requirement SET status = N'已发布', updated_at = SYSUTCDATETIME(), version = version + 1 OUTPUT INSERTED.id, INSERTED.parent_id, INSERTED.child_profile_id, INSERTED.guardian_consent_id, INSERTED.guardian_consent_version, INSERTED.learner_age_scope, INSERTED.source_type, INSERTED.status, INSERTED.detail, INSERTED.subject_code, INSERTED.grade, INSERTED.region_code, INSERTED.service_mode, INSERTED.list_type, INSERTED.hourly_rate, INSERTED.session_hours, INSERTED.weekly_freq, INSERTED.freq_min, INSERTED.freq_max, INSERTED.total_sessions, INSERTED.created_at, INSERTED.updated_at WHERE id = @id AND parent_id = @parentId AND status = N'草稿'`);
    if (!result.recordset[0]) throw new Error('DRAFT_NOT_FOUND');
    return this.mapDraft(result.recordset[0]);
  }

  async closeRequirement(parentId: string, requirementId: string): Promise<RequirementDraftRecord> {
    const result = await this.pool.request()
      .input('parentId', sql.UniqueIdentifier, parentId)
      .input('id', sql.UniqueIdentifier, requirementId)
      .query(`UPDATE dbo.requirement SET status = N'已关闭', child_profile_id = NULL, guardian_consent_id = NULL, detail = NULL, subject_code = NULL, grade = NULL, region_code = NULL, service_mode = NULL, list_type = NULL, hourly_rate = NULL, session_hours = NULL, weekly_freq = NULL, freq_min = NULL, freq_max = NULL, total_sessions = NULL, updated_at = SYSUTCDATETIME(), version = version + 1 OUTPUT INSERTED.id, INSERTED.parent_id, INSERTED.child_profile_id, INSERTED.guardian_consent_id, INSERTED.guardian_consent_version, INSERTED.learner_age_scope, INSERTED.source_type, INSERTED.status, INSERTED.detail, INSERTED.subject_code, INSERTED.grade, INSERTED.region_code, INSERTED.service_mode, INSERTED.list_type, INSERTED.hourly_rate, INSERTED.session_hours, INSERTED.weekly_freq, INSERTED.freq_min, INSERTED.freq_max, INSERTED.total_sessions, INSERTED.created_at, INSERTED.updated_at WHERE id = @id AND parent_id = @parentId AND status IN (N'草稿', N'已发布')`);
    if (!result.recordset[0]) throw new Error('REQUIREMENT_NOT_CLOSABLE');
    return this.mapDraft(result.recordset[0]);
  }

  async closeByChild(childProfileId: string): Promise<number> {
    const result = await this.pool.request().input('childId', sql.UniqueIdentifier, childProfileId).query(`UPDATE dbo.requirement SET status = N'已关闭', child_profile_id = NULL, guardian_consent_id = NULL, detail = NULL, subject_code = NULL, grade = NULL, region_code = NULL, service_mode = NULL, list_type = NULL, hourly_rate = NULL, session_hours = NULL, weekly_freq = NULL, freq_min = NULL, freq_max = NULL, total_sessions = NULL, updated_at = SYSUTCDATETIME(), version = version + 1 WHERE child_profile_id = @childId AND status IN (N'草稿', N'已发布')`);
    return result.rowsAffected[0] ?? 0;
  }

  private mapDraft(row: any): RequirementDraftRecord { let timeReq: unknown = null; if (row.time_req_slots) { try { timeReq = JSON.parse(String(row.time_req_slots)); } catch { timeReq = null; } } return { id: String(row.id), parentId: String(row.parent_id), childProfileId: row.child_profile_id == null ? null : String(row.child_profile_id), guardianConsentId: row.guardian_consent_id == null ? null : String(row.guardian_consent_id), guardianConsentVersion: String(row.guardian_consent_version), learnerAgeScope: String(row.learner_age_scope), sourceType: String(row.source_type), status: String(row.status), version: row.version == null ? 1 : Number(row.version), detail: row.detail ?? null, subjectCode: row.subject_code ?? null, grade: row.grade ?? null, regionCode: row.region_code ?? null, serviceMode: row.service_mode ?? null, listType: row.list_type ?? null, hourlyRate: row.hourly_rate == null ? null : Number(row.hourly_rate), sessionHours: row.session_hours == null ? null : Number(row.session_hours), weeklyFreq: row.weekly_freq == null ? null : Number(row.weekly_freq), freqMin: row.freq_min == null ? null : Number(row.freq_min), freqMax: row.freq_max == null ? null : Number(row.freq_max), totalSessions: row.total_sessions == null ? null : Number(row.total_sessions), timeReq, createdAt: Math.floor(new Date(row.created_at).getTime() / 1000), updatedAt: Math.floor(new Date(row.updated_at).getTime() / 1000) }; }
  private mapHallRow(row: any): RequirementHallRecord { return { id: String(row.id), status: String(row.status), subjectCode: String(row.subject_code), grade: String(row.grade), regionCode: String(row.region_code), serviceMode: String(row.service_mode), listType: String(row.list_type), hourlyRate: row.hourly_rate == null ? null : Number(row.hourly_rate), sessionHours: Number(row.session_hours), weeklyFreq: Number(row.weekly_freq), totalSessions: Number(row.total_sessions), createdAt: Math.floor(new Date(row.created_at).getTime() / 1000), updatedAt: Math.floor(new Date(row.updated_at).getTime() / 1000) }; }
}

export class SqlServerOperationRulesRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async list(): Promise<Array<{ regionCode: string; subjectCode: string; enabled: boolean; updatedBy?: string; updatedAt: number }>> {
    const result = await this.pool.request().query('SELECT region_code, subject_code, enabled, updated_by, updated_at FROM dbo.region_subject_rule ORDER BY region_code, subject_code');
    return result.recordset.map((row) => ({ regionCode: String(row.region_code), subjectCode: String(row.subject_code), enabled: Boolean(row.enabled), ...(row.updated_by ? { updatedBy: String(row.updated_by) } : {}), updatedAt: Math.floor(new Date(row.updated_at).getTime() / 1000) }));
  }

  async set(regionCode: string, subjectCode: string, enabled: boolean, updatedBy: string) {
    const result = await this.pool.request()
      .input('regionCode', sql.VarChar(64), regionCode)
      .input('subjectCode', sql.VarChar(64), subjectCode)
      .input('enabled', sql.Bit, enabled)
      .input('updatedBy', sql.UniqueIdentifier, updatedBy)
      .query(`MERGE dbo.region_subject_rule AS target USING (SELECT @regionCode AS region_code, @subjectCode AS subject_code) AS source ON target.region_code = source.region_code AND target.subject_code = source.subject_code WHEN MATCHED THEN UPDATE SET enabled = @enabled, updated_by = @updatedBy, updated_at = SYSUTCDATETIME() WHEN NOT MATCHED THEN INSERT (region_code, subject_code, enabled, updated_by) VALUES (@regionCode, @subjectCode, @enabled, @updatedBy) OUTPUT INSERTED.region_code, INSERTED.subject_code, INSERTED.enabled, INSERTED.updated_by, INSERTED.updated_at;`);
    const row = result.recordset[0];
    return { regionCode: String(row.region_code), subjectCode: String(row.subject_code), enabled: Boolean(row.enabled), updatedBy: String(row.updated_by), updatedAt: Math.floor(new Date(row.updated_at).getTime() / 1000) };
  }

  async assertEnabled(regionCode: string, subjectCode: string) {
    const result = await this.pool.request().input('regionCode', sql.VarChar(64), regionCode).input('subjectCode', sql.VarChar(64), subjectCode).query('SELECT TOP 1 enabled FROM dbo.region_subject_rule WHERE region_code = @regionCode AND subject_code = @subjectCode');
    if (result.recordset[0] && !Boolean(result.recordset[0].enabled)) throw new Error('REGION_SUBJECT_DISABLED');
    return true;
  }
}

export class SqlServerApplicationRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async createApplication(input: CreateApplicationRecordInput): Promise<ApplicationRecord> {
    const [dayStartMs, dayEndMs] = shanghaiDayBounds(Date.now());
    const id = randomUUID();
    try {
      const result = await this.pool.request()
        .input('id', sql.UniqueIdentifier, id)
        .input('teacherId', sql.UniqueIdentifier, input.teacherId)
        .input('requirementId', sql.UniqueIdentifier, input.requirementId)
        .input('quotedRate', sql.BigInt, input.quotedRate)
        .input('message', sql.NVarChar(500), input.message)
        .input('dayStart', sql.DateTime2, new Date(dayStartMs))
        .input('dayEnd', sql.DateTime2, new Date(dayEndMs))
        .query(`
SET XACT_ABORT ON;
SET NOCOUNT ON;
BEGIN TRANSACTION;
DECLARE @teacherCount int;
DECLARE @requirementStatus nvarchar(16);
DECLARE @regionCode varchar(64);
DECLARE @subjectCode varchar(64);
DECLARE @ruleEnabled bit = 1;
DECLARE @activeCount int;
DECLARE @dailyCount int;
SELECT @teacherCount = COUNT(*) FROM dbo.[user] WITH (UPDLOCK, HOLDLOCK) WHERE id = @teacherId;
IF @teacherCount = 0 THROW 51010, N'TEACHER_NOT_FOUND', 1;
SELECT @requirementStatus = status, @regionCode = region_code, @subjectCode = subject_code
  FROM dbo.requirement WITH (UPDLOCK, HOLDLOCK) WHERE id = @requirementId;
IF @requirementStatus IS NULL THROW 51001, N'REQUIREMENT_NOT_FOUND', 1;
IF @requirementStatus <> N'已发布' THROW 51002, N'REQUIREMENT_NOT_PUBLISHED', 1;
SELECT @ruleEnabled = enabled FROM dbo.region_subject_rule WHERE region_code = @regionCode AND subject_code = @subjectCode;
IF @ruleEnabled = 0 THROW 51003, N'REGION_SUBJECT_DISABLED', 1;
IF EXISTS (SELECT 1 FROM dbo.application WITH (UPDLOCK, HOLDLOCK) WHERE requirement_id = @requirementId AND teacher_id = @teacherId AND status IN (N'待审', N'通过'))
  THROW 51004, N'ACTIVE_APPLICATION_EXISTS', 1;
IF EXISTS (SELECT 1 FROM dbo.application WITH (HOLDLOCK) WHERE requirement_id = @requirementId AND teacher_id = @teacherId AND status = N'拒绝')
  THROW 51009, N'APPLICATION_PREVIOUSLY_REJECTED', 1;
SELECT @dailyCount = COUNT(*) FROM dbo.application WITH (HOLDLOCK) WHERE teacher_id = @teacherId AND created_at >= @dayStart AND created_at < @dayEnd;
IF @dailyCount >= 10 THROW 51005, N'DAILY_APPLICATION_LIMIT', 1;
SELECT @activeCount = COUNT(*) FROM dbo.application WITH (HOLDLOCK) WHERE requirement_id = @requirementId AND status IN (N'待审', N'通过');
IF @activeCount >= 20 THROW 51006, N'REQUIREMENT_CANDIDATE_LIMIT', 1;
INSERT INTO dbo.application (id, requirement_id, teacher_id, status, quoted_rate, message, created_at, updated_at, version)
  VALUES (@id, @requirementId, @teacherId, N'待审', @quotedRate, @message, SYSUTCDATETIME(), SYSUTCDATETIME(), 1);
COMMIT TRANSACTION;
SELECT ${APPLICATION_SELECT_COLUMNS} FROM dbo.application WHERE id = @id;
`);
      if (!result.recordset[0]) throw new Error('APPLICATION_NOT_FOUND');
      return this.map(result.recordset[0]);
    } catch (error) {
      this.rethrow(error);
    }
  }

  async listByTeacher(teacherId: string): Promise<ApplicationRecord[]> {
    const result = await this.pool.request()
      .input('teacherId', sql.UniqueIdentifier, teacherId)
      .query(`SELECT ${APPLICATION_SELECT_COLUMNS} FROM dbo.application WHERE teacher_id = @teacherId ORDER BY created_at DESC, id ASC`);
    return result.recordset.map((row) => this.map(row));
  }

  async getApplication(applicationId: string): Promise<ApplicationRecord | null> {
    const result = await this.pool.request()
      .input('applicationId', sql.UniqueIdentifier, applicationId)
      .query(`SELECT TOP 1 ${APPLICATION_SELECT_COLUMNS} FROM dbo.application WHERE id = @applicationId`);
    return result.recordset[0] ? this.map(result.recordset[0]) : null;
  }

  async withdrawApplication(teacherId: string, applicationId: string): Promise<ApplicationRecord> {
    try {
      const result = await this.pool.request()
        .input('applicationId', sql.UniqueIdentifier, applicationId)
        .input('teacherId', sql.UniqueIdentifier, teacherId)
        .query(`
SET XACT_ABORT ON;
SET NOCOUNT ON;
BEGIN TRANSACTION;
DECLARE @status nvarchar(16);
SELECT @status = status FROM dbo.application WITH (UPDLOCK, HOLDLOCK) WHERE id = @applicationId AND teacher_id = @teacherId;
IF @status IS NULL THROW 51007, N'APPLICATION_NOT_FOUND', 1;
IF @status <> N'待审' THROW 51008, N'APPLICATION_STATE_CONFLICT', 1;
UPDATE dbo.application SET status = N'已撤回', quoted_rate = NULL, updated_at = SYSUTCDATETIME(), version = version + 1
  WHERE id = @applicationId AND teacher_id = @teacherId AND status = N'待审';
COMMIT TRANSACTION;
SELECT ${APPLICATION_SELECT_COLUMNS} FROM dbo.application WHERE id = @applicationId;
`);
      if (!result.recordset[0]) throw new Error('APPLICATION_NOT_FOUND');
      return this.map(result.recordset[0]);
    } catch (error) {
      this.rethrow(error);
    }
  }

  async exitCandidate(teacherId: string, applicationId: string): Promise<ApplicationRecord> {
    try {
      const result = await this.pool.request()
        .input('applicationId', sql.UniqueIdentifier, applicationId)
        .input('teacherId', sql.UniqueIdentifier, teacherId)
        .query(`
SET XACT_ABORT ON;
SET NOCOUNT ON;
BEGIN TRANSACTION;
DECLARE @status nvarchar(16);
SELECT @status = status FROM dbo.application WITH (UPDLOCK, HOLDLOCK) WHERE id = @applicationId AND teacher_id = @teacherId;
IF @status IS NULL THROW 51007, N'APPLICATION_NOT_FOUND', 1;
IF @status <> N'通过' THROW 51008, N'APPLICATION_STATE_CONFLICT', 1;
UPDATE dbo.application SET status = N'已退出', quoted_rate = NULL, updated_at = SYSUTCDATETIME(), version = version + 1
  WHERE id = @applicationId AND teacher_id = @teacherId AND status = N'通过';
COMMIT TRANSACTION;
SELECT ${APPLICATION_SELECT_COLUMNS} FROM dbo.application WHERE id = @applicationId;
`);
      if (!result.recordset[0]) throw new Error('APPLICATION_NOT_FOUND');
      return this.map(result.recordset[0]);
    } catch (error) {
      this.rethrow(error);
    }
  }

  async reviewApplication(reviewerId: string, applicationId: string, decision: ApplicationReviewDecision, rejectReason: string | null): Promise<ApplicationRecord> {
    if (decision !== '通过' && decision !== '拒绝') throw new Error('INVALID_REVIEW_DECISION');
    if (decision === '拒绝' && !rejectReason) throw new Error('REJECT_REASON_REQUIRED');
    try {
      const result = await this.pool.request()
        .input('applicationId', sql.UniqueIdentifier, applicationId)
        .input('reviewerId', sql.UniqueIdentifier, reviewerId)
        .input('decision', sql.NVarChar(16), decision)
        .input('rejectReason', sql.NVarChar(256), decision === '拒绝' ? rejectReason : null)
        .query(`
SET XACT_ABORT ON;
SET NOCOUNT ON;
BEGIN TRANSACTION;
DECLARE @status nvarchar(16);
SELECT @status = status FROM dbo.application WITH (UPDLOCK, HOLDLOCK) WHERE id = @applicationId;
IF @status IS NULL THROW 51007, N'APPLICATION_NOT_FOUND', 1;
IF @status <> N'待审' THROW 51008, N'APPLICATION_STATE_CONFLICT', 1;
UPDATE dbo.application SET status = @decision, reviewed_by = @reviewerId, reviewed_at = SYSUTCDATETIME(), reject_reason = @rejectReason, updated_at = SYSUTCDATETIME(), version = version + 1
  WHERE id = @applicationId AND status = N'待审';
COMMIT TRANSACTION;
SELECT ${APPLICATION_SELECT_COLUMNS} FROM dbo.application WHERE id = @applicationId;
`);
      if (!result.recordset[0]) throw new Error('APPLICATION_NOT_FOUND');
      return this.map(result.recordset[0]);
    } catch (error) {
      this.rethrow(error);
    }
  }

  private rethrow(error: unknown): never {
    const message = error instanceof Error ? error.message : String(error);
    const tokens = ['REQUIREMENT_NOT_FOUND', 'REQUIREMENT_NOT_PUBLISHED', 'REGION_SUBJECT_DISABLED', 'ACTIVE_APPLICATION_EXISTS', 'APPLICATION_PREVIOUSLY_REJECTED', 'DAILY_APPLICATION_LIMIT', 'REQUIREMENT_CANDIDATE_LIMIT', 'APPLICATION_NOT_FOUND', 'APPLICATION_STATE_CONFLICT', 'INVALID_REVIEW_DECISION', 'REJECT_REASON_REQUIRED', 'TEACHER_NOT_FOUND'];
    for (const token of tokens) {
      if (message.includes(token)) throw new Error(token);
    }
    const number = (error as { number?: number } | null)?.number;
    if (number === 2601 || number === 2627 || /duplicate key|unique index|UX_application_active/i.test(message)) throw new Error('ACTIVE_APPLICATION_EXISTS');
    throw error;
  }

  private map(row: any): ApplicationRecord {
    return {
      id: String(row.id),
      requirementId: String(row.requirement_id),
      teacherId: String(row.teacher_id),
      status: String(row.status) as ApplicationStatus,
      quotedRate: row.quoted_rate == null ? null : Number(row.quoted_rate),
      message: row.message == null ? null : String(row.message),
      reviewedBy: row.reviewed_by == null ? null : String(row.reviewed_by),
      reviewedAt: row.reviewed_at == null ? null : Math.floor(new Date(row.reviewed_at).getTime() / 1000),
      rejectReason: row.reject_reason == null ? null : String(row.reject_reason),
      createdAt: Math.floor(new Date(row.created_at).getTime() / 1000),
      updatedAt: Math.floor(new Date(row.updated_at).getTime() / 1000),
      version: Number(row.version),
    };
  }
}

export class SqlServerTeacherCertificationRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async submit(userId: string, input: { realName: string; school: string; major: string; degree: string; idCardHash: string; idCardKey?: string; studentCardKey?: string }) {
    const pending = await this.pool.request().input('userId', sql.UniqueIdentifier, userId).query("SELECT TOP 1 id FROM dbo.teacher_certification WHERE user_id = @userId AND status = N'待审'");
    if (pending.recordset[0]) throw new Error('CERTIFICATION_PENDING');
    const result = await this.pool.request()
      .input('userId', sql.UniqueIdentifier, userId)
      .input('realName', sql.NVarChar(64), input.realName)
      .input('school', sql.NVarChar(64), input.school)
      .input('major', sql.NVarChar(64), input.major)
      .input('degree', sql.NVarChar(64), input.degree)
      .input('idCardKey', sql.NVarChar(512), input.idCardKey ?? null)
      .input('studentCardKey', sql.NVarChar(512), input.studentCardKey ?? null)
      .input('idCardHash', sql.Char(64), input.idCardHash)
      .query(`INSERT INTO dbo.teacher_certification (user_id, real_name, school, major, degree, id_card_key, student_card_key, id_card_hash) OUTPUT INSERTED.id, INSERTED.user_id, INSERTED.real_name, INSERTED.school, INSERTED.major, INSERTED.degree, INSERTED.id_card_key, INSERTED.student_card_key, INSERTED.id_card_hash, INSERTED.status, INSERTED.created_at VALUES (@userId, @realName, @school, @major, @degree, @idCardKey, @studentCardKey, @idCardHash)`);
    return this.map(result.recordset[0]);
  }

  async get(userId: string) {
    const result = await this.pool.request().input('userId', sql.UniqueIdentifier, userId).query('SELECT TOP 1 id, user_id, real_name, school, major, degree, id_card_key, student_card_key, id_card_hash, status, created_at, reviewed_at, reject_reason FROM dbo.teacher_certification WHERE user_id = @userId ORDER BY created_at DESC');
    return result.recordset[0] ? this.map(result.recordset[0]) : undefined;
  }

  async list(status?: string) {
    const request = this.pool.request();
    const where = status ? 'WHERE status = @status' : '';
    if (status) request.input('status', sql.NVarChar(16), status);
    const result = await request.query(`SELECT id, user_id, real_name, school, major, degree, id_card_key, student_card_key, id_card_hash, status, created_at, reviewed_at, reject_reason FROM dbo.teacher_certification ${where} ORDER BY created_at ASC`);
    return result.recordset.map((row) => this.map(row));
  }

  async review(certificationId: string, reviewerId: string, decision: '通过' | '拒绝', reason: string) {
    const result = await this.pool.request()
      .input('id', sql.UniqueIdentifier, certificationId)
      .input('reviewerId', sql.UniqueIdentifier, reviewerId)
      .input('decision', sql.NVarChar(16), decision)
      .input('reason', sql.NVarChar(512), decision === '拒绝' ? reason : null)
      .query(`UPDATE dbo.teacher_certification SET status = @decision, reviewer_id = @reviewerId, reject_reason = @reason, reviewed_at = SYSUTCDATETIME() OUTPUT INSERTED.id, INSERTED.user_id, INSERTED.real_name, INSERTED.school, INSERTED.major, INSERTED.degree, INSERTED.id_card_key, INSERTED.student_card_key, INSERTED.id_card_hash, INSERTED.status, INSERTED.created_at, INSERTED.reviewed_at, INSERTED.reject_reason WHERE id = @id AND status = N'待审'`);
    if (!result.recordset[0]) throw new Error('CERTIFICATION_NOT_PENDING');
    return this.map(result.recordset[0]);
  }

  private map(row: any) { return { id: String(row.id), userId: String(row.user_id), realName: String(row.real_name), school: String(row.school), major: String(row.major), degree: String(row.degree), idCardKey: row.id_card_key ?? null, studentCardKey: row.student_card_key ?? null, idCardHash: String(row.id_card_hash), status: String(row.status), createdAt: Math.floor(new Date(row.created_at).getTime() / 1000), ...(row.reviewed_at ? { reviewedAt: Math.floor(new Date(row.reviewed_at).getTime() / 1000) } : {}), ...(row.reject_reason ? { rejectReason: String(row.reject_reason) } : {}) }; }
}

export class SqlServerTeacherProfileRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async get(userId: string) {
    const result = await this.pool.request().input('userId', sql.UniqueIdentifier, userId).query('SELECT TOP 1 user_id, subjects, grade_range, service_modes, education, school_tags, experience, availability, region_code, expected_price, bio, video_key, video_status, video_asr_skipped, updated_at FROM dbo.teacher_profile WHERE user_id = @userId');
    if (!result.recordset[0]) return null;
    return this.map(result.recordset[0]);
  }

  async save(userId: string, fields: Record<string, any>) {
    const current = await this.get(userId);
    const value = { ...(current || {}), ...fields };
    await this.pool.request()
      .input('userId', sql.UniqueIdentifier, userId)
      .input('subjects', sql.NVarChar(sql.MAX), JSON.stringify(value.subjects ?? []))
      .input('gradeRange', sql.NVarChar(sql.MAX), JSON.stringify(value.gradeRange ?? []))
      .input('serviceModes', sql.NVarChar(sql.MAX), JSON.stringify(value.serviceModes ?? []))
      .input('education', sql.NVarChar(128), String(value.education ?? ''))
      .input('schoolTags', sql.NVarChar(sql.MAX), JSON.stringify(value.schoolTags ?? []))
      .input('experience', sql.NVarChar(sql.MAX), String(value.experience ?? ''))
      .input('availability', sql.NVarChar(sql.MAX), JSON.stringify(value.availability ?? []))
      .input('regionCode', sql.VarChar(64), String(value.regionCode ?? ''))
      .input('expectedPrice', sql.BigInt, value.expectedPrice ?? null)
      .input('bio', sql.NVarChar(300), value.bio ?? null)
      .input('videoKey', sql.NVarChar(512), value.videoKey ?? null)
      .input('videoStatus', sql.NVarChar(24), String(value.videoStatus ?? '无'))
      .input('videoAsrSkipped', sql.Bit, value.videoAsrSkipped ? 1 : 0)
      .query(`MERGE dbo.teacher_profile AS target USING (SELECT @userId AS user_id) AS source ON target.user_id = source.user_id WHEN MATCHED THEN UPDATE SET subjects=@subjects, grade_range=@gradeRange, service_modes=@serviceModes, education=@education, school_tags=@schoolTags, experience=@experience, availability=@availability, region_code=@regionCode, expected_price=@expectedPrice, bio=@bio, video_key=@videoKey, video_status=@videoStatus, video_asr_skipped=@videoAsrSkipped, updated_at=SYSUTCDATETIME() WHEN NOT MATCHED THEN INSERT (user_id, subjects, grade_range, service_modes, education, school_tags, experience, availability, region_code, expected_price, bio, video_key, video_status, video_asr_skipped) VALUES (@userId, @subjects, @gradeRange, @serviceModes, @education, @schoolTags, @experience, @availability, @regionCode, @expectedPrice, @bio, @videoKey, @videoStatus, @videoAsrSkipped);`);
    return this.get(userId);
  }

  private map(row: any) { return { userId: String(row.user_id), subjects: JSON.parse(String(row.subjects)), gradeRange: JSON.parse(String(row.grade_range)), serviceModes: JSON.parse(String(row.service_modes)), education: String(row.education), schoolTags: JSON.parse(String(row.school_tags)), experience: String(row.experience), availability: JSON.parse(String(row.availability)), regionCode: String(row.region_code), expectedPrice: row.expected_price == null ? null : Number(row.expected_price), bio: row.bio ?? null, videoKey: row.video_key ?? null, videoStatus: String(row.video_status ?? '无'), videoAsrSkipped: Boolean(row.video_asr_skipped), updatedAt: Math.floor(new Date(row.updated_at).getTime() / 1000) }; }
}

export class SqlServerAdminGrantRepository implements AdminGrantRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async getOrgSeatLimit(orgId: string): Promise<number> {
    const result = await this.pool.request()
      .input('orgId', sql.UniqueIdentifier, orgId)
      .query('SELECT admin_seat_limit FROM dbo.org_profile WHERE id = @orgId');
    if (!result.recordset[0]) throw new Error('ORG_NOT_FOUND');
    return Number(result.recordset[0].admin_seat_limit);
  }

  async countActive(orgId: string): Promise<number> {
    const result = await this.pool.request()
      .input('orgId', sql.UniqueIdentifier, orgId)
      .query("SELECT COUNT(*) AS active_count FROM dbo.admin_grant WHERE org_id = @orgId AND status IN (N'待生效', N'生效中')");
    return Number(result.recordset[0].active_count);
  }

  async find(adminUserId: string, orgId: string): Promise<PermissionGrant | undefined> {
    const result = await this.pool.request()
      .input('adminUserId', sql.UniqueIdentifier, adminUserId)
      .input('orgId', sql.UniqueIdentifier, orgId)
      .query(`
        SELECT TOP 1 id, permission_codes, data_scope, status, effective_at, expire_at
        FROM dbo.admin_grant
        WHERE admin_user_id = @adminUserId AND org_id = @orgId
        ORDER BY created_at DESC
      `);
    const row = result.recordset[0];
    if (!row) return undefined;
    const dataScope = JSON.parse(String(row.data_scope));
    return {
      id: String(row.id),
      adminUserId,
      orgId,
      permissions: JSON.parse(String(row.permission_codes)),
      dataScope,
      status: row.status,
      effectiveAt: Math.floor(new Date(row.effective_at).getTime() / 1000),
      ...(row.expire_at ? { expireAt: Math.floor(new Date(row.expire_at).getTime() / 1000) } : {})
    };
  }

  async list(orgId: string): Promise<PermissionGrant[]> {
    const result = await this.pool.request()
      .input('orgId', sql.UniqueIdentifier, orgId)
      .query(`
        SELECT id, admin_user_id, org_id, permission_codes, data_scope, granted_by, status, effective_at, expire_at
        FROM dbo.admin_grant
        WHERE org_id = @orgId
        ORDER BY created_at DESC
      `);
    return result.recordset.map((row: any) => this.mapGrant(row));
  }

  async getById(grantId: string, orgId: string): Promise<PermissionGrant | undefined> {
    const result = await this.pool.request()
      .input('id', sql.UniqueIdentifier, grantId)
      .input('orgId', sql.UniqueIdentifier, orgId)
      .query(`
        SELECT TOP 1 id, admin_user_id, org_id, permission_codes, data_scope, granted_by, status, effective_at, expire_at
        FROM dbo.admin_grant
        WHERE id = @id AND org_id = @orgId
      `);
    const row = result.recordset[0];
    return row ? this.mapGrant(row) : undefined;
  }

  private mapGrant(row: any): PermissionGrant {
    return {
      id: String(row.id),
      adminUserId: String(row.admin_user_id),
      orgId: String(row.org_id),
      grantedBy: row.granted_by ? String(row.granted_by) : undefined,
      permissions: JSON.parse(String(row.permission_codes)),
      dataScope: JSON.parse(String(row.data_scope)),
      status: row.status,
      effectiveAt: Math.floor(new Date(row.effective_at).getTime() / 1000),
      ...(row.expire_at ? { expireAt: Math.floor(new Date(row.expire_at).getTime() / 1000) } : {})
    };
  }

  async save(grant: PermissionGrant): Promise<void> {
    const transaction = new sql.Transaction(this.pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const limitResult = await new sql.Request(transaction)
        .input('orgId', sql.UniqueIdentifier, grant.orgId)
        .query('SELECT admin_seat_limit FROM dbo.org_profile WITH (UPDLOCK, HOLDLOCK) WHERE id = @orgId');
      if (!limitResult.recordset[0]) throw new Error('ORG_NOT_FOUND');
      const activeResult = await new sql.Request(transaction)
        .input('orgId', sql.UniqueIdentifier, grant.orgId)
        .query("SELECT COUNT(*) AS active_count FROM dbo.admin_grant WHERE org_id = @orgId AND status IN (N'待生效', N'生效中')");
      if (Number(activeResult.recordset[0].active_count) >= Number(limitResult.recordset[0].admin_seat_limit)) {
        throw new Error('ADMIN_SEAT_LIMIT_REACHED');
      }
      await new sql.Request(transaction)
      .input('id', sql.UniqueIdentifier, grant.id)
      .input('adminUserId', sql.UniqueIdentifier, grant.adminUserId)
      .input('orgId', sql.UniqueIdentifier, grant.orgId)
      .input('permissionCodes', sql.NVarChar(sql.MAX), JSON.stringify(grant.permissions))
      .input('dataScope', sql.NVarChar(sql.MAX), JSON.stringify(grant.dataScope))
      .input('grantedBy', sql.UniqueIdentifier, grant.grantedBy ?? grant.adminUserId)
      .input('effectiveAt', sql.DateTime2, new Date(grant.effectiveAt * 1000))
      .input('expireAt', sql.DateTime2, grant.expireAt ? new Date(grant.expireAt * 1000) : null)
      .input('status', sql.NVarChar(16), grant.status)
      .query(`
        INSERT INTO dbo.admin_grant
          (id, admin_user_id, org_id, permission_codes, data_scope, granted_by, effective_at, expire_at, status)
        VALUES
          (@id, @adminUserId, @orgId, @permissionCodes, @dataScope, @grantedBy, @effectiveAt, @expireAt, @status)
      `);
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async revoke(grantId: string, orgId: string): Promise<void> {
    await this.pool.request()
      .input('id', sql.UniqueIdentifier, grantId)
      .input('orgId', sql.UniqueIdentifier, orgId)
      .query("UPDATE dbo.admin_grant SET status = N'已撤销', version = version + 1 WHERE id = @id AND org_id = @orgId AND status IN (N'待生效', N'生效中')");
  }

  async saveWithAudit(grant: PermissionGrant, audit: AuditLogInsert): Promise<void> {
    const transaction = new sql.Transaction(this.pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      await this.assertSeatAvailable(transaction, grant.orgId);
      await this.assertAuditChain(transaction, audit.prevHash ?? null);
      await this.insertGrant(transaction, grant);
      await this.insertAudit(transaction, audit);
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async revokeWithAudit(grantId: string, orgId: string, audit: AuditLogInsert): Promise<void> {
    const transaction = new sql.Transaction(this.pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const result = await new sql.Request(transaction)
        .input('id', sql.UniqueIdentifier, grantId)
        .input('orgId', sql.UniqueIdentifier, orgId)
        .query("UPDATE dbo.admin_grant SET status = N'已撤销', version = version + 1 WHERE id = @id AND org_id = @orgId AND status IN (N'待生效', N'生效中')");
      if (result.rowsAffected[0] !== 1) throw new Error('GRANT_NOT_ACTIVE');
      await this.assertAuditChain(transaction, audit.prevHash ?? null);
      await this.insertAudit(transaction, audit);
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  private async assertSeatAvailable(transaction: sql.Transaction, orgId: string): Promise<void> {
    const limitResult = await new sql.Request(transaction)
      .input('orgId', sql.UniqueIdentifier, orgId)
      .query('SELECT admin_seat_limit FROM dbo.org_profile WITH (UPDLOCK, HOLDLOCK) WHERE id = @orgId');
    if (!limitResult.recordset[0]) throw new Error('ORG_NOT_FOUND');
    const activeResult = await new sql.Request(transaction)
      .input('orgId', sql.UniqueIdentifier, orgId)
      .query("SELECT COUNT(*) AS active_count FROM dbo.admin_grant WHERE org_id = @orgId AND status IN (N'待生效', N'生效中')");
    if (Number(activeResult.recordset[0].active_count) >= Number(limitResult.recordset[0].admin_seat_limit)) {
      throw new Error('ADMIN_SEAT_LIMIT_REACHED');
    }
  }

  private async assertAuditChain(transaction: sql.Transaction, expectedPrevHash: string | null): Promise<void> {
    const result = await new sql.Request(transaction).query('SELECT TOP 1 record_hash FROM dbo.audit_log WITH (UPDLOCK, HOLDLOCK) ORDER BY created_at DESC, id DESC');
    const actualPrevHash = result.recordset[0]?.record_hash ? String(result.recordset[0].record_hash) : null;
    if (actualPrevHash !== expectedPrevHash) throw new Error('AUDIT_CHAIN_CONFLICT');
  }

  private async insertGrant(transaction: sql.Transaction, grant: PermissionGrant): Promise<void> {
    await new sql.Request(transaction)
      .input('id', sql.UniqueIdentifier, grant.id)
      .input('adminUserId', sql.UniqueIdentifier, grant.adminUserId)
      .input('orgId', sql.UniqueIdentifier, grant.orgId)
      .input('permissionCodes', sql.NVarChar(sql.MAX), JSON.stringify(grant.permissions))
      .input('dataScope', sql.NVarChar(sql.MAX), JSON.stringify(grant.dataScope))
      .input('grantedBy', sql.UniqueIdentifier, grant.grantedBy ?? grant.adminUserId)
      .input('effectiveAt', sql.DateTime2, new Date(grant.effectiveAt * 1000))
      .input('expireAt', sql.DateTime2, grant.expireAt ? new Date(grant.expireAt * 1000) : null)
      .input('status', sql.NVarChar(16), grant.status)
      .query(`
        INSERT INTO dbo.admin_grant
          (id, admin_user_id, org_id, permission_codes, data_scope, granted_by, effective_at, expire_at, status)
        VALUES
          (@id, @adminUserId, @orgId, @permissionCodes, @dataScope, @grantedBy, @effectiveAt, @expireAt, @status)
      `);
  }

  private async insertAudit(transaction: sql.Transaction, entry: AuditLogInsert): Promise<void> {
    await new sql.Request(transaction)
      .input('operatorId', sql.UniqueIdentifier, entry.operatorId ?? null)
      .input('operatorRole', sql.NVarChar(16), entry.operatorRole ?? null)
      .input('permissionSnapshot', sql.NVarChar(sql.MAX), entry.permissionSnapshot)
      .input('action', sql.VarChar(64), entry.action)
      .input('targetType', sql.VarChar(64), entry.targetType)
      .input('targetId', sql.VarChar(128), entry.targetId ?? null)
      .input('batchId', sql.VarChar(128), entry.batchId ?? null)
      .input('requestId', sql.VarChar(128), entry.requestId ?? null)
      .input('ip', sql.VarChar(64), entry.ip ?? null)
      .input('deviceFingerprint', sql.VarChar(256), entry.deviceFingerprint ?? null)
      .input('beforeVal', sql.NVarChar(sql.MAX), entry.beforeVal ?? null)
      .input('afterVal', sql.NVarChar(sql.MAX), entry.afterVal ?? null)
      .input('reason', sql.NVarChar(sql.MAX), entry.reason ?? null)
      .input('prevHash', sql.Char(64), entry.prevHash ?? null)
      .input('recordHash', sql.Char(64), entry.recordHash)
      .query(`
        INSERT INTO dbo.audit_log
          (operator_id, operator_role, permission_snapshot, action, target_type, target_id, batch_id, request_id,
           ip, device_fingerprint, before_val, after_val, reason, prev_hash, record_hash)
        VALUES
          (@operatorId, @operatorRole, @permissionSnapshot, @action, @targetType, @targetId, @batchId, @requestId,
           @ip, @deviceFingerprint, @beforeVal, @afterVal, @reason, @prevHash, @recordHash)
      `);
  }
}

export interface AuditLogInsert {
  operatorId?: string | null;
  operatorRole?: string | null;
  permissionSnapshot: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  batchId?: string | null;
  requestId?: string | null;
  ip?: string | null;
  deviceFingerprint?: string | null;
  beforeVal?: string | null;
  afterVal?: string | null;
  reason?: string | null;
  prevHash?: string | null;
  recordHash: string;
}

export class SqlServerAuditLogRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async lastHash(): Promise<string | null> {
    const result = await this.pool.request().query(`
      SELECT TOP 1 record_hash
      FROM dbo.audit_log
      ORDER BY created_at DESC, id DESC
    `);
    return result.recordset[0]?.record_hash ? String(result.recordset[0].record_hash) : null;
  }

  async append(entry: AuditLogInsert): Promise<void> {
    await this.pool.request()
      .input('operatorId', sql.UniqueIdentifier, entry.operatorId ?? null)
      .input('operatorRole', sql.NVarChar(16), entry.operatorRole ?? null)
      .input('permissionSnapshot', sql.NVarChar(sql.MAX), entry.permissionSnapshot)
      .input('action', sql.VarChar(64), entry.action)
      .input('targetType', sql.VarChar(64), entry.targetType)
      .input('targetId', sql.VarChar(128), entry.targetId ?? null)
      .input('batchId', sql.VarChar(128), entry.batchId ?? null)
      .input('requestId', sql.VarChar(128), entry.requestId ?? null)
      .input('ip', sql.VarChar(64), entry.ip ?? null)
      .input('deviceFingerprint', sql.VarChar(256), entry.deviceFingerprint ?? null)
      .input('beforeVal', sql.NVarChar(sql.MAX), entry.beforeVal ?? null)
      .input('afterVal', sql.NVarChar(sql.MAX), entry.afterVal ?? null)
      .input('reason', sql.NVarChar(sql.MAX), entry.reason ?? null)
      .input('prevHash', sql.Char(64), entry.prevHash ?? null)
      .input('recordHash', sql.Char(64), entry.recordHash)
      .query(`
        INSERT INTO dbo.audit_log
          (operator_id, operator_role, permission_snapshot, action, target_type, target_id, batch_id, request_id,
           ip, device_fingerprint, before_val, after_val, reason, prev_hash, record_hash)
        VALUES
          (@operatorId, @operatorRole, @permissionSnapshot, @action, @targetType, @targetId, @batchId, @requestId,
           @ip, @deviceFingerprint, @beforeVal, @afterVal, @reason, @prevHash, @recordHash)
      `);
  }
}

export type MatchRunStatus = '运行中' | '已完成' | '失败' | '已取消';

export interface MatchRunRecord {
  id: string;
  requirementId: string;
  inputVersion: number;
  paramSnapshot: Record<string, unknown>;
  embeddingModel: string | null;
  llmModel: string | null;
  status: MatchRunStatus;
  createdAt: number;
  completedAt: number | null;
}

export interface MatchCandidateRecord {
  id: string;
  runId: string;
  teacherId: string;
  sawRank: number;
  finalRank: number;
  totalScore: number;
  subscores: Record<string, unknown>;
  reason: string | null;
  warnings: string[];
  degradedFlags: string[];
  outcome: string;
  outcomeAt: number | null;
}

export interface MatchCandidateWrite {
  teacherId: string;
  sawRank: number;
  finalRank: number;
  totalScore: number;
  subscores: Record<string, unknown>;
  reason: string;
  warnings: string[];
  degradedFlags: string[];
}

export interface BeginMatchRunInput {
  requirementId: string;
  inputVersion: number;
  paramSnapshot: Record<string, unknown>;
  snapshotHash: string;
  embeddingModel: string | null;
  llmModel: string | null;
  status: MatchRunStatus;
  dedupMinutes: number;
}

export interface FinishMatchRunInput {
  runId: string;
  targetStatus: MatchRunStatus;
  candidates: MatchCandidateWrite[];
  resultSnapshot?: Record<string, unknown> | null;
}

export interface TeacherMatchingSnapshot {
  teacherId: string;
  status: string;
  subjects: string[];
  gradeRange: string[];
  serviceModes: string[];
  availability: unknown[];
  regionCode: string | null;
  geoLat: number | null;
  geoLng: number | null;
  expectedPrice: number | null;
  creditScore: number | null;
  certificationStatus: string | null;
  isListed: boolean;
  schoolTags: string[];
  applicationStatus: string | null;
  viewed: boolean;
  hasActiveAssignment: boolean;
  gender?: string | null;
  embedding?: number[] | null;
}

const MATCH_RUN_COLUMNS = 'id, requirement_id, input_version, param_snapshot, embedding_model, llm_model, status, created_at, completed_at';
const MATCH_CANDIDATE_COLUMNS = 'id, run_id, teacher_id, saw_rank, final_rank, total_score, subscores, reason, warnings, degraded_flags, outcome, outcome_at';

function matchErrorCode(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  const match = message.match(/MATCH_[A-Z_]+|REQUIREMENT_NOT_FOUND/);
  return match ? new Error(match[0]) : error instanceof Error ? error : new Error(message);
}

function deterministicCandidateId(runId: string, teacherId: string): string {
  const hex = createHash('sha256').update(`${runId}:${teacherId}`, 'utf8').digest('hex').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value as T;
  try { return JSON.parse(String(value)) as T; } catch { return fallback; }
}

function parseEmbedding(value: unknown): number[] | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed: unknown = typeof value === 'string' ? parseJson<unknown>(value, null) : value;
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  if (!parsed.every((item) => typeof item === 'number' && Number.isFinite(item))) return null;
  return parsed as number[];
}

export class SqlServerMatchRunRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async beginRun(input: BeginMatchRunInput): Promise<{ run: MatchRunRecord; reused: boolean }> {
    try {
      const result = await this.pool.request()
        .input('id', sql.UniqueIdentifier, randomUUID())
        .input('requirementId', sql.UniqueIdentifier, input.requirementId)
        .input('inputVersion', sql.Int, input.inputVersion)
        .input('paramSnapshot', sql.NVarChar(sql.MAX), JSON.stringify(input.paramSnapshot))
        .input('snapshotHash', sql.NVarChar(64), input.snapshotHash)
        .input('embeddingModel', sql.VarChar(64), input.embeddingModel)
        .input('llmModel', sql.VarChar(64), input.llmModel)
        .input('status', sql.NVarChar(16), input.status)
        .input('dedupMinutes', sql.Int, input.dedupMinutes)
        .query(`
          SET XACT_ABORT ON; SET NOCOUNT ON;
          DECLARE @requirementStatus nvarchar(16), @requirementVersion int, @existingId uniqueidentifier;
          BEGIN TRANSACTION;
          SELECT @requirementStatus = status, @requirementVersion = version FROM dbo.requirement WITH (UPDLOCK, HOLDLOCK) WHERE id = @requirementId;
          IF @requirementStatus IS NULL THROW 51031, N'MATCH_REQUIREMENT_NOT_FOUND', 1;
          IF @requirementStatus <> N'已发布' THROW 51032, N'MATCH_REQUIREMENT_NOT_READY', 1;
          IF @requirementVersion <> @inputVersion THROW 51033, N'MATCH_INPUT_VERSION_CHANGED', 1;
          SELECT TOP 1 @existingId = id FROM dbo.match_run WITH (UPDLOCK, HOLDLOCK)
            WHERE requirement_id = @requirementId AND input_version = @inputVersion
              AND JSON_VALUE(param_snapshot, '$.snapshotHash') = @snapshotHash
              AND created_at >= DATEADD(MINUTE, -@dedupMinutes, SYSUTCDATETIME())
              AND status IN (N'运行中', N'已完成')
            ORDER BY created_at DESC;
          IF @existingId IS NOT NULL
          BEGIN
            COMMIT TRANSACTION;
            SELECT TOP 1 ${MATCH_RUN_COLUMNS}, CAST(1 AS bit) AS reused FROM dbo.match_run WHERE id = @existingId;
            RETURN;
          END;
          INSERT INTO dbo.match_run (id, requirement_id, input_version, param_snapshot, embedding_model, llm_model, status)
            VALUES (@id, @requirementId, @inputVersion, @paramSnapshot, @embeddingModel, @llmModel, @status);
          COMMIT TRANSACTION;
          SELECT ${MATCH_RUN_COLUMNS}, CAST(0 AS bit) AS reused FROM dbo.match_run WHERE id = @id;
        `);
      const sets: any[] = (result as any).recordsets ?? [(result as any).recordset ?? []];
      const row = (result as any).recordset?.[0] ?? sets[0]?.[0];
      if (!row) throw new Error('MATCH_RUN_NOT_CREATED');
      return { run: this.mapRun(row), reused: Boolean(row.reused) };
    } catch (error) { throw matchErrorCode(error); }
  }

  async finishRun(input: FinishMatchRunInput): Promise<{ run: MatchRunRecord; candidates: MatchCandidateRecord[] }> {
    const candidates = input.candidates.map((candidate) => ({
      id: deterministicCandidateId(input.runId, candidate.teacherId),
      teacherId: candidate.teacherId,
      sawRank: candidate.sawRank,
      finalRank: candidate.finalRank,
      totalScore: candidate.totalScore,
      subscores: JSON.stringify(candidate.subscores),
      reason: candidate.reason.slice(0, 256),
      warnings: JSON.stringify(candidate.warnings),
      degradedFlags: JSON.stringify(candidate.degradedFlags)
    }));
    try {
      const result = await this.pool.request()
        .input('runId', sql.UniqueIdentifier, input.runId)
        .input('targetStatus', sql.NVarChar(16), input.targetStatus)
        .input('candidatesJson', sql.NVarChar(sql.MAX), JSON.stringify(candidates))
        .input('resultJson', sql.NVarChar(sql.MAX), input.resultSnapshot ? JSON.stringify(input.resultSnapshot) : null)
        .query(`
          SET XACT_ABORT ON; SET NOCOUNT ON;
          DECLARE @status nvarchar(16);
          BEGIN TRANSACTION;
          SELECT @status = status FROM dbo.match_run WITH (UPDLOCK, HOLDLOCK) WHERE id = @runId;
          IF @status IS NULL THROW 51034, N'MATCH_RUN_NOT_FOUND', 1;
          IF @status <> N'运行中'
          BEGIN
            COMMIT TRANSACTION;
            SELECT ${MATCH_RUN_COLUMNS} FROM dbo.match_run WHERE id = @runId;
            SELECT ${MATCH_CANDIDATE_COLUMNS} FROM dbo.match_candidate WHERE run_id = @runId ORDER BY final_rank ASC, teacher_id ASC;
            RETURN;
          END;
          DELETE FROM dbo.match_candidate WHERE run_id = @runId;
          IF @candidatesJson IS NOT NULL AND @candidatesJson <> N'[]'
          BEGIN
            INSERT INTO dbo.match_candidate (id, run_id, teacher_id, saw_rank, final_rank, total_score, subscores, reason, warnings, degraded_flags, outcome)
            SELECT c.id, @runId, c.teacherId, c.sawRank, c.finalRank, c.totalScore, c.subscores, c.reason, c.warnings, c.degradedFlags, N'未处理'
            FROM OPENJSON(@candidatesJson) WITH (
              id uniqueidentifier '$.id',
              teacherId uniqueidentifier '$.teacherId',
              sawRank smallint '$.sawRank',
              finalRank smallint '$.finalRank',
              totalScore decimal(5,2) '$.totalScore',
              subscores nvarchar(max) '$.subscores',
              reason nvarchar(256) '$.reason',
              warnings nvarchar(max) '$.warnings',
              degradedFlags nvarchar(max) '$.degradedFlags'
            ) AS c;
          END;
          UPDATE dbo.match_run
            SET status = @targetStatus,
                completed_at = SYSUTCDATETIME(),
                param_snapshot = CASE WHEN @resultJson IS NULL THEN param_snapshot ELSE JSON_MODIFY(param_snapshot, '$.result', JSON_QUERY(@resultJson)) END
            WHERE id = @runId;
          COMMIT TRANSACTION;
          SELECT ${MATCH_RUN_COLUMNS} FROM dbo.match_run WHERE id = @runId;
          SELECT ${MATCH_CANDIDATE_COLUMNS} FROM dbo.match_candidate WHERE run_id = @runId ORDER BY final_rank ASC, teacher_id ASC;
        `);
      const sets: any[] = (result as any).recordsets ?? [(result as any).recordset ?? []];
      const runRows = sets[0] ?? [];
      const candidateRows = sets[1] ?? [];
      if (!runRows[0]) throw new Error('MATCH_RUN_NOT_FOUND');
      return { run: this.mapRun(runRows[0]), candidates: candidateRows.map((row: any) => this.mapCandidate(row)) };
    } catch (error) { throw matchErrorCode(error); }
  }

  async getRun(runId: string): Promise<{ run: MatchRunRecord; candidates: MatchCandidateRecord[] } | null> {
    const result = await this.pool.request().input('runId', sql.UniqueIdentifier, runId).query(`
      SELECT ${MATCH_RUN_COLUMNS} FROM dbo.match_run WHERE id = @runId;
      SELECT ${MATCH_CANDIDATE_COLUMNS} FROM dbo.match_candidate WHERE run_id = @runId ORDER BY final_rank ASC, teacher_id ASC;
    `);
    const sets: any[] = (result as any).recordsets ?? [(result as any).recordset ?? []];
    const runRows = sets[0] ?? [];
    if (!runRows[0]) return null;
    return { run: this.mapRun(runRows[0]), candidates: (sets[1] ?? []).map((row: any) => this.mapCandidate(row)) };
  }

  async listRuns(requirementId: string | null, limit: number): Promise<MatchRunRecord[]> {
    const request = this.pool.request().input('limitRows', sql.Int, Math.max(1, Math.min(50, limit)));
    const where = requirementId ? "WHERE requirement_id = @requirementId" : '';
    if (requirementId) request.input('requirementId', sql.UniqueIdentifier, requirementId);
    const result = await request.query(`SELECT TOP (@limitRows) ${MATCH_RUN_COLUMNS} FROM dbo.match_run ${where} ORDER BY created_at DESC, id ASC`);
    const rows = (result as any).recordset ?? (result as any).recordsets?.[0] ?? [];
    return rows.map((row: any) => this.mapRun(row));
  }

  async listCandidates(runId: string): Promise<MatchCandidateRecord[]> {
    const result = await this.pool.request().input('runId', sql.UniqueIdentifier, runId).query(`SELECT ${MATCH_CANDIDATE_COLUMNS} FROM dbo.match_candidate WHERE run_id = @runId ORDER BY final_rank ASC, teacher_id ASC`);
    const rows = (result as any).recordset ?? (result as any).recordsets?.[0] ?? [];
    return rows.map((row: any) => this.mapCandidate(row));
  }

  /** 仅把 L4 精排快照合并进 match_run.param_snapshot.l4Ranking；不修改原始 L1-L3 参数键与 match_candidate 行。 */
  async saveRankingState(runId: string, rankingState: Record<string, unknown>): Promise<void> {
    const result = await this.pool.request()
      .input('runId', sql.UniqueIdentifier, runId)
      .input('rankingJson', sql.NVarChar(sql.MAX), JSON.stringify(rankingState))
      .query(`
        UPDATE dbo.match_run
        SET param_snapshot = JSON_MODIFY(param_snapshot, '$.l4Ranking', JSON_QUERY(@rankingJson))
        OUTPUT INSERTED.id
        WHERE id = @runId AND status = N'已完成' AND ISJSON(param_snapshot) = 1;
      `);
    const rows = (result as any).recordset ?? (result as any).recordsets?.[0] ?? [];
    if (rows.length === 0) throw new Error('MATCH_RUN_NOT_COMPLETED');
  }

  async loadTeacherCandidates(requirementId: string): Promise<TeacherMatchingSnapshot[]> {
    const result = await this.pool.request().input('requirementId', sql.UniqueIdentifier, requirementId).query(`
      SELECT u.id AS teacher_id, u.status AS user_status, u.credit_score,
        p.subjects, p.grade_range, p.service_modes, p.availability, p.school_tags, p.embedding,
        p.region_code, p.geo_lat, p.geo_lng, p.expected_price,
        CASE WHEN u.status = N'正常'
          AND p.region_code IS NOT NULL AND LTRIM(RTRIM(p.region_code)) <> N''
          AND p.education IS NOT NULL AND LTRIM(RTRIM(p.education)) <> N''
          AND p.experience IS NOT NULL AND LTRIM(RTRIM(p.experience)) <> N''
          AND ISJSON(p.subjects) = 1 AND EXISTS (SELECT 1 FROM OPENJSON(p.subjects))
          AND ISJSON(p.grade_range) = 1 AND EXISTS (SELECT 1 FROM OPENJSON(p.grade_range))
          AND ISJSON(p.service_modes) = 1 AND EXISTS (SELECT 1 FROM OPENJSON(p.service_modes))
          AND ISJSON(p.availability) = 1 AND EXISTS (SELECT 1 FROM OPENJSON(p.availability))
          AND (SELECT TOP 1 c.status FROM dbo.teacher_certification c WHERE c.user_id = u.id ORDER BY c.created_at DESC) = N'通过'
        THEN 1 ELSE 0 END AS is_listed,
        (SELECT TOP 1 c.status FROM dbo.teacher_certification c WHERE c.user_id = u.id ORDER BY c.created_at DESC) AS certification_status,
        (SELECT TOP 1 a.status FROM dbo.application a WHERE a.requirement_id = @requirementId AND a.teacher_id = u.id ORDER BY a.created_at DESC) AS application_status,
        CASE WHEN EXISTS (SELECT 1 FROM dbo.requirement_view v WHERE v.requirement_id = @requirementId AND v.teacher_id = u.id) THEN 1 ELSE 0 END AS viewed,
        CASE WHEN EXISTS (SELECT 1 FROM dbo.assignment s WHERE s.requirement_id = @requirementId AND s.teacher_id = u.id AND s.status IN (N'待家长确认', N'待教员确认', N'待押金', N'待支付', N'对接中')) THEN 1 ELSE 0 END AS has_active_assignment
      FROM dbo.[user] u JOIN dbo.teacher_profile p ON p.user_id = u.id
      WHERE u.role = N'教员'
    `);
    const rows = result.recordset ?? [];
    return rows.map((row: any): TeacherMatchingSnapshot => ({
      teacherId: String(row.teacher_id),
      status: String(row.user_status),
      subjects: parseJson(row.subjects, []),
      gradeRange: parseJson(row.grade_range, []),
      serviceModes: parseJson(row.service_modes, []),
      availability: parseJson(row.availability, []),
      regionCode: row.region_code == null ? null : String(row.region_code),
      geoLat: row.geo_lat == null ? null : Number(row.geo_lat),
      geoLng: row.geo_lng == null ? null : Number(row.geo_lng),
      expectedPrice: row.expected_price == null ? null : Number(row.expected_price),
      creditScore: row.credit_score == null ? 85 : Number(row.credit_score),
      certificationStatus: row.certification_status == null ? null : String(row.certification_status),
      isListed: Boolean(row.is_listed),
      schoolTags: parseJson(row.school_tags, []),
      applicationStatus: row.application_status == null ? null : String(row.application_status),
      viewed: Boolean(row.viewed),
      hasActiveAssignment: Boolean(row.has_active_assignment),
      gender: null,
      embedding: parseEmbedding(row.embedding)
    }));
  }

  private mapRun(row: any): MatchRunRecord {
    return {
      id: String(row.id), requirementId: String(row.requirement_id), inputVersion: Number(row.input_version),
      paramSnapshot: parseJson(row.param_snapshot, {}), embeddingModel: row.embedding_model ?? null, llmModel: row.llm_model ?? null,
      status: String(row.status) as MatchRunStatus, createdAt: Math.floor(new Date(row.created_at).getTime() / 1000),
      completedAt: row.completed_at == null ? null : Math.floor(new Date(row.completed_at).getTime() / 1000)
    };
  }

  private mapCandidate(row: any): MatchCandidateRecord {
    return {
      id: String(row.id), runId: String(row.run_id), teacherId: String(row.teacher_id), sawRank: Number(row.saw_rank), finalRank: Number(row.final_rank),
      totalScore: Number(row.total_score), subscores: parseJson(row.subscores, {}), reason: row.reason ?? null,
      warnings: parseJson(row.warnings, []), degradedFlags: parseJson(row.degraded_flags, []), outcome: String(row.outcome),
      outcomeAt: row.outcome_at == null ? null : Math.floor(new Date(row.outcome_at).getTime() / 1000)
    };
  }
}

export class SqlServerAssignmentRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async assign(input: { requirementId: string; teacherId: string; applicationId: string; quotedRate: number | null }): Promise<any> {
    const result = await this.pool.request()
      .input('requirementId', sql.UniqueIdentifier, input.requirementId)
      .input('teacherId', sql.UniqueIdentifier, input.teacherId)
      .input('applicationId', sql.UniqueIdentifier, input.applicationId)
      .input('quotedRate', sql.BigInt, input.quotedRate)
      .query(`
        SET XACT_ABORT ON; SET NOCOUNT ON; BEGIN TRANSACTION;
        DECLARE @requirementStatus nvarchar(16), @applicationStatus nvarchar(16), @id uniqueidentifier = NEWID();
        SELECT @requirementStatus = status FROM dbo.requirement WITH (UPDLOCK, HOLDLOCK) WHERE id = @requirementId;
        IF @requirementStatus IS NULL THROW 51201, N'REQUIREMENT_NOT_FOUND', 1;
        IF @requirementStatus <> N'已发布' THROW 51202, N'REQUIREMENT_NOT_READY', 1;
        SELECT @applicationStatus = status FROM dbo.application WITH (UPDLOCK, HOLDLOCK) WHERE id=@applicationId AND requirement_id=@requirementId AND teacher_id=@teacherId;
        IF @applicationStatus IS NULL THROW 51203, N'APPLICATION_NOT_FOUND', 1;
        IF @applicationStatus <> N'通过' THROW 51204, N'APPLICATION_NOT_ELIGIBLE', 1;
        IF EXISTS (SELECT 1 FROM dbo.assignment WITH (UPDLOCK,HOLDLOCK) WHERE requirement_id=@requirementId AND status IN (N'待家长确认',N'待教员确认',N'待押金',N'待支付',N'对接中')) THROW 51205, N'ASSIGNMENT_ALREADY_ACTIVE', 1;
        INSERT dbo.assignment(id,requirement_id,teacher_id,application_id,status,escrow_state,quoted_rate) VALUES(@id,@requirementId,@teacherId,@applicationId,N'待家长确认',N'未托管',@quotedRate);
        UPDATE dbo.requirement SET status=N'已锁定', version=version+1, updated_at=SYSUTCDATETIME() WHERE id=@requirementId AND status=N'已发布';
        IF @@ROWCOUNT <> 1 THROW 51206, N'REQUIREMENT_STATE_CONFLICT', 1;
        UPDATE dbo.application SET status=N'被指派', updated_at=SYSUTCDATETIME(), version=version+1 WHERE id=@applicationId AND status=N'通过';
        COMMIT TRANSACTION;
        SELECT id, requirement_id, teacher_id, application_id, status, escrow_state, quoted_rate, created_at, updated_at FROM dbo.assignment WHERE id=@id;
      `);
    const row = result.recordset?.[0];
    if (!row) throw new Error('ASSIGNMENT_NOT_CREATED');
    return { id:String(row.id), requirementId:String(row.requirement_id), teacherId:String(row.teacher_id), applicationId:String(row.application_id), status:String(row.status), escrowState:String(row.escrow_state), quotedRate:row.quoted_rate == null ? null : Number(row.quoted_rate), createdAt:Math.floor(new Date(row.created_at).getTime()/1000), updatedAt:Math.floor(new Date(row.updated_at).getTime()/1000) };
  }

  async confirm(assignmentId: string, actor: 'parent' | 'teacher', actorId: string): Promise<any> {
    const column = actor === 'parent' ? 'parent_confirmed_at' : 'teacher_confirmed_at';
    const from = actor === 'parent' ? '待家长确认' : '待教员确认';
    const to = actor === 'parent' ? '待教员确认' : '待支付';
    const owner = actor === 'parent' ? 'JOIN dbo.requirement req ON req.id=a.requirement_id WHERE a.id=@id AND req.parent_id=@actorId' : 'WHERE a.id=@id AND a.teacher_id=@actorId';
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, assignmentId).input('actorId', sql.UniqueIdentifier, actorId).query(`
      SET XACT_ABORT ON; BEGIN TRANSACTION;
      DECLARE @status nvarchar(16); SELECT @status=a.status FROM dbo.assignment a WITH (UPDLOCK,HOLDLOCK) ${owner};
      IF @status IS NULL THROW 51220, N'ASSIGNMENT_NOT_FOUND', 1;
      IF @status <> N'${from}' THROW 51221, N'ASSIGNMENT_STATE_CONFLICT', 1;
      IF DATEDIFF(HOUR,(SELECT created_at FROM dbo.assignment WHERE id=@id),SYSUTCDATETIME()) >= 72 THROW 51222, N'ASSIGNMENT_CONFIRM_EXPIRED', 1;
      UPDATE dbo.assignment SET status=N'${to}', ${column}=SYSUTCDATETIME(), updated_at=SYSUTCDATETIME(), version=version+1 WHERE id=@id AND status=N'${from}';
      COMMIT TRANSACTION; SELECT id,requirement_id,teacher_id,application_id,status,escrow_state,quoted_rate,created_at,updated_at FROM dbo.assignment WHERE id=@id;
    `);
    const row=result.recordset?.[0]; if(!row) throw new Error('ASSIGNMENT_NOT_FOUND'); return this.mapAssignment(row);
  }

  async reject(assignmentId: string, actorId: string): Promise<any> {
    const result=await this.pool.request().input('id',sql.UniqueIdentifier,assignmentId).input('actorId',sql.UniqueIdentifier,actorId).query(`
      SET XACT_ABORT ON; BEGIN TRANSACTION;
      UPDATE dbo.assignment SET status=N'已终止',close_requested_at=SYSUTCDATETIME(),updated_at=SYSUTCDATETIME(),version=version+1 WHERE id=@id AND status IN (N'待家长确认',N'待教员确认');
      IF @@ROWCOUNT<>1 THROW 51221,N'ASSIGNMENT_STATE_CONFLICT',1; COMMIT TRANSACTION;
      SELECT id,requirement_id,teacher_id,application_id,status,escrow_state,quoted_rate,created_at,updated_at FROM dbo.assignment WHERE id=@id;
    `); const row=result.recordset?.[0]; if(!row) throw new Error('ASSIGNMENT_NOT_FOUND'); return this.mapAssignment(row);
  }

  async expireTimeouts(): Promise<number> {
    const result=await this.pool.request().query("UPDATE dbo.assignment SET status=N'已终止',close_requested_at=SYSUTCDATETIME(),updated_at=SYSUTCDATETIME(),version=version+1 WHERE status IN (N'待家长确认',N'待教员确认') AND DATEDIFF(DAY,created_at,SYSUTCDATETIME()) >= 5");
    return Number(result.rowsAffected?.[0] ?? 0);
  }

  private mapAssignment(row:any){return {id:String(row.id),requirementId:String(row.requirement_id),teacherId:String(row.teacher_id),applicationId:String(row.application_id),status:String(row.status),escrowState:String(row.escrow_state),quotedRate:row.quoted_rate==null?null:Number(row.quoted_rate),createdAt:Math.floor(new Date(row.created_at).getTime()/1000),updatedAt:Math.floor(new Date(row.updated_at).getTime()/1000)}}
}

export class SqlServerChannelProfileRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async list(): Promise<ChannelProfileRecord[]> {
    const result = await this.pool.request().query(`SELECT id, provider_code, account_ref, environment, capabilities, webhook_secret_ref, status, effective_at, expire_at, created_by, updated_by, created_at FROM dbo.channel_profile ORDER BY created_at DESC`);
    return result.recordset.map((row: any) => this.map(row));
  }

  async getById(id: string): Promise<ChannelProfileRecord | undefined> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, id).query(`SELECT id, provider_code, account_ref, environment, capabilities, webhook_secret_ref, status, effective_at, expire_at, created_by, updated_by, created_at FROM dbo.channel_profile WHERE id=@id`);
    return result.recordset[0] ? this.map(result.recordset[0]) : undefined;
  }

  async save(record: ChannelProfileRecord): Promise<ChannelProfileRecord> {
    const result = await this.pool.request()
      .input('id', sql.UniqueIdentifier, record.id)
      .input('providerCode', sql.VarChar(64), record.providerCode)
      .input('accountRef', sql.VarChar(128), record.accountRef)
      .input('environment', sql.VarChar(16), record.environment)
      .input('capabilities', sql.NVarChar(sql.MAX), JSON.stringify(record.capabilities))
      .input('webhookSecretRef', sql.VarChar(128), record.webhookSecretRef)
      .input('status', sql.NVarChar(16), record.status)
      .input('effectiveAt', sql.DateTime2, record.effectiveAt == null ? null : new Date(record.effectiveAt * 1000))
      .input('expireAt', sql.DateTime2, record.expireAt == null ? null : new Date(record.expireAt * 1000))
      .input('createdBy', sql.UniqueIdentifier, record.createdBy)
      .input('updatedBy', sql.UniqueIdentifier, record.updatedBy)
      .query(`INSERT INTO dbo.channel_profile (id, provider_code, account_ref, environment, capabilities, webhook_secret_ref, status, effective_at, expire_at, created_by, updated_by) VALUES (@id,@providerCode,@accountRef,@environment,@capabilities,@webhookSecretRef,@status,@effectiveAt,@expireAt,@createdBy,@updatedBy); SELECT id, provider_code, account_ref, environment, capabilities, webhook_secret_ref, status, effective_at, expire_at, created_by, updated_by, created_at FROM dbo.channel_profile WHERE id=@id`);
    return this.map(result.recordset[0]);
  }

  async update(id: string, patch: Omit<ChannelProfileRecord, 'id' | 'createdAt'>): Promise<ChannelProfileRecord | undefined> {
    const result = await this.pool.request()
      .input('id', sql.UniqueIdentifier, id)
      .input('providerCode', sql.VarChar(64), patch.providerCode)
      .input('accountRef', sql.VarChar(128), patch.accountRef)
      .input('environment', sql.VarChar(16), patch.environment)
      .input('capabilities', sql.NVarChar(sql.MAX), JSON.stringify(patch.capabilities))
      .input('webhookSecretRef', sql.VarChar(128), patch.webhookSecretRef)
      .input('status', sql.NVarChar(16), patch.status)
      .input('effectiveAt', sql.DateTime2, patch.effectiveAt == null ? null : new Date(patch.effectiveAt * 1000))
      .input('expireAt', sql.DateTime2, patch.expireAt == null ? null : new Date(patch.expireAt * 1000))
      .input('updatedBy', sql.UniqueIdentifier, patch.updatedBy)
      .query(`UPDATE dbo.channel_profile SET provider_code=@providerCode, account_ref=@accountRef, environment=@environment, capabilities=@capabilities, webhook_secret_ref=@webhookSecretRef, status=@status, effective_at=@effectiveAt, expire_at=@expireAt, updated_by=@updatedBy WHERE id=@id; SELECT id, provider_code, account_ref, environment, capabilities, webhook_secret_ref, status, effective_at, expire_at, created_by, updated_by, created_at FROM dbo.channel_profile WHERE id=@id`);
    return result.recordset[0] ? this.map(result.recordset[0]) : undefined;
  }

  private map(row: any): ChannelProfileRecord {
    return { id: String(row.id), providerCode: String(row.provider_code), accountRef: row.account_ref == null ? null : String(row.account_ref), environment: row.environment, capabilities: JSON.parse(String(row.capabilities)), webhookSecretRef: row.webhook_secret_ref == null ? null : String(row.webhook_secret_ref), status: row.status, effectiveAt: row.effective_at ? Math.floor(new Date(row.effective_at).getTime() / 1000) : null, expireAt: row.expire_at ? Math.floor(new Date(row.expire_at).getTime() / 1000) : null, createdBy: row.created_by ? String(row.created_by) : null, updatedBy: row.updated_by ? String(row.updated_by) : null, createdAt: Math.floor(new Date(row.created_at).getTime() / 1000) };
  }
}

export class SqlServerDepositAccountRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async getByRequirement(parentId: string, requirementId: string): Promise<DepositAccountRecord | undefined> {
    const result = await this.pool.request().input('parentId', sql.UniqueIdentifier, parentId).input('requirementId', sql.UniqueIdentifier, requirementId).query('SELECT TOP 1 id, requirement_id, parent_id, quota_base, frozen_amount, state, updated_at FROM dbo.deposit_account WHERE parent_id=@parentId AND requirement_id=@requirementId');
    return result.recordset[0] ? this.map(result.recordset[0]) : undefined;
  }

  async ensure(parentId: string, requirementId: string, requiredAmountFen: bigint, confirmedAmountFen: bigint): Promise<{ account: DepositAccountRecord; deltaFen: bigint; sufficient: boolean }> {
    if (requiredAmountFen <= 0n || confirmedAmountFen < 0n) throw new Error('DEPOSIT_AMOUNT_INVALID');
    const transaction = new sql.Transaction(this.pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const existing = await new sql.Request(transaction).input('parentId', sql.UniqueIdentifier, parentId).input('requirementId', sql.UniqueIdentifier, requirementId).query('SELECT TOP 1 id, requirement_id, parent_id, quota_base, frozen_amount, state, updated_at FROM dbo.deposit_account WITH (UPDLOCK,HOLDLOCK) WHERE parent_id=@parentId AND requirement_id=@requirementId');
      const row = existing.recordset[0];
      const id = row ? String(row.id) : randomUUID();
      const previous = row ? BigInt(row.frozen_amount) : 0n;
      const sufficient = confirmedAmountFen >= requiredAmountFen;
      const state = sufficient ? '已冻结' : '待冻结';
      const result = await new sql.Request(transaction).input('id', sql.UniqueIdentifier, id).input('parentId', sql.UniqueIdentifier, parentId).input('requirementId', sql.UniqueIdentifier, requirementId).input('quotaBase', sql.BigInt, requiredAmountFen).input('frozenAmount', sql.BigInt, sufficient ? requiredAmountFen : confirmedAmountFen).input('state', sql.VarChar(16), state).query(row ? 'UPDATE dbo.deposit_account SET quota_base=@quotaBase, frozen_amount=@frozenAmount, state=@state, updated_at=SYSUTCDATETIME() WHERE id=@id; SELECT id, requirement_id, parent_id, quota_base, frozen_amount, state, updated_at FROM dbo.deposit_account WHERE id=@id' : 'INSERT dbo.deposit_account(id, requirement_id, parent_id, quota_base, frozen_amount, state) VALUES(@id,@requirementId,@parentId,@quotaBase,@frozenAmount,@state); SELECT id, requirement_id, parent_id, quota_base, frozen_amount, state, updated_at FROM dbo.deposit_account WHERE id=@id');
      await transaction.commit();
      return { account: this.map(result.recordset[0]), deltaFen: requiredAmountFen - previous, sufficient };
    } catch (error) { await transaction.rollback(); throw error; }
  }

  private map(row: any): DepositAccountRecord { return { id: String(row.id), requirementId: String(row.requirement_id), parentId: String(row.parent_id), quotaBaseFen: BigInt(row.quota_base), frozenAmountFen: BigInt(row.frozen_amount), state: row.state, updatedAt: Math.floor(new Date(row.updated_at).getTime() / 1000) }; }
}

export class SqlServerEscrowRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async get(assignmentId: string): Promise<EscrowRecord | undefined> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, assignmentId).query(`SELECT a.id, a.requirement_id, a.teacher_id, a.status, a.escrow_state, a.info_fee_amount, r.parent_id, r.region_code, r.address_detail_enc, p.phone_enc AS parent_phone, t.phone_enc AS teacher_phone FROM dbo.assignment a JOIN dbo.requirement r ON r.id=a.requirement_id JOIN dbo.[user] p ON p.id=r.parent_id JOIN dbo.[user] t ON t.id=a.teacher_id WHERE a.id=@id`);
    return result.recordset[0] ? this.map(result.recordset[0]) : undefined;
  }

  async confirm(assignmentId: string, amountFen: bigint, idempotencyKey: string, channelTxnId: string): Promise<EscrowRecord> {
    if (amountFen <= 0n || !idempotencyKey || !channelTxnId) throw new Error('ESCROW_INPUT_INVALID');
    const transaction = new sql.Transaction(this.pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const existing = await new sql.Request(transaction).input('key', sql.VarChar(160), idempotencyKey).query('SELECT TOP 1 assignment_id FROM dbo.settlement_log WITH (UPDLOCK,HOLDLOCK) WHERE idempotency_key=@key');
      if (!existing.recordset[0]) {
        const locked = await new sql.Request(transaction).input('id', sql.UniqueIdentifier, assignmentId).query("SELECT TOP 1 status, escrow_state FROM dbo.assignment WITH (UPDLOCK,HOLDLOCK) WHERE id=@id");
        if (!locked.recordset[0]) throw new Error('ASSIGNMENT_NOT_FOUND');
        if (locked.recordset[0].status !== '待支付' || locked.recordset[0].escrow_state !== '未托管') throw new Error('ESCROW_STATE_CONFLICT');
        await new sql.Request(transaction).input('id', sql.UniqueIdentifier, assignmentId).input('amount', sql.BigInt, amountFen).query("UPDATE dbo.assignment SET info_fee_amount=@amount, escrow_state=N'托管中', status=N'对接中', updated_at=SYSUTCDATETIME(), version=version+1 WHERE id=@id AND status=N'待支付' AND escrow_state=N'未托管'");
        await new sql.Request(transaction).input('assignmentId', sql.UniqueIdentifier, assignmentId).input('amount', sql.BigInt, amountFen).input('key', sql.VarChar(160), idempotencyKey).input('channelRef', sql.VarChar(128), channelTxnId).query("INSERT dbo.settlement_log(ref_type, assignment_id, track, action, amount, trigger_event, idempotency_key, channel_ref) VALUES(N'assignment',@assignmentId,N'信息费',N'托管',@amount,N'ESCROW_CONFIRMED',@key,@channelRef)");
      }
      await transaction.commit();
      const record = await this.get(assignmentId);
      if (!record) throw new Error('ASSIGNMENT_NOT_FOUND');
      return record;
    } catch (error) { await transaction.rollback(); throw error; }
  }

  private map(row: any): EscrowRecord { return { assignmentId: String(row.id), requirementId: String(row.requirement_id), parentId: String(row.parent_id), teacherId: String(row.teacher_id), escrowState: row.escrow_state, assignmentStatus: String(row.status), infoFeeAmountFen: row.info_fee_amount == null ? null : BigInt(row.info_fee_amount), idempotencyKey: null, channelTxnId: null, parentPhone: row.parent_phone == null ? null : String(row.parent_phone), teacherPhone: row.teacher_phone == null ? null : String(row.teacher_phone), regionCode: row.region_code == null ? null : String(row.region_code), addressDetail: row.address_detail_enc == null ? null : String(row.address_detail_enc) }; }
}

export class SqlServerTrialSessionRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async create(input: { assignmentId: string; parentId: string; scheduledAt: number; hourlyRateAnchorFen: bigint; confirmedDepositFen: bigint; serviceFeePaidFen?: bigint }): Promise<TrialSessionRecord> {
    if (!Number.isFinite(input.scheduledAt) || input.scheduledAt <= Math.floor(Date.now() / 1000)) throw new Error('TRIAL_TIME_INVALID');
    const transaction = new sql.Transaction(this.pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const assignment = await new sql.Request(transaction).input('id', sql.UniqueIdentifier, input.assignmentId).input('parentId', sql.UniqueIdentifier, input.parentId).query(`SELECT TOP 1 a.id, a.requirement_id, a.teacher_id, a.status, a.quoted_rate, r.parent_id FROM dbo.assignment a JOIN dbo.requirement r ON r.id=a.requirement_id WHERE a.id=@id AND r.parent_id=@parentId`);
      const row = assignment.recordset[0];
      if (!row) throw new Error('ASSIGNMENT_NOT_FOUND');
      if (row.status !== '对接中') throw new Error('ASSIGNMENT_NOT_READY');
      const deposit = await new sql.Request(transaction).input('requirementId', sql.UniqueIdentifier, row.requirement_id).query("SELECT TOP 1 frozen_amount, quota_base, state FROM dbo.deposit_account WITH (UPDLOCK,HOLDLOCK) WHERE requirement_id=@requirementId");
      if (!deposit.recordset[0] || deposit.recordset[0].state !== '已冻结' || BigInt(deposit.recordset[0].frozen_amount) !== input.hourlyRateAnchorFen) throw new Error('DEPOSIT_NOT_SUFFICIENT');
      const count = await new sql.Request(transaction).input('requirementId', sql.UniqueIdentifier, row.requirement_id).query('SELECT COUNT(*) AS total FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id WHERE a.requirement_id=@requirementId');
      const retryCount = Number(count.recordset[0].total);
      const requiredFee = retryCount >= 2 ? 4000n : 0n;
      if (requiredFee > 0n && (input.serviceFeePaidFen ?? 0n) !== requiredFee) throw new Error('RETRY_SERVICE_FEE_REQUIRED');
      const conflict = await new sql.Request(transaction).input('teacherId', sql.UniqueIdentifier, row.teacher_id).input('parentId', sql.UniqueIdentifier, input.parentId).input('scheduledAt', sql.DateTime2, new Date(input.scheduledAt * 1000)).query(`SELECT TOP 1 ts.id FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id JOIN dbo.requirement r ON r.id=a.requirement_id WHERE (a.teacher_id=@teacherId OR r.parent_id=@parentId) AND ABS(DATEDIFF(MINUTE,ts.scheduled_at,@scheduledAt)) < 120 AND ts.state NOT IN ('已结束','已取消')`);
      if (conflict.recordset[0]) throw new Error('TRIAL_TIME_CONFLICT');
      const id = randomUUID();
      const result = await new sql.Request(transaction).input('id', sql.UniqueIdentifier, id).input('assignmentId', sql.UniqueIdentifier, input.assignmentId).input('rate', sql.BigInt, input.hourlyRateAnchorFen).input('scheduledAt', sql.DateTime2, new Date(input.scheduledAt * 1000)).query(`INSERT dbo.trial_session(id, assignment_id, scheduled_at, hourly_rate_anchor) VALUES(@id,@assignmentId,@scheduledAt,@rate); SELECT id, assignment_id, scheduled_at, hourly_rate_anchor, reschedule_count, state, created_at FROM dbo.trial_session WHERE id=@id`);
      await transaction.commit();
      return this.map(result.recordset[0], requiredFee);
    } catch (error) { await transaction.rollback(); throw error; }
  }

  async start(sessionId: string, userId: string, role: '家长' | '教员', now = Math.floor(Date.now() / 1000)): Promise<TrialSessionRecord> {
    const column = role === '家长' ? 'started_at_parent' : 'started_at_tutor';
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, sessionId).input('userId', sql.UniqueIdentifier, userId).input('now', sql.DateTime2, new Date(now * 1000)).query(`UPDATE ts SET ${column}=COALESCE(${column},@now), updated_at=SYSUTCDATETIME() FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id JOIN dbo.requirement r ON r.id=a.requirement_id WHERE ts.id=@id AND ((@userId=r.parent_id AND @userId IS NOT NULL) OR (@userId=a.teacher_id AND @userId IS NOT NULL)) AND ts.state=N'待开课'; UPDATE dbo.trial_session SET state=N'试课中·第1小时', updated_at=SYSUTCDATETIME() WHERE id=@id AND state=N'待开课' AND started_at_parent IS NOT NULL AND started_at_tutor IS NOT NULL; SELECT ts.id,ts.assignment_id,ts.scheduled_at,ts.hourly_rate_anchor,ts.reschedule_count,ts.state,ts.created_at FROM dbo.trial_session ts WHERE ts.id=@id`);
    if (!result.recordset[0]) throw new Error('TRIAL_START_NOT_ALLOWED');
    return this.map(result.recordset[0], 0n);
  }

  async expireStartWindow(sessionId: string, now = Math.floor(Date.now() / 1000)): Promise<TrialSessionRecord> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, sessionId).input('now', sql.DateTime2, new Date(now * 1000)).query(`UPDATE ts SET state=CASE WHEN started_at_parent IS NOT NULL AND started_at_tutor IS NULL THEN N'已取消(S6挂起)' WHEN started_at_parent IS NULL AND started_at_tutor IS NOT NULL THEN N'已取消(S6b)' ELSE N'已取消(F7)' END, ended_at=SYSUTCDATETIME(), updated_at=SYSUTCDATETIME() FROM dbo.trial_session ts WHERE ts.id=@id AND ts.state=N'待开课' AND ts.scheduled_at <= DATEADD(MINUTE,-15,@now); SELECT id,assignment_id,scheduled_at,hourly_rate_anchor,reschedule_count,state,created_at FROM dbo.trial_session WHERE id=@id`);
    if (!result.recordset[0]) throw new Error('TRIAL_START_WINDOW_NOT_EXPIRED');
    return this.map(result.recordset[0], 0n);
  }

  async openBoundary(sessionId: string, now = Math.floor(Date.now() / 1000)): Promise<TrialSessionRecord> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, sessionId).input('now', sql.DateTime2, new Date(now * 1000)).query("UPDATE dbo.trial_session SET state=N'待边界确认', boundary_at=@now, updated_at=SYSUTCDATETIME() WHERE id=@id AND state=N'试课中·第1小时' AND (started_at_parent IS NOT NULL AND started_at_tutor IS NOT NULL) AND DATEDIFF(MINUTE, COALESCE(started_at_parent,started_at_tutor), @now) >= 60; SELECT id,assignment_id,scheduled_at,hourly_rate_anchor,reschedule_count,state,created_at FROM dbo.trial_session WHERE id=@id");
    if (!result.recordset[0]) throw new Error('BOUNDARY_NOT_READY');
    return this.map(result.recordset[0], 0n);
  }

  async continueBoundary(sessionId: string, userId: string, role: '家长' | '教员', now = Math.floor(Date.now() / 1000)): Promise<TrialSessionRecord> {
    const column = role === '家长' ? 'boundary_agree_parent' : 'boundary_agree_tutor';
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, sessionId).input('userId', sql.UniqueIdentifier, userId).input('now', sql.DateTime2, new Date(now * 1000)).query(`UPDATE ts SET ${column}=COALESCE(${column},@now), updated_at=SYSUTCDATETIME() FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id JOIN dbo.requirement r ON r.id=a.requirement_id WHERE ts.id=@id AND ts.state=N'待边界确认' AND (@userId=r.parent_id OR @userId=a.teacher_id); UPDATE dbo.trial_session SET state=N'试课中·第2小时', hour2_started_at=(SELECT MAX(v) FROM (VALUES(started_at_parent), (started_at_tutor), (boundary_agree_parent), (boundary_agree_tutor)) AS x(v)), updated_at=SYSUTCDATETIME() WHERE id=@id AND state=N'待边界确认' AND boundary_agree_parent IS NOT NULL AND boundary_agree_tutor IS NOT NULL; SELECT id,assignment_id,scheduled_at,hourly_rate_anchor,reschedule_count,state,created_at FROM dbo.trial_session WHERE id=@id`);
    if (!result.recordset[0]) throw new Error('BOUNDARY_NOT_READY');
    return this.map(result.recordset[0], 0n);
  }

  async expireBoundary(sessionId: string, now = Math.floor(Date.now() / 1000)): Promise<TrialSessionRecord> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, sessionId).input('now', sql.DateTime2, new Date(now * 1000)).query("UPDATE dbo.trial_session SET state=N'已结束(S2)', ended_at=SYSUTCDATETIME(), updated_at=SYSUTCDATETIME() WHERE id=@id AND state=N'待边界确认' AND boundary_at <= DATEADD(MINUTE,-10,@now); SELECT id,assignment_id,scheduled_at,hourly_rate_anchor,reschedule_count,state,created_at FROM dbo.trial_session WHERE id=@id");
    if (!result.recordset[0]) throw new Error('BOUNDARY_WINDOW_NOT_EXPIRED');
    return this.map(result.recordset[0], 0n);
  }

  async parentStopSecondHour(sessionId: string, userId: string, now = Math.floor(Date.now() / 1000)): Promise<TrialSessionRecord> {
    return this.endSecondHour(sessionId, userId, '家长', '已结束·待支付', now);
  }

  async teacherEarlyEnd(sessionId: string, userId: string, now = Math.floor(Date.now() / 1000)): Promise<TrialSessionRecord> {
    return this.endSecondHour(sessionId, userId, '教员', '已结束·未签约(S7)', now);
  }

  async expireSecondHour(sessionId: string, now = Math.floor(Date.now() / 1000)): Promise<TrialSessionRecord> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, sessionId).input('now', sql.DateTime2, new Date(now * 1000)).query("UPDATE dbo.trial_session SET state=N'已结束·待支付', ended_at=SYSUTCDATETIME(), ended_by=N'系统', arrears_claim_deadline=DATEADD(HOUR,24,SYSUTCDATETIME()), updated_at=SYSUTCDATETIME() WHERE id=@id AND state=N'试课中·第2小时' AND hour2_started_at <= DATEADD(MINUTE,-60,@now); SELECT id,assignment_id,scheduled_at,hourly_rate_anchor,reschedule_count,state,created_at FROM dbo.trial_session WHERE id=@id");
    if (!result.recordset[0]) throw new Error('SECOND_HOUR_NOT_EXPIRED');
    return this.map(result.recordset[0], 0n);
  }

  private async endSecondHour(sessionId: string, userId: string, role: '家长' | '教员', state: string, now: number): Promise<TrialSessionRecord> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, sessionId).input('userId', sql.UniqueIdentifier, userId).input('now', sql.DateTime2, new Date(now * 1000)).query(`UPDATE ts SET state=N'${state}', ended_at=@now, ended_by=N'${role}', arrears_claim_deadline=CASE WHEN N'${state}'=N'已结束·待支付' THEN DATEADD(HOUR,24,@now) ELSE NULL END, updated_at=SYSUTCDATETIME() FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id JOIN dbo.requirement r ON r.id=a.requirement_id WHERE ts.id=@id AND ts.state=N'试课中·第2小时' AND ((@userId=r.parent_id AND N'${role}'=N'家长') OR (@userId=a.teacher_id AND N'${role}'=N'教员')); SELECT id,assignment_id,scheduled_at,hourly_rate_anchor,reschedule_count,state,created_at FROM dbo.trial_session WHERE id=@id`);
    if (!result.recordset[0]) throw new Error('SECOND_HOUR_ACTION_NOT_ALLOWED');
    return this.map(result.recordset[0], 0n);
  }

  private map(row: any, fee: bigint): TrialSessionRecord { return { id: String(row.id), assignmentId: String(row.assignment_id), scheduledAt: Math.floor(new Date(row.scheduled_at).getTime() / 1000), hourlyRateAnchorFen: BigInt(row.hourly_rate_anchor), rescheduleCount: Number(row.reschedule_count), state: String(row.state), retryServiceFeeFen: fee, createdAt: Math.floor(new Date(row.created_at).getTime() / 1000) }; }
}

export class SqlServerTrialSessionEventRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}
  async append(input: { sessionId: string; eventType: string; actorId?: string | null; actorRole: string; fromState?: string | null; toState?: string | null; payload?: Record<string, unknown> | null }): Promise<TrialSessionEventRecord> {
    const id = randomUUID();
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, id).input('sessionId', sql.UniqueIdentifier, input.sessionId).input('eventType', sql.VarChar(32), input.eventType).input('actorId', sql.UniqueIdentifier, input.actorId ?? null).input('actorRole', sql.NVarChar(16), input.actorRole).input('fromState', sql.VarChar(32), input.fromState ?? null).input('toState', sql.VarChar(32), input.toState ?? null).input('payload', sql.NVarChar(sql.MAX), input.payload == null ? null : JSON.stringify(input.payload)).query('INSERT dbo.session_event(id,session_id,event_type,actor_id,actor_role,from_state,to_state,payload) VALUES(@id,@sessionId,@eventType,@actorId,@actorRole,@fromState,@toState,@payload); SELECT id,session_id,event_type,actor_id,actor_role,from_state,to_state,payload,created_at FROM dbo.session_event WHERE id=@id');
    return this.map(result.recordset[0]);
  }
  async list(sessionId: string): Promise<TrialSessionEventRecord[]> { const result = await this.pool.request().input('sessionId', sql.UniqueIdentifier, sessionId).query('SELECT id,session_id,event_type,actor_id,actor_role,from_state,to_state,payload,created_at FROM dbo.session_event WHERE session_id=@sessionId ORDER BY created_at ASC,id ASC'); return result.recordset.map((row: any) => this.map(row)); }
  private map(row: any): TrialSessionEventRecord { return { id: String(row.id), sessionId: String(row.session_id), eventType: String(row.event_type), actorId: row.actor_id ? String(row.actor_id) : null, actorRole: String(row.actor_role), fromState: row.from_state == null ? null : String(row.from_state), toState: row.to_state == null ? null : String(row.to_state), payload: row.payload == null ? null : JSON.parse(String(row.payload)), createdAt: Math.floor(new Date(row.created_at).getTime() / 1000) }; }
}

export class SqlServerLessonPaymentRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}
  async pay(input: { sessionId: string; parentId: string; channelTxnId: string }): Promise<LessonPaymentRecord> {
    const transaction = new sql.Transaction(this.pool); await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const session = await new sql.Request(transaction).input('sessionId', sql.UniqueIdentifier, input.sessionId).input('parentId', sql.UniqueIdentifier, input.parentId).query("SELECT TOP 1 ts.id,ts.pay_state,ts.hourly_rate_anchor,a.teacher_id,r.parent_id FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id JOIN dbo.requirement r ON r.id=a.requirement_id WHERE ts.id=@sessionId AND r.parent_id=@parentId AND ts.state=N'已结束·待支付'");
      const row = session.recordset[0]; if (!row) throw new Error('PAYMENT_NOT_ALLOWED');
      const existing = await new sql.Request(transaction).input('sessionId', sql.UniqueIdentifier, input.sessionId).query('SELECT TOP 1 id,session_id,parent_id,teacher_id,hourly_rate,amount,channel_txn_id,state,paid_at FROM dbo.lesson_payment WHERE session_id=@sessionId');
      if (existing.recordset[0]) { await transaction.commit(); return this.map(existing.recordset[0], null, null); }
      const id = randomUUID();
      const result = await new sql.Request(transaction).input('id', sql.UniqueIdentifier, id).input('sessionId', sql.UniqueIdentifier, input.sessionId).input('parentId', sql.UniqueIdentifier, input.parentId).input('teacherId', sql.UniqueIdentifier, row.teacher_id).input('rate', sql.BigInt, row.hourly_rate_anchor).input('amount', sql.BigInt, row.hourly_rate_anchor).input('channelTxnId', sql.VarChar(128), input.channelTxnId).query("INSERT dbo.lesson_payment(id,session_id,parent_id,teacher_id,hourly_rate,amount,channel_txn_id,state,paid_at) VALUES(@id,@sessionId,@parentId,@teacherId,@rate,@amount,@channelTxnId,N'已支付',SYSUTCDATETIME()); UPDATE dbo.trial_session SET pay_state=N'已付', paid_at=SYSUTCDATETIME(), fund_finalized=1, updated_at=SYSUTCDATETIME() WHERE id=@sessionId AND state=N'已结束·待支付'; SELECT id,session_id,parent_id,teacher_id,hourly_rate,amount,channel_txn_id,state,paid_at FROM dbo.lesson_payment WHERE id=@id");
      await transaction.commit(); return this.map(result.recordset[0], null, null);
    } catch (error) { await transaction.rollback(); throw error; }
  }
  async get(sessionId: string): Promise<LessonPaymentRecord | undefined> { const result = await this.pool.request().input('sessionId', sql.UniqueIdentifier, sessionId).query('SELECT TOP 1 id,session_id,parent_id,teacher_id,hourly_rate,amount,channel_txn_id,state,paid_at FROM dbo.lesson_payment WHERE session_id=@sessionId'); return result.recordset[0] ? this.map(result.recordset[0], null, null) : undefined; }
  async remindOverdue(sessionId: string, now = Math.floor(Date.now() / 1000)): Promise<LessonPaymentRecord> { const result = await this.pool.request().input('sessionId', sql.UniqueIdentifier, sessionId).input('now', sql.DateTime2, new Date(now * 1000)).query("UPDATE dbo.trial_session SET arrears_claim_deadline=COALESCE(arrears_claim_deadline,SYSUTCDATETIME()), updated_at=SYSUTCDATETIME() WHERE id=@sessionId AND state=N'已结束·待支付' AND pay_state=N'未付' AND arrears_claim_deadline <= @now; SELECT TOP 1 ts.id,ts.pay_state,ts.hourly_rate_anchor,a.teacher_id,r.parent_id FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id JOIN dbo.requirement r ON r.id=a.requirement_id WHERE ts.id=@sessionId"); if (!result.recordset[0]) throw new Error('PAYMENT_GRACE_NOT_EXPIRED'); const row=result.recordset[0]; return { id:'',sessionId:String(row.id),parentId:String(row.parent_id),teacherId:String(row.teacher_id),hourlyRateFen:BigInt(row.hourly_rate_anchor),amountFen:BigInt(row.hourly_rate_anchor),channelTxnId:null,state:'待申报',paidAt:null,graceDeadline:now,reminderSentAt:now }; }
  private map(row: any, graceDeadline: number | null, reminderSentAt: number | null): LessonPaymentRecord { return { id:String(row.id),sessionId:String(row.session_id),parentId:String(row.parent_id),teacherId:String(row.teacher_id),hourlyRateFen:BigInt(row.hourly_rate),amountFen:BigInt(row.amount),channelTxnId:row.channel_txn_id == null ? null : String(row.channel_txn_id),state:String(row.state),paidAt:row.paid_at ? Math.floor(new Date(row.paid_at).getTime()/1000) : null,graceDeadline,reminderSentAt }; }
}

export class SqlServerArrearsRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}
  async claim(sessionId: string, teacherId: string, now = Math.floor(Date.now()/1000)): Promise<ArrearsReviewRecord> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, sessionId).input('teacherId', sql.UniqueIdentifier, teacherId).input('now', sql.DateTime2, new Date(now*1000)).query("UPDATE ts SET state=N'待欠费复核', declared_tutor=N'失败', arrears_review_deadline=DATEADD(HOUR,24,@now), updated_at=SYSUTCDATETIME() FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id WHERE ts.id=@id AND a.teacher_id=@teacherId AND ts.state IN (N'待申报',N'已结束·待支付') AND ts.pay_state=N'未付' AND (ts.arrears_claim_deadline IS NULL OR ts.arrears_claim_deadline >= @now); SELECT id,state,pay_state,declared_tutor,arrears_claim_deadline,arrears_review_deadline FROM dbo.trial_session WHERE id=@id");
    if (!result.recordset[0]) throw new Error('ARREARS_CLAIM_NOT_ALLOWED'); return this.map(result.recordset[0], null, null);
  }
  async review(sessionId: string, adminId: string, decision: '已支付'|'应付'|'免付', now = Math.floor(Date.now()/1000)): Promise<ArrearsReviewRecord> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, sessionId).input('adminId', sql.UniqueIdentifier, adminId).input('decision', sql.NVarChar(16), decision).input('now', sql.DateTime2, new Date(now*1000)).query("UPDATE dbo.trial_session SET state=CASE WHEN @decision=N'应付' THEN N'待申报' ELSE N'已结束·已核实' END, pay_state=CASE WHEN @decision=N'已支付' THEN N'已付' WHEN @decision=N'免付' THEN N'免付' ELSE pay_state END, counter_state=@decision, arrears_review_deadline=NULL, updated_at=SYSUTCDATETIME() WHERE id=@id AND state=N'待欠费复核' AND arrears_review_deadline >= @now; SELECT id,state,pay_state,declared_tutor,arrears_claim_deadline,arrears_review_deadline,counter_state FROM dbo.trial_session WHERE id=@id");
    if (!result.recordset[0]) throw new Error('ARREARS_REVIEW_NOT_ALLOWED'); return this.map(result.recordset[0], decision, now);
  }
  private map(row:any, decision:string|null, reviewedAt:number|null): ArrearsReviewRecord { return { sessionId:String(row.id), state:String(row.state), payState:String(row.pay_state), declaredTutor:row.declared_tutor==null?null:String(row.declared_tutor), arrearsClaimDeadline:row.arrears_claim_deadline?Math.floor(new Date(row.arrears_claim_deadline).getTime()/1000):null, arrearsReviewDeadline:row.arrears_review_deadline?Math.floor(new Date(row.arrears_review_deadline).getTime()/1000):null, reviewDecision:decision, reviewedAt }; }
}

export class SqlServerW1SettlementRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}
  async compensate(sessionId: string, adminId: string, idempotencyKey: string): Promise<W1SettlementRecord> {
    const tx = new sql.Transaction(this.pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const existing = await new sql.Request(tx).input('key', sql.VarChar(160), idempotencyKey).query('SELECT TOP 1 amount,action,idempotency_key,created_at FROM dbo.settlement_log WITH (UPDLOCK,HOLDLOCK) WHERE idempotency_key=@key');
      if (existing.recordset[0]) { await tx.commit(); return this.map(existing.recordset[0], sessionId); }
      const session = await new sql.Request(tx).input('id', sql.UniqueIdentifier, sessionId).query("SELECT TOP 1 ts.id,ts.pay_state,ts.state,ts.hourly_rate_anchor,a.teacher_id FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id WHERE ts.id=@id");
      const row=session.recordset[0]; if(!row || row.state!=='待申报' || row.pay_state!=='未付') throw new Error('W1_NOT_ALLOWED');
      const result=await new sql.Request(tx).input('id',sql.UniqueIdentifier,sessionId).input('amount',sql.BigInt,row.hourly_rate_anchor).input('key',sql.VarChar(160),idempotencyKey).query("INSERT dbo.settlement_log(ref_type,session_id,track,action,amount,trigger_event,idempotency_key) VALUES(N'trial_session',@id,N'押金',N'W1赔付',@amount,N'W1',@key); UPDATE dbo.trial_session SET pay_state=N'已赔付', state=N'已结束(W1)', fund_finalized=1, updated_at=SYSUTCDATETIME() WHERE id=@id AND state=N'待申报' AND pay_state=N'未付'; SELECT TOP 1 amount,action,idempotency_key,created_at FROM dbo.settlement_log WHERE idempotency_key=@key");
      await tx.commit(); return this.map(result.recordset[0], sessionId);
    } catch(error){await tx.rollback();throw error;}
  }
  async lateRefund(sessionId: string, adminId: string, idempotencyKey: string): Promise<W1SettlementRecord> {
    const tx = new sql.Transaction(this.pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const existing=await new sql.Request(tx).input('key',sql.VarChar(160),idempotencyKey).query('SELECT TOP 1 amount,action,idempotency_key,created_at FROM dbo.settlement_log WITH (UPDLOCK,HOLDLOCK) WHERE idempotency_key=@key');
      if(existing.recordset[0]){await tx.commit();return this.map(existing.recordset[0],sessionId);}
      const session=await new sql.Request(tx).input('id',sql.UniqueIdentifier,sessionId).query("SELECT TOP 1 ts.id,ts.pay_state,ts.hourly_rate_anchor FROM dbo.trial_session ts WHERE ts.id=@id"); const row=session.recordset[0]; if(!row || row.pay_state!=='已付') throw new Error('LATE_REFUND_NOT_ALLOWED');
      const result=await new sql.Request(tx).input('id',sql.UniqueIdentifier,sessionId).input('amount',sql.BigInt,row.hourly_rate_anchor).input('key',sql.VarChar(160),idempotencyKey).query("INSERT dbo.settlement_log(ref_type,session_id,track,action,amount,trigger_event,idempotency_key) VALUES(N'trial_session',@id,N'课时费',N'迟到退款',@amount,N'LATE_PAYMENT_REFUND',@key); UPDATE dbo.lesson_payment SET state=N'已退款', updated_at=SYSUTCDATETIME() WHERE session_id=@id AND state=N'已支付'; SELECT TOP 1 amount,action,idempotency_key,created_at FROM dbo.settlement_log WHERE idempotency_key=@key"); await tx.commit(); return this.map(result.recordset[0],sessionId);
    }catch(error){await tx.rollback();throw error;}
  }
  private map(row:any, sessionId:string):W1SettlementRecord{return {sessionId,action:row.action,amountFen:BigInt(row.amount),idempotencyKey:String(row.idempotency_key),state:'已完成',createdAt:Math.floor(new Date(row.created_at).getTime()/1000)};}
}

export class SqlServerDeclarationRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}
  async declare(sessionId: string, userId: string, role: '家长'|'教员', result: '成功'|'失败', now=Math.floor(Date.now()/1000)): Promise<DeclarationRecord> {
    const column=role==='家长'?'declared_parent':'declared_tutor'; const tx=new sql.Transaction(this.pool); await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try { const existing=await new sql.Request(tx).input('id',sql.UniqueIdentifier,sessionId).query('SELECT TOP 1 state,declared_parent,declared_tutor,counter_state,counter_deadline FROM dbo.trial_session WITH (UPDLOCK,HOLDLOCK) WHERE id=@id'); const row=existing.recordset[0]; if(!row)throw new Error('DECLARATION_NOT_ALLOWED'); if(row[column] && row[column]!==result)throw new Error('DECLARATION_CONFLICT'); await new sql.Request(tx).input('id',sql.UniqueIdentifier,sessionId).input('result',sql.NVarChar(16),result).input('now',sql.DateTime2,new Date(now*1000)).query(`UPDATE dbo.trial_session SET ${column}=COALESCE(${column},@result), counter_deadline=CASE WHEN (declared_parent IS NOT NULL OR N'${role}'=N'家长') AND (declared_tutor IS NOT NULL OR N'${role}'=N'教员') THEN NULL ELSE DATEADD(HOUR,72,@now) END, counter_state=CASE WHEN declared_parent IS NOT NULL AND declared_tutor IS NOT NULL THEN N'已确认' ELSE N'未响应' END, state=CASE WHEN (COALESCE(declared_parent,CASE WHEN N'${role}'=N'家长' THEN @result ELSE NULL END)=N'成功' AND COALESCE(declared_tutor,CASE WHEN N'${role}'=N'教员' THEN @result ELSE NULL END)=N'成功') THEN N'已结束·已签约(S4)' WHEN (COALESCE(declared_parent,CASE WHEN N'${role}'=N'家长' THEN @result ELSE NULL END)=N'失败' AND COALESCE(declared_tutor,CASE WHEN N'${role}'=N'教员' THEN @result ELSE NULL END)=N'失败') THEN N'已结束·失败(S5)' ELSE state END, updated_at=SYSUTCDATETIME() WHERE id=@id`); const out=await new sql.Request(tx).input('id',sql.UniqueIdentifier,sessionId).query('SELECT state,declared_parent,declared_tutor,counter_state,counter_deadline FROM dbo.trial_session WHERE id=@id'); await tx.commit(); return this.map(out.recordset[0],null); }catch(error){await tx.rollback();throw error;}
  }
  async expireResponse(sessionId:string, now=Math.floor(Date.now()/1000)):Promise<DeclarationRecord>{const result=await this.pool.request().input('id',sql.UniqueIdentifier,sessionId).input('now',sql.DateTime2,new Date(now*1000)).query("UPDATE dbo.trial_session SET state=N'已结束·失败(S5)',counter_state=N'已超时',updated_at=SYSUTCDATETIME() WHERE id=@id AND state IN (N'待申报',N'待对方响应') AND counter_deadline<=@now; SELECT state,declared_parent,declared_tutor,counter_state,counter_deadline FROM dbo.trial_session WHERE id=@id");if(!result.recordset[0])throw new Error('DECLARATION_TIMEOUT_NOT_DUE');return this.map(result.recordset[0],null);}
  async expireDeadlock(sessionId:string, now=Math.floor(Date.now()/1000)):Promise<DeclarationRecord>{const result=await this.pool.request().input('id',sql.UniqueIdentifier,sessionId).input('now',sql.DateTime2,new Date(now*1000)).query("UPDATE dbo.trial_session SET state=N'已结束·失败(S5)',counter_state=N'30天死单',updated_at=SYSUTCDATETIME() WHERE id=@id AND state=N'待申报' AND created_at<=DATEADD(DAY,-30,@now); SELECT state,declared_parent,declared_tutor,counter_state,counter_deadline FROM dbo.trial_session WHERE id=@id");if(!result.recordset[0])throw new Error('DECLARATION_DEADLOCK_NOT_DUE');return this.map(result.recordset[0],null);}
  private map(row:any,_:unknown):DeclarationRecord{return {sessionId:'',state:String(row.state),declaredParent:row.declared_parent??null,declaredTutor:row.declared_tutor??null,counterState:row.counter_state??null,counterDeadline:row.counter_deadline?Math.floor(new Date(row.counter_deadline).getTime()/1000):null};}
}

export class SqlServerR1DisputeRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}
  async create(sessionId:string,initiatorId:string,evidenceRefs:string[]):Promise<R1DisputeRecord>{if(evidenceRefs.length<2)throw new Error('R1_EVIDENCE_INSUFFICIENT');const result=await this.pool.request().input('id',sql.UniqueIdentifier,randomUUID()).input('sessionId',sql.UniqueIdentifier,sessionId).input('initiatorId',sql.UniqueIdentifier,initiatorId).input('refs',sql.NVarChar(sql.MAX),JSON.stringify(evidenceRefs)).input('deadline',sql.DateTime2,new Date(Date.now()+24*3600*1000)).query("INSERT dbo.dispute(session_id,type,initiator_id,evidence_refs,sla_deadline) OUTPUT INSERTED.id,INSERTED.session_id,INSERTED.state,INSERTED.evidence_refs,INSERTED.created_at VALUES(@sessionId,N'R1',@initiatorId,@refs,@deadline)");return this.map(result.recordset[0]);}
  async rule(disputeId:string,adminId:string,decision:'成功'|'失败',summary:string,ruleBasis:string,evidenceRefs:string[],now=Math.floor(Date.now()/1000)):Promise<R1DisputeRecord>{if(!summary.trim()||!ruleBasis.trim()||evidenceRefs.length<2)throw new Error('R1_RULING_INVALID');const tx=new sql.Transaction(this.pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);try{const result=await new sql.Request(tx).input('id',sql.UniqueIdentifier,disputeId).input('adminId',sql.UniqueIdentifier,adminId).input('decision',sql.NVarChar(16),decision).input('summary',sql.NVarChar(sql.MAX),summary).input('basis',sql.NVarChar(512),ruleBasis).input('refs',sql.NVarChar(sql.MAX),JSON.stringify(evidenceRefs)).input('now',sql.DateTime2,new Date(now*1000)).query("UPDATE d SET state=N'已裁定',ruling_summary=@summary,rule_basis=@basis,evidence_refs=@refs,ruled_by=@adminId,ruled_at=@now,reconsider_deadline=DATEADD(DAY,7,@now) FROM dbo.dispute d WHERE d.id=@id AND d.type='R1' AND d.state=N'待裁定' AND d.sla_deadline>=@now; UPDATE ts SET state=CASE WHEN @decision=N'成功' THEN N'已结束·已签约(S4)' ELSE N'已结束·失败(S5)' END,updated_at=SYSUTCDATETIME() FROM dbo.trial_session ts JOIN dbo.dispute d ON d.session_id=ts.id WHERE d.id=@id AND d.state=N'已裁定'; SELECT id,session_id,state,ruling_summary,evidence_refs,rule_basis,ruled_at FROM dbo.dispute WHERE id=@id");if(!result.recordset[0])throw new Error('R1_RULING_NOT_ALLOWED');await tx.commit();return this.map(result.recordset[0]);}catch(error){await tx.rollback();throw error;}}
  async get(id:string):Promise<R1DisputeRecord|undefined>{const result=await this.pool.request().input('id',sql.UniqueIdentifier,id).query('SELECT id,session_id,state,ruling_summary,evidence_refs,rule_basis,ruled_at FROM dbo.dispute WHERE id=@id');return result.recordset[0]?this.map(result.recordset[0]):undefined;}
  private map(row:any):R1DisputeRecord{return {id:String(row.id),sessionId:String(row.session_id),state:String(row.state),rulingSummary:row.ruling_summary??null,evidenceRefs:row.evidence_refs?JSON.parse(String(row.evidence_refs)):[],ruleBasis:row.rule_basis??null,ruledAt:row.ruled_at?Math.floor(new Date(row.ruled_at).getTime()/1000):null};}
}

export class SqlServerDepositSettlementRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}
  async refund(sessionId:string,adminId:string,idempotencyKey:string,now=Math.floor(Date.now()/1000)){const tx=new sql.Transaction(this.pool);await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);try{const existing=await new sql.Request(tx).input('key',sql.VarChar(160),idempotencyKey).query('SELECT TOP 1 amount,action,idempotency_key,created_at FROM dbo.settlement_log WITH (UPDLOCK,HOLDLOCK) WHERE idempotency_key=@key');if(existing.recordset[0]){await tx.commit();return {sessionId,action:'押金退回',amountFen:BigInt(existing.recordset[0].amount),idempotencyKey};}const row=(await new sql.Request(tx).input('id',sql.UniqueIdentifier,sessionId).query("SELECT TOP 1 ts.state,ts.updated_at,d.id AS deposit_id,d.frozen_amount FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id JOIN dbo.requirement r ON r.id=a.requirement_id LEFT JOIN dbo.deposit_account d ON d.requirement_id=r.id WHERE ts.id=@id")).recordset[0];if(!row||!['已结束·已签约(S4)','已结束·失败(S5)','已结束·失败(S7)','已结束·失败(S2)'].includes(row.state)||!row.deposit_id||new Date(row.updated_at).getTime()>((now-86400)*1000))throw new Error('DEPOSIT_REFUND_NOT_ALLOWED');const result=await new sql.Request(tx).input('depositId',sql.UniqueIdentifier,row.deposit_id).input('amount',sql.BigInt,row.frozen_amount).input('key',sql.VarChar(160),idempotencyKey).input('sessionId',sql.UniqueIdentifier,sessionId).query("INSERT dbo.settlement_log(ref_type,deposit_account_id,track,action,amount,trigger_event,idempotency_key,source_transactions) VALUES(N'deposit_account',@depositId,N'押金',N'押金退回',@amount,N'T28',@key,JSON_OBJECT('sessionId':CONVERT(varchar(36),@sessionId),'depositAccountId':CONVERT(varchar(36),@depositId))); UPDATE dbo.deposit_account SET state=N'已退回',frozen_amount=0,updated_at=SYSUTCDATETIME() WHERE id=@depositId AND state IN (N'已冻结',N'赔付中'); SELECT TOP 1 amount,action,idempotency_key FROM dbo.settlement_log WHERE idempotency_key=@key");await tx.commit();return {sessionId,action:'押金退回',amountFen:BigInt(result.recordset[0].amount),idempotencyKey};}catch(error){await tx.rollback();throw error;}}
  async reconcile(sessionId:string):Promise<ReconciliationRecord>{const result=await this.pool.request().input('sessionId',sql.UniqueIdentifier,sessionId).query("SELECT d.id,d.quota_base,d.frozen_amount,COALESCE(SUM(CASE WHEN sl.action=N'押金退回' THEN sl.amount ELSE 0 END),0) AS refunded,COUNT(sl.id) AS settlement_count,MAX(sl.source_transactions) AS source_transactions FROM dbo.trial_session ts JOIN dbo.assignment a ON a.id=ts.assignment_id JOIN dbo.requirement r ON r.id=a.requirement_id LEFT JOIN dbo.deposit_account d ON d.requirement_id=r.id LEFT JOIN dbo.settlement_log sl ON sl.deposit_account_id=d.id WHERE ts.id=@sessionId GROUP BY d.id,d.quota_base,d.frozen_amount");const row=result.recordset[0];if(!row)throw new Error('RECONCILIATION_NOT_FOUND');const source=row.source_transactions?[JSON.parse(String(row.source_transactions))]:[];const required=BigInt(row.quota_base??0),frozen=BigInt(row.frozen_amount??0),refunded=BigInt(row.refunded??0);return {sessionId,depositAccountId:row.id?String(row.id):null,requiredAmountFen:required,frozenAmountFen:frozen,refundedAmountFen:refunded,settlementCount:Number(row.settlement_count),balanced:required===frozen+refunded,sourceTransactions:source};}
}

export class SqlServerFundOperationRepository {
  constructor(private readonly pool: sql.ConnectionPool) {}

  async record(input: { operationKey: string; businessActionKey: string; action: string; amountFen: bigint; currency: string; status: string; channelTxnId: string | null; assignmentId?: string; metadata?: Record<string,string> }): Promise<any> {
    const result = await this.pool.request().input('operationKey',sql.VarChar(128),input.operationKey).input('businessActionKey',sql.VarChar(128),input.businessActionKey).input('action',sql.VarChar(32),input.action).input('amount',sql.BigInt,input.amountFen).input('status',sql.NVarChar(16),input.status).input('channelRef',sql.VarChar(128),input.channelTxnId).input('assignmentId',sql.UniqueIdentifier,input.assignmentId ?? null).input('sourceTransactions',sql.NVarChar(sql.MAX),JSON.stringify(input.metadata ?? {})).query(`
      SET XACT_ABORT ON; BEGIN TRANSACTION;
      IF EXISTS (SELECT 1 FROM dbo.fund_operation WITH (UPDLOCK,HOLDLOCK) WHERE operation_key=@operationKey OR business_action_key=@businessActionKey)
      BEGIN COMMIT TRANSACTION; SELECT TOP 1 id,operation_key,business_action_key,action,amount,status,channel_ref,created_at,updated_at FROM dbo.fund_operation WHERE operation_key=@operationKey OR business_action_key=@businessActionKey; RETURN; END;
      INSERT dbo.fund_operation(operation_key,business_action_key,track,action,ref_type,amount,status,channel_ref,assignment_id,source_transactions) VALUES(@operationKey,@businessActionKey,N'mock',@action,N'assignment',@amount,@status,@channelRef,@assignmentId,@sourceTransactions);
      COMMIT TRANSACTION; SELECT TOP 1 id,operation_key,business_action_key,action,amount,status,channel_ref,created_at,updated_at FROM dbo.fund_operation WHERE operation_key=@operationKey;
    `); const row=result.recordset?.[0]; if(!row) throw new Error('FUND_OPERATION_NOT_CREATED'); return {id:String(row.id),operationKey:String(row.operation_key),businessActionKey:String(row.business_action_key),action:String(row.action),amountFen:BigInt(row.amount),currency:input.currency,status:String(row.status),channelTxnId:row.channel_ref==null?null:String(row.channel_ref),createdAt:Math.floor(new Date(row.created_at).getTime()/1000),updatedAt:Math.floor(new Date(row.updated_at).getTime()/1000)};
  }

  async applyCallback(input: { operationKey: string; channelTxnId: string; status: string; sourceTransactions?: Record<string,string> }): Promise<any> {
    const result=await this.pool.request().input('operationKey',sql.VarChar(128),input.operationKey).input('channelTxnId',sql.VarChar(128),input.channelTxnId).input('status',sql.NVarChar(16),input.status).input('sourceTransactions',sql.NVarChar(sql.MAX),JSON.stringify(input.sourceTransactions ?? {})).query(`UPDATE dbo.fund_operation SET channel_ref=@channelTxnId,status=@status,source_transactions=@sourceTransactions,updated_at=SYSUTCDATETIME() OUTPUT INSERTED.id,INSERTED.operation_key,INSERTED.status WHERE operation_key=@operationKey`); const row=result.recordset?.[0]; if(!row) throw new Error('FUND_OPERATION_NOT_FOUND'); return {id:String(row.id),operationKey:String(row.operation_key),status:String(row.status)};
  }
}
