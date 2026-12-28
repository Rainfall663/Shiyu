import { Controller, Get, Headers, Query } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { ApiContextService } from './context.service.js';
import { dictionaryLabel, isActiveDictionaryCode } from './dictionaries.js';
import { assertTeacherListed, loadTeacherListingStatus } from './teacher-listing.js';

@Controller('teacher/requirements')
export class RequirementHallController {
  constructor(private readonly contextService: ApiContextService) {}
  private get context() { return this.contextService.get(); }

  @Get('hall')
  async listHall(@Query() query: Record<string, unknown>, @Headers('authorization') authorization: string | undefined) {
    await this.requireListedTeacher(authorization);
    const filters = this.parseFilters(query);
    const rows: any[] = await this.context.requirementRepository.listHall(filters);
    const rules: Array<{ regionCode: string; subjectCode: string; enabled: boolean }> = await this.context.operationRules.list();
    const disabled = new Set(rules.filter((rule) => !rule.enabled).map((rule) => `${rule.regionCode}:${rule.subjectCode}`));
    const items = rows
      .filter((row) => !disabled.has(`${row.regionCode}:${row.subjectCode}`))
      .map((row) => ({
        id: row.id,
        status: row.status,
        subjectCode: row.subjectCode,
        subjectName: dictionaryLabel('subjectCode', row.subjectCode) ?? row.subjectCode,
        grade: row.grade,
        regionCode: row.regionCode,
        regionName: dictionaryLabel('regionCode', row.regionCode) ?? row.regionCode,
        serviceMode: row.serviceMode,
        listType: row.listType,
        hourlyRate: row.hourlyRate,
        sessionHours: row.sessionHours,
        weeklyFreq: row.weeklyFreq,
        totalSessions: row.totalSessions,
        updatedAt: row.updatedAt
      }));
    return { items, total: items.length };
  }

  private async requireListedTeacher(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = this.context.tokens.verify(token);
    if (claims.role !== '教员') throw new AuthError('FORBIDDEN', '只有教员可以浏览需求大厅');
    const user = await this.context.auth.findUserById(claims.userId);
    if (!user) throw new AuthError('UNAUTHORIZED', '账号不存在或已失效');
    if (user.role !== '教员') throw new AuthError('FORBIDDEN', '账号状态异常，暂不能浏览需求大厅');
    const listing = await loadTeacherListingStatus(this.context, claims.userId, user);
    assertTeacherListed(listing, 'browse-hall');
    return claims;
  }

  private parseFilters(query: Record<string, unknown>) {
    const read = (key: string) => {
      const raw = query?.[key];
      if (raw === undefined) return undefined;
      if (typeof raw !== 'string') throw new AuthError('VALIDATION_ERROR', `${key} 参数格式无效`);
      const value = raw.trim();
      if (!value) return undefined;
      if (value.length > 200) throw new AuthError('VALIDATION_ERROR', `${key} 参数过长`);
      return value;
    };
    const status = read('status');
    if (status !== undefined && status !== '已发布') throw new AuthError('VALIDATION_ERROR', 'status 仅支持 已发布');
    const subjectCode = read('subjectCode');
    if (subjectCode !== undefined && !isActiveDictionaryCode('subjectCode', subjectCode)) throw new AuthError('VALIDATION_ERROR', 'subjectCode 编码不在当前字典中');
    const regionCode = read('regionCode');
    if (regionCode !== undefined && !isActiveDictionaryCode('regionCode', regionCode)) throw new AuthError('VALIDATION_ERROR', 'regionCode 编码不在当前字典中');
    const serviceMode = read('serviceMode');
    if (serviceMode !== undefined && !['上门', '网络'].includes(serviceMode)) throw new AuthError('VALIDATION_ERROR', 'serviceMode 无效');
    const listType = read('listType');
    if (listType !== undefined && !['频课', '次课'].includes(listType)) throw new AuthError('VALIDATION_ERROR', 'listType 无效');
    const grade = read('grade');
    return { subjectCode, regionCode, grade, serviceMode, listType };
  }
}
