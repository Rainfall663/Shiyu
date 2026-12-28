import sql from 'mssql';
import { randomUUID } from 'node:crypto';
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

export interface RequirementDraftRecord {
  id: string;
  parentId: string;
  childProfileId: string | null;
  guardianConsentId: string | null;
  guardianConsentVersion: string;
  learnerAgeScope: string;
  sourceType: string;
  status: string;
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
  totalSessions?: number | null;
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
  hourlyRate: number;
  sessionHours: number;
  weeklyFreq: number;
  totalSessions: number;
  createdAt: number;
  updatedAt: number;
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
    const result = await this.pool.request().input('parentId', sql.UniqueIdentifier, parentId).query(`SELECT id, parent_id, child_profile_id, guardian_consent_id, guardian_consent_version, learner_age_scope, source_type, status, detail, subject_code, grade, region_code, service_mode, list_type, hourly_rate, session_hours, weekly_freq, total_sessions, created_at, updated_at FROM dbo.requirement WHERE parent_id = @parentId AND status = N'草稿' ORDER BY created_at DESC`);
    return result.recordset.map((row) => this.mapDraft(row));
  }

  async listByParent(parentId: string): Promise<RequirementDraftRecord[]> {
    const result = await this.pool.request().input('parentId', sql.UniqueIdentifier, parentId).query(`SELECT id, parent_id, child_profile_id, guardian_consent_id, guardian_consent_version, learner_age_scope, source_type, status, detail, subject_code, grade, region_code, service_mode, list_type, hourly_rate, session_hours, weekly_freq, total_sessions, created_at, updated_at FROM dbo.requirement WHERE parent_id = @parentId ORDER BY created_at DESC`);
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
      'hourly_rate IS NOT NULL',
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
    const allowed = ['detail', 'subjectCode', 'grade', 'regionCode', 'serviceMode', 'listType', 'hourlyRate', 'sessionHours', 'weeklyFreq', 'totalSessions'];
    const assignments: string[] = [];
    const columns: Record<string, string> = { detail: 'detail', subjectCode: 'subject_code', grade: 'grade', regionCode: 'region_code', serviceMode: 'service_mode', listType: 'list_type', hourlyRate: 'hourly_rate', sessionHours: 'session_hours', weeklyFreq: 'weekly_freq', totalSessions: 'total_sessions' };
    for (const key of allowed) if (fields[key] !== undefined) { assignments.push(`${columns[key]} = @${key}`); request.input(key, ['hourlyRate', 'weeklyFreq', 'totalSessions'].includes(key) ? sql.Int : ['sessionHours'].includes(key) ? sql.Decimal(3, 1) : sql.NVarChar(sql.MAX), fields[key]); }
    if (assignments.length === 0) throw new Error('NO_DRAFT_FIELDS');
    const result = await request.query(`UPDATE dbo.requirement SET ${assignments.join(', ')}, updated_at = SYSUTCDATETIME() OUTPUT INSERTED.id, INSERTED.parent_id, INSERTED.child_profile_id, INSERTED.guardian_consent_id, INSERTED.guardian_consent_version, INSERTED.learner_age_scope, INSERTED.source_type, INSERTED.status, INSERTED.detail, INSERTED.subject_code, INSERTED.grade, INSERTED.region_code, INSERTED.service_mode, INSERTED.list_type, INSERTED.hourly_rate, INSERTED.session_hours, INSERTED.weekly_freq, INSERTED.total_sessions, INSERTED.created_at, INSERTED.updated_at WHERE id = @id AND parent_id = @parentId AND status = N'草稿'`);
    if (!result.recordset[0]) throw new Error('DRAFT_NOT_FOUND');
    return this.mapDraft(result.recordset[0]);
  }

  async getRequirement(requirementId: string): Promise<RequirementDraftRecord | undefined> {
    const result = await this.pool.request().input('id', sql.UniqueIdentifier, requirementId).query('SELECT TOP 1 id, parent_id, child_profile_id, guardian_consent_id, guardian_consent_version, learner_age_scope, source_type, status, detail, subject_code, grade, region_code, service_mode, list_type, hourly_rate, session_hours, weekly_freq, total_sessions, created_at, updated_at FROM dbo.requirement WHERE id = @id');
    return result.recordset[0] ? this.mapDraft(result.recordset[0]) : undefined;
  }

  async publishDraft(parentId: string, requirementId: string): Promise<RequirementDraftRecord> {
    const result = await this.pool.request()
      .input('parentId', sql.UniqueIdentifier, parentId)
      .input('id', sql.UniqueIdentifier, requirementId)
      .query(`UPDATE dbo.requirement SET status = N'已发布', updated_at = SYSUTCDATETIME(), version = version + 1 OUTPUT INSERTED.id, INSERTED.parent_id, INSERTED.child_profile_id, INSERTED.guardian_consent_id, INSERTED.guardian_consent_version, INSERTED.learner_age_scope, INSERTED.source_type, INSERTED.status, INSERTED.detail, INSERTED.subject_code, INSERTED.grade, INSERTED.region_code, INSERTED.service_mode, INSERTED.list_type, INSERTED.hourly_rate, INSERTED.session_hours, INSERTED.weekly_freq, INSERTED.total_sessions, INSERTED.created_at, INSERTED.updated_at WHERE id = @id AND parent_id = @parentId AND status = N'草稿'`);
    if (!result.recordset[0]) throw new Error('DRAFT_NOT_FOUND');
    return this.mapDraft(result.recordset[0]);
  }

  async closeRequirement(parentId: string, requirementId: string): Promise<RequirementDraftRecord> {
    const result = await this.pool.request()
      .input('parentId', sql.UniqueIdentifier, parentId)
      .input('id', sql.UniqueIdentifier, requirementId)
      .query(`UPDATE dbo.requirement SET status = N'已关闭', child_profile_id = NULL, guardian_consent_id = NULL, detail = NULL, subject_code = NULL, grade = NULL, region_code = NULL, service_mode = NULL, list_type = NULL, hourly_rate = NULL, session_hours = NULL, weekly_freq = NULL, total_sessions = NULL, updated_at = SYSUTCDATETIME(), version = version + 1 OUTPUT INSERTED.id, INSERTED.parent_id, INSERTED.child_profile_id, INSERTED.guardian_consent_id, INSERTED.guardian_consent_version, INSERTED.learner_age_scope, INSERTED.source_type, INSERTED.status, INSERTED.detail, INSERTED.subject_code, INSERTED.grade, INSERTED.region_code, INSERTED.service_mode, INSERTED.list_type, INSERTED.hourly_rate, INSERTED.session_hours, INSERTED.weekly_freq, INSERTED.total_sessions, INSERTED.created_at, INSERTED.updated_at WHERE id = @id AND parent_id = @parentId AND status IN (N'草稿', N'已发布')`);
    if (!result.recordset[0]) throw new Error('REQUIREMENT_NOT_CLOSABLE');
    return this.mapDraft(result.recordset[0]);
  }

  async closeByChild(childProfileId: string): Promise<number> {
    const result = await this.pool.request().input('childId', sql.UniqueIdentifier, childProfileId).query(`UPDATE dbo.requirement SET status = N'已关闭', child_profile_id = NULL, guardian_consent_id = NULL, detail = NULL, subject_code = NULL, grade = NULL, region_code = NULL, service_mode = NULL, list_type = NULL, hourly_rate = NULL, session_hours = NULL, weekly_freq = NULL, total_sessions = NULL, updated_at = SYSUTCDATETIME(), version = version + 1 WHERE child_profile_id = @childId AND status IN (N'草稿', N'已发布')`);
    return result.rowsAffected[0] ?? 0;
  }

  private mapDraft(row: any): RequirementDraftRecord { return { id: String(row.id), parentId: String(row.parent_id), childProfileId: row.child_profile_id == null ? null : String(row.child_profile_id), guardianConsentId: row.guardian_consent_id == null ? null : String(row.guardian_consent_id), guardianConsentVersion: String(row.guardian_consent_version), learnerAgeScope: String(row.learner_age_scope), sourceType: String(row.source_type), status: String(row.status), detail: row.detail ?? null, subjectCode: row.subject_code ?? null, grade: row.grade ?? null, regionCode: row.region_code ?? null, serviceMode: row.service_mode ?? null, listType: row.list_type ?? null, hourlyRate: row.hourly_rate == null ? null : Number(row.hourly_rate), sessionHours: row.session_hours == null ? null : Number(row.session_hours), weeklyFreq: row.weekly_freq == null ? null : Number(row.weekly_freq), totalSessions: row.total_sessions == null ? null : Number(row.total_sessions), createdAt: Math.floor(new Date(row.created_at).getTime() / 1000), updatedAt: Math.floor(new Date(row.updated_at).getTime() / 1000) }; }
  private mapHallRow(row: any): RequirementHallRecord { return { id: String(row.id), status: String(row.status), subjectCode: String(row.subject_code), grade: String(row.grade), regionCode: String(row.region_code), serviceMode: String(row.service_mode), listType: String(row.list_type), hourlyRate: Number(row.hourly_rate), sessionHours: Number(row.session_hours), weeklyFreq: Number(row.weekly_freq), totalSessions: Number(row.total_sessions), createdAt: Math.floor(new Date(row.created_at).getTime() / 1000), updatedAt: Math.floor(new Date(row.updated_at).getTime() / 1000) }; }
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
