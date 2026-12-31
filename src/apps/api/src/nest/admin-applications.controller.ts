import { Body, Controller, Headers, Param, Post } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { ApiContextService, appendAudit } from './context.service.js';
import {
  buildApplicationView,
  mapApplicationError,
  parseReviewInput,
  requireBodyObject,
  requireClientRequestId,
  requireUuid
} from './application-support.js';

@Controller('admin/applications')
export class AdminApplicationsController {
  constructor(private readonly contextService: ApiContextService) {}
  private get context() { return this.contextService.get(); }

  @Post(':applicationId/review')
  async review(
    @Param('applicationId') applicationIdParam: string,
    @Body() rawBody: unknown,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-client-request-id') headerRequestId: string | undefined
  ) {
    const claims = this.requireAdminClaims(authorization);
    const applicationId = requireUuid(applicationIdParam, 'applicationId');
    const body = requireBodyObject(rawBody);
    const clientRequestId = requireClientRequestId(body, headerRequestId);
    const { decision, reason } = parseReviewInput(body);
    return await this.context.idempotency.run(claims.userId, 'review-application', clientRequestId, { applicationId, decision, reason }, async () => {
      try {
        const application = await this.context.applicationRepository.reviewApplication(claims.userId, applicationId, decision, reason);
        await appendAudit(this.context, {
          operatorId: claims.userId,
          operatorRole: '管理员',
          permissionSnapshot: { permissions: ['APPLICATION_REVIEW'] },
          action: 'APPLICATION_REVIEW',
          targetType: 'application',
          targetId: applicationId,
          afterVal: { decision, reason, status: decision },
          createdAt: new Date().toISOString()
        });
        return await buildApplicationView(this.context, application);
      } catch (error) {
        throw mapApplicationError(error, 'review');
      }
    });
  }

  private requireAdminClaims(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = this.context.tokens.verify(token);
    if (claims.role !== '管理员' || claims.status !== '正常') throw new AuthError('FORBIDDEN', '仅管理员可执行此操作');
    return claims;
  }
}
