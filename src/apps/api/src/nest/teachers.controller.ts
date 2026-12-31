import { Body, Controller, Get, Headers, Patch, Post } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuthError } from '@shiyu/auth';
import { ApiContextService } from './context.service.js';
import { isActiveDictionaryCode } from './dictionaries.js';
import { validateTeacherVideoMetadata } from './teacher-video.js';
import { loadTeacherListingStatus } from './teacher-listing.js';
import { calculateInformationFee } from '@shiyu/providers';

@Controller('teacher')
export class TeachersController {
  constructor(private readonly contextService: ApiContextService) {}

  @Get('listing-status')
  async getListingStatus(@Headers('authorization') authorization: string | undefined) {
    const claims = this.requireTeacher(authorization);
    const context = this.contextService.get();
    const user = await context.auth.findUserById(claims.userId);
    if (!user) throw new AuthError('UNAUTHORIZED', '账号不存在或已失效');
    return loadTeacherListingStatus(context, claims.userId, user);
  }

  @Get('certification')
  async getCertification(@Headers('authorization') authorization: string | undefined) {
    const claims = this.requireTeacher(authorization);
    return (await this.contextService.get().teacherCertificationRepository.get(claims.userId)) ?? { status: '未提交' };
  }

  @Post('certification')
  async submitCertification(@Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireTeacher(authorization);
    const realName = String(body?.realName || '').trim();
    const school = String(body?.school || '').trim();
    const major = String(body?.major || '').trim();
    const degree = String(body?.degree || '').trim();
    const idCardHash = String(body?.idCardHash || '').trim().toLowerCase();
    if (!realName || !school || !major || !degree) throw new AuthError('VALIDATION_ERROR', '姓名、学校、专业和学历不能为空');
    if (!/^[0-9a-f]{64}$/.test(idCardHash)) throw new AuthError('VALIDATION_ERROR', 'idCardHash 必须是 64 位十六进制哈希');
    if (body?.idCard && typeof body.idCard === 'string') throw new AuthError('VALIDATION_ERROR', '不能提交原始身份证内容');
    try {
      return await this.contextService.get().teacherCertificationRepository.submit(claims.userId, { realName, school, major, degree, idCardHash, ...(body?.idCardKey ? { idCardKey: String(body.idCardKey) } : {}), ...(body?.studentCardKey ? { studentCardKey: String(body.studentCardKey) } : {}) });
    } catch (error) {
      if (error instanceof Error && error.message === 'CERTIFICATION_PENDING') throw new AuthError('CONFLICT', '已有认证申请正在审核');
      throw error;
    }
  }

  @Post('profile/ai-parse')
  async parseProfile(@Body() body: { text?: string }, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireTeacher(authorization);
    const text = String(body?.text || '').trim();
    if (!text || text.length > 500) throw new AuthError('VALIDATION_ERROR', '简历描述不能为空且不能超过 500 字');
    if (/(1[3-9]\d{9}|微信|V信|vx|QQ|qq号|邮箱|@)/i.test(text)) throw new AuthError('VALIDATION_ERROR', '简历中不能包含联系方式');
    await this.contextService.get().llm.run({ task: 'parse_profile', input: text, requestId: `profile_${Date.now()}` });
    const subjects = text.includes('数学') ? ['subject_math'] : text.includes('英语') ? ['subject_english'] : text.includes('语文') ? ['subject_chinese'] : null;
    const gradeRange = text.includes('高中') ? ['高中'] : text.includes('初中') ? ['初中'] : text.includes('小学') ? ['小学'] : null;
    const serviceModes = text.includes('上门') ? ['上门'] : text.includes('网络') ? ['网络'] : null;
    const expected = text.match(/(\d{2,5})\s*元/);
    return { mode: 'mock', status: 'SUCCEEDED', fields: { subjects, gradeRange, serviceModes, education: text.includes('硕士') ? '硕士' : text.includes('本科') ? '本科' : null, schoolTags: text.includes('师范') ? ['师范类'] : null, experience: text.match(/(\d+)年经验/)?.[0] ?? null, availability: null, regionCode: text.includes('南开') ? 'region_tianjin_nankai' : text.includes('天津') ? 'region_tianjin' : null, expectedPrice: expected ? Number(expected[1]) * 100 : null, bio: text.slice(0, 300) } };
  }

  @Get('profile')
  async getProfile(@Headers('authorization') authorization: string | undefined) {
    const claims = this.requireTeacher(authorization);
    return (await this.contextService.get().teacherProfileRepository.get(claims.userId)) ?? { status: '未填写' };
  }

  @Post('information-fee/quote')
  async quoteInformationFee(@Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireTeacher(authorization);
    try {
      const user = await this.contextService.get().auth.findUserById(claims.userId);
      if (!user) throw new AuthError('UNAUTHORIZED', '账号不存在或已失效');
      const quote = calculateInformationFee({ demandType: body?.demandType, hourlyRateYuan: Number(body?.hourlyRateYuan), durationHours: Number(body?.durationHours) as 1 | 1.5 | 2 | 2.5 | 3, lessonCount: body?.lessonCount == null ? undefined : Number(body.lessonCount), weeklyFrequency: body?.weeklyFrequency == null ? undefined : Number(body.weeklyFrequency), teacherCreatedAt: user.createdAt, now: body?.now == null ? undefined : Number(body.now), redeemedFirstOrderCount: body?.redeemedFirstOrderCount == null ? 0 : Number(body.redeemedFirstOrderCount), contributionPoints: body?.contributionPoints == null ? 0 : Number(body.contributionPoints) });
      return { ...quote, faceAmountFen: quote.faceAmountFen.toString(), firstOrderAmountFen: quote.firstOrderAmountFen?.toString() ?? null, contributionAmountFen: quote.contributionAmountFen?.toString() ?? null, payableAmountFen: quote.payableAmountFen.toString() };
    } catch (error) {
      if (error instanceof Error && ['HOURLY_RATE_INVALID', 'DURATION_INVALID', 'LESSON_COUNT_INVALID', 'WEEKLY_FREQUENCY_INVALID'].includes(error.message)) throw new AuthError('VALIDATION_ERROR', error.message);
      throw error;
    }
  }

  @Post('profile/video')
  async uploadVideoMetadata(@Body() body: unknown, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireTeacher(authorization);
    const metadata = validateTeacherVideoMetadata(body);
    const { asr, teacherProfileRepository } = this.contextService.get();
    const requestId = `video_asr_${randomUUID()}`;
    let asrStatus: 'SUCCEEDED' | 'MANUAL_REVIEW' = 'MANUAL_REVIEW';
    let asrText: string | null = null;
    try {
      const result = await asr.transcribe({ mediaKey: metadata.videoKey, requestId });
      if (result.status === 'SUCCEEDED' && typeof result.text === 'string') {
        asrStatus = 'SUCCEEDED';
        asrText = result.text;
      }
    } catch {
      asrStatus = 'MANUAL_REVIEW';
      asrText = null;
    }
    const videoAsrSkipped = asrStatus !== 'SUCCEEDED';
    const videoStatus = videoAsrSkipped ? '人工复核' : '待审核';
    const saved = await teacherProfileRepository.save(claims.userId, { videoKey: metadata.videoKey, videoStatus, videoAsrSkipped });
    if (!saved) throw new Error('TEACHER_PROFILE_SAVE_FAILED');
    return { ...metadata, videoStatus, videoAsrSkipped, asrStatus, asrText };
  }

  @Patch('profile')
  async updateProfile(@Body() body: any, @Headers('authorization') authorization: string | undefined) {
    const claims = this.requireTeacher(authorization);
    const fields = { ...body };
    delete fields.userId;
    if (['videoKey', 'videoStatus', 'videoAsrSkipped'].some((key) => Object.prototype.hasOwnProperty.call(fields, key))) {
      throw new AuthError('VALIDATION_ERROR', '视频字段只能通过 POST /teacher/profile/video 提交');
    }
    if (fields.subjects !== undefined && (!Array.isArray(fields.subjects) || fields.subjects.some((code: unknown) => !isActiveDictionaryCode('subjectCode', String(code))))) throw new AuthError('VALIDATION_ERROR', 'subjects 包含无效科目编码');
    if (fields.regionCode !== undefined && fields.regionCode !== null && !isActiveDictionaryCode('regionCode', String(fields.regionCode))) throw new AuthError('VALIDATION_ERROR', 'regionCode 编码无效');
    if (fields.expectedPrice !== undefined && fields.expectedPrice !== null && (!Number.isInteger(Number(fields.expectedPrice)) || Number(fields.expectedPrice) < 2000 || Number(fields.expectedPrice) > 50000)) throw new AuthError('VALIDATION_ERROR', '期望价格必须在 20 到 500 元/小时之间');
    return this.contextService.get().teacherProfileRepository.save(claims.userId, fields);
  }

  private requireTeacher(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    const claims = this.contextService.get().tokens.verify(token);
    if (claims.role !== '教员') throw new AuthError('FORBIDDEN', '只有教员可以执行此操作');
    return claims;
  }
}
