import { Body, Controller, Delete, Get, Headers, Param, Post } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuthError, FIXED_DEPUTY_PERMISSIONS } from '@shiyu/auth';
import { appendAudit, ApiContextService } from './context.service.js';
import { isActiveDictionaryCode } from './dictionaries.js';
import { loadTeacherListingStatus } from './teacher-listing.js';

@Controller('admin')
export class AdminController {
  constructor(private readonly contextService: ApiContextService) {}

  @Post('login')
  login(@Body() body: { login?: string; password?: string; totpCode?: string }) {
    const context = this.contextService.get();
    const result = context.adminSecurity.login(String(body.login || ''), String(body.password || ''), String(body.totpCode || ''), 'nest-client');
    return result;
  }

  @Get('region-subject-rules')
  async listRegionSubjectRules(@Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const claims = this.requireAdminClaims(authorization);
    if (context.adminSecurity.getAdminLevel(claims.userId) !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以配置区域和科目运营开关');
    return { defaultEnabled: true, items: await context.operationRules.list() };
  }

  @Post('region-subject-rules')
  async setRegionSubjectRule(@Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const claims = this.requireAdminClaims(authorization);
    if (context.adminSecurity.getAdminLevel(claims.userId) !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以配置区域和科目运营开关');
    const regionCode = String(body?.regionCode || '');
    const subjectCode = String(body?.subjectCode || '');
    if (!isActiveDictionaryCode('regionCode', regionCode) || !isActiveDictionaryCode('subjectCode', subjectCode)) throw new AuthError('VALIDATION_ERROR', '区域或科目编码无效');
    if (typeof body?.enabled !== 'boolean') throw new AuthError('VALIDATION_ERROR', 'enabled 必须是布尔值');
    const rule = await context.operationRules.set(regionCode, subjectCode, body.enabled, claims.userId);
    await appendAudit(context, { operatorId: claims.userId, operatorRole: '管理员', permissionSnapshot: { permissions: ['REGION_SUBJECT_RULE_EDIT'] }, action: 'REGION_SUBJECT_RULE_EDIT', targetType: 'region_subject_rule', targetId: `${regionCode}:${subjectCode}`, afterVal: rule, reason: body.reason || null, createdAt: new Date().toISOString() });
    return rule;
  }

  @Get('teacher-certifications')
  async listTeacherCertifications(@Headers('authorization') authorization: string | undefined) {
    this.requireAdminClaims(authorization);
    return this.contextService.get().teacherCertificationRepository.list('待审');
  }

  @Get('teachers/:userId/listing-status')
  async getTeacherListingStatus(@Param('userId') userId: string, @Headers('authorization') authorization: string | undefined) {
    this.requireAdminClaims(authorization);
    const context = this.contextService.get();
    const user = await context.auth.findUserById(userId);
    if (!user || user.role !== '教员') throw new AuthError('NOT_FOUND', '教员账号不存在');
    return loadTeacherListingStatus(context, userId, user);
  }

  @Post('teacher-certifications/:certificationId/review')
  async reviewTeacherCertification(@Param('certificationId') certificationId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireAdminClaims(authorization);
    const decision = body?.decision;
    const reason = String(body?.reason || '').trim();
    if (!['通过', '拒绝'].includes(decision)) throw new AuthError('VALIDATION_ERROR', 'decision 只能是通过或拒绝');
    if (decision === '拒绝' && !reason) throw new AuthError('VALIDATION_ERROR', '拒绝认证必须填写理由');
    try {
      const result = await this.contextService.get().teacherCertificationRepository.review(certificationId, claims.userId, decision, reason);
      await appendAudit(this.contextService.get(), { operatorId: claims.userId, operatorRole: '管理员', permissionSnapshot: { permissions: ['TEACHER_CERTIFICATION_REVIEW'] }, action: 'TEACHER_CERTIFICATION_REVIEW', targetType: 'teacher_certification', targetId: certificationId, afterVal: { status: decision, reason }, createdAt: new Date().toISOString() });
      return result;
    } catch (error) {
      if (error instanceof Error && error.message === 'CERTIFICATION_NOT_FOUND') throw new AuthError('NOT_FOUND', '认证申请不存在');
      if (error instanceof Error && error.message === 'CERTIFICATION_NOT_PENDING') throw new AuthError('CONFLICT', '认证申请已审核');
      throw error;
    }
  }

  @Post('orgs/:orgId/grants')
  async createGrant(@Param('orgId') orgId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const claims = this.requireAdminClaims(authorization);
    const adminLevel = context.adminSecurity.getAdminLevel(claims.userId);
    if (adminLevel !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以授权副管理员');
    const permissions = Array.isArray(body.permissions) ? body.permissions : [];
    if (permissions.some((permission: string) => !FIXED_DEPUTY_PERMISSIONS.includes(permission as never))) throw new AuthError('VALIDATION_ERROR', '存在未定义的副管理员权限代码');
    const now = Math.floor(Date.now() / 1000);
    const reauth = context.adminSecurity.assertSensitiveReauth(claims.userId, String(body.totpCode || ''), now);
    const requestId = 'nest_' + randomUUID();
    if (reauth.reauthenticated) await appendAudit(context, { operatorId: claims.userId, operatorRole: '管理员', permissionSnapshot: { permissions: ['ADMIN_SENSITIVE_REAUTH'] }, action: 'ADMIN_SENSITIVE_REAUTH', targetType: 'admin_account', targetId: claims.userId, requestId, afterVal: { verifiedUntil: reauth.verifiedUntil }, reason: '副管理员授权前 TOTP 重新验证', createdAt: new Date().toISOString() });
    const grant = { id: randomUUID(), adminUserId: String(body.adminUserId || ''), orgId, grantedBy: claims.userId, permissions, dataScope: body.dataScope || { regionCodes: [], requirementIds: [], batchIds: [], allowAllOrgData: false }, status: '生效中' as const, effectiveAt: Number(body.effectiveAt || now), ...(body.expireAt ? { expireAt: Number(body.expireAt) } : {}) };
    if (!grant.adminUserId) throw new AuthError('VALIDATION_ERROR', 'adminUserId 不能为空');
    const auditInput = { operatorId: claims.userId, operatorRole: '管理员', permissionSnapshot: { permissions: ['ADMIN_GRANT_CREATE'] }, action: 'ADMIN_GRANT_CREATE', targetType: 'admin_grant', targetId: grant.id, requestId, afterVal: grant, reason: body.reason || null, createdAt: new Date().toISOString() };
    const prevHash = await context.audit.lastHash();
    const recordHash = (await import('@shiyu/audit')).calculateRecordHash(auditInput, prevHash);
    const auditEntry = { ...auditInput, permissionSnapshot: JSON.stringify(auditInput.permissionSnapshot), afterVal: JSON.stringify(grant), prevHash, recordHash };
    if (typeof context.grants.saveWithAudit === 'function') await context.grants.saveWithAudit(grant, auditEntry);
    else { await context.grants.save(grant); await context.audit.append(auditEntry); }
    return { grant };
  }

  @Delete('orgs/:orgId/grants/:grantId')
  async revokeGrant(@Param('orgId') orgId: string, @Param('grantId') grantId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const claims = this.requireAdminClaims(authorization);
    if (context.adminSecurity.getAdminLevel(claims.userId) !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以撤销副管理员授权');
    const now = Math.floor(Date.now() / 1000);
    const reauth = context.adminSecurity.assertSensitiveReauth(claims.userId, String(body?.totpCode || ''), now);
    const requestId = 'nest_' + randomUUID();
    if (reauth.reauthenticated) await appendAudit(context, { operatorId: claims.userId, operatorRole: '管理员', permissionSnapshot: { permissions: ['ADMIN_SENSITIVE_REAUTH'] }, action: 'ADMIN_SENSITIVE_REAUTH', targetType: 'admin_account', targetId: claims.userId, requestId, afterVal: { verifiedUntil: reauth.verifiedUntil }, reason: '副管理员撤销前 TOTP 重新验证', createdAt: new Date().toISOString() });
    const auditInput = { operatorId: claims.userId, operatorRole: '管理员', permissionSnapshot: { permissions: ['ADMIN_GRANT_REVOKE'] }, action: 'ADMIN_GRANT_REVOKE', targetType: 'admin_grant', targetId: grantId, requestId, afterVal: { status: '已撤销' }, reason: '主管理员撤销授权', createdAt: new Date().toISOString() };
    const prevHash = await context.audit.lastHash();
    const recordHash = (await import('@shiyu/audit')).calculateRecordHash(auditInput, prevHash);
    const auditEntry = { ...auditInput, permissionSnapshot: JSON.stringify(auditInput.permissionSnapshot), afterVal: JSON.stringify(auditInput.afterVal), prevHash, recordHash };
    if (typeof context.grants.revokeWithAudit === 'function') await context.grants.revokeWithAudit(grantId, orgId, auditEntry);
    else { if (typeof context.grants.revoke !== 'function') throw new AuthError('INTERNAL_ERROR', '授权仓储不支持撤销'); await context.grants.revoke(grantId, orgId); await context.audit.append(auditEntry); }
    return { revoked: true };
  }

  @Post('orgs/:orgId/permission-check')
  async permissionCheck(@Param('orgId') orgId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const claims = this.requireAdminClaims(authorization);
    const adminLevel = context.adminSecurity.getAdminLevel(claims.userId);
    if (!adminLevel) throw new AuthError('FORBIDDEN', '管理员身份未登记');
    if (!FIXED_DEPUTY_PERMISSIONS.includes(body.permission)) throw new AuthError('VALIDATION_ERROR', '权限代码无效');
    await context.grantAuthorizer.assertAllowed(adminLevel, claims.userId, orgId, body.permission, body.scope || {});
    return { allowed: true };
  }

  private requireAdminClaims(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const context = this.contextService.get();
    const claims = context.tokens.verify(token);
    if (claims.role !== '管理员' || claims.status !== '正常') throw new AuthError('FORBIDDEN', '仅管理员可执行此操作');
    return claims;
  }
}
