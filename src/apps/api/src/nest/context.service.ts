import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { createClient, type RedisClientType } from 'redis';
import { AdminSecurityService, AuthService, GrantAuthorizer, MockSmsProvider, PermissionService, PhoneProtector, RedisOtpStore, RedisSessionService, SessionService, TokenService } from '@shiyu/auth';
import { calculateRecordHash } from '@shiyu/audit';
import { createSqlServerPool, SqlServerAdminGrantRepository, SqlServerApplicationRepository, SqlServerArrearsRepository, SqlServerAssignmentRepository, SqlServerAuditLogRepository, SqlServerChannelProfileRepository, SqlServerChildConsentRepository, SqlServerDepositAccountRepository, SqlServerDepositSettlementRepository, SqlServerMatchRunRepository, SqlServerOperationRulesRepository, SqlServerR1DisputeRepository, SqlServerRequirementRepository, SqlServerTeacherCertificationRepository, SqlServerTeacherProfileRepository, SqlServerTrialSessionEventRepository, SqlServerTrialSessionRepository, SqlServerUserRepository, type ChannelProfileRecord, type DepositAccountRecord, type TrialSessionRecord } from '@shiyu/db';
import { DeepSeekLlmProvider, MockAsrProvider, MockLlmProvider, type AsrProvider, type LlmProvider } from '@shiyu/providers';
import { IdempotencyService } from './idempotency.js';
import { MemoryApplicationRepository } from './memory-application.repository.js';
import { MemoryMatchRunRepository } from './memory-match-run.repository.js';
import { MatchingService } from './matching.service.js';
import { RankingService } from './ranking.service.js';
import { AssignmentService } from './assignment.service.js';
import { evaluateTeacherListing } from './teacher-listing.js';

class MemoryGrantRepository {
  private readonly grants = new Map<string, any>();
  async find(adminUserId: string, orgId: string) { return this.grants.get(`${adminUserId}:${orgId}`); }
  async list(orgId: string) { return [...this.grants.values()].filter((grant) => grant.orgId === orgId).map((grant) => ({ ...grant })); }
  async getById(grantId: string, orgId: string) { const grant = [...this.grants.values()].find((item) => item.id === grantId && item.orgId === orgId); return grant ? { ...grant } : undefined; }
  async save(grant: any) { this.grants.set(`${grant.adminUserId}:${grant.orgId}`, grant); }
  async revoke(grantId: string, orgId: string) { for (const grant of this.grants.values()) if (grant.id === grantId && grant.orgId === orgId) grant.status = '已撤销'; }
}

class MemoryChannelProfileRepository {
  private readonly records = new Map<string, ChannelProfileRecord>();
  async list() { return [...this.records.values()].map((record) => ({ ...record, capabilities: { ...record.capabilities } })); }
  async getById(id: string) { const record = this.records.get(id); return record ? { ...record, capabilities: { ...record.capabilities } } : undefined; }
  async save(record: ChannelProfileRecord) { this.records.set(record.id, record); return record; }
  async update(id: string, patch: Omit<ChannelProfileRecord, 'id' | 'createdAt'>) { const current = this.records.get(id); if (!current) return undefined; const next = { ...current, ...patch }; this.records.set(id, next); return next; }
}

class MemoryDepositAccountRepository {
  private readonly records = new Map<string, DepositAccountRecord>();
  async getByRequirement(parentId: string, requirementId: string) { const record = this.records.get(`${parentId}:${requirementId}`); return record ? { ...record } : undefined; }
  async ensure(parentId: string, requirementId: string, requiredAmountFen: bigint, confirmedAmountFen: bigint) {
    if (requiredAmountFen <= 0n || confirmedAmountFen < 0n) throw new Error('DEPOSIT_AMOUNT_INVALID');
    const key = `${parentId}:${requirementId}`;
    const current = this.records.get(key);
    const previous = current?.frozenAmountFen ?? 0n;
    const sufficient = confirmedAmountFen >= requiredAmountFen;
    const account: DepositAccountRecord = { id: current?.id ?? randomUUID(), requirementId, parentId, quotaBaseFen: requiredAmountFen, frozenAmountFen: sufficient ? requiredAmountFen : confirmedAmountFen, state: sufficient ? '已冻结' : '待冻结', updatedAt: Math.floor(Date.now() / 1000) };
    this.records.set(key, account);
    return { account: { ...account }, deltaFen: requiredAmountFen - previous, sufficient };
  }
}

class MemoryEscrowRepository {
  private readonly records = new Map<string, any>();
  async register(record: any, requirement: any, parentPhone: string | null, teacherPhone: string | null) { this.records.set(record.id, { assignmentId: record.id, requirementId: record.requirementId, parentId: requirement.parentId, teacherId: record.teacherId, escrowState: record.escrowState, assignmentStatus: record.status, infoFeeAmountFen: null, idempotencyKey: null, channelTxnId: null, parentPhone, teacherPhone, regionCode: requirement.regionCode ?? null, addressDetail: requirement.addressDetailEnc ?? requirement.addressDetail ?? null }); }
  async get(assignmentId: string) { const record = this.records.get(assignmentId); return record ? { ...record } : undefined; }
  async updateStatus(assignmentId: string, status: string) { const record = this.records.get(assignmentId); if (record) record.assignmentStatus = status; }
  async confirm(assignmentId: string, amountFen: bigint, idempotencyKey: string, channelTxnId: string) { const record = this.records.get(assignmentId); if (!record) throw new Error('ASSIGNMENT_NOT_FOUND'); if (record.idempotencyKey === idempotencyKey) return { ...record }; if (record.assignmentStatus !== '待支付' || record.escrowState !== '未托管') throw new Error('ESCROW_STATE_CONFLICT'); record.infoFeeAmountFen = amountFen; record.escrowState = '托管中'; record.assignmentStatus = '对接中'; record.idempotencyKey = idempotencyKey; record.channelTxnId = channelTxnId; return { ...record }; }
}

export class MemoryLessonPaymentRepository {
  private readonly payments = new Map<string, any>();
  constructor(private readonly sessions: any[] = []) {}
  async pay(input: any) { const existing = this.payments.get(input.sessionId); if (existing) return { ...existing }; const session = this.sessions.find((item) => item.id === input.sessionId); if (!session || session.state !== '已结束·待支付') throw new Error('PAYMENT_NOT_ALLOWED'); const payment = { id: randomUUID(), sessionId: input.sessionId, parentId: input.parentId, teacherId: session.teacherId ?? '', hourlyRateFen: session.hourlyRateAnchorFen, amountFen: session.hourlyRateAnchorFen, channelTxnId: input.channelTxnId, state: '已支付', paidAt: Math.floor(Date.now()/1000), graceDeadline: null, reminderSentAt: null }; this.payments.set(input.sessionId, payment); session.state = '已结束·已付'; return { ...payment }; }
  async get(sessionId: string) { const payment = this.payments.get(sessionId); return payment ? { ...payment } : undefined; }
  async remindOverdue(sessionId: string, now = Math.floor(Date.now()/1000)) { const session = this.sessions.find((item) => item.id === sessionId); if (!session || session.state !== '已结束·待支付' || !session.arrearsClaimDeadline || session.arrearsClaimDeadline > now) throw new Error('PAYMENT_GRACE_NOT_EXPIRED'); session.state = '待申报'; return { sessionId, state: '待申报', reminderSentAt: now }; }
}

export class MemoryArrearsRepository {
  constructor(private readonly sessions: any[] = []) {}
  async claim(sessionId: string, teacherId: string, now = Math.floor(Date.now()/1000)) { const session:any=this.sessions.find((item)=>item.id===sessionId); if(!session || session.teacherId !== teacherId || !['待申报','已结束·待支付'].includes(session.state) || session.payState==='已付' || (session.arrearsClaimDeadline && session.arrearsClaimDeadline < now)) throw new Error('ARREARS_CLAIM_NOT_ALLOWED'); session.state='待欠费复核'; session.declaredTutor='失败'; session.arrearsReviewDeadline=now+86400; return {...session}; }
  async review(sessionId: string, adminId: string, decision: '已支付'|'应付'|'免付', now = Math.floor(Date.now()/1000)) { const session:any=this.sessions.find((item)=>item.id===sessionId); if(!session || session.state!=='待欠费复核' || (session.arrearsReviewDeadline && session.arrearsReviewDeadline < now)) throw new Error('ARREARS_REVIEW_NOT_ALLOWED'); session.state=decision==='应付'?'待申报':'已结束·已核实'; if(decision==='已支付') session.payState='已付'; if(decision==='免付') session.payState='免付'; session.reviewDecision=decision; return {...session}; }
}

export class MemoryW1SettlementRepository {
  private readonly records = new Map<string, any>();
  constructor(private readonly sessions: any[] = []) {}
  async compensate(sessionId: string, adminId: string, idempotencyKey: string) { const existing=this.records.get(idempotencyKey); if(existing)return {...existing}; const session:any=this.sessions.find((item)=>item.id===sessionId); if(!session || session.state!=='待申报' || session.payState==='已付') throw new Error('W1_NOT_ALLOWED'); const record={sessionId,action:'W1赔付',amountFen:session.hourlyRateAnchorFen,idempotencyKey,state:'已完成',createdAt:Math.floor(Date.now()/1000)}; this.records.set(idempotencyKey,record); session.state='已结束(W1)';session.payState='已赔付';return {...record}; }
  async lateRefund(sessionId: string, adminId: string, idempotencyKey: string) { const existing=this.records.get(idempotencyKey); if(existing)return {...existing}; const session:any=this.sessions.find((item)=>item.id===sessionId); if(!session || session.payState!=='已付') throw new Error('LATE_REFUND_NOT_ALLOWED'); const record={sessionId,action:'迟到退款',amountFen:session.hourlyRateAnchorFen,idempotencyKey,state:'已完成',createdAt:Math.floor(Date.now()/1000)}; this.records.set(idempotencyKey,record); session.payState='已退款';return {...record}; }
}

export class MemoryDeclarationRepository {
  async declare(sessionId:string,userId:string,role:'家长'|'教员',result:'成功'|'失败',now=Math.floor(Date.now()/1000)){const session:any=this.sessions.find((item)=>item.id===sessionId);if(!session)throw new Error('DECLARATION_NOT_ALLOWED');const key=role==='家长'?'declaredParent':'declaredTutor';if(session[key]&&session[key]!==result)throw new Error('DECLARATION_CONFLICT');session[key]=result; if(session.declaredParent&&session.declaredTutor){session.state=session.declaredParent==='成功'&&session.declaredTutor==='成功'?'已结束·已签约(S4)':'已结束·失败(S5)';session.counterState='已确认';session.counterDeadline=null;}else{session.state='待对方响应';session.counterState='未响应';session.counterDeadline=now+72*3600;}return {...session};}
  constructor(private readonly sessions:any[]=[]){ }
  async expireResponse(sessionId:string,now=Math.floor(Date.now()/1000)){const s:any=this.sessions.find((item)=>item.id===sessionId);if(!s||!['待申报','待对方响应'].includes(s.state)||!s.counterDeadline||s.counterDeadline>now)throw new Error('DECLARATION_TIMEOUT_NOT_DUE');s.state='已结束·失败(S5)';s.counterState='已超时';return {...s};}
  async expireDeadlock(sessionId:string,now=Math.floor(Date.now()/1000)){const s:any=this.sessions.find((item)=>item.id===sessionId);if(!s||s.state!=='待申报'||!s.createdAt||s.createdAt>now-30*86400)throw new Error('DECLARATION_DEADLOCK_NOT_DUE');s.state='已结束·失败(S5)';s.counterState='30天死单';return {...s};}
}

export class MemoryR1DisputeRepository { private readonly records=new Map<string,any>(); constructor(private readonly sessions:any[]=[]){ } async create(sessionId:string,initiatorId:string,evidenceRefs:string[]){if(evidenceRefs.length<2)throw new Error('R1_EVIDENCE_INSUFFICIENT');const d={id:randomUUID(),sessionId,state:'待裁定',rulingSummary:null,evidenceRefs,ruleBasis:null,ruledAt:null};this.records.set(d.id,d);return {...d};} async rule(disputeId:string,adminId:string,decision:'成功'|'失败',summary:string,ruleBasis:string,evidenceRefs:string[]){if(!summary.trim()||!ruleBasis.trim()||evidenceRefs.length<2)throw new Error('R1_RULING_INVALID');const d=this.records.get(disputeId);if(!d||d.state!=='待裁定')throw new Error('R1_RULING_NOT_ALLOWED');d.state='已裁定';d.rulingSummary=summary;d.ruleBasis=ruleBasis;d.evidenceRefs=evidenceRefs;d.ruledAt=Math.floor(Date.now()/1000);const s=this.sessions.find((item)=>item.id===d.sessionId);if(s)s.state=decision==='成功'?'已结束·已签约(S4)':'已结束·失败(S5)';return {...d};} async get(id:string){const d=this.records.get(id);return d?{...d}:undefined;} }

export class MemoryDepositSettlementRepository { private readonly done=new Map<string,any>(); constructor(private readonly sessions:any[]=[]){ } async refund(sessionId:string,adminId:string,key:string){const old=this.done.get(key);if(old)return {...old};const s:any=this.sessions.find((item)=>item.id===sessionId);if(!s||!String(s.state).startsWith('已结束')||!s.depositAmountFen)throw new Error('DEPOSIT_REFUND_NOT_ALLOWED');const amount=s.depositAmountFen;const r={sessionId,action:'押金退回',amountFen:amount,idempotencyKey:key};this.done.set(key,r);s.depositAmountFen=0n;s.depositRefundedFen=(s.depositRefundedFen??0n)+amount;s.depositState='已退回';return {...r};} async reconcile(sessionId:string){const s:any=this.sessions.find((item)=>item.id===sessionId);if(!s)throw new Error('RECONCILIATION_NOT_FOUND');const refunded=s.depositRefundedFen??0n;const frozen=s.depositAmountFen??0n;const required=s.depositRequiredFen??(frozen+refunded);return {sessionId,depositAccountId:s.depositAccountId??null,requiredAmountFen:required,frozenAmountFen:frozen,refundedAmountFen:refunded,settlementCount:refunded>0n?1:0,balanced:required===frozen+refunded,sourceTransactions:s.sourceTransactions??[]};} }

export class MemoryTrialSessionRepository {
  private readonly records: TrialSessionRecord[] = [];
  constructor(private readonly assignments: any[] = []) {}
  async create(input: any) {
    if (input.scheduledAt <= Math.floor(Date.now() / 1000)) throw new Error('TRIAL_TIME_INVALID');
    const assignment = this.assignments.find((item) => item.id === input.assignmentId);
    if (!assignment || assignment.status !== '对接中') throw new Error('ASSIGNMENT_NOT_READY');
    if (input.confirmedDepositFen !== input.hourlyRateAnchorFen) throw new Error('DEPOSIT_NOT_SUFFICIENT');
    const retryFee = this.records.filter((item: any) => item.requirementId === assignment.requirementId).length >= 2 ? 4000n : 0n;
    if (retryFee > 0n && input.serviceFeePaidFen !== retryFee) throw new Error('RETRY_SERVICE_FEE_REQUIRED');
    if (this.records.some((item) => Math.abs(item.scheduledAt - input.scheduledAt) < 7200 && !String(item.state).startsWith('已结束') && !String(item.state).startsWith('已取消'))) throw new Error('TRIAL_TIME_CONFLICT');
    const record: any = { id: randomUUID(), assignmentId: input.assignmentId, requirementId: assignment.requirementId, scheduledAt: input.scheduledAt, hourlyRateAnchorFen: input.hourlyRateAnchorFen, rescheduleCount: 0, state: '待教员确认时段', retryServiceFeeFen: retryFee, createdAt: Math.floor(Date.now() / 1000) };
    this.records.push(record); return { ...record };
  }
  setState(sessionId: string, state: string) { const record: any = this.records.find((item) => item.id === sessionId); if (record) record.state = state; }
  setStartedAt(sessionId: string, parent: number, teacher: number) { const record: any = this.records.find((item) => item.id === sessionId); if (record) { record.startedAtParent = parent; record.startedAtTeacher = teacher; } }
  setBoundaryAt(sessionId: string, at: number) { const record: any = this.records.find((item) => item.id === sessionId); if (record) record.boundaryAt = at; }
  setHour2StartedAt(sessionId: string, at: number) { const record: any = this.records.find((item) => item.id === sessionId); if (record) record.hour2StartedAt = at; }
  async start(sessionId: string, userId: string, role: '家长' | '教员', now = Math.floor(Date.now() / 1000)) { const record: any = this.records.find((item) => item.id === sessionId); if (!record || record.state !== '待开课') throw new Error('TRIAL_START_NOT_ALLOWED'); if (role === '家长') record.startedAtParent = record.startedAtParent ?? now; else record.startedAtTeacher = record.startedAtTeacher ?? now; if (record.startedAtParent && record.startedAtTeacher) record.state = '试课中·第1小时'; return { ...record }; }
  async expireStartWindow(sessionId: string, now = Math.floor(Date.now() / 1000)) { const record: any = this.records.find((item) => item.id === sessionId); if (!record || record.state !== '待开课' || record.scheduledAt > now - 900) throw new Error('TRIAL_START_WINDOW_NOT_EXPIRED'); record.state = record.startedAtParent && !record.startedAtTeacher ? '已取消(S6挂起)' : !record.startedAtParent && record.startedAtTeacher ? '已取消(S6b)' : '已取消(F7)'; return { ...record }; }
  async openBoundary(sessionId: string, now = Math.floor(Date.now() / 1000)) { const record: any = this.records.find((item) => item.id === sessionId); if (!record || record.state !== '试课中·第1小时' || now - Math.max(record.startedAtParent ?? 0, record.startedAtTeacher ?? 0) < 3600) throw new Error('BOUNDARY_NOT_READY'); record.state = '待边界确认'; record.boundaryAt = now; return { ...record }; }
  async continueBoundary(sessionId: string, userId: string, role: '家长' | '教员', now = Math.floor(Date.now() / 1000)) { const record: any = this.records.find((item) => item.id === sessionId); if (!record || record.state !== '待边界确认') throw new Error('BOUNDARY_NOT_READY'); if (role === '家长') record.boundaryAgreeParent = record.boundaryAgreeParent ?? now; else record.boundaryAgreeTeacher = record.boundaryAgreeTeacher ?? now; if (record.boundaryAgreeParent && record.boundaryAgreeTeacher) { record.state = '试课中·第2小时'; record.hour2StartedAt = Math.max(record.boundaryAgreeParent, record.boundaryAgreeTeacher); } return { ...record }; }
  async expireBoundary(sessionId: string, now = Math.floor(Date.now() / 1000)) { const record: any = this.records.find((item) => item.id === sessionId); if (!record || record.state !== '待边界确认' || now - record.boundaryAt < 600) throw new Error('BOUNDARY_WINDOW_NOT_EXPIRED'); record.state = '已结束(S2)'; return { ...record }; }
  async parentStopSecondHour(sessionId: string, userId: string, now = Math.floor(Date.now() / 1000)) { return this.endSecondHour(sessionId, '家长', '已结束·待支付', now); }
  async teacherEarlyEnd(sessionId: string, userId: string, now = Math.floor(Date.now() / 1000)) { return this.endSecondHour(sessionId, '教员', '已结束·未签约(S7)', now); }
  async expireSecondHour(sessionId: string, now = Math.floor(Date.now() / 1000)) { const record: any = this.records.find((item) => item.id === sessionId); if (!record || record.state !== '试课中·第2小时' || now - record.hour2StartedAt < 3600) throw new Error('SECOND_HOUR_NOT_EXPIRED'); record.state = '已结束·待支付'; record.endedBy = '系统'; return { ...record }; }
  private endSecondHour(sessionId: string, role: string, state: string, now: number) { const record: any = this.records.find((item) => item.id === sessionId); if (!record || record.state !== '试课中·第2小时') throw new Error('SECOND_HOUR_ACTION_NOT_ALLOWED'); record.state = state; record.endedBy = role; record.endedAt = now; return { ...record }; }
}

export class MemoryTrialSessionEventRepository {
  private readonly events: any[] = [];
  async append(input: any) { const event = { id: randomUUID(), ...input, createdAt: Math.floor(Date.now() / 1000) }; this.events.push(event); return { ...event }; }
  async list(sessionId: string) { return this.events.filter((event) => event.sessionId === sessionId).map((event) => ({ ...event })); }
}

/** 内存匹配证据仓库：与 SQL 侧 dbo.requirement_view / dbo.assignment 的判定保持同构，供后续浏览/指派流程写入。 */
class MemoryMatchingEvidenceRepository {
  private readonly views = new Set<string>();
  private readonly activeAssignments = new Set<string>();
  markViewed(teacherId: string, requirementId: string) { this.views.add(`${teacherId}:${requirementId}`); }
  isViewed(teacherId: string, requirementId: string) { return this.views.has(`${teacherId}:${requirementId}`); }
  markActiveAssignment(teacherId: string, requirementId: string) { this.activeAssignments.add(`${teacherId}:${requirementId}`); }
  clearActiveAssignment(teacherId: string, requirementId: string) { this.activeAssignments.delete(`${teacherId}:${requirementId}`); }
  hasActiveAssignment(teacherId: string, requirementId: string) { return this.activeAssignments.has(`${teacherId}:${requirementId}`); }
}

function parseTeacherEmbedding(value: unknown): number[] | null {
  if (value === null || value === undefined || value === '') return null;
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { return null; }
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  if (!parsed.every((item) => typeof item === 'number' && Number.isFinite(item))) return null;
  return parsed as number[];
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
  async createDraft(parentId: string, childProfileId: string, guardianConsentId: string, learnerAgeScope: string) { const id = randomUUID(); const draft = { id, parentId, childProfileId, guardianConsentId, guardianConsentVersion: 'guardian-consent-v1', learnerAgeScope, sourceType: '家长直发', status: '草稿', version: 1, createdAt: Math.floor(Date.now() / 1000), updatedAt: Math.floor(Date.now() / 1000) }; this.drafts.push(draft); return draft; }
  async listDrafts(parentId: string) { return this.drafts.filter((draft) => draft.parentId === parentId && draft.status === '草稿'); }
  async listByParent(parentId: string) { return this.drafts.filter((draft) => draft.parentId === parentId); }
  async listHall(filters: Record<string, string | undefined> = {}) {
    const required = ['subjectCode', 'grade', 'regionCode', 'serviceMode', 'listType', 'sessionHours', 'weeklyFreq', 'totalSessions'];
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
        hourlyRate: draft.hourlyRate ?? null,
        sessionHours: draft.sessionHours,
        weeklyFreq: draft.weeklyFreq,
        totalSessions: draft.totalSessions,
        createdAt: draft.createdAt,
        updatedAt: draft.updatedAt
      }));
  }
  async updateDraft(parentId: string, requirementId: string, fields: Record<string, unknown>) { const draft = this.drafts.find((item) => item.id === requirementId && item.parentId === parentId && item.status === '草稿'); if (!draft) throw new Error('DRAFT_NOT_FOUND'); if (Object.keys(fields).length === 0) throw new Error('NO_DRAFT_FIELDS'); Object.assign(draft, fields, { updatedAt: Math.floor(Date.now() / 1000), version: Number(draft.version ?? 1) + 1 }); return draft; }
  async getRequirement(requirementId: string) { return this.drafts.find((draft) => draft.id === requirementId); }
  async publishDraft(parentId: string, requirementId: string) { const draft = this.drafts.find((item) => item.id === requirementId && item.parentId === parentId && item.status === '草稿'); if (!draft) throw new Error('DRAFT_NOT_FOUND'); draft.status = '已发布'; draft.updatedAt = Math.floor(Date.now() / 1000); draft.version = Number(draft.version ?? 1) + 1; return draft; }
  async closeRequirement(parentId: string, requirementId: string) { const draft = this.drafts.find((item) => item.id === requirementId && item.parentId === parentId); if (!draft) throw new Error('REQUIREMENT_NOT_FOUND'); if (!['草稿', '已发布'].includes(draft.status)) throw new Error('REQUIREMENT_NOT_CLOSABLE'); Object.assign(draft, { status: '已关闭', version: Number(draft.version ?? 1) + 1, childProfileId: null, guardianConsentId: null, detail: null, subjectCode: null, grade: null, regionCode: null, serviceMode: null, listType: null, hourlyRate: null, sessionHours: null, weeklyFreq: null, freqMin: null, freqMax: null, totalSessions: null, updatedAt: Math.floor(Date.now() / 1000) }); return draft; }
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
  async list() { return [...this.profiles.values()]; }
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
  channelProfiles: any;
  depositAccounts: any;
  escrow: any;
  trialSessions: any;
  trialSessionEvents: any;
  lessonPayments: any;
  arrears: any;
  w1Settlement: any;
  declarations: any;
  r1Disputes: any;
  depositSettlement: any;
  audit: { lastHash(): Promise<string | null>; append(entry: any): Promise<void> };
  users?: any;
  childConsentRepository: any;
  requirementRepository: any;
  operationRules: any;
  teacherCertificationRepository: any;
  teacherProfileRepository: any;
  matchingEvidence: MemoryMatchingEvidenceRepository;
  applicationRepository: any;
  matchRunRepository: any;
  matchingService: MatchingService;
  rankingService: RankingService;
  assignmentService: AssignmentService;
  assignmentRepository?: any;
  idempotency: IdempotencyService;
  asr: AsrProvider;
  llm: LlmProvider;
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
    let channelProfiles: any = new MemoryChannelProfileRepository();
    let depositAccounts: any = new MemoryDepositAccountRepository();
    let escrow: any = new MemoryEscrowRepository();
    let trialSessions: any = new MemoryTrialSessionRepository();
    let trialSessionEvents: any = new MemoryTrialSessionEventRepository();
    let lessonPayments: any = new MemoryLessonPaymentRepository();
    let arrears: any = new MemoryArrearsRepository();
    let w1Settlement: any = new MemoryW1SettlementRepository();
    let declarations: any = new MemoryDeclarationRepository();
    let r1Disputes: any = new MemoryR1DisputeRepository();
    let depositSettlement: any = new MemoryDepositSettlementRepository();
    let audit: any = new MemoryAuditRepository();
    let childConsentRepository: any = new MemoryChildConsentRepository();
    let requirementRepository: any = new MemoryRequirementRepository(childConsentRepository);
    let operationRules: any = new MemoryOperationRulesRepository();
    let teacherCertificationRepository: any = new MemoryTeacherCertificationRepository();
    let teacherProfileRepository: any = new MemoryTeacherProfileRepository();
    const matchingEvidence = new MemoryMatchingEvidenceRepository();
    let applicationRepository: any = new MemoryApplicationRepository(requirementRepository, operationRules);
    const idempotency = new IdempotencyService();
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
      channelProfiles = new SqlServerChannelProfileRepository(pool);
      depositAccounts = new SqlServerDepositAccountRepository(pool);
      const { SqlServerEscrowRepository } = await import('@shiyu/db');
      escrow = new SqlServerEscrowRepository(pool);
      trialSessions = new SqlServerTrialSessionRepository(pool);
      trialSessionEvents = new SqlServerTrialSessionEventRepository(pool);
      const { SqlServerLessonPaymentRepository } = await import('@shiyu/db'); lessonPayments = new SqlServerLessonPaymentRepository(pool);
      const { SqlServerArrearsRepository } = await import('@shiyu/db'); arrears = new SqlServerArrearsRepository(pool);
      const { SqlServerW1SettlementRepository } = await import('@shiyu/db'); w1Settlement = new SqlServerW1SettlementRepository(pool);
      const { SqlServerDeclarationRepository } = await import('@shiyu/db'); declarations = new SqlServerDeclarationRepository(pool);
      const { SqlServerR1DisputeRepository } = await import('@shiyu/db'); r1Disputes = new SqlServerR1DisputeRepository(pool);
      const { SqlServerDepositSettlementRepository } = await import('@shiyu/db'); depositSettlement = new SqlServerDepositSettlementRepository(pool);
      audit = new SqlServerAuditLogRepository(pool);
      childConsentRepository = new SqlServerChildConsentRepository(pool);
      requirementRepository = new SqlServerRequirementRepository(pool);
      operationRules = new SqlServerOperationRulesRepository(pool);
      teacherCertificationRepository = new SqlServerTeacherCertificationRepository(pool);
      teacherProfileRepository = new SqlServerTeacherProfileRepository(pool);
      applicationRepository = new SqlServerApplicationRepository(pool);
    }
    const auth = new AuthService(protector, sms, tokens, users);
    let matchRunRepository: any = new MemoryMatchRunRepository(async (requirementId: string) => {
      const profiles = await teacherProfileRepository.list();
      const snapshots = [];
      for (const profile of profiles) {
        const user = await auth.findUserById(profile.userId);
        if (!user || user.role !== '教员') continue;
        const certification = await teacherCertificationRepository.get(profile.userId);
        const applications = await applicationRepository.listByTeacher(profile.userId);
        const application = applications.find((item: any) => item.requirementId === requirementId);
        const listed = evaluateTeacherListing({
          accountStatus: user.status,
          certificationStatus: certification?.status,
          profile
        }).listed;
        snapshots.push({
          teacherId: profile.userId, status: user.status, subjects: profile.subjects ?? [], gradeRange: profile.gradeRange ?? [],
          serviceModes: profile.serviceModes ?? [], availability: profile.availability ?? [], regionCode: profile.regionCode ?? null,
          geoLat: profile.geoLat ?? null, geoLng: profile.geoLng ?? null, expectedPrice: profile.expectedPrice ?? null,
          creditScore: (user as any).creditScore ?? 85, certificationStatus: certification?.status ?? null, isListed: listed,
          schoolTags: profile.schoolTags ?? [], applicationStatus: application?.status ?? null,
          viewed: matchingEvidence.isViewed(profile.userId, requirementId),
          hasActiveAssignment: matchingEvidence.hasActiveAssignment(profile.userId, requirementId),
          gender: typeof profile.gender === 'string' ? profile.gender : null,
          embedding: parseTeacherEmbedding(profile.embedding)
        });
      }
      return snapshots;
    });
    let assignmentRepository: any = null;
    if ((process.env.USER_STORE || 'memory') === 'sqlserver') {
      matchRunRepository = new SqlServerMatchRunRepository(pool);
      assignmentRepository = new SqlServerAssignmentRepository(pool);
    }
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
    const llm = process.env.LLM_PROVIDER === 'deepseek' && process.env.DEEPSEEK_API_KEY
      ? new DeepSeekLlmProvider(process.env.DEEPSEEK_API_KEY, process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com', process.env.DEEPSEEK_MODEL || 'deepseek-flash')
      : new MockLlmProvider();
    const context: ApiContext = { auth, protector, tokens, sessions: new SessionService(tokens), otpStore: null, adminSecurity, permissions: new PermissionService(), grantAuthorizer: new GrantAuthorizer(grants), grants, channelProfiles, depositAccounts, escrow, trialSessions, trialSessionEvents, lessonPayments, arrears, w1Settlement, declarations, r1Disputes, depositSettlement, audit, users, childConsentRepository, requirementRepository, operationRules, teacherCertificationRepository, teacherProfileRepository, matchingEvidence, applicationRepository, matchRunRepository, assignmentRepository, matchingService: new MatchingService(this), rankingService: new RankingService(this), assignmentService: new AssignmentService(this), idempotency, asr: new MockAsrProvider(), llm, pool };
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
