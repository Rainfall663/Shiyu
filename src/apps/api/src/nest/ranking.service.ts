import { createHash, randomUUID } from 'node:crypto';
import { AuthError } from '@shiyu/auth';
import { NEW_STATE, resolveTransition } from '@shiyu/state-machine';
import type { ApiContext } from './context.service.js';
import { canonicalJson } from './matching.pipeline.js';

export const RANKING_VERSION = 'l4-1.0.0';
export const RANKING_TEMPLATE_VERSION = 'l4-template-1.0.0';
export const RANKING_MODEL = 'mock-llm-rerank-1.0';
export const RANKING_DEFAULT_TIMEOUT_MS = 3000;
export const RANKING_MAX_RETRIES = 2;
export const RANKING_RETRY_WINDOW_MS = 10 * 60 * 1000;
export const RANKING_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const RANKING_TOP_N = 10;
export const RANKING_GUARDRAIL_MAX_SWAP_DELTA = 8;

export type RankingStatus = '运行中' | '已完成' | '降级' | '失败' | '已存档';

export interface RankingCandidateResult {
  teacherId: string;
  baseRank: number;
  baseScore: number;
  llmRank: number | null;
  finalRank: number;
  reason: string;
  riskNotice: string | null;
  guardrailAdjusted: boolean;
}

export interface RankingTaskRecord {
  taskId: string;
  runId: string;
  rankingVersion: string;
  templateVersion: string;
  model: string;
  inputSnapshotHash: string;
  candidateSnapshotHash: string;
  status: RankingStatus;
  retryCount: number;
  maxRetries: number;
  degraded: boolean;
  reasonMode: 'llm' | 'template';
  results: RankingCandidateResult[];
  warnings: string[];
  degradedFlags: string[];
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  archived: boolean;
  config: {
    timeoutMs: number;
    maxRetries: number;
    retryWindowMs: number;
    cacheTtlMs: number;
    topN: number;
    guardrailMaxSwapDelta: number;
  };
}

export interface RankingStore {
  current: RankingTaskRecord | null;
  archive: RankingTaskRecord[];
  rankingVersion: string;
}

interface RankingConfig {
  timeoutMs: number;
  maxRetries: number;
  retryWindowMs: number;
  retryDelayMs: number;
  cacheTtlMs: number;
  topN: number;
  guardrailMaxSwapDelta: number;
}

interface RankingCandidateInput {
  teacherId: string;
  finalRank: number;
  totalScore: number;
  reason: string | null;
}

interface ProposedItem {
  teacherId: string;
  reason: string;
  riskNotice: string | null;
}

type AttemptResult =
  | { ok: true; proposals: ProposedItem[]; model: string }
  | { ok: false; failure: string };

const PII_PATTERN = /1[3-9]\d{9}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const TEMPLATE_REASONS = ['匹配度较高，建议优先沟通', '条件基本匹配，可进一步沟通'];
const TEMPLATE_RISK_NOTICE = '请通过平台核实资质并沟通';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function readInt(name: string, fallback: number, min: number, max: number): number {
  const value = Number(process.env[name]);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) return fallback;
  return value;
}

function configFromEnv(): RankingConfig {
  return {
    timeoutMs: readInt('RANKING_TIMEOUT_MS', RANKING_DEFAULT_TIMEOUT_MS, 1, 60000),
    maxRetries: RANKING_MAX_RETRIES,
    retryWindowMs: readInt('RANKING_RETRY_WINDOW_MS', RANKING_RETRY_WINDOW_MS, 1, 60 * 60 * 1000),
    retryDelayMs: readInt('RANKING_RETRY_DELAY_MS', 1000, 0, 60000),
    cacheTtlMs: readInt('RANKING_CACHE_TTL_MS', RANKING_CACHE_TTL_MS, 1, 7 * 24 * 60 * 60 * 1000),
    topN: RANKING_TOP_N,
    guardrailMaxSwapDelta: RANKING_GUARDRAIL_MAX_SWAP_DELTA
  };
}

function normalizeCandidates(candidates: any[]): RankingCandidateInput[] {
  return [...candidates].map((candidate) => ({
    teacherId: String(candidate.teacherId),
    finalRank: Number(candidate.finalRank),
    totalScore: Number(candidate.totalScore),
    reason: candidate.reason == null ? null : String(candidate.reason)
  })).sort((left, right) => left.finalRank - right.finalRank || left.teacherId.localeCompare(right.teacherId));
}

export function computeCandidateSnapshotHash(candidates: any[]): string {
  const normalized = [...candidates].map((candidate) => ({
    id: String(candidate.id),
    runId: String(candidate.runId),
    teacherId: String(candidate.teacherId),
    sawRank: Number(candidate.sawRank),
    finalRank: Number(candidate.finalRank),
    totalScore: Number(candidate.totalScore),
    subscores: candidate.subscores ?? {},
    reason: candidate.reason ?? null,
    warnings: candidate.warnings ?? [],
    degradedFlags: candidate.degradedFlags ?? [],
    outcome: candidate.outcome ?? '未处理',
    outcomeAt: candidate.outcomeAt ?? null
  })).sort((left, right) => left.finalRank - right.finalRank || left.teacherId.localeCompare(right.teacherId));
  return createHash('sha256').update(canonicalJson(normalized), 'utf8').digest('hex');
}

function getStore(paramSnapshot: Record<string, unknown> | undefined): RankingStore {
  const raw = paramSnapshot?.l4Ranking as Partial<RankingStore> | undefined;
  if (!raw || typeof raw !== 'object') return { current: null, archive: [], rankingVersion: RANKING_VERSION };
  return {
    current: raw.current && typeof raw.current === 'object' ? clone(raw.current as RankingTaskRecord) : null,
    archive: Array.isArray(raw.archive) ? clone(raw.archive) : [],
    rankingVersion: RANKING_VERSION
  };
}

function findTask(store: RankingStore, taskId: string): RankingTaskRecord | undefined {
  if (store.current?.taskId === taskId) return store.current;
  return store.archive.find((task) => task.taskId === taskId);
}

function transition(from: string, event: string, actor: 'admin' | 'system' = 'system'): RankingStatus {
  return resolveTransition({ entity: 'ranking', from, event, actor }).to as RankingStatus;
}

/** 输入快照哈希只覆盖原始匹配输入；param_snapshot.l4Ranking 属于精排自身输出，不能参与自身指纹。 */
function computeInputSnapshotHash(run: any): string {
  const snapshot = run?.paramSnapshot && typeof run.paramSnapshot === 'object' ? run.paramSnapshot as Record<string, unknown> : {};
  if (typeof snapshot.snapshotHash === 'string' && snapshot.snapshotHash.length > 0) return snapshot.snapshotHash;
  const { l4Ranking: _ignored, ...base } = snapshot;
  return createHash('sha256').update(canonicalJson(base), 'utf8').digest('hex');
}

/** 被快照变化打断的任务移入 archive，并统一置为状态机的 已存档。 */
function archiveInvalidatedTask(store: RankingStore, task: RankingTaskRecord, from: RankingStatus, now: number): void {
  task.status = transition(from, 'archive');
  task.archived = true;
  task.updatedAt = now;
  task.warnings.push('SNAPSHOT_CHANGED_ARCHIVED');
  if (store.current?.taskId === task.taskId) store.current = null;
  if (!store.archive.some((item) => item.taskId === task.taskId)) store.archive.push(task);
}

/** archive 中的任务完成正常收敛后也统一置为 已存档；降级等待重试期间保留 降级 以便后台继续。 */
function finalizeArchivedStatus(task: RankingTaskRecord, status: RankingStatus): RankingStatus {
  return task.archived ? transition(status, 'archive') : status;
}

function buildTemplateResults(candidates: RankingCandidateInput[]): RankingCandidateResult[] {
  return candidates.map((candidate, index) => ({
    teacherId: candidate.teacherId,
    baseRank: candidate.finalRank,
    baseScore: candidate.totalScore,
    llmRank: null,
    finalRank: candidate.finalRank,
    reason: TEMPLATE_REASONS[index === 0 ? 0 : 1],
    riskNotice: TEMPLATE_RISK_NOTICE,
    guardrailAdjusted: false
  }));
}

export function applyRankingGuardrail(
  proposals: ProposedItem[],
  baseCandidates: RankingCandidateInput[],
  maxSwapDelta = RANKING_GUARDRAIL_MAX_SWAP_DELTA
): { results: RankingCandidateResult[]; adjusted: boolean } {
  const byId = new Map(baseCandidates.map((candidate) => [candidate.teacherId, candidate]));
  const ordered = proposals.map((proposal) => ({ proposal, candidate: byId.get(proposal.teacherId)! }));
  const adjustedIds = new Set<string>();
  let changed = true;
  let guard = 0;
  while (changed && guard < ordered.length * ordered.length) {
    changed = false;
    for (let index = 0; index < ordered.length - 1; index += 1) {
      const left = ordered[index];
      const right = ordered[index + 1];
      // 原始总分更低的候选不能越到原始总分高 8 分以上的候选之前；违规时回退相邻顺序。
      if (right.candidate.totalScore - left.candidate.totalScore > maxSwapDelta) {
        ordered[index] = right;
        ordered[index + 1] = left;
        adjustedIds.add(left.candidate.teacherId);
        adjustedIds.add(right.candidate.teacherId);
        changed = true;
      }
    }
    guard += 1;
  }
  const llmRanks = new Map(proposals.map((proposal, index) => [proposal.teacherId, index + 1]));
  const results = ordered.map(({ proposal, candidate }, index) => ({
    teacherId: candidate.teacherId,
    baseRank: candidate.finalRank,
    baseScore: candidate.totalScore,
    llmRank: llmRanks.get(candidate.teacherId) ?? null,
    finalRank: index + 1,
    reason: proposal.reason,
    riskNotice: proposal.riskNotice,
    guardrailAdjusted: adjustedIds.has(candidate.teacherId)
  }));
  return { results, adjusted: adjustedIds.size > 0 };
}

function parseRankingPayload(payload: Record<string, unknown>, baseCandidates: RankingCandidateInput[]): { ok: true; proposals: ProposedItem[]; model: string } | { ok: false; failure: string } {
  const rawItems = Array.isArray(payload?.items) ? payload.items : Array.isArray(payload?.ranking) ? payload.ranking : null;
  if (!rawItems || rawItems.length !== baseCandidates.length) return { ok: false, failure: 'LLM_INVALID_PAYLOAD' };
  const candidateIds = new Set(baseCandidates.map((candidate) => candidate.teacherId));
  const seen = new Set<string>();
  const proposals: ProposedItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') return { ok: false, failure: 'LLM_INVALID_PAYLOAD' };
    const item = raw as Record<string, unknown>;
    const teacherId = typeof item.teacherId === 'string' ? item.teacherId.trim() : '';
    if (!teacherId || !candidateIds.has(teacherId) || seen.has(teacherId)) return { ok: false, failure: 'LLM_INVALID_PAYLOAD' };
    seen.add(teacherId);
    const reason = typeof item.reason === 'string' ? item.reason.trim() : '';
    if (!reason || [...reason].length > 30) return { ok: false, failure: 'LLM_INVALID_REASON' };
    if (PII_PATTERN.test(reason)) return { ok: false, failure: 'LLM_PII_REJECTED' };
    let riskNotice: string | null = null;
    if (item.riskNotice !== undefined && item.riskNotice !== null) {
      if (typeof item.riskNotice !== 'string') return { ok: false, failure: 'LLM_INVALID_RISK_NOTICE' };
      const trimmed = item.riskNotice.trim();
      if ([...trimmed].length > 60) return { ok: false, failure: 'LLM_INVALID_RISK_NOTICE' };
      if (PII_PATTERN.test(trimmed)) return { ok: false, failure: 'LLM_PII_REJECTED' };
      riskNotice = trimmed || null;
    }
    proposals.push({ teacherId, reason, riskNotice });
  }
  if (seen.size !== candidateIds.size) return { ok: false, failure: 'LLM_INVALID_PAYLOAD' };
  const model = typeof payload.model === 'string' && payload.model.trim() ? payload.model.trim() : RANKING_MODEL;
  return { ok: true, proposals, model };
}

export class RankingService {
  private readonly runLocks = new Map<string, Promise<unknown>>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(private readonly contextService: { get(): ApiContext }) {}

  private withRunLock<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.runLocks.get(runId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(fn);
    this.runLocks.set(runId, next.then(() => undefined, () => undefined));
    return next;
  }

  private async saveStore(context: ApiContext, runId: string, store: RankingStore): Promise<void> {
    try {
      await context.matchRunRepository.saveRankingState(runId, clone(store));
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'MATCH_RUN_NOT_FOUND') throw new AuthError('NOT_FOUND', '匹配运行不存在');
      if (code === 'MATCH_RUN_NOT_COMPLETED') throw new AuthError('CONFLICT', '只有已完成的匹配运行可以保存精排结果');
      throw error;
    }
  }

  private async callProvider(
    context: ApiContext,
    request: { task: 'rerank'; input: string; requestId: string },
    timeoutMs: number,
    baseCandidates: RankingCandidateInput[]
  ): Promise<AttemptResult> {
    const provider = context.llm;
    if (!provider || typeof provider.run !== 'function') return { ok: false, failure: 'LLM_PROVIDER_UNAVAILABLE' };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const response = await Promise.race([
        Promise.resolve().then(() => provider.run(request)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('LLM_TIMEOUT')), timeoutMs);
        })
      ]);
      if (!response || response.status !== 'SUCCEEDED') return { ok: false, failure: 'LLM_DEGRADED_RESPONSE' };
      const parsed = parseRankingPayload(response.payload ?? {}, baseCandidates);
      if (!parsed.ok) return parsed;
      return { ok: true, proposals: parsed.proposals, model: parsed.model };
    } catch (error) {
      const timeout = error instanceof Error && error.message === 'LLM_TIMEOUT';
      return { ok: false, failure: timeout ? 'LLM_TIMEOUT_TEMPLATE' : 'LLM_CALL_FAILED' };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private buildRequest(runId: string, taskId: string, run: any, baseCandidates: RankingCandidateInput[]): { task: 'rerank'; input: string; requestId: string } {
    return {
      task: 'rerank',
      requestId: `rerank_${runId}_${taskId}`,
      input: JSON.stringify({
        runId,
        requirementId: run?.requirementId ?? null,
        candidates: baseCandidates.map((candidate) => ({
          teacherId: candidate.teacherId,
          baseRank: candidate.finalRank,
          baseScore: candidate.totalScore,
          reason: candidate.reason
        }))
      })
    };
  }

  private createTask(runId: string, inputSnapshotHash: string, candidateSnapshotHash: string, config: RankingConfig, archived: boolean): RankingTaskRecord {
    const now = Math.floor(Date.now() / 1000);
    return {
      taskId: randomUUID(), runId, rankingVersion: RANKING_VERSION, templateVersion: RANKING_TEMPLATE_VERSION,
      model: 'pending', inputSnapshotHash, candidateSnapshotHash, status: transition(NEW_STATE, 'trigger', 'admin'),
      retryCount: 0, maxRetries: config.maxRetries, degraded: false, reasonMode: 'template',
      results: [], warnings: [], degradedFlags: [], createdAt: now, updatedAt: now, completedAt: null,
      archived,
      config: {
        timeoutMs: config.timeoutMs, maxRetries: config.maxRetries, retryWindowMs: config.retryWindowMs,
        cacheTtlMs: config.cacheTtlMs, topN: config.topN, guardrailMaxSwapDelta: config.guardrailMaxSwapDelta
      }
    };
  }

  private withinTtl(task: RankingTaskRecord, cacheTtlMs: number, nowMs = Date.now()): boolean {
    const stamp = task.completedAt ?? task.updatedAt;
    return nowMs - stamp * 1000 <= cacheTtlMs;
  }

  private async scheduleRetries(context: ApiContext, runId: string, taskId: string, config: RankingConfig, deadlineMs: number): Promise<void> {
    const promise = this.runRetries(context, runId, taskId, config, deadlineMs)
      .catch(() => this.markRetryInternalFailure(context, runId, taskId))
      .finally(() => { this.pending.delete(taskId); });
    this.pending.set(taskId, promise);
  }

  /** 后台重试内部异常时尽最大努力收敛到失败/已存档，避免任务静默停留在运行中或降级。 */
  private async markRetryInternalFailure(context: ApiContext, runId: string, taskId: string): Promise<void> {
    try {
      await this.withRunLock(runId, async () => {
        const detail = await context.matchRunRepository.getRun(runId);
        if (!detail) return;
        const store = getStore(detail.run.paramSnapshot);
        const task = findTask(store, taskId);
        if (!task || (task.status !== '运行中' && task.status !== '降级')) return;
        const now = Math.floor(Date.now() / 1000);
        if (task.status === '运行中') task.status = transition('运行中', 'degrade');
        if (task.status === '降级') task.status = transition('降级', 'exhaust');
        task.degraded = true;
        task.reasonMode = 'template';
        task.degradedFlags = [...new Set([...task.degradedFlags, 'LLM_RETRY_INTERNAL_ERROR'])];
        task.warnings.push('LLM_RETRY_INTERNAL_ERROR');
        task.updatedAt = now;
        task.completedAt = now;
        if (task.archived) task.status = transition('失败', 'archive');
        await this.saveStore(context, runId, store);
      });
    } catch {
      // 仓储自身不可用时无法继续持久化，仅保留进程内告警；生产需依赖持久化任务队列与告警补偿。
    }
  }

  async waitForIdle(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.all([...this.pending.values()]);
    }
  }

  async trigger(runId: string): Promise<{ runId: string; applied: boolean; reused: boolean; task: RankingTaskRecord }> {
    return this.withRunLock(runId, async () => {
      const context = this.contextService.get();
      const detail = await context.matchRunRepository.getRun(runId);
      if (!detail) throw new AuthError('NOT_FOUND', '匹配运行不存在');
      if (detail.run.status !== '已完成') throw new AuthError('CONFLICT', '只有已完成的匹配运行可以触发异步精排');
      const candidates = normalizeCandidates(detail.candidates);
      if (candidates.length === 0) throw new AuthError('CONFLICT', '匹配运行没有可精排的候选');
      const inputSnapshotHash = computeInputSnapshotHash(detail.run);
      const candidateSnapshotHash = computeCandidateSnapshotHash(detail.candidates);
      const store = getStore(detail.run.paramSnapshot);
      const config = configFromEnv();
      const matches = (task: RankingTaskRecord | null | undefined) => Boolean(task && task.inputSnapshotHash === inputSnapshotHash
        && task.candidateSnapshotHash === candidateSnapshotHash && task.rankingVersion === RANKING_VERSION
        && this.withinTtl(task, config.cacheTtlMs));
      if (matches(store.current)) {
        return { runId, applied: true, reused: true, task: clone(store.current!) };
      }
      const archivedMatch = store.archive.find((task) => matches(task));
      if (archivedMatch) return { runId, applied: false, reused: true, task: clone(archivedMatch) };

      const baseCandidates = candidates.slice(0, config.topN);
      const archiveNew = Boolean(store.current);
      const task = this.createTask(runId, inputSnapshotHash, candidateSnapshotHash, config, archiveNew);
      if (archiveNew) {
        store.archive.push(task);
      } else {
        store.current = task;
      }
      await this.saveStore(context, runId, store);

      const attempt = await this.callProvider(context, this.buildRequest(runId, task.taskId, detail.run, baseCandidates), config.timeoutMs, baseCandidates);
      const now = Math.floor(Date.now() / 1000);
      if (attempt.ok) {
        const guarded = applyRankingGuardrail(attempt.proposals, baseCandidates, config.guardrailMaxSwapDelta);
        task.status = finalizeArchivedStatus(task, transition('运行中', 'complete'));
        task.model = attempt.model;
        task.results = guarded.results;
        task.degraded = false;
        task.reasonMode = 'llm';
        task.completedAt = now;
        task.updatedAt = now;
        if (guarded.adjusted) task.warnings.push('GUARDRAIL_ROLLBACK');
      } else {
        task.status = transition('运行中', 'degrade');
        task.results = buildTemplateResults(baseCandidates);
        task.degraded = true;
        task.reasonMode = 'template';
        task.degradedFlags = [attempt.failure];
        task.warnings.push(attempt.failure);
        task.updatedAt = now;
      }
      await this.saveStore(context, runId, store);
      if (task.status === '降级') await this.scheduleRetries(context, runId, task.taskId, config, task.createdAt * 1000 + config.retryWindowMs);
      return { runId, applied: !archiveNew, reused: false, task: clone(task) };
    });
  }

  async getStatus(runId: string): Promise<{ runId: string; current: RankingTaskRecord | null; archive: RankingTaskRecord[]; total: number }> {
    const context = this.contextService.get();
    const detail = await context.matchRunRepository.getRun(runId);
    if (!detail) throw new AuthError('NOT_FOUND', '匹配运行不存在');
    const store = getStore(detail.run.paramSnapshot);
    return { runId, current: store.current, archive: store.archive, total: (store.current ? 1 : 0) + store.archive.length };
  }

  private async runRetries(context: ApiContext, runId: string, taskId: string, config: RankingConfig, deadlineMs: number): Promise<void> {
    for (let retry = 1; retry <= config.maxRetries; retry += 1) {
      const remainingBeforeDelay = deadlineMs - Date.now();
      if (remainingBeforeDelay <= 0) break;
      if (config.retryDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(config.retryDelayMs, remainingBeforeDelay)));
      const remainingBeforeCall = deadlineMs - Date.now();
      if (remainingBeforeCall <= 0) break;
      let proceed = false;
      let baseCandidates: RankingCandidateInput[] = [];
      let runSnapshot: any = null;
      await this.withRunLock(runId, async () => {
        const detail = await context.matchRunRepository.getRun(runId);
        if (!detail) return;
        const store = getStore(detail.run.paramSnapshot);
        const task = findTask(store, taskId);
        if (!task || task.status !== '降级') return;
        const candidates = normalizeCandidates(detail.candidates);
        const inputSnapshotHash = computeInputSnapshotHash(detail.run);
        const candidateSnapshotHash = computeCandidateSnapshotHash(detail.candidates);
        const now = Math.floor(Date.now() / 1000);
        if (inputSnapshotHash !== task.inputSnapshotHash || candidateSnapshotHash !== task.candidateSnapshotHash) {
          archiveInvalidatedTask(store, task, '降级', now);
          await this.saveStore(context, runId, store);
          return;
        }
        task.status = transition('降级', 'retry');
        task.retryCount = retry;
        task.updatedAt = now;
        await this.saveStore(context, runId, store);
        baseCandidates = candidates.slice(0, config.topN);
        runSnapshot = detail.run;
        proceed = true;
      });
      if (!proceed) return;

      const attempt = await this.callProvider(context, this.buildRequest(runId, taskId, runSnapshot, baseCandidates), Math.min(config.timeoutMs, remainingBeforeCall), baseCandidates);
      let keepGoing = true;
      await this.withRunLock(runId, async () => {
        const detail = await context.matchRunRepository.getRun(runId);
        if (!detail) { keepGoing = false; return; }
        const store = getStore(detail.run.paramSnapshot);
        const task = findTask(store, taskId);
        if (!task) { keepGoing = false; return; }
        const now = Math.floor(Date.now() / 1000);
        const inputSnapshotHash = computeInputSnapshotHash(detail.run);
        const candidateSnapshotHash = computeCandidateSnapshotHash(detail.candidates);
        if (task.status === '运行中' && (inputSnapshotHash !== task.inputSnapshotHash || candidateSnapshotHash !== task.candidateSnapshotHash)) {
          archiveInvalidatedTask(store, task, '运行中', now);
          await this.saveStore(context, runId, store);
          keepGoing = false;
          return;
        }
        if (attempt.ok) {
          const guarded = applyRankingGuardrail(attempt.proposals, baseCandidates, config.guardrailMaxSwapDelta);
          task.status = finalizeArchivedStatus(task, transition('运行中', 'complete'));
          task.model = attempt.model;
          task.results = guarded.results;
          task.degraded = false;
          task.reasonMode = 'llm';
          task.completedAt = now;
          task.updatedAt = now;
          task.degradedFlags = [];
          if (guarded.adjusted) task.warnings.push('GUARDRAIL_ROLLBACK');
          keepGoing = false;
        } else {
          task.status = transition('运行中', 'degrade');
          task.degraded = true;
          task.reasonMode = 'template';
          task.degradedFlags = [attempt.failure];
          task.warnings.push(attempt.failure);
          task.updatedAt = now;
        }
        await this.saveStore(context, runId, store);
      });
      if (!keepGoing) return;
    }
    await this.withRunLock(runId, async () => {
      const detail = await context.matchRunRepository.getRun(runId);
      if (!detail) return;
      const store = getStore(detail.run.paramSnapshot);
      const task = findTask(store, taskId);
      if (!task || task.status !== '降级') return;
      const now = Math.floor(Date.now() / 1000);
      task.status = finalizeArchivedStatus(task, transition('降级', 'exhaust'));
      task.degraded = true;
      task.updatedAt = now;
      task.completedAt = now;
      task.warnings.push('LLM_RETRY_EXHAUSTED');
      await this.saveStore(context, runId, store);
    });
  }
}
