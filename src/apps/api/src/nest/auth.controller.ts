import { Body, Controller, Headers, Post } from '@nestjs/common';
import { AuthError } from '@shiyu/auth';
import { ApiContextService } from './context.service.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly contextService: ApiContextService) {}
  private get context() { return this.contextService.get(); }

  @Post('request-code')
  async requestCode(@Body() body: { phone?: string }) {
    const phone = String(body.phone || '');
    if (this.context.otpStore) await this.context.otpStore.requestCode(phone, this.context.protector.hash(phone), 'nest-client');
    else this.context.auth.requestCode(phone, 'nest-client');
    return { sent: true, expiresInSeconds: 300 };
  }

  @Post('register')
  async register(@Body() body: any) { return this.loginOrRegister(body); }

  @Post('login')
  async login(@Body() body: any) { return this.loginOrRegister(body); }

  private async loginOrRegister(body: any) {
    const phone = String(body.phone || '');
    const now = Math.floor(Date.now() / 1000);
    const verification = this.context.otpStore
      ? await this.context.otpStore.verifyCode(this.context.protector.hash(phone), String(body.code || ''), now)
      : this.context.auth.verifyCode(phone, String(body.code || ''), now);
    const result = await this.context.auth.registerOrLogin(phone, body.role, verification, body.consent, now);
    return { user: { id: result.user.id, role: result.user.role, status: result.user.status, createdAt: result.user.createdAt }, accessToken: result.accessToken, refreshToken: result.refreshToken };
  }

  @Post('refresh')
  async refresh(@Body() body: { refreshToken?: string }) { return this.context.sessions.refresh(String(body.refreshToken || '')); }

  @Post('logout')
  async logout(@Body() body: { refreshToken?: string }) { await this.context.sessions.logout(String(body.refreshToken || '')); return { loggedOut: true }; }

  @Post('deactivate')
  async deactivate(@Headers('authorization') authorization: string | undefined) {
    const claims = this.requireUserClaims(authorization);
    if (claims.role === '管理员') throw new AuthError('FORBIDDEN', '管理员账号不使用用户注销流程');
    await this.context.auth.requestDeactivation(claims.userId);
    return { status: '注销中', cooldownDays: 30 };
  }

  @Post('restore')
  async restore(@Body() body: { phone?: string; code?: string }) {
    const phone = String(body.phone || '');
    const now = Math.floor(Date.now() / 1000);
    const verification = this.context.otpStore
      ? await this.context.otpStore.verifyCode(this.context.protector.hash(phone), String(body.code || ''), now)
      : this.context.auth.verifyCode(phone, String(body.code || ''), now);
    const user = await this.context.auth.restoreByPhone(phone, verification);
    return { user: { id: user.id, role: user.role, status: user.status, createdAt: user.createdAt }, restored: true };
  }

  private requireUserClaims(authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) throw new AuthError('UNAUTHORIZED', 'Token 缺失');
    return this.context.tokens.verify(token);
  }
}
