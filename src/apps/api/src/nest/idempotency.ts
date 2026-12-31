import { AuthError } from '@shiyu/auth';

interface IdempotencyRecord {
  fingerprint: string;
  result: unknown;
  expiresAt: number;
}

interface InflightRecord {
  fingerprint: string;
  promise: Promise<unknown>;
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`);
  return `{${entries.join(',')}}`;
}

/**
 * S04-02 幂等存储：账号 + 操作 + clientRequestId 为键，成功结果在进程内保留 24 小时。
 * 相同键 + 相同业务载荷返回首次成功结果；相同键 + 不同载荷返回 409 IDEMPOTENCY_HIT；
 * 同一键并发调用合并为一次执行。失败请求不缓存，允许使用同一键重试。
 */
export class IdempotencyService {
  private readonly records = new Map<string, IdempotencyRecord>();
  private readonly inflight = new Map<string, InflightRecord>();

  constructor(private readonly ttlMs = 24 * 60 * 60 * 1000) {}

  async run<T>(accountId: string, operation: string, clientRequestId: string, payload: unknown, handler: () => Promise<T>): Promise<T> {
    const key = `${accountId}:${operation}:${clientRequestId}`;
    const fingerprint = stableStringify(payload);
    const now = Date.now();
    const existing = this.records.get(key);
    if (existing) {
      if (existing.expiresAt > now) {
        if (existing.fingerprint !== fingerprint) throw new AuthError('IDEMPOTENCY_HIT', '同一 clientRequestId 不能用于不同的请求内容');
        return existing.result as T;
      }
      this.records.delete(key);
    }
    const pending = this.inflight.get(key);
    if (pending) {
      if (pending.fingerprint !== fingerprint) throw new AuthError('IDEMPOTENCY_HIT', '同一 clientRequestId 不能用于不同的请求内容');
      return await pending.promise as T;
    }
    const promise = (async () => {
      try {
        const result = await handler();
        this.records.set(key, { fingerprint, result, expiresAt: Date.now() + this.ttlMs });
        return result;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, { fingerprint, promise });
    return await promise;
  }
}
