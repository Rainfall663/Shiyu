import { AuthError } from '@shiyu/auth';

export const TEACHER_VIDEO_MAX_DURATION_SECONDS = 180;
export const TEACHER_VIDEO_MAX_SIZE_BYTES = 100 * 1024 * 1024;
export const TEACHER_VIDEO_FORMAT = 'mp4';

const PRIVATE_OBJECT_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export interface TeacherVideoMetadata {
  videoKey: string;
  durationSeconds: number;
  sizeBytes: number;
  format: typeof TEACHER_VIDEO_FORMAT;
}

function invalid(message: string): never {
  throw new AuthError('VALIDATION_ERROR', message);
}

export function validateTeacherVideoMetadata(body: unknown): TeacherVideoMetadata {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) invalid('请求体必须是 JSON 对象');
  const input = body as Record<string, unknown>;

  if (typeof input.videoKey !== 'string' || input.videoKey.trim() === '') invalid('videoKey 不能为空');
  const videoKey = input.videoKey.trim();
  if (videoKey.length > 512) invalid('videoKey 不能超过 512 个字符');
  if (
    !PRIVATE_OBJECT_KEY_PATTERN.test(videoKey) ||
    videoKey.includes('..') ||
    videoKey.includes('//')
  ) {
    invalid('videoKey 必须是私有存储对象键，不能是 URL、含空白或含路径穿越');
  }

  if (typeof input.durationSeconds !== 'number' || !Number.isFinite(input.durationSeconds)) invalid('durationSeconds 必须是有限数字');
  if (input.durationSeconds <= 0) invalid('视频时长必须大于 0 秒');
  if (input.durationSeconds > TEACHER_VIDEO_MAX_DURATION_SECONDS) invalid(`视频时长不能超过 ${TEACHER_VIDEO_MAX_DURATION_SECONDS} 秒`);

  if (typeof input.sizeBytes !== 'number' || !Number.isInteger(input.sizeBytes)) invalid('sizeBytes 必须是整数');
  if (input.sizeBytes <= 0) invalid('视频大小必须大于 0 字节');
  if (input.sizeBytes > TEACHER_VIDEO_MAX_SIZE_BYTES) invalid('视频大小不能超过 100MB');

  if (typeof input.format !== 'string' || input.format.trim() !== TEACHER_VIDEO_FORMAT) invalid('视频格式仅支持 mp4');
  if (['videoStatus', 'videoAsrSkipped', 'asrStatus', 'asrText'].some((key) => Object.prototype.hasOwnProperty.call(input, key))) {
    invalid('视频审核状态由服务端生成，不能由客户端提交');
  }

  return {
    videoKey,
    durationSeconds: input.durationSeconds,
    sizeBytes: input.sizeBytes,
    format: TEACHER_VIDEO_FORMAT
  };
}
