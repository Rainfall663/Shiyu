import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createClient } from 'redis';
import { AuthError, MockSmsProvider, PhoneProtector, RedisOtpStore, RedisSessionService, TokenService } from '../dist/index.js';

const redis = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
await redis.connect();
const now = 1_735_689_600;
const phone = '13800009991';
const phoneHash = new PhoneProtector(Buffer.alloc(32, 1), Buffer.alloc(32, 2)).hash(phone);
const ip = '127.0.0.99';
const dayKey = new Date(now * 1000).toISOString().slice(0, 10);
const ipHash = createHash('sha256').update(ip, 'utf8').digest('hex');
const otp = new RedisOtpStore(redis, new MockSmsProvider());
const revokedKey = (token) => `auth:revoked:${createHash('sha256').update(token, 'utf8').digest('hex')}`;
let rotatedRefreshToken;

try {
  await redis.del(`auth:otp:${phoneHash}`, `auth:otp:phone:${phoneHash}:${dayKey}`, `auth:otp:ip:${ipHash}:${dayKey}`);
  await otp.requestCode(phone, phoneHash, ip, now);
  assert.equal(await redis.exists(`auth:otp:${phoneHash}`), 1);
  const verification = await otp.verifyCode(phoneHash, '123456', now + 1);
  assert.equal(verification.phoneHash, phoneHash);
  assert.equal(await redis.exists(`auth:otp:${phoneHash}`), 0);

  const tokens = new TokenService('redis-test-token-secret-012345678901234567890123');
  const sessions = new RedisSessionService(redis, tokens);
  const pair = tokens.issuePair('user_redis_test', '家长', '正常', now);
  await redis.del(revokedKey(pair.refreshToken));
  const rotated = await sessions.refresh(pair.refreshToken, now + 1);
  rotatedRefreshToken = rotated.refreshToken;
  assert.equal(tokens.verify(rotated.accessToken, now + 2).userId, 'user_redis_test');
  await assert.rejects(() => sessions.refresh(pair.refreshToken, now + 2), (error) => error.code === 'UNAUTHORIZED');
  await sessions.logout(rotated.refreshToken);
  await assert.rejects(() => sessions.refresh(rotated.refreshToken, now + 3), (error) => error.code === 'UNAUTHORIZED');
} finally {
  const cleanupKeys = [`auth:otp:${phoneHash}`, `auth:otp:phone:${phoneHash}:${dayKey}`, `auth:otp:ip:${ipHash}:${dayKey}`];
  if (rotatedRefreshToken) cleanupKeys.push(revokedKey(rotatedRefreshToken));
  await redis.del(...cleanupKeys);
  await redis.quit();
}

console.log('Redis auth persistence test passed');
