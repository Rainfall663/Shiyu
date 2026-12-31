import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { appendAudit, ApiContextService } from './context.service.js';
import { requireBodyObject, requireClientRequestId, requireUuid } from './application-support.js';

interface MatchRunPolicy {
  permissions: readonly string[];
  dataScope: { allowAllOrgData: true; regionCodes: 'ALL'; requirementIds: 'ALL' };
}

/** 匹配运行权限策略：仅主管理员具备触发与查看权限，所有数据范围均覆盖；副管理员不在此策略表内。 */
const MATCH_RUN_POLICIES: Readonly<Record<string, MatchRunPolicy>> = Object.freeze({
  主管理员: Object.freeze({
    permissions: Object.freeze(['MATCH_RUN_TRIGGER', 'MATCH_RUN_VIEW', 'LLM_RANKING_TRIGGER', 'LLM_RANKING_VIEW']),
    dataScope: Object.freeze({ allowAllOrgData: true as const, regionCodes: 'ALL' as const, requirementIds: 'ALL' as const })
  })
});

@Controller('admin/matches')
export class AdminMatchesController {
  constructor(private readonly contextService: ApiContextService) {}

  @Post('runs')
  async triggerRun(
    @Body() body: unknown,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-client-request-id') headerId: string | undefined
  ) {
    const context = this.contextService.get();
    const claims = this.requireAdmin(context, authorization, 'MATCH_RUN_TRIGGER');
    const payload = requireBodyObject(body);
    const unknown = Object.keys(payload).filter((key) => !['requirementId', 'clientRequestId'].includes(key));
    if (unknown.length > 0) throw new AuthError('VALIDATION_ERROR', `不支持的匹配字段：${unknown.join('、')}`);
    const requirementId = requireUuid(payload.requirementId, 'requirementId');
    const clientRequestId = requireClientRequestId(payload, headerId);
    return context.idempotency.run(claims.userId, 'trigger-match-run', clientRequestId, { requirementId }, async () => {
      const detail = await context.matchingService.trigger(requirementId);
      await appendAudit(context, {
        operatorId: claims.userId, operatorRole: '管理员',
        permissionSnapshot: {
          permissions: [...claims.policy.permissions], checkedPermission: 'MATCH_RUN_TRIGGER',
          adminLevel: claims.adminLevel, dataScope: claims.policy.dataScope, policy: 'MATCH_RUN_POLICIES', decision: 'ALLOW'
        },
        action: 'MATCH_RUN_TRIGGER', targetType: 'match_run', targetId: detail.run.id,
        afterVal: { requirementId, inputVersion: detail.run.inputVersion, status: detail.run.status, reused: detail.reused, candidateCount: detail.candidates.length },
        reason: null, createdAt: new Date().toISOString()
      });
      return detail;
    });
  }

  @Get('runs')
  async listRuns(
    @Headers('authorization') authorization: string | undefined,
    @Query('requirementId') requirementId?: string,
    @Query('limit') limitRaw?: string
  ) {
    const context = this.contextService.get();
    this.requireAdmin(context, authorization, 'MATCH_RUN_VIEW');
    const requirement = requirementId ? requireUuid(requirementId, 'requirementId') : null;
    let limit = 20;
    if (limitRaw !== undefined) {
      limit = Number(limitRaw);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new AuthError('VALIDATION_ERROR', 'limit 必须是 1 到 50 的整数');
    }
    return context.matchingService.listRuns(requirement, limit);
  }

  @Get('runs/:runId')
  async getRun(@Param('runId') runId: string, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    this.requireAdmin(context, authorization, 'MATCH_RUN_VIEW');
    return context.matchingService.getRunDetail(requireUuid(runId, 'runId'));
  }

  @Get('runs/:runId/candidates')
  async listCandidates(@Param('runId') runId: string, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    this.requireAdmin(context, authorization, 'MATCH_RUN_VIEW');
    return context.matchingService.listCandidates(requireUuid(runId, 'runId'));
  }

  @Post('assignments')
  async assign(@Body() body: unknown, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const claims = this.requireAdmin(context, authorization, 'MATCH_RUN_TRIGGER');
    const payload = requireBodyObject(body);
    const requirementId = requireUuid(payload.requirementId, 'requirementId');
    const teacherId = requireUuid(payload.teacherId, 'teacherId');
    const applicationId = requireUuid(payload.applicationId, 'applicationId');
    const assignment = await context.assignmentService.assign(requirementId, teacherId, applicationId);
    await appendAudit(context, { operatorId: claims.userId, operatorRole: '管理员', permissionSnapshot: { permissions: [...claims.policy.permissions], checkedPermission: 'MATCH_RUN_TRIGGER', adminLevel: claims.adminLevel, dataScope: claims.policy.dataScope, policy: 'MATCH_RUN_POLICIES', decision: 'ALLOW' }, action: 'ASSIGNMENT_CREATE', targetType: 'assignment', targetId: assignment.id, afterVal: assignment, reason: null, createdAt: new Date().toISOString() });
    return assignment;
  }

  @Post('runs/:runId/ranking')
  @HttpCode(202)
  async triggerRanking(
    @Param('runId') runId: string,
    @Body() body: unknown,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-client-request-id') headerId: string | undefined
  ) {
    const context = this.contextService.get();
    const claims = this.requireAdmin(context, authorization, 'LLM_RANKING_TRIGGER');
    const validatedRunId = requireUuid(runId, 'runId');
    const payload = requireBodyObject(body);
    const unknown = Object.keys(payload).filter((key) => key !== 'clientRequestId');
    if (unknown.length > 0) throw new AuthError('VALIDATION_ERROR', `不支持的请求字段：${unknown.join('、')}`);
    const clientRequestId = requireClientRequestId(payload, headerId);
    return context.idempotency.run(claims.userId, 'trigger-llm-ranking', clientRequestId, { runId: validatedRunId }, async () => {
      const result = await context.rankingService.trigger(validatedRunId);
      await appendAudit(context, {
        operatorId: claims.userId, operatorRole: '管理员',
        permissionSnapshot: {
          permissions: [...claims.policy.permissions], checkedPermission: 'LLM_RANKING_TRIGGER',
          adminLevel: claims.adminLevel, dataScope: claims.policy.dataScope, policy: 'MATCH_RUN_POLICIES', decision: 'ALLOW'
        },
        action: 'LLM_RANKING_TRIGGER', targetType: 'match_run', targetId: validatedRunId,
        afterVal: {
          taskId: result.task.taskId, rankingVersion: result.task.rankingVersion, status: result.task.status,
          applied: result.applied, reused: result.reused, retryCount: result.task.retryCount,
          inputSnapshotHash: result.task.inputSnapshotHash, candidateSnapshotHash: result.task.candidateSnapshotHash
        },
        reason: null, createdAt: new Date().toISOString()
      });
      return result;
    });
  }

  @Get('runs/:runId/ranking')
  async getRanking(
    @Param('runId') runId: string,
    @Headers('authorization') authorization: string | undefined
  ) {
    const context = this.contextService.get();
    this.requireAdmin(context, authorization, 'LLM_RANKING_VIEW');
    return context.rankingService.getStatus(requireUuid(runId, 'runId'));
  }

  private requireAdmin(context: any, authorization: string | undefined, permission: 'MATCH_RUN_TRIGGER' | 'MATCH_RUN_VIEW' | 'LLM_RANKING_TRIGGER' | 'LLM_RANKING_VIEW') {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = context.tokens.verify(token);
    if (claims.role !== '管理员' || claims.status !== '正常') throw new AuthError('FORBIDDEN', '仅管理员可执行匹配操作');
    const adminLevel = context.adminSecurity.getAdminLevel(claims.userId);
    if (!adminLevel) throw new AuthError('FORBIDDEN', '管理员身份未登记');
    const policy = MATCH_RUN_POLICIES[adminLevel];
    if (!policy) throw new AuthError('FORBIDDEN', '匹配运行属于高敏感操作，仅主管理员可执行');
    if (!policy.permissions.includes(permission)) throw new AuthError('FORBIDDEN', '当前管理员缺少匹配操作权限');
    return { ...claims, adminLevel, policy };
  }
}
