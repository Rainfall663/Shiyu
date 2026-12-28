import { createHash } from 'node:crypto';

export type CanonicalValue =
  | null
  | boolean
  | number
  | string
  | CanonicalValue[]
  | { [key: string]: CanonicalValue };

export interface AuditRecordInput {
  operatorId?: string | null;
  operatorRole?: string | null;
  permissionSnapshot: CanonicalValue;
  action: string;
  targetType: string;
  targetId?: string | null;
  batchId?: string | null;
  requestId?: string | null;
  ip?: string | null;
  deviceFingerprint?: string | null;
  beforeVal?: CanonicalValue | null;
  afterVal?: CanonicalValue | null;
  reason?: string | null;
  createdAt: string;
}

export function canonicalJson(value: CanonicalValue): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Audit value contains a non-finite number');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }

  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

export function calculateRecordHash(record: AuditRecordInput, prevHash: string | null): string {
  const recordWithoutHashes = {
    operatorId: record.operatorId ?? null,
    operatorRole: record.operatorRole ?? null,
    permissionSnapshot: record.permissionSnapshot,
    action: record.action,
    targetType: record.targetType,
    targetId: record.targetId ?? null,
    batchId: record.batchId ?? null,
    requestId: record.requestId ?? null,
    ip: record.ip ?? null,
    deviceFingerprint: record.deviceFingerprint ?? null,
    beforeVal: record.beforeVal ?? null,
    afterVal: record.afterVal ?? null,
    reason: record.reason ?? null,
    createdAt: record.createdAt,
    prevHash: null,
    recordHash: null
  } satisfies CanonicalValue;
  const payload = `${canonicalJson(recordWithoutHashes)}${prevHash ?? ''}`;
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function verifyRecordHash(
  record: AuditRecordInput,
  prevHash: string | null,
  recordHash: string
): boolean {
  return calculateRecordHash(record, prevHash) === recordHash;
}
