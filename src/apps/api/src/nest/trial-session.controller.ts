import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { ApiContextService } from './context.service.js';

@Controller('assignments')
export class TrialSessionController {
  constructor(private readonly contextService: ApiContextService) {}

  @Post(':assignmentId/trial-sessions')
  async create(@Param('assignmentId') assignmentId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    try {
      const result = await this.contextService.get().trialSessions.create({ assignmentId, parentId: claims.userId, scheduledAt: Number(body?.scheduledAt), hourlyRateAnchorFen: BigInt(String(body?.hourlyRateAnchorFen ?? '0')), confirmedDepositFen: BigInt(String(body?.confirmedDepositFen ?? '0')), serviceFeePaidFen: BigInt(String(body?.serviceFeePaidFen ?? '0')) });
      return { ...result, hourlyRateAnchorFen: result.hourlyRateAnchorFen.toString(), retryServiceFeeFen: result.retryServiceFeeFen.toString() };
    } catch (error) {
      if (error instanceof Error && ['TRIAL_TIME_INVALID', 'DEPOSIT_NOT_SUFFICIENT', 'RETRY_SERVICE_FEE_REQUIRED', 'TRIAL_TIME_CONFLICT'].includes(error.message)) throw new AuthError(error.message === 'TRIAL_TIME_CONFLICT' ? 'CONFLICT' : 'VALIDATION_ERROR', error.message);
      throw error;
    }
  }

  @Post(':sessionId/start')
  async start(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParticipant(authorization);
    try {
      const result = await this.contextService.get().trialSessions.start(sessionId, claims.userId, claims.role);
      return result;
    } catch (error) {
      if (error instanceof Error && error.message === 'TRIAL_START_NOT_ALLOWED') throw new AuthError('CONFLICT', '试课当前不在开始窗内或已开始');
      throw error;
    }
  }

  @Post(':sessionId/start-window/expire')
  async expireStartWindow(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = this.contextService.get().tokens.verify(token);
    if (claims.role !== '管理员') throw new AuthError('FORBIDDEN', '仅管理员或定时任务可以执行开始窗判定');
    try { return await this.contextService.get().trialSessions.expireStartWindow(sessionId); } catch (error) { if (error instanceof Error && error.message === 'TRIAL_START_WINDOW_NOT_EXPIRED') throw new AuthError('CONFLICT', '开始窗尚未到期或会话状态已变化'); throw error; }
  }

  @Post(':sessionId/boundary/open')
  async openBoundary(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    this.requireAdmin(authorization);
    try { return await this.contextService.get().trialSessions.openBoundary(sessionId); } catch (error) { if (error instanceof Error && error.message === 'BOUNDARY_NOT_READY') throw new AuthError('CONFLICT', '第 1 小时尚未结束或状态不允许打开边界'); throw error; }
  }

  @Post(':sessionId/boundary/continue')
  async continueBoundary(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParticipant(authorization);
    try { return await this.contextService.get().trialSessions.continueBoundary(sessionId, claims.userId, claims.role); } catch (error) { if (error instanceof Error && error.message === 'BOUNDARY_NOT_READY') throw new AuthError('CONFLICT', '边界确认当前不可用'); throw error; }
  }

  @Post(':sessionId/boundary/expire')
  async expireBoundary(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    this.requireAdmin(authorization);
    try { return await this.contextService.get().trialSessions.expireBoundary(sessionId); } catch (error) { if (error instanceof Error && error.message === 'BOUNDARY_WINDOW_NOT_EXPIRED') throw new AuthError('CONFLICT', '10 分钟边界窗口尚未到期'); throw error; }
  }

  @Post(':sessionId/second-hour/stop')
  async parentStopSecondHour(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParticipant(authorization);
    if (claims.role !== '家长') throw new AuthError('FORBIDDEN', '只有家长可以停止第二小时');
    try { return await this.contextService.get().trialSessions.parentStopSecondHour(sessionId, claims.userId); } catch (error) { if (error instanceof Error && error.message === 'SECOND_HOUR_ACTION_NOT_ALLOWED') throw new AuthError('CONFLICT', '当前不在第二小时计时状态'); throw error; }
  }

  @Post(':sessionId/second-hour/early-end')
  async teacherEarlyEnd(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParticipant(authorization);
    if (claims.role !== '教员') throw new AuthError('FORBIDDEN', '只有教员可以提前结束第二小时');
    try { return await this.contextService.get().trialSessions.teacherEarlyEnd(sessionId, claims.userId); } catch (error) { if (error instanceof Error && error.message === 'SECOND_HOUR_ACTION_NOT_ALLOWED') throw new AuthError('CONFLICT', '当前不在第二小时计时状态'); throw error; }
  }

  @Post(':sessionId/second-hour/expire')
  async expireSecondHour(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    this.requireAdmin(authorization);
    try { return await this.contextService.get().trialSessions.expireSecondHour(sessionId); } catch (error) { if (error instanceof Error && error.message === 'SECOND_HOUR_NOT_EXPIRED') throw new AuthError('CONFLICT', '第二小时尚未到时或状态已变化'); throw error; }
  }

  @Post(':sessionId/events')
  async appendEvent(@Param('sessionId') sessionId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireAdmin(authorization);
    if (!body?.eventType || !body?.actorRole) throw new AuthError('VALIDATION_ERROR', '事件类型和角色不能为空');
    return this.contextService.get().trialSessionEvents.append({ sessionId, eventType: String(body.eventType), actorId: claims.userId, actorRole: String(body.actorRole), fromState: body.fromState ?? null, toState: body.toState ?? null, payload: body.payload ?? null });
  }

  @Get(':sessionId/events')
  async listEvents(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    this.requireAdmin(authorization);
    return { items: await this.contextService.get().trialSessionEvents.list(sessionId) };
  }

  @Post(':sessionId/payment')
  async pay(@Param('sessionId') sessionId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    try { const result = await this.contextService.get().lessonPayments.pay({ sessionId, parentId: claims.userId, channelTxnId: String(body?.channelTxnId || '') }); return { ...result, hourlyRateFen: result.hourlyRateFen?.toString?.() ?? null, amountFen: result.amountFen?.toString?.() ?? null }; } catch (error) { if (error instanceof Error && error.message === 'PAYMENT_NOT_ALLOWED') throw new AuthError('CONFLICT', '当前会话不在待支付状态'); throw error; }
  }

  @Post(':sessionId/payment/grace-expire')
  async graceExpire(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    this.requireAdmin(authorization);
    try { return await this.contextService.get().lessonPayments.remindOverdue(sessionId); } catch (error) { if (error instanceof Error && error.message === 'PAYMENT_GRACE_NOT_EXPIRED') throw new AuthError('CONFLICT', '24 小时宽限期尚未到期'); throw error; }
  }

  @Post(':sessionId/arrears-claim')
  async arrearsClaim(@Param('sessionId') sessionId: string, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParticipant(authorization);
    if (claims.role !== '教员') throw new AuthError('FORBIDDEN', '只有教员可以申报欠费');
    try { return await this.contextService.get().arrears.claim(sessionId, claims.userId); } catch (error) { if (error instanceof Error && error.message === 'ARREARS_CLAIM_NOT_ALLOWED') throw new AuthError('CONFLICT', '当前不满足 72 小时欠费申报条件'); throw error; }
  }

  @Post(':sessionId/arrears-review')
  async arrearsReview(@Param('sessionId') sessionId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireAdmin(authorization);
    const decision = body?.decision;
    if (!['已支付', '应付', '免付'].includes(decision)) throw new AuthError('VALIDATION_ERROR', 'decision 必须是已支付、应付或免付');
    try { return await this.contextService.get().arrears.review(sessionId, claims.userId, decision); } catch (error) { if (error instanceof Error && error.message === 'ARREARS_REVIEW_NOT_ALLOWED') throw new AuthError('CONFLICT', '当前不在 24 小时人工复核窗口'); throw error; }
  }

  @Post(':sessionId/w1/compensate')
  async w1Compensate(@Param('sessionId') sessionId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireAdmin(authorization);
    const key = String(body?.idempotencyKey || ''); if (!key) throw new AuthError('VALIDATION_ERROR', 'idempotencyKey 不能为空');
    try { const result=await this.contextService.get().w1Settlement.compensate(sessionId, claims.userId, key); return {...result,amountFen:result.amountFen.toString()}; } catch(error){if(error instanceof Error&&error.message==='W1_NOT_ALLOWED')throw new AuthError('CONFLICT','当前不满足 W1 赔付条件');throw error;}
  }

  @Post(':sessionId/late-payment/refund')
  async lateRefund(@Param('sessionId') sessionId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireAdmin(authorization);
    const key = String(body?.idempotencyKey || ''); if (!key) throw new AuthError('VALIDATION_ERROR', 'idempotencyKey 不能为空');
    try { const result=await this.contextService.get().w1Settlement.lateRefund(sessionId, claims.userId, key); return {...result,amountFen:result.amountFen.toString()}; } catch(error){if(error instanceof Error&&error.message==='LATE_REFUND_NOT_ALLOWED')throw new AuthError('CONFLICT','当前不满足迟到付款退款条件');throw error;}
  }

  @Post(':sessionId/declaration')
  async declaration(@Param('sessionId') sessionId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims=this.requireParticipant(authorization); const result=body?.result; if(!['成功','失败'].includes(result))throw new AuthError('VALIDATION_ERROR','result 必须是成功或失败');
    try{return await this.contextService.get().declarations.declare(sessionId,claims.userId,claims.role,result);}catch(error){if(error instanceof Error&&['DECLARATION_NOT_ALLOWED','DECLARATION_CONFLICT'].includes(error.message))throw new AuthError('CONFLICT','当前申报状态不允许此操作');throw error;}
  }

  @Post(':sessionId/declaration/expire-response')
  async expireDeclarationResponse(@Param('sessionId') sessionId: string,@Headers('authorization') authorization: string|undefined){this.requireAdmin(authorization);try{return await this.contextService.get().declarations.expireResponse(sessionId);}catch(error){if(error instanceof Error&&error.message==='DECLARATION_TIMEOUT_NOT_DUE')throw new AuthError('CONFLICT','72 小时响应窗口尚未到期');throw error;}}

  @Post(':sessionId/declaration/expire-deadlock')
  async expireDeclarationDeadlock(@Param('sessionId') sessionId: string,@Headers('authorization') authorization: string|undefined){this.requireAdmin(authorization);try{return await this.contextService.get().declarations.expireDeadlock(sessionId);}catch(error){if(error instanceof Error&&error.message==='DECLARATION_DEADLOCK_NOT_DUE')throw new AuthError('CONFLICT','30 天死单条件未满足');throw error;}}

  @Post(':sessionId/r1/dispute')
  async createR1(@Param('sessionId') sessionId:string,@Body() body:any,@Headers('authorization') authorization:string|undefined){const claims=this.requireParticipant(authorization);const refs=Array.isArray(body?.evidenceRefs)?body.evidenceRefs.map(String):[];try{return await this.contextService.get().r1Disputes.create(sessionId,claims.userId,refs);}catch(error){if(error instanceof Error&&error.message==='R1_EVIDENCE_INSUFFICIENT')throw new AuthError('VALIDATION_ERROR','R1 必须提供两类独立证据');throw error;}}

  @Post(':sessionId/r1/dispute/:disputeId/rule')
  async ruleR1(@Param('sessionId') sessionId:string,@Param('disputeId') disputeId:string,@Body() body:any,@Headers('authorization') authorization:string|undefined){const claims=this.requireAdmin(authorization);const decision=body?.decision;const refs=Array.isArray(body?.evidenceRefs)?body.evidenceRefs.map(String):[];if(!['成功','失败'].includes(decision))throw new AuthError('VALIDATION_ERROR','decision 必须是成功或失败');try{return await this.contextService.get().r1Disputes.rule(disputeId,claims.userId,decision,String(body?.summary||''),String(body?.ruleBasis||''),refs);}catch(error){if(error instanceof Error&&['R1_RULING_INVALID','R1_RULING_NOT_ALLOWED'].includes(error.message))throw new AuthError('CONFLICT','R1 裁定条件不满足');throw error;}}

  @Post(':sessionId/deposit/refund')
  async depositRefund(@Param('sessionId') sessionId:string,@Body() body:any,@Headers('authorization') authorization:string|undefined){const claims=this.requireAdmin(authorization);const key=String(body?.idempotencyKey||'');if(!key)throw new AuthError('VALIDATION_ERROR','idempotencyKey 不能为空');try{const r=await this.contextService.get().depositSettlement.refund(sessionId,claims.userId,key);return {...r,amountFen:r.amountFen.toString()};}catch(error){if(error instanceof Error&&error.message==='DEPOSIT_REFUND_NOT_ALLOWED')throw new AuthError('CONFLICT','当前不满足 T+1 押金退款条件');throw error;}}

  @Get(':sessionId/reconciliation')
  async reconciliation(@Param('sessionId') sessionId:string,@Headers('authorization') authorization:string|undefined){this.requireAdmin(authorization);const r=await this.contextService.get().depositSettlement.reconcile(sessionId);return {...r,requiredAmountFen:r.requiredAmountFen.toString(),frozenAmountFen:r.frozenAmountFen.toString(),refundedAmountFen:r.refundedAmountFen.toString()};}

  private requireParent(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = this.contextService.get().tokens.verify(token);
    if (claims.role !== '家长' || claims.status !== '正常') throw new AuthError('FORBIDDEN', '只有正常家长可以创建试课');
    return claims;
  }

  private requireParticipant(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = this.contextService.get().tokens.verify(token);
    if (claims.status !== '正常' || !['家长', '教员'].includes(claims.role)) throw new AuthError('FORBIDDEN', '仅正常参与者可以开始试课');
    return claims;
  }

  private requireAdmin(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = this.contextService.get().tokens.verify(token);
    if (claims.role !== '管理员' || claims.status !== '正常') throw new AuthError('FORBIDDEN', '仅管理员或定时任务可以执行此操作');
    return claims;
  }
}
