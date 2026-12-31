import { Body, Controller, Headers, Param, Post } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { appendAudit, ApiContextService } from './context.service.js';
import { requireClientRequestId, requireUuid } from './application-support.js';

@Controller('assignments')
export class AssignmentController {
  constructor(private readonly contextService: ApiContextService) {}
  private claims(authorization: string | undefined) {
    const context = this.contextService.get(); const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    return context.tokens.verify(token);
  }
  @Post(':assignmentId/confirm')
  async confirm(@Param('assignmentId') id: string, @Body() body: any, @Headers('authorization') authorization?: string, @Headers('x-client-request-id') header?: string) {
    const claims = this.claims(authorization); const actor = claims.role === '家长' ? 'parent' : claims.role === '教员' ? 'teacher' : null; if (!actor) throw new AuthError('FORBIDDEN', '只有家长或教员可以确认指派');
    const requestId = requireClientRequestId(body ?? {}, header); const context = this.contextService.get();
    return context.idempotency.run(claims.userId, 'confirm-assignment', requestId, { id }, async () => context.assignmentService.confirm(requireUuid(id, 'assignmentId'), actor));
  }
  @Post(':assignmentId/reject')
  async reject(@Param('assignmentId') id: string, @Body() body: any, @Headers('authorization') authorization?: string, @Headers('x-client-request-id') header?: string) {
    const claims = this.claims(authorization); const actor = claims.role === '家长' ? 'parent' : claims.role === '教员' ? 'teacher' : null; if (!actor) throw new AuthError('FORBIDDEN', '只有家长或教员可以拒绝指派');
    const requestId = requireClientRequestId(body ?? {}, header); const context = this.contextService.get();
    return context.idempotency.run(claims.userId, 'reject-assignment', requestId, { id }, async () => context.assignmentService.reject(requireUuid(id, 'assignmentId'), actor));
  }
}
