import { Body, Controller, Headers, Post } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { ApiContextService } from './context.service.js';

@Controller('matches')
export class MatchesController {
  constructor(private readonly contextService: ApiContextService) {}

  @Post('check')
  async check(@Body() body: { requirementId?: string }, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = context.tokens.verify(token);
    if (claims.role !== '管理员' || claims.status !== '正常') throw new AuthError('FORBIDDEN', '仅管理员可执行匹配校验');
    const requirement = await context.requirementRepository.getRequirement(String(body?.requirementId || ''));
    if (!requirement) throw new AuthError('NOT_FOUND', '需求不存在');
    if (requirement.status !== '已发布') throw new AuthError('CONFLICT', '只有已发布需求可以进入匹配');
    try {
      await context.operationRules.assertEnabled(String(requirement.regionCode), String(requirement.subjectCode));
    } catch (error) {
      if (error instanceof Error && error.message === 'REGION_SUBJECT_DISABLED') throw new AuthError('CONFLICT', '该区域与科目组合已暂停运营');
      throw error;
    }
    return { allowed: true, requirementId: requirement.id, regionCode: requirement.regionCode, subjectCode: requirement.subjectCode };
  }
}
