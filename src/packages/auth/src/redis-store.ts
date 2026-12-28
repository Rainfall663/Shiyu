import { createHash } from 'node:crypto';
import { AuthError, MockSmsProvider, OtpVerification, TokenService } from './index.js';

export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { EX?: number; NX?: boolean }): Promise<unknown>;
  del(key: string): Promise<number>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<boolean>;
}

interface OtpState {
  code: string;
  sentAt: number;
  expiresAt: number;
  attempts: number;
}

export class RedisOtpStore {
  constructor(
    private readonly redis: RedisLike,
    private readonly sms: MockSmsProvider
  ) {}

  async requestCode(phone: string, phoneHash: string, ip: string, now = Math.floor(Date.now() / 1000)): Promise<void> {
    const stateKey = `auth:otp:${phoneHash}`;
    const current = await this.getState(stateKey);
    if (current && now - current.sentAt < 60) {
      throw new AuthError('RATE_LIMITED', '验证码发送间隔不足 60 秒');
    }

    const dayKey = new Date(now * 1000).toISOString().slice(0, 10);
    const phoneCount = await this.incrementWithExpiry(`auth:otp:phone:${phoneHash}:${dayKey}`, 86400);
    if (phoneCount > 10) throw new AuthError('RATE_LIMITED', '手机号验证码已达到每日上限');
    const ipHash = createHash('sha256').update(ip, 'utf8').digest('hex');
    const ipCount = await this.incrementWithExpiry(`auth:otp:ip:${ipHash}:${dayKey}`, 86400);
    if (ipCount > 20) throw new AuthError('RATE_LIMITED', 'IP 验证码已达到每日上限');

    const code = this.sms.send(phone, now);
    await this.redis.set(stateKey, JSON.stringify({ code, sentAt: now, expiresAt: now + 300, attempts: 0 }), { EX: 300 });
  }

  async verifyCode(phoneHash: string, code: string, now = Math.floor(Date.now() / 1000)): Promise<OtpVerification> {
    const stateKey = `auth:otp:${phoneHash}`;
    const state = await this.getState(stateKey);
    if (!state || now > state.expiresAt) {
      throw new AuthError('CODE_EXPIRED', '验证码已过期，请重新获取');
    }
    if (!/^\d{6}$/.test(code)) throw new AuthError('INVALID_CODE', '验证码必须是 6 位数字');
    if (state.attempts >= 5) {
      await this.redis.del(stateKey);
      throw new AuthError('CODE_EXPIRED', '验证码错误次数已达上限，请重新获取');
    }
    if (state.code !== code) {
      state.attempts += 1;
      if (state.attempts >= 5) {
        await this.redis.del(stateKey);
      } else {
        await this.redis.set(stateKey, JSON.stringify(state), { EX: Math.max(1, state.expiresAt - now) });
      }
      throw new AuthError('INVALID_CODE', '验证码错误');
    }
    await this.redis.del(stateKey);
    return { phoneHash, verifiedAt: now, expiresAt: now + 60 };
  }

  private async getState(key: string): Promise<OtpState | null> {
    const value = await this.redis.get(key);
    return value ? JSON.parse(value) as OtpState : null;
  }

  private async incrementWithExpiry(key: string, seconds: number): Promise<number> {
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, seconds);
    return count;
  }
}

export class RedisSessionService {
  constructor(
    private readonly redis: RedisLike,
    private readonly tokens: TokenService
  ) {}

  async refresh(refreshToken: string, now = Math.floor(Date.now() / 1000)): Promise<{ accessToken: string; refreshToken: string }> {
    const claims = this.tokens.verify(refreshToken, now);
    if (claims.tokenType !== 'refresh') throw new AuthError('UNAUTHORIZED', 'Token 类型无效');
    const key = this.key(refreshToken);
    if (await this.redis.get(key)) throw new AuthError('UNAUTHORIZED', 'Refresh Token 已失效');
    await this.redis.set(key, '1', { EX: Math.max(1, claims.exp - now) });
    return this.tokens.issuePair(claims.userId, claims.role, claims.status, now);
  }

  async logout(refreshToken: string): Promise<void> {
    if (!refreshToken) throw new AuthError('VALIDATION_ERROR', 'Refresh Token 不能为空');
    await this.redis.set(this.key(refreshToken), '1', { EX: 7 * 24 * 60 * 60 });
  }

  private key(token: string): string {
    return `auth:revoked:${createHash('sha256').update(token, 'utf8').digest('hex')}`;
  }
}
