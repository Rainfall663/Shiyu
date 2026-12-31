import { randomUUID } from 'node:crypto';

export type ApplicationStatus = '待审' | '通过' | '拒绝' | '已撤回' | '已退出' | '已匹配他人' | '被指派';

export interface MemoryApplicationRecord {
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

export interface CreateApplicationInput {
  teacherId: string;
  requirementId: string;
  quotedRate: number | null;
  message: string | null;
}

export interface ApplicationRequirementSource {
  getRequirement(requirementId: string): Promise<{ status?: string; regionCode?: string | null; subjectCode?: string | null } | null | undefined>;
}

export interface ApplicationRulesSource {
  assertEnabled(regionCode: string, subjectCode: string): Promise<unknown>;
}

const ACTIVE_STATUSES: ApplicationStatus[] = ['待审', '通过'];
const DAILY_LIMIT = 10;
const CANDIDATE_LIMIT = 20;

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export function shanghaiDayBounds(nowMs: number): [number, number] {
  const offsetMs = 8 * 60 * 60 * 1000;
  const shifted = new Date(nowMs + offsetMs);
  const start = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - offsetMs;
  return [start, start + 24 * 60 * 60 * 1000];
}

/**
 * 内存上下文中的投递仓储，与 SqlServerApplicationRepository 保持相同的校验顺序、
 * 状态迁移、报价作废/锁定语义和三限规则。Node 单线程内，最后一次 await 之后的
 * 检查与写入不会被其它请求穿插，因此并发投递只有一个能通过活跃唯一校验。
 */
export class MemoryApplicationRepository {
  private readonly applications: MemoryApplicationRecord[] = [];
  private readonly operationRules: ApplicationRulesSource;

  constructor(
    private readonly requirements: ApplicationRequirementSource,
    operationRules: ApplicationRulesSource | ApplicationRulesSource['assertEnabled'] | (() => Promise<unknown>)
  ) {
    this.operationRules = typeof operationRules === 'function'
      ? { assertEnabled: operationRules as ApplicationRulesSource['assertEnabled'] }
      : operationRules as ApplicationRulesSource;
  }

  async createApplication(input: CreateApplicationInput): Promise<MemoryApplicationRecord> {
    const requirement = await this.requirements.getRequirement(input.requirementId);
    if (!requirement) throw new Error('REQUIREMENT_NOT_FOUND');
    if (requirement.status !== '已发布') throw new Error('REQUIREMENT_NOT_PUBLISHED');
    await this.operationRules.assertEnabled(String(requirement.regionCode ?? ''), String(requirement.subjectCode ?? ''));

    // 以下检查与写入之间没有 await：在单线程事件循环中原子执行。
    if (this.applications.some((item) => item.requirementId === input.requirementId && item.teacherId === input.teacherId && ACTIVE_STATUSES.includes(item.status))) {
      throw new Error('ACTIVE_APPLICATION_EXISTS');
    }
    if (this.applications.some((item) => item.requirementId === input.requirementId && item.teacherId === input.teacherId && item.status === '拒绝')) {
      throw new Error('APPLICATION_PREVIOUSLY_REJECTED');
    }
    const [dayStart, dayEnd] = shanghaiDayBounds(Date.now());
    const dailyCount = this.applications.filter((item) => item.teacherId === input.teacherId
      && item.createdAt * 1000 >= dayStart && item.createdAt * 1000 < dayEnd).length;
    if (dailyCount >= DAILY_LIMIT) throw new Error('DAILY_APPLICATION_LIMIT');
    const activeCount = this.applications.filter((item) => item.requirementId === input.requirementId && ACTIVE_STATUSES.includes(item.status)).length;
    if (activeCount >= CANDIDATE_LIMIT) throw new Error('REQUIREMENT_CANDIDATE_LIMIT');

    const now = nowSeconds();
    const application: MemoryApplicationRecord = {
      id: randomUUID(),
      requirementId: input.requirementId,
      teacherId: input.teacherId,
      status: '待审',
      quotedRate: input.quotedRate,
      message: input.message,
      reviewedBy: null,
      reviewedAt: null,
      rejectReason: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    this.applications.push(application);
    return { ...application };
  }

  async listByTeacher(teacherId: string): Promise<MemoryApplicationRecord[]> {
    return this.applications
      .filter((item) => item.teacherId === teacherId)
      .sort((left, right) => right.createdAt - left.createdAt || String(left.id).localeCompare(String(right.id)))
      .map((item) => ({ ...item }));
  }

  async getApplication(applicationId: string): Promise<MemoryApplicationRecord | null> {
    const application = this.applications.find((item) => item.id === applicationId);
    return application ? { ...application } : null;
  }

  async withdrawApplication(teacherId: string, applicationId: string): Promise<MemoryApplicationRecord> {
    const application = this.applications.find((item) => item.id === applicationId && item.teacherId === teacherId);
    if (!application) throw new Error('APPLICATION_NOT_FOUND');
    if (application.status !== '待审') throw new Error('APPLICATION_STATE_CONFLICT');
    application.status = '已撤回';
    application.quotedRate = null;
    application.updatedAt = nowSeconds();
    application.version += 1;
    return { ...application };
  }

  async exitCandidate(teacherId: string, applicationId: string): Promise<MemoryApplicationRecord> {
    const application = this.applications.find((item) => item.id === applicationId && item.teacherId === teacherId);
    if (!application) throw new Error('APPLICATION_NOT_FOUND');
    if (application.status !== '通过') throw new Error('APPLICATION_STATE_CONFLICT');
    application.status = '已退出';
    application.quotedRate = null;
    application.updatedAt = nowSeconds();
    application.version += 1;
    return { ...application };
  }

  async reviewApplication(reviewerId: string, applicationId: string, decision: '通过' | '拒绝', rejectReason: string | null): Promise<MemoryApplicationRecord> {
    if (decision !== '通过' && decision !== '拒绝') throw new Error('INVALID_REVIEW_DECISION');
    if (decision === '拒绝' && (!rejectReason || !rejectReason.trim())) throw new Error('REJECT_REASON_REQUIRED');
    const application = this.applications.find((item) => item.id === applicationId);
    if (!application) throw new Error('APPLICATION_NOT_FOUND');
    if (application.status !== '待审') throw new Error('APPLICATION_STATE_CONFLICT');
    application.status = decision;
    application.reviewedBy = reviewerId;
    application.reviewedAt = nowSeconds();
    application.rejectReason = decision === '拒绝' ? String(rejectReason).trim() : null;
    application.updatedAt = nowSeconds();
    application.version += 1;
    // quotedRate 保持不动：通过即锁定报价，撤回/退出时才作废置空。
    return { ...application };
  }
}
