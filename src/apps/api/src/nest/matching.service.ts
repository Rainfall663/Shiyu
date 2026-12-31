import { createHash, randomUUID } from 'node:crypto';
import { AuthError } from '@shiyu/auth';
import { NEW_STATE, resolveTransition } from '@shiyu/state-machine';
import type { ApiContext } from './context.service.js';
import { canonicalJson, MATCHING_MAPPING_VERSIONS, MATCHING_PARAMS, runMatchingPipeline, type MatchingRequirement, type MatchingTeacher } from './matching.pipeline.js';

type MatchDetail = { run: any; candidates: any[] };

/** 匹配编排：所有 match_run 状态迁移只通过统一的 @shiyu/state-machine 解析。 */
export class MatchingService {
  private readonly inflight = new Map<string, Promise<MatchDetail>>();

  constructor(private readonly contextService: { get(): ApiContext }) {}

  async trigger(requirementId: string): Promise<MatchDetail & { reused: boolean }> {
    const context = this.contextService.get();
    const requirement = await context.requirementRepository.getRequirement(requirementId);
    if (!requirement) throw new AuthError('NOT_FOUND', '需求不存在');
    if (requirement.status !== '已发布') throw new AuthError('CONFLICT', '只有已发布需求可以进入匹配');
    try {
      await context.operationRules.assertEnabled(String(requirement.regionCode), String(requirement.subjectCode));
    } catch (error) {
      if (error instanceof Error && error.message === 'REGION_SUBJECT_DISABLED') throw new AuthError('CONFLICT', '该区域与科目组合已暂停运营');
      throw error;
    }
    const inputVersion = Number(requirement.version ?? 1);
    const start = resolveTransition({ entity: 'matchRun', from: NEW_STATE, event: 'trigger', actor: 'admin' });
    const teacherSnapshots = await context.matchRunRepository.loadTeacherCandidates(requirementId);
    const stableTeachers = [...teacherSnapshots].sort((a: any, b: any) => String(a.teacherId).localeCompare(String(b.teacherId)));
    const teacherSnapshotHash = createHash('sha256').update(canonicalJson(stableTeachers), 'utf8').digest('hex');
    const paramSnapshot = this.buildParamSnapshot(requirement, inputVersion, teacherSnapshotHash, stableTeachers.length);
    let begun: { run: any; reused: boolean };
    try {
      begun = await context.matchRunRepository.beginRun({
        requirementId, inputVersion, paramSnapshot, snapshotHash: String(paramSnapshot.snapshotHash),
        embeddingModel: MATCHING_PARAMS.embeddingModel, llmModel: null,
        status: start.to, dedupMinutes: MATCHING_PARAMS.dedupMinutes
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'MATCH_REQUIREMENT_NOT_FOUND') throw new AuthError('NOT_FOUND', '需求不存在');
      if (code === 'MATCH_REQUIREMENT_NOT_READY') throw new AuthError('CONFLICT', '只有已发布需求可以进入匹配');
      if (code === 'MATCH_INPUT_VERSION_CHANGED') throw new AuthError('CONFLICT', '需求版本已变化，请重新触发匹配');
      throw error;
    }
    const { run, reused } = begun;
    if (run.status === '已完成') return { ...(await this.getRunDetail(run.id)), reused };
    if (run.status !== '运行中') throw new AuthError('CONFLICT', '匹配运行状态不允许触发');
    const pending = this.inflight.get(run.id);
    if (pending) return { ...(await pending), reused };
    if (reused) {
      // 另一请求或另一实例正在执行同一运行：本进程内直接等待；跨进程时短暂轮询后再返回当前快照。
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const detail = await context.matchRunRepository.getRun(run.id);
        if (!detail) throw new AuthError('NOT_FOUND', '匹配运行不存在');
        if (detail.run.status !== '运行中') return { ...detail, reused };
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return { ...(await this.getRunDetail(run.id)), reused };
    }
    const promise = this.executeRun(run, inputVersion, teacherSnapshots);
    this.inflight.set(run.id, promise);
    try {
      const detail = await promise;
      return { ...detail, reused };
    } finally {
      this.inflight.delete(run.id);
    }
  }

  async getRunDetail(runId: string): Promise<MatchDetail> {
    const context = this.contextService.get();
    const detail = await context.matchRunRepository.getRun(runId);
    if (!detail) throw new AuthError('NOT_FOUND', '匹配运行不存在');
    return detail;
  }

  async listRuns(requirementId: string | null, limit: number): Promise<{ items: any[]; total: number }> {
    const context = this.contextService.get();
    const items = await context.matchRunRepository.listRuns(requirementId, limit);
    return { items, total: items.length };
  }

  async listCandidates(runId: string): Promise<{ runId: string; items: any[]; total: number }> {
    const context = this.contextService.get();
    const detail = await context.matchRunRepository.getRun(runId);
    if (!detail) throw new AuthError('NOT_FOUND', '匹配运行不存在');
    return { runId, items: detail.candidates, total: detail.candidates.length };
  }

  private buildParamSnapshot(requirement: any, inputVersion: number, teacherSnapshotHash: string, teacherCount: number): Record<string, unknown> {
    const base = {
      pipelineVersion: MATCHING_PARAMS.version,
      config: MATCHING_PARAMS,
      mappingVersions: MATCHING_MAPPING_VERSIONS,
      gitSha: process.env.GIT_SHA ?? process.env.GIT_COMMIT ?? null,
      teacherSnapshotHash,
      teacherCount,
      embeddingModel: MATCHING_PARAMS.embeddingModel,
      llmModel: null,
      requirement: {
        id: requirement.id, version: inputVersion, status: requirement.status,
        subjectCode: requirement.subjectCode ?? null, grade: requirement.grade ?? null,
        regionCode: requirement.regionCode ?? null, serviceMode: requirement.serviceMode ?? null,
        listType: requirement.listType ?? null, hourlyRate: requirement.hourlyRate ?? null,
        sessionHours: requirement.sessionHours ?? null, weeklyFreq: requirement.weeklyFreq ?? null,
        totalSessions: requirement.totalSessions ?? null, freqMin: requirement.freqMin ?? null,
        freqMax: requirement.freqMax ?? null, timeReq: requirement.timeReq ?? null,
        genderPref: requirement.genderPref ?? null, schoolPref: requirement.schoolPref ?? null,
        detailHash: requirement.detail ? createHash('sha256').update(String(requirement.detail), 'utf8').digest('hex') : null
      }
    };
    return { ...base, snapshotHash: createHash('sha256').update(canonicalJson(base), 'utf8').digest('hex') };
  }

  private async executeRun(run: any, inputVersion: number, teacherSnapshots: any[]): Promise<MatchDetail> {
    const context = this.contextService.get();
    try {
      const requirement = await context.requirementRepository.getRequirement(run.requirementId);
      if (!requirement) throw new AuthError('NOT_FOUND', '需求不存在');
      const pipelineRequirement: MatchingRequirement = {
        id: requirement.id, status: requirement.status, version: inputVersion,
        subjectCode: requirement.subjectCode ?? null, grade: requirement.grade ?? null,
        regionCode: requirement.regionCode ?? null, serviceMode: requirement.serviceMode ?? null,
        listType: requirement.listType ?? null, hourlyRate: requirement.hourlyRate ?? null,
        sessionHours: requirement.sessionHours ?? null, weeklyFreq: requirement.weeklyFreq ?? null,
        totalSessions: requirement.totalSessions ?? null, timeReq: requirement.timeReq ?? null,
        freqMin: requirement.freqMin ?? null,
        genderPref: requirement.genderPref ?? null, schoolPref: requirement.schoolPref ?? null,
        detail: requirement.detail ?? null
      };
      const teachers: MatchingTeacher[] = teacherSnapshots.map((teacher: any) => ({
        teacherId: teacher.teacherId, status: teacher.status, subjects: teacher.subjects ?? [],
        gradeRange: teacher.gradeRange ?? [], serviceModes: teacher.serviceModes ?? [],
        availability: teacher.availability ?? [], regionCode: teacher.regionCode ?? null,
        geoLat: teacher.geoLat ?? null, geoLng: teacher.geoLng ?? null,
        expectedPrice: teacher.expectedPrice ?? null, creditScore: teacher.creditScore ?? null,
        certificationStatus: teacher.certificationStatus ?? null, isListed: Boolean(teacher.isListed),
        schoolTags: teacher.schoolTags ?? [], applicationStatus: teacher.applicationStatus ?? null,
        viewed: Boolean(teacher.viewed), hasActiveAssignment: Boolean(teacher.hasActiveAssignment),
        gender: teacher.gender ?? null, embedding: Array.isArray(teacher.embedding) ? teacher.embedding : null
      }));
      const result = runMatchingPipeline({ requirement: pipelineRequirement, teachers });
      const current = await context.requirementRepository.getRequirement(run.requirementId);
      const stale = !current || current.status !== '已发布' || Number(current.version ?? 1) !== inputVersion;
      if (stale) {
        const latest = await context.matchRunRepository.getRun(run.id);
        if (latest?.run.status === '运行中') {
          const failure = resolveTransition({ entity: 'matchRun', from: '运行中', event: 'fail', actor: 'system' });
          await context.matchRunRepository.finishRun({
            runId: run.id, targetStatus: failure.to, candidates: [],
            resultSnapshot: { failure: 'REQUIREMENT_INPUT_CHANGED', degradation: result.degradedStages }
          });
        }
        throw new AuthError('CONFLICT', '需求状态或版本已变化，请重新触发匹配');
      }
      const latest = await context.matchRunRepository.getRun(run.id);
      if (!latest) throw new AuthError('NOT_FOUND', '匹配运行不存在');
      if (latest.run.status === '已完成') return latest;
      if (latest.run.status !== '运行中') throw new AuthError('CONFLICT', '匹配运行状态不允许完成');
      const completion = resolveTransition({ entity: 'matchRun', from: '运行中', event: 'complete', actor: 'system' });
      await context.matchRunRepository.finishRun({
        runId: run.id, targetStatus: completion.to, candidates: result.candidates,
        resultSnapshot: {
          degradation: result.degradedStages, counterfactuals: result.counterfactuals, config: result.config,
          pipelineVersion: MATCHING_PARAMS.version, mappingVersions: MATCHING_MAPPING_VERSIONS,
          gitSha: process.env.GIT_SHA ?? process.env.GIT_COMMIT ?? null, embeddingModel: MATCHING_PARAMS.embeddingModel
        }
      });
      return await this.getRunDetail(run.id);
    } catch (error) {
      if (error instanceof AuthError) throw error;
      const latest = await context.matchRunRepository.getRun(run.id).catch(() => null);
      if (latest?.run.status === '运行中') {
        const failure = resolveTransition({ entity: 'matchRun', from: '运行中', event: 'fail', actor: 'system' });
        await context.matchRunRepository.finishRun({
          runId: run.id, targetStatus: failure.to, candidates: [],
          resultSnapshot: { failure: 'MATCH_EXECUTION_ERROR', message: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }
        }).catch(() => undefined);
      }
      throw error;
    }
  }
}
