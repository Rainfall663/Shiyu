import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { ApiContextService } from './context.service.js';

@Controller('children')
export class ChildrenController {
  constructor(private readonly contextService: ApiContextService) {}
  private get context() { return this.contextService.get(); }

  @Get()
  async list(@Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    const children = await this.context.childConsentRepository.listChildren(claims.userId);
    return children.map((child: any) => this.presentChild(child));
  }

  @Post()
  async create(@Body() body: { displayName?: string; ageScope?: string }, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    const displayName = String(body.displayName || '').trim();
    const ageScope = String(body.ageScope || '未成年人');
    if (!displayName) throw new AuthError('VALIDATION_ERROR', '孩子称呼不能为空');
    if (!['成年人', '未成年人', '未确认'].includes(ageScope)) throw new AuthError('VALIDATION_ERROR', '年龄范围无效');
    const child = await this.context.childConsentRepository.createChild(claims.userId, this.context.protector.encrypt(displayName), ageScope);
    return this.presentChild(child);
  }

  @Get(':childId/consents')
  async listConsents(@Param('childId') childId: string, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    return this.context.childConsentRepository.listConsents(childId, claims.userId);
  }

  @Post(':childId/consents')
  async createConsent(@Param('childId') childId: string, @Body() body: { textVersion?: string; consentScope?: Record<string, unknown> }, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    const textVersion = String(body.textVersion || '').trim();
    if (!textVersion) throw new AuthError('VALIDATION_ERROR', '授权文本版本不能为空');
    const consent = await this.context.childConsentRepository.createConsent(childId, claims.userId, textVersion, body.consentScope || { purpose: '需求发布' });
    return consent;
  }

  @Post(':childId/consents/:consentId/withdraw')
  async withdrawConsent(@Param('childId') childId: string, @Param('consentId') consentId: string, @Body() body: { reason?: string }, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    const reason = String(body?.reason || '家长撤回监护授权').trim();
    if (!reason) throw new AuthError('VALIDATION_ERROR', '撤回原因不能为空');
    try {
      const consent = await this.context.childConsentRepository.withdrawConsent(childId, consentId, claims.userId, reason);
      await this.context.requirementRepository.closeByChild(childId);
      return consent;
    } catch (error) {
      if (error instanceof Error && error.message === 'CONSENT_NOT_FOUND') throw new AuthError('NOT_FOUND', '监护授权不存在或已撤回');
      throw error;
    }
  }

  private requireParent(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = this.context.tokens.verify(token);
    if (claims.role !== '家长') throw new AuthError('FORBIDDEN', '只有家长可以管理孩子档案');
    return claims;
  }

  private presentChild(child: any) {
    return { id: child.id, displayName: this.context.protector.decrypt(child.displayNameEnc), ageScope: child.ageScope, status: child.status, createdAt: child.createdAt };
  }
}
