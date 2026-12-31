import { AuthError } from '@shiyu/auth';

export interface TeacherListingProfile {
  subjects?: unknown;
  gradeRange?: unknown;
  serviceModes?: unknown;
  availability?: unknown;
  regionCode?: unknown;
  education?: unknown;
  experience?: unknown;
}

/**
 * T5 上架判定的资料完整部分。必填项：科目、年级范围、服务方式、可授课时段、
 * 常驻区域、教育背景、教学经验。是否上架由账号状态、认证状态和本部分共同决定。
 */
export const TEACHER_LISTING_REQUIRED_FIELDS = [
  { field: 'subjects', label: '科目', kind: 'list' },
  { field: 'gradeRange', label: '年级范围', kind: 'list' },
  { field: 'serviceModes', label: '服务方式', kind: 'list' },
  { field: 'availability', label: '可授课时段', kind: 'list' },
  { field: 'regionCode', label: '常驻区域', kind: 'text' },
  { field: 'education', label: '教育背景', kind: 'text' },
  { field: 'experience', label: '教学经验', kind: 'text' }
] as const;

export type TeacherListingReasonCode =
  | 'ACCOUNT_STATUS_ABNORMAL'
  | 'CERTIFICATION_NOT_APPROVED'
  | 'PROFILE_INCOMPLETE';

export interface TeacherListingReason {
  code: TeacherListingReasonCode;
  message: string;
  missingFields?: string[];
}

export interface TeacherListingStatus {
  listed: boolean;
  reasons: TeacherListingReason[];
  accountStatus: string;
  certificationStatus: string;
  missingProfileFields: string[];
  missingProfileFieldLabels: string[];
}

export interface TeacherListingSource {
  auth: { findUserById(userId: string): Promise<{ status?: string } | null | undefined> };
  teacherCertificationRepository: { get(userId: string): Promise<{ status?: string } | null | undefined> };
  teacherProfileRepository: { get(userId: string): Promise<TeacherListingProfile | null | undefined> };
}

export type TeacherListingAction = 'browse-hall' | 'apply' | 'recommendation' | 'manage-application';

function nonEmptyText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function nonEmptyList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

export function missingTeacherProfileFields(profile: TeacherListingProfile | null | undefined): {
  fields: string[];
  labels: string[];
} {
  const fields: string[] = [];
  const labels: string[] = [];
  for (const item of TEACHER_LISTING_REQUIRED_FIELDS) {
    const value = profile?.[item.field];
    const present = item.kind === 'list' ? nonEmptyList(value) : nonEmptyText(value);
    if (!present) {
      fields.push(item.field);
      labels.push(item.label);
    }
  }
  return { fields, labels };
}

export function isTeacherListed(profile: TeacherListingProfile | null | undefined): boolean {
  return missingTeacherProfileFields(profile).fields.length === 0;
}

export function evaluateTeacherListing(input: {
  accountStatus?: string | null;
  certificationStatus?: string | null;
  profile?: TeacherListingProfile | null;
}): TeacherListingStatus {
  const accountStatus = input.accountStatus || '未知';
  const certificationStatus = input.certificationStatus || '未提交';
  const missing = missingTeacherProfileFields(input.profile);
  const reasons: TeacherListingReason[] = [];
  if (accountStatus !== '正常') {
    reasons.push({ code: 'ACCOUNT_STATUS_ABNORMAL', message: '账号状态异常，暂未上架' });
  }
  if (certificationStatus !== '通过') {
    reasons.push({ code: 'CERTIFICATION_NOT_APPROVED', message: '教员认证尚未通过，暂未上架' });
  }
  if (missing.fields.length > 0) {
    reasons.push({
      code: 'PROFILE_INCOMPLETE',
      message: `教员资料未完善（缺少：${missing.labels.join('、')}），暂未上架`,
      missingFields: missing.fields
    });
  }
  return {
    listed: reasons.length === 0,
    reasons,
    accountStatus,
    certificationStatus,
    missingProfileFields: missing.fields,
    missingProfileFieldLabels: missing.labels
  };
}

/**
 * 实时汇总账号、认证与简历资料，不依赖 teacher_profile.is_listed 等缓存字段，
 * 保证内存仓储与 SQL Server 仓储在不同写入路径下得到一致的上架结论。
 */
export async function loadTeacherListingStatus(
  source: TeacherListingSource,
  userId: string,
  preloadedUser?: { status?: string } | null
): Promise<TeacherListingStatus> {
  const user = preloadedUser === undefined ? await source.auth.findUserById(userId) : preloadedUser;
  const certification = await source.teacherCertificationRepository.get(userId);
  const profile = await source.teacherProfileRepository.get(userId);
  return evaluateTeacherListing({
    accountStatus: user?.status,
    certificationStatus: certification?.status,
    profile
  });
}

const ACTION_SUFFIX: Record<TeacherListingAction, string> = {
  'browse-hall': '，不能浏览需求大厅',
  apply: '，不能投递需求',
  recommendation: '，暂不进入推荐池',
  'manage-application': '，不能管理投递'
};

/**
 * 需求大厅浏览、需求投递和推荐池入池共用的上架断言。未上架时抛出明确原因，
 * 不允许调用方绕过上架校验直接进入后续流程。
 */
export function assertTeacherListed(status: TeacherListingStatus, action: TeacherListingAction): void {
  if (status.listed) return;
  const reason = status.reasons[0];
  const code = reason.code === 'ACCOUNT_STATUS_ABNORMAL' ? 'ACCOUNT_BANNED' : 'TEACHER_NOT_LISTED';
  throw new AuthError(code, `${reason.message}${ACTION_SUFFIX[action]}`);
}
