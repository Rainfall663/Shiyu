import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { ApiContextService } from './context.service.js';
import {
  assertOnlyClientRequestId,
  buildApplicationView,
  mapApplicationError,
  parseApplicationInput,
  requireBodyObject,
  requireClientRequestId,
  requireListedTeacher,
  requireUuid
} from './application-support.js';

@Controller('teacher')
export class ApplicationsController {
  constructor(private readonly contextService: ApiContextService) {}
  private get context() { return this.contextService.get(); }

  @Post('requirements/:requirementId/applications')
  async apply(
    @Param('requirementId') requirementIdParam: string,
    @Body() rawBody: unknown,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-client-request-id') headerRequestId: string | undefined
  ) {
    const claims = await requireListedTeacher(this.context, authorization, 'apply', '只有教员可以投递需求');
    const requirementId = requireUuid(requirementIdParam, 'requirementId');
    const body = requireBodyObject(rawBody);
    const clientRequestId = requireClientRequestId(body, headerRequestId);
    const { quotedRate, message } = parseApplicationInput(body);
    return await this.context.idempotency.run(claims.userId, 'apply-application', clientRequestId, { requirementId, quotedRate, message }, async () => {
      const requirement = await this.context.requirementRepository.getRequirement(requirementId);
      if (!requirement) throw new AuthError('NOT_FOUND', '需求不存在');
      if (requirement.status !== '已发布') throw new AuthError('APPLICATION_STATE_CONFLICT', '需求不是已发布状态，不能投递');
      if (requirement.hourlyRate == null && quotedRate == null) throw new AuthError('VALIDATION_ERROR', '报价单必须填写 quotedRate');
      if (requirement.hourlyRate != null && quotedRate != null) throw new AuthError('VALIDATION_ERROR', '带价单无需填写报价');
      try {
        const application = await this.context.applicationRepository.createApplication({
          teacherId: claims.userId,
          requirementId,
          quotedRate,
          message
        });
        return await buildApplicationView(this.context, application);
      } catch (error) {
        throw mapApplicationError(error, 'apply');
      }
    });
  }

  @Get('applications')
  async listMine(@Headers('authorization') authorization: string | undefined) {
    const claims = await requireListedTeacher(this.context, authorization, 'manage-application', '只有教员可以查询本人投递');
    const rows: any[] = await this.context.applicationRepository.listByTeacher(claims.userId);
    const items = await Promise.all(rows.map((row) => buildApplicationView(this.context, row)));
    return { items, total: items.length };
  }

  @Post('applications/:applicationId/withdraw')
  async withdraw(
    @Param('applicationId') applicationIdParam: string,
    @Body() rawBody: unknown,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-client-request-id') headerRequestId: string | undefined
  ) {
    const claims = await requireListedTeacher(this.context, authorization, 'manage-application', '只有教员可以管理投递');
    const applicationId = requireUuid(applicationIdParam, 'applicationId');
    const body = requireBodyObject(rawBody);
    assertOnlyClientRequestId(body);
    const clientRequestId = requireClientRequestId(body, headerRequestId);
    return await this.context.idempotency.run(claims.userId, 'withdraw-application', clientRequestId, { applicationId }, async () => {
      try {
        const application = await this.context.applicationRepository.withdrawApplication(claims.userId, applicationId);
        return await buildApplicationView(this.context, application);
      } catch (error) {
        throw mapApplicationError(error, 'withdraw');
      }
    });
  }

  @Post('applications/:applicationId/exit-candidate')
  async exitCandidate(
    @Param('applicationId') applicationIdParam: string,
    @Body() rawBody: unknown,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-client-request-id') headerRequestId: string | undefined
  ) {
    const claims = await requireListedTeacher(this.context, authorization, 'manage-application', '只有教员可以管理投递');
    const applicationId = requireUuid(applicationIdParam, 'applicationId');
    const body = requireBodyObject(rawBody);
    assertOnlyClientRequestId(body);
    const clientRequestId = requireClientRequestId(body, headerRequestId);
    return await this.context.idempotency.run(claims.userId, 'exit-application-candidate', clientRequestId, { applicationId }, async () => {
      try {
        const application = await this.context.applicationRepository.exitCandidate(claims.userId, applicationId);
        return await buildApplicationView(this.context, application);
      } catch (error) {
        throw mapApplicationError(error, 'exit');
      }
    });
  }
}
