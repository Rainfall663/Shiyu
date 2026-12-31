import { AuthError } from '@shiyu/auth';
import type { ApiContext } from './context.service.js';
import { dictionaryLabel } from './dictionaries.js';
import { assertTeacherListed, loadTeacherListingStatus, type TeacherListingAction } from './teacher-listing.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CREATE_ALLOWED_KEYS = new Set(['clientRequestId', 'quotedRate', 'message']);
const REVIEW_ALLOWED_KEYS = new Set(['clientRequestId', 'decision', 'reason']);

export type ApplicationErrorAction = 'apply' | 'withdraw' | 'exit' | 'review';

export function requireBodyObject(body: unknown): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) throw new AuthError('VALIDATION_ERROR', '请求体格式无效');
  return body as Record<string, unknown>;
}

export function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value.trim())) throw new AuthError('VALIDATION_ERROR', `${field} 格式无效`);
  return value.trim();
}

export function requireClientRequestId(payload: Record<string, unknown>, headerId?: string): string {
  let raw: unknown = payload.clientRequestId;
  // 仅当 body 未提供 clientRequestId 时才回退请求头；body 显式给出空串、空白串或 null 均视为非法请求。
  if (raw === undefined && headerId !== undefined) {
    raw = headerId;
  }
  if (raw === undefined || raw === null) throw new AuthError('VALIDATION_ERROR', 'clientRequestId 不能为空');
  if (typeof raw !== 'string') throw new AuthError('VALIDATION_ERROR', 'clientRequestId 必须为字符串');
  const value = raw.trim();
  if (!value) throw new AuthError('VALIDATION_ERROR', 'clientRequestId 不能为空');
  if (value.length > 160) throw new AuthError('VALIDATION_ERROR', 'clientRequestId 不能超过 160 字');
  return value;
}

export function assertOnlyClientRequestId(payload: Record<string, unknown>): void {
  const unknown = Object.keys(payload).filter((key) => key !== 'clientRequestId');
  if (unknown.length > 0) throw new AuthError('VALIDATION_ERROR', `不支持的请求字段：${unknown.join('、')}`);
}

export function parseApplicationInput(payload: Record<string, unknown>): { quotedRate: number | null; message: string | null } {
  const unknown = Object.keys(payload).filter((key) => !CREATE_ALLOWED_KEYS.has(key));
  if (unknown.length > 0) throw new AuthError('VALIDATION_ERROR', `不支持的投递字段：${unknown.join('、')}`);
  let quotedRate: number | null = null;
  const rawRate = payload.quotedRate;
  if (rawRate !== undefined && rawRate !== null) {
    if (typeof rawRate !== 'number' || !Number.isFinite(rawRate) || !Number.isInteger(rawRate) || rawRate < 2000 || rawRate > 50000) {
      throw new AuthError('VALIDATION_ERROR', '报价必须在 20 到 500 元/小时之间');
    }
    quotedRate = rawRate;
  }
  let message: string | null = null;
  const rawMessage = payload.message;
  if (rawMessage !== undefined && rawMessage !== null) {
    if (typeof rawMessage !== 'string') throw new AuthError('VALIDATION_ERROR', '自我推荐必须为文本');
    const trimmed = rawMessage.trim();
    if ([...trimmed].length > 50) throw new AuthError('VALIDATION_ERROR', '自我推荐不能超过 50 字');
    message = trimmed || null;
  }
  return { quotedRate, message };
}

export function parseReviewInput(payload: Record<string, unknown>): { decision: '通过' | '拒绝'; reason: string | null } {
  const unknown = Object.keys(payload).filter((key) => !REVIEW_ALLOWED_KEYS.has(key));
  if (unknown.length > 0) throw new AuthError('VALIDATION_ERROR', `不支持的审核字段：${unknown.join('、')}`);
  const decision = payload.decision;
  if (decision !== '通过' && decision !== '拒绝') throw new AuthError('VALIDATION_ERROR', 'decision 只能是通过或拒绝');
  let reason: string | null = null;
  if (payload.reason !== undefined && payload.reason !== null) {
    if (typeof payload.reason !== 'string') throw new AuthError('VALIDATION_ERROR', 'reason 必须为文本');
    const trimmed = payload.reason.trim();
    if ([...trimmed].length > 256) throw new AuthError('VALIDATION_ERROR', '拒绝理由不能超过 256 字');
    reason = trimmed || null;
  }
  if (decision === '拒绝' && !reason) throw new AuthError('VALIDATION_ERROR', '拒绝投递必须填写理由');
  return { decision, reason: decision === '拒绝' ? reason : null };
}

export async function requireListedTeacher(
  context: ApiContext,
  authorization: string | undefined,
  action: TeacherListingAction,
  forbiddenMessage: string
): Promise<{ userId: string }> {
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
  const claims = context.tokens.verify(token);
  if (claims.role !== '教员') throw new AuthError('FORBIDDEN', forbiddenMessage);
  const user = await context.auth.findUserById(claims.userId);
  if (!user) throw new AuthError('UNAUTHORIZED', '账号不存在或已失效');
  if (user.role !== '教员') throw new AuthError('FORBIDDEN', '账号状态异常，暂不能投递需求');
  const listing = await loadTeacherListingStatus(context, claims.userId, user);
  assertTeacherListed(listing, action);
  return claims;
}

export async function buildApplicationView(context: ApiContext, application: any) {
  const requirement = await context.requirementRepository.getRequirement(application.requirementId).catch(() => null);
  const subjectCode = requirement?.subjectCode ?? null;
  const regionCode = requirement?.regionCode ?? null;
  return {
    id: application.id,
    requirementId: application.requirementId,
    teacherId: application.teacherId,
    status: application.status,
    quotedRate: application.quotedRate ?? null,
    message: application.message ?? null,
    rejectReason: application.rejectReason ?? null,
    createdAt: application.createdAt,
    updatedAt: application.updatedAt,
    reviewedAt: application.reviewedAt ?? null,
    requirement: {
      id: application.requirementId,
      status: requirement?.status ?? '未知',
      subjectCode,
      subjectName: subjectCode ? dictionaryLabel('subjectCode', subjectCode) ?? subjectCode : null,
      grade: requirement?.grade ?? null,
      regionCode,
      regionName: regionCode ? dictionaryLabel('regionCode', regionCode) ?? regionCode : null,
      serviceMode: requirement?.serviceMode ?? null,
      listType: requirement?.listType ?? null,
      hourlyRate: requirement?.hourlyRate ?? null,
      sessionHours: requirement?.sessionHours ?? null,
      weeklyFreq: requirement?.weeklyFreq ?? null,
      totalSessions: requirement?.totalSessions ?? null,
    },
  };
}

export function mapApplicationError(error: unknown, action: ApplicationErrorAction): unknown {
  if (error instanceof AuthError) return error;
  const token = error instanceof Error ? error.message : '';
  const stateMessage = action === 'withdraw'
    ? '只有待审状态的投递可以撤回'
    : action === 'exit'
      ? '只有已通过（候选中）的投递可以退出候选'
      : action === 'review'
        ? '只有待审状态的投递可以审核'
        : '投递状态不允许当前操作';
  switch (token) {
    case 'REQUIREMENT_NOT_FOUND': return new AuthError('NOT_FOUND', '需求不存在');
    case 'REQUIREMENT_NOT_PUBLISHED': return new AuthError('APPLICATION_STATE_CONFLICT', '需求不是已发布状态，不能投递');
    case 'REGION_SUBJECT_DISABLED': return new AuthError('CONFLICT', '该区域与科目组合已暂停运营');
    case 'ACTIVE_APPLICATION_EXISTS': return new AuthError('QUOTA_EXCEEDED', '你已投递该需求且投递仍在活跃状态，请勿重复投递');
    case 'APPLICATION_PREVIOUSLY_REJECTED': return new AuthError('APPLICATION_STATE_CONFLICT', '该需求的投递曾被拒绝，不能重复投递');
    case 'DAILY_APPLICATION_LIMIT': return new AuthError('QUOTA_EXCEEDED', '当日投递次数已达上限（10 次）');
    case 'REQUIREMENT_CANDIDATE_LIMIT': return new AuthError('QUOTA_EXCEEDED', '候选已满，该需求活跃候选已达 20 人');
    case 'APPLICATION_NOT_FOUND': return new AuthError('NOT_FOUND', '投递不存在');
    case 'APPLICATION_STATE_CONFLICT': return new AuthError('APPLICATION_STATE_CONFLICT', stateMessage);
    case 'REJECT_REASON_REQUIRED': return new AuthError('VALIDATION_ERROR', '拒绝投递必须填写理由');
    case 'INVALID_REVIEW_DECISION': return new AuthError('VALIDATION_ERROR', 'decision 只能是通过或拒绝');
    case 'TEACHER_NOT_FOUND': return new AuthError('UNAUTHORIZED', '账号不存在或已失效');
    default: return error;
  }
}
