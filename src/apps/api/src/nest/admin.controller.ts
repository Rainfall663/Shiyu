import { Body, Controller, Delete, Get, Headers, Param, Patch, Post } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuthError, FIXED_DEPUTY_PERMISSIONS } from '@shiyu/auth';
import { appendAudit, ApiContextService } from './context.service.js';
import { isActiveDictionaryCode } from './dictionaries.js';
import { loadTeacherListingStatus } from './teacher-listing.js';

const CHANNEL_ENVIRONMENTS = ['demo', 'test', 'prod'] as const;
const CHANNEL_STATUSES = ['待接入', '启用', '停用', '已失效'] as const;
const SECRET_FIELDS = ['secret', 'webhookSecret', 'apiKey', 'accessToken', 'privateKey', 'password'];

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

  @Get('channel-profiles')
  async listChannelProfiles(@Headers('authorization') authorization: string | undefined) {
    const claims = this.requireAdminClaims(authorization);
    this.requireSupervisor(claims.userId);
    return { items: await this.contextService.get().channelProfiles.list() };
  }

  @Post('channel-profiles')
  async createChannelProfile(@Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const claims = this.requireAdminClaims(authorization);
    this.requireSupervisor(claims.userId);
    const record = this.parseChannelProfile(body, claims.userId);
    const saved = await context.channelProfiles.save(record);
    await appendAudit(context, { operatorId: claims.userId, operatorRole: '管理员', permissionSnapshot: { permissions: ['CHANNEL_PROFILE_EDIT'] }, action: 'CHANNEL_PROFILE_CREATE', targetType: 'channel_profile', targetId: record.id, afterVal: saved, createdAt: new Date().toISOString() });
    return saved;
  }

  @Patch('channel-profiles/:profileId')
  async updateChannelProfile(@Param('profileId') profileId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const claims = this.requireAdminClaims(authorization);
    this.requireSupervisor(claims.userId);
    const existing = await context.channelProfiles.getById(profileId);
    if (!existing) throw new AuthError('NOT_FOUND', '托管通道档案不存在');
    const record = this.parseChannelProfile(body, claims.userId, profileId, existing.createdBy, existing.createdAt);
    const updated = await context.channelProfiles.update(profileId, record);
    if (!updated) throw new AuthError('NOT_FOUND', '托管通道档案不存在');
    await appendAudit(context, { operatorId: claims.userId, operatorRole: '管理员', permissionSnapshot: { permissions: ['CHANNEL_PROFILE_EDIT'] }, action: 'CHANNEL_PROFILE_UPDATE', targetType: 'channel_profile', targetId: profileId, afterVal: updated, createdAt: new Date().toISOString() });
    return updated;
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

  @Get('orgs/:orgId/grants')
  async listGrants(@Param('orgId') orgId: string, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const claims = this.requireAdminClaims(authorization);
    if (context.adminSecurity.getAdminLevel(claims.userId) !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以查看副管理员授权');
    return { items: await context.grants.list(orgId) };
  }

  @Get('orgs/:orgId/grants/:grantId')
  async getGrant(@Param('orgId') orgId: string, @Param('grantId') grantId: string, @Headers('authorization') authorization: string | undefined) {
    const context = this.contextService.get();
    const claims = this.requireAdminClaims(authorization);
    if (context.adminSecurity.getAdminLevel(claims.userId) !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以查看副管理员授权');
    const grant = await context.grants.getById(grantId, orgId);
    if (!grant) throw new AuthError('NOT_FOUND', '副管理员授权不存在');
    return grant;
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

  private requireSupervisor(userId: string) {
    if (this.contextService.get().adminSecurity.getAdminLevel(userId) !== '主管理员') throw new AuthError('FORBIDDEN', '只有主管理员可以维护托管通道档案');
  }

  private parseChannelProfile(body: any, userId: string, id: string = randomUUID(), createdBy: string | null = userId, createdAt = Math.floor(Date.now() / 1000)) {
    for (const field of SECRET_FIELDS) if (body?.[field] !== undefined && body[field] !== null && body[field] !== '') throw new AuthError('VALIDATION_ERROR', '密钥不得写入通道档案，请仅保存 secretRef 引用');
    const providerCode = String(body?.providerCode || '').trim();
    const environment = body?.environment;
    const status = body?.status || '待接入';
    const capabilities = body?.capabilities;
    if (!providerCode || providerCode.length > 64) throw new AuthError('VALIDATION_ERROR', 'providerCode 必须为 1-64 个字符');
    if (!CHANNEL_ENVIRONMENTS.includes(environment)) throw new AuthError('VALIDATION_ERROR', 'environment 无效');
    if (!CHANNEL_STATUSES.includes(status)) throw new AuthError('VALIDATION_ERROR', 'status 无效');
    if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities) || Object.values(capabilities).some((value) => typeof value !== 'boolean')) throw new AuthError('VALIDATION_ERROR', 'capabilities 必须是布尔能力映射');
    return { id, providerCode, accountRef: body?.accountRef ? String(body.accountRef) : null, environment, capabilities, webhookSecretRef: body?.webhookSecretRef ? String(body.webhookSecretRef) : null, status, effectiveAt: body?.effectiveAt == null ? null : Number(body.effectiveAt), expireAt: body?.expireAt == null ? null : Number(body.expireAt), createdBy, updatedBy: userId, createdAt };
  }
}
