import { createHash } from 'node:crypto';

export type MemoryMatchRunStatus = '运行中' | '已完成' | '失败' | '已取消';

export interface MemoryMatchRun {
  id: string;
  requirementId: string;
  inputVersion: number;
  paramSnapshot: Record<string, unknown>;
  embeddingModel: string | null;
  llmModel: string | null;
  status: MemoryMatchRunStatus;
  createdAt: number;
  completedAt: number | null;
}

export interface MemoryMatchCandidate {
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

export interface MemoryTeacherSnapshot {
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
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function candidateId(runId: string, teacherId: string): string {
  const hex = createHash('sha256').update(`${runId}:${teacherId}`, 'utf8').digest('hex').slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Node 单线程事件循环内的原子内存仓储：检查与写入之间没有 await。 */
export class MemoryMatchRunRepository {
  private readonly runs: MemoryMatchRun[] = [];
  private readonly candidates: MemoryMatchCandidate[] = [];

  constructor(private readonly loadTeachers: (requirementId: string) => Promise<MemoryTeacherSnapshot[]>) {}

  async beginRun(input: {
    requirementId: string; inputVersion: number; paramSnapshot: Record<string, unknown>; snapshotHash: string;
    embeddingModel: string | null; llmModel: string | null; status: MemoryMatchRunStatus; dedupMinutes: number;
  }): Promise<{ run: MemoryMatchRun; reused: boolean }> {
    const nowMs = Date.now();
    const existing = [...this.runs]
      .filter((run) => run.requirementId === input.requirementId && run.inputVersion === input.inputVersion
        && run.paramSnapshot?.snapshotHash === input.snapshotHash
        && ['运行中', '已完成'].includes(run.status)
        && nowMs - run.createdAt * 1000 <= input.dedupMinutes * 60 * 1000)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (existing) return { run: clone(existing), reused: true };
    const run: MemoryMatchRun = {
      id: cryptoRandomUuid(), requirementId: input.requirementId, inputVersion: input.inputVersion,
      paramSnapshot: clone(input.paramSnapshot), embeddingModel: input.embeddingModel, llmModel: input.llmModel,
      status: input.status, createdAt: Math.floor(nowMs / 1000), completedAt: null
    };
    this.runs.push(run);
    return { run: clone(run), reused: false };
  }

  async finishRun(input: {
    runId: string; targetStatus: MemoryMatchRunStatus;
    candidates: Array<{ teacherId: string; sawRank: number; finalRank: number; totalScore: number; subscores: Record<string, unknown>; reason: string; warnings: string[]; degradedFlags: string[] }>;
    resultSnapshot?: Record<string, unknown> | null;
  }): Promise<{ run: MemoryMatchRun; candidates: MemoryMatchCandidate[] }> {
    const run = this.runs.find((item) => item.id === input.runId);
    if (!run) throw new Error('MATCH_RUN_NOT_FOUND');
    if (run.status !== '运行中') {
      return { run: clone(run), candidates: clone(this.candidates.filter((item) => item.runId === run.id).sort((a, b) => a.finalRank - b.finalRank || a.teacherId.localeCompare(b.teacherId))) };
    }
    run.status = input.targetStatus;
    run.completedAt = Math.floor(Date.now() / 1000);
    if (input.resultSnapshot) run.paramSnapshot = { ...run.paramSnapshot, result: clone(input.resultSnapshot) };
    for (let index = this.candidates.length - 1; index >= 0; index -= 1) if (this.candidates[index].runId === run.id) this.candidates.splice(index, 1);
    for (const candidate of input.candidates) {
      this.candidates.push({
        id: candidateId(run.id, candidate.teacherId), runId: run.id, teacherId: candidate.teacherId,
        sawRank: candidate.sawRank, finalRank: candidate.finalRank, totalScore: candidate.totalScore,
        subscores: clone(candidate.subscores), reason: candidate.reason.slice(0, 256), warnings: [...candidate.warnings],
        degradedFlags: [...candidate.degradedFlags], outcome: '未处理', outcomeAt: null
      });
    }
    return { run: clone(run), candidates: clone(this.candidates.filter((item) => item.runId === run.id).sort((a, b) => a.finalRank - b.finalRank || a.teacherId.localeCompare(b.teacherId))) };
  }

  async getRun(runId: string): Promise<{ run: MemoryMatchRun; candidates: MemoryMatchCandidate[] } | null> {
    const run = this.runs.find((item) => item.id === runId);
    if (!run) return null;
    return { run: clone(run), candidates: clone(this.candidates.filter((item) => item.runId === runId).sort((a, b) => a.finalRank - b.finalRank || a.teacherId.localeCompare(b.teacherId))) };
  }

  async listRuns(requirementId: string | null, limit: number): Promise<MemoryMatchRun[]> {
    return clone([...this.runs].filter((run) => !requirementId || run.requirementId === requirementId)
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)).slice(0, Math.max(1, Math.min(50, limit))));
  }

  async listCandidates(runId: string): Promise<MemoryMatchCandidate[]> {
    return clone(this.candidates.filter((item) => item.runId === runId).sort((a, b) => a.finalRank - b.finalRank || a.teacherId.localeCompare(b.teacherId)));
  }

  async loadTeacherCandidates(requirementId: string): Promise<MemoryTeacherSnapshot[]> {
    return clone(await this.loadTeachers(requirementId));
  }

  /** 精排状态仅写入 param_snapshot.l4Ranking，不修改 match_run 原始 L1-L3 快照字段与候选行。 */
  async saveRankingState(runId: string, rankingState: Record<string, unknown>): Promise<MemoryMatchRun> {
    const run = this.runs.find((item) => item.id === runId);
    if (!run) throw new Error('MATCH_RUN_NOT_FOUND');
    if (run.status !== '已完成') throw new Error('MATCH_RUN_NOT_COMPLETED');
    run.paramSnapshot = { ...run.paramSnapshot, l4Ranking: clone(rankingState) };
    return clone(run);
  }
}

function cryptoRandomUuid(): string {
  return globalThis.crypto.randomUUID();
}
