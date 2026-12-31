import { Body, Controller, Get, Headers, Param, Patch, Post } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { ApiContextService } from './context.service.js';
import { dictionaryVersions, isActiveDictionaryCode, isRetiredDictionaryCode } from './dictionaries.js';
import { normalizeTimeSlots } from './matching.pipeline.js';

@Controller('requirements')
export class RequirementsController {
  constructor(private readonly contextService: ApiContextService) {}
  private get context() { return this.contextService.get(); }

  @Get('drafts')
  async listDrafts(@Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    return this.context.requirementRepository.listDrafts(claims.userId);
  }

  @Get()
  async listRequirements(@Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    return this.context.requirementRepository.listByParent(claims.userId);
  }

  @Post('drafts')
  async createDraft(@Body() body: { childProfileId?: string; guardianConsentId?: string; learnerAgeScope?: string }, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    const childProfileId = String(body.childProfileId || '');
    const guardianConsentId = String(body.guardianConsentId || '');
    const learnerAgeScope = String(body.learnerAgeScope || '未成年人');
    if (!childProfileId || !guardianConsentId) throw new AuthError('VALIDATION_ERROR', '孩子档案和监护授权不能为空');
    if (!['成年人', '未成年人', '未确认'].includes(learnerAgeScope)) throw new AuthError('VALIDATION_ERROR', '学生年龄范围无效');
    return this.context.requirementRepository.createDraft(claims.userId, childProfileId, guardianConsentId, learnerAgeScope);
  }

  @Post('drafts/:draftId/ai-parse')
  async parseWithMockLlm(@Param('draftId') draftId: string, @Body() body: { text?: string }, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    const text = String(body?.text || '').trim();
    if (!text) throw new AuthError('VALIDATION_ERROR', '需求描述不能为空');
    if (text.length > 200) throw new AuthError('VALIDATION_ERROR', '需求描述不能超过 200 字');
    await this.ensureDraft(draftId, claims.userId);
    const llmResult = await this.context.llm.run({ task: 'parse_requirement', input: text, requestId: `req_${Date.now()}` });
    const fields = this.parseMockFields(text);
    this.validateFields(fields);
    return { draftId, mode: llmResult.mode, status: llmResult.status, dictionaryVersions, fields };
  }

  @Patch('drafts/:draftId')
  async updateDraft(@Param('draftId') draftId: string, @Body() body: Record<string, unknown>, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    const fields = this.pickFields(body);
    if (fields.timeReq !== undefined) fields.timeReq = normalizeTimeSlots(fields.timeReq);
    this.validateFields(fields);
    try {
      return await this.context.requirementRepository.updateDraft(claims.userId, draftId, fields);
    } catch (error) {
      if (error instanceof AuthError) throw error;
      if (error instanceof Error && error.message === 'NO_DRAFT_FIELDS') throw new AuthError('VALIDATION_ERROR', '至少填写一个需求字段');
      if (error instanceof Error && error.message === 'DRAFT_NOT_FOUND') throw new AuthError('NOT_FOUND', '需求草稿不存在或已不可编辑');
      throw error;
    }
  }

  @Post('drafts/:draftId/publish')
  async publishDraft(@Param('draftId') draftId: string, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    const draft = await this.context.requirementRepository.getRequirement(draftId);
    if (!draft || draft.parentId !== claims.userId || draft.status !== '草稿') throw new AuthError('NOT_FOUND', '需求草稿不存在或已不可发布');
    const required = ['subjectCode', 'grade', 'regionCode', 'serviceMode', 'listType', 'sessionHours', 'weeklyFreq', 'totalSessions'];
    const missing = required.filter((key) => draft[key] === undefined || draft[key] === null || draft[key] === '');
    if (missing.length > 0) throw new AuthError('VALIDATION_ERROR', `发布前仍需补齐字段：${missing.join('、')}`);
    try {
      await this.context.operationRules.assertEnabled(String(draft.regionCode), String(draft.subjectCode));
      return await this.context.requirementRepository.publishDraft(claims.userId, draftId);
    } catch (error) {
      if (error instanceof Error && error.message === 'REGION_SUBJECT_DISABLED') throw new AuthError('CONFLICT', '该区域与科目组合已暂停运营');
      if (error instanceof Error && error.message === 'DRAFT_NOT_FOUND') throw new AuthError('NOT_FOUND', '需求草稿不存在或已不可发布');
      throw error;
    }
  }

  @Post(':requirementId/close')
  async closeRequirement(@Param('requirementId') requirementId: string, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    try {
      return await this.context.requirementRepository.closeRequirement(claims.userId, requirementId);
    } catch (error) {
      if (error instanceof Error && error.message === 'REQUIREMENT_NOT_CLOSABLE') throw new AuthError('CONFLICT', '当前需求阶段不可关闭，已匹配或已开课需求需走后续流程');
      if (error instanceof Error && error.message === 'REQUIREMENT_NOT_FOUND') throw new AuthError('NOT_FOUND', '需求不存在');
      throw error;
    }
  }

  @Get(':requirementId/deposit')
  async getDeposit(@Param('requirementId') requirementId: string, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    const requirement = await this.context.requirementRepository.getRequirement(requirementId);
    if (!requirement || requirement.parentId !== claims.userId) throw new AuthError('NOT_FOUND', '需求不存在');
    const account = await this.context.depositAccounts.getByRequirement(claims.userId, requirementId);
    if (!account) return { requirementId, requiredAmountFen: requirement.hourlyRate == null ? null : String(Number(requirement.hourlyRate)), account: null };
    return { requirementId, requiredAmountFen: String(Number(requirement.hourlyRate ?? 0)), account: { ...account, quotaBaseFen: account.quotaBaseFen.toString(), frozenAmountFen: account.frozenAmountFen.toString() } };
  }

  @Post(':requirementId/deposit/ensure')
  async ensureDeposit(@Param('requirementId') requirementId: string, @Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireParent(authorization);
    const requirement = await this.context.requirementRepository.getRequirement(requirementId);
    if (!requirement || requirement.parentId !== claims.userId) throw new AuthError('NOT_FOUND', '需求不存在');
    if (requirement.hourlyRate == null) throw new AuthError('CONFLICT', '报价单锁价前不能冻结需求押金');
    const confirmedAmountFen = BigInt(String(body?.confirmedAmountFen ?? '0'));
    const requiredAmountFen = BigInt(Number(requirement.hourlyRate));
    try {
      const result = await this.context.depositAccounts.ensure(claims.userId, requirementId, requiredAmountFen, confirmedAmountFen);
      return { ...result, deltaFen: result.deltaFen.toString(), account: { ...result.account, quotaBaseFen: result.account.quotaBaseFen.toString(), frozenAmountFen: result.account.frozenAmountFen.toString() } };
    } catch (error) {
      if (error instanceof SyntaxError || (error instanceof Error && error.message === 'DEPOSIT_AMOUNT_INVALID')) throw new AuthError('VALIDATION_ERROR', '押金金额必须是非负整数分值');
      throw error;
    }
  }

  private requireParent(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = this.context.tokens.verify(token);
    if (claims.role !== '家长') throw new AuthError('FORBIDDEN', '只有家长可以管理需求草稿');
    return claims;
  }

  private pickFields(body: Record<string, unknown>) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AuthError('VALIDATION_ERROR', '需求字段格式无效');
    const allowed = ['detail', 'subjectCode', 'grade', 'regionCode', 'serviceMode', 'listType', 'hourlyRate', 'sessionHours', 'weeklyFreq', 'freqMin', 'freqMax', 'totalSessions', 'timeReq'];
    const unknown = Object.keys(body).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) throw new AuthError('VALIDATION_ERROR', `不支持的需求字段：${unknown.join('、')}`);
    return Object.fromEntries(Object.entries(body).filter(([key, value]) => allowed.includes(key) && value !== undefined));
  }

  private validateFields(fields: Record<string, unknown>) {
    for (const key of ['detail', 'subjectCode', 'grade', 'regionCode']) {
      const value = fields[key];
      if (value !== undefined && value !== null && (typeof value !== 'string' || !value.trim() || value.length > 200)) {
        throw new AuthError('VALIDATION_ERROR', `${key} 字段格式无效`);
      }
    }
    for (const key of ['subjectCode', 'regionCode'] as const) {
      const value = fields[key];
      if (value === undefined || value === null) continue;
      const dictionary = key === 'subjectCode' ? 'subjectCode' : 'regionCode';
      if (isRetiredDictionaryCode(dictionary, String(value))) throw new AuthError('VALIDATION_ERROR', `${key} 编码已停用，不能继续使用`);
      if (!isActiveDictionaryCode(dictionary, String(value))) throw new AuthError('VALIDATION_ERROR', `${key} 编码不在当前字典中`);
    }
    if (fields.serviceMode !== undefined && fields.serviceMode !== null && !['上门', '网络'].includes(String(fields.serviceMode))) throw new AuthError('VALIDATION_ERROR', '服务方式无效');
    if (fields.listType !== undefined && fields.listType !== null && !['频课', '次课'].includes(String(fields.listType))) throw new AuthError('VALIDATION_ERROR', '需求类型无效');
    if (fields.hourlyRate !== undefined && fields.hourlyRate !== null && (!this.isNumber(fields.hourlyRate) || !Number.isInteger(Number(fields.hourlyRate)) || Number(fields.hourlyRate) < 2000 || Number(fields.hourlyRate) > 50000)) throw new AuthError('VALIDATION_ERROR', '预算必须在 20 到 500 元/小时之间');
    if (fields.sessionHours !== undefined && fields.sessionHours !== null && (!this.isNumber(fields.sessionHours) || ![1, 1.5, 2, 2.5, 3].includes(Number(fields.sessionHours)))) throw new AuthError('VALIDATION_ERROR', '课时只能是 1 到 3 小时的规定档位');
    if (fields.weeklyFreq !== undefined && fields.weeklyFreq !== null && (!this.isNumber(fields.weeklyFreq) || !Number.isInteger(Number(fields.weeklyFreq)) || Number(fields.weeklyFreq) < 1 || Number(fields.weeklyFreq) > 7)) throw new AuthError('VALIDATION_ERROR', '每周频次无效');
    for (const key of ['freqMin', 'freqMax'] as const) {
      const value = fields[key];
      if (value !== undefined && value !== null && (!this.isNumber(value) || !Number.isInteger(Number(value)) || Number(value) < 1 || Number(value) > 7)) {
        throw new AuthError('VALIDATION_ERROR', '频次范围无效');
      }
    }
    if (fields.totalSessions !== undefined && fields.totalSessions !== null && (!this.isNumber(fields.totalSessions) || !Number.isInteger(Number(fields.totalSessions)) || Number(fields.totalSessions) < 1)) throw new AuthError('VALIDATION_ERROR', '总课次数无效');
    if (fields.timeReq !== undefined && fields.timeReq !== null && (!Array.isArray(fields.timeReq) || fields.timeReq.length === 0)) throw new AuthError('VALIDATION_ERROR', '可约时间至少包含一个有效时段');
  }

  private parseMockFields(text: string) {
    const rate = text.match(/(\d{2,5})\s*元/);
    const hours = text.match(/(\d+(?:\.\d+)?)\s*小时/);
    const weekly = text.match(/每周\s*(\d+)\s*次/);
    const total = text.match(/(?:共|总计)\s*(\d+)\s*(?:次|节)/);
    return {
      detail: text.slice(0, 200),
      subjectCode: text.includes('数学') ? 'subject_math' : text.includes('英语') ? 'subject_english' : text.includes('语文') ? 'subject_chinese' : text.includes('物理') ? 'subject_physics' : text.includes('化学') ? 'subject_chemistry' : text.includes('编程') ? 'subject_programming' : null,
      grade: text.includes('初中') ? '初中' : text.includes('小学') ? '小学' : text.includes('高中') ? '高中' : null,
      regionCode: text.includes('南开') ? 'region_tianjin_nankai' : text.includes('天津') ? 'region_tianjin' : null,
      serviceMode: text.includes('网络') ? '网络' : text.includes('上门') ? '上门' : null,
      listType: text.includes('次课') ? '次课' : text.includes('频课') || weekly ? '频课' : null,
      hourlyRate: rate ? Number(rate[1]) * 100 : null,
      sessionHours: hours ? Number(hours[1]) : null,
      weeklyFreq: weekly ? Number(weekly[1]) : null,
      totalSessions: total ? Number(total[1]) : null
    };
  }

  private isNumber(value: unknown) {
    return value !== '' && value !== null && typeof value !== 'boolean' && Number.isFinite(Number(value));
  }

  private async ensureDraft(draftId: string, parentId: string) {
    const drafts = await this.context.requirementRepository.listDrafts(parentId);
    if (!drafts.some((draft: { id: string }) => draft.id === draftId)) throw new AuthError('NOT_FOUND', '需求草稿不存在或已不可编辑');
  }
}
