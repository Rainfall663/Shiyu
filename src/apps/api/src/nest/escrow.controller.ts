import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { ApiContextService } from './context.service.js';

@Controller('assignments')
export class EscrowController {
  constructor(private readonly contextService: ApiContextService) {}

  @Post(':assignmentId/escrow/confirm')
  async confirm(@Param('assignmentId') assignmentId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireUser(authorization);
    if (claims.role !== '教员') throw new AuthError('FORBIDDEN', '只有教员可以确认信息费托管');
    const amountFen = BigInt(String(body?.amountFen ?? '0'));
    const idempotencyKey = String(body?.idempotencyKey || '');
    const channelTxnId = String(body?.channelTxnId || '');
    try {
      const context = this.contextService.get();
      const current = await context.escrow.get(assignmentId);
      if (!current || current.teacherId !== claims.userId) throw new AuthError('NOT_FOUND', '分配不存在');
      const result = await context.escrow.confirm(assignmentId, amountFen, idempotencyKey, channelTxnId);
      return { ...result, infoFeeAmountFen: result.infoFeeAmountFen?.toString() ?? null, parentPhone: undefined, teacherPhone: undefined, addressDetail: undefined };
    } catch (error) {
      if (error instanceof SyntaxError || (error instanceof Error && error.message === 'ESCROW_INPUT_INVALID')) throw new AuthError('VALIDATION_ERROR', '托管金额和回调字段无效');
      if (error instanceof Error && error.message === 'ESCROW_STATE_CONFLICT') throw new AuthError('CONFLICT', '托管状态不允许重复确认');
      throw error;
    }
  }

  @Get(':assignmentId/contact-card')
  async contactCard(@Param('assignmentId') assignmentId: string, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireUser(authorization);
    const record = await this.contextService.get().escrow.get(assignmentId);
    if (!record || (record.parentId !== claims.userId && record.teacherId !== claims.userId)) throw new AuthError('NOT_FOUND', '分配不存在');
    if (record.escrowState !== '托管中' && record.escrowState !== '已落袋') return { unlocked: false, regionCode: record.regionCode };
    return { unlocked: true, phone: record.parentId === claims.userId ? record.teacherPhone : record.parentPhone, addressDetail: record.parentId === claims.userId ? undefined : record.addressDetail, regionCode: record.regionCode };
  }

  private requireUser(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = this.contextService.get().tokens.verify(token);
    if (claims.status !== '正常' || !['家长', '教员'].includes(claims.role)) throw new AuthError('FORBIDDEN', '仅正常用户可执行此操作');
    return claims;
  }
}
