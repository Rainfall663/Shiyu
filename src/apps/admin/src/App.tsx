import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { BrowserTokenStorage, ShiyuApiClient } from '@shiyu/api-client';
import { AppShell, StatCard, StatusPill } from '@shiyu/ui';

type View = 'checking' | 'login' | 'dashboard';

export function App() {
  const client = useMemo(() => new ShiyuApiClient('/api', new BrowserTokenStorage('shiyu:admin')), []);
  const [view, setView] = useState<View>('checking');
  const [error, setError] = useState('');
  useEffect(() => { void client.restoreSession().then((restored) => setView(restored ? 'dashboard' : 'login')); }, [client]);
  if (view === 'checking') return <div className="admin-auth-loading">正在恢复管理端会话…</div>;
  if (view === 'login') return <AdminLogin error={error} onError={setError} onSuccess={() => setView('dashboard')} client={client} />;
  return <Dashboard client={client} onLogout={() => { void client.logout(); setView('login'); }} />;
}

function AdminLogin({ client, error, onError, onSuccess }: { client: ShiyuApiClient; error: string; onError: (value: string) => void; onSuccess: () => void }) {
  const [login, setLogin] = useState(''); const [password, setPassword] = useState(''); const [totpCode, setTotpCode] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) { event.preventDefault(); onError(''); setBusy(true); try { await client.adminLogin(login, password, totpCode); onSuccess(); } catch (cause) { onError(cause instanceof Error ? cause.message : '登录失败，请检查账号和验证码'); } finally { setBusy(false); } }
  return <div className="admin-auth-page"><div className="admin-auth-brand"><span>师</span><strong>师遇管理后台</strong></div><section className="admin-auth-card"><p className="admin-kicker">安全登录</p><h1>进入运营工作台</h1><p>管理员登录需要密码和 TOTP 验证码。</p><form onSubmit={submit}><label>管理员账号<input value={login} onChange={(event) => setLogin(event.target.value)} placeholder="请输入账号" autoComplete="username" /></label><label>密码<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="请输入密码" autoComplete="current-password" /></label><label>TOTP 验证码<input value={totpCode} onChange={(event) => setTotpCode(event.target.value)} placeholder="6 位验证码" inputMode="numeric" maxLength={6} /></label>{error && <div className="admin-auth-error">{error}</div>}<button className="admin-auth-submit" disabled={busy}>{busy ? '验证中…' : '登录后台'}</button></form><small>高敏操作会在 10 分钟后要求重新验证。</small></section></div>;
}

function Dashboard({ client, onLogout }: { client: ShiyuApiClient; onLogout: () => void }) {
  const [apiStatus, setApiStatus] = useState<'checking' | 'up' | 'offline'>('checking');
  useEffect(() => { void client.health().then(() => setApiStatus('up')).catch(() => setApiStatus('offline')); }, [client]);
  const statusLabel = apiStatus === 'up' ? 'API 已连接' : apiStatus === 'offline' ? 'API 待连接' : 'API 检查中';
  const statusTone = apiStatus === 'offline' ? 'danger' : apiStatus === 'checking' ? 'warning' : 'success';
  return <AppShell eyebrow="管理后台" title="运营工作台" subtitle="把审核、匹配和资金状态放在同一个清晰的工作面板里。" navigation={[{ label: '总览', active: true }, { label: '认证审核' }, { label: '需求与匹配' }, { label: '资金与对账' }, { label: '审计日志' }]}><section className="admin-welcome"><div><span className="admin-kicker">今日运营</span><h2>早上好，平台管理员</h2><p>当前系统运行稳定，待处理事项集中在教员认证和需求审核。</p></div><div className="admin-welcome-actions"><StatusPill tone={statusTone}>{statusLabel}</StatusPill><button className="admin-primary" onClick={onLogout}>退出登录</button></div></section><section className="admin-grid admin-stats"><StatCard label="待审核教员" value="12" hint="较昨日减少 3 人" /><StatCard label="进行中需求" value="48" hint="本周新增 16 条" tone="warm" /><StatCard label="待处理申诉" value="3" hint="最早剩余 4 小时" tone="danger" /></section><section className="admin-grid admin-content"><article className="admin-panel admin-wide"><div className="admin-panel-head"><div><h3>业务状态</h3><p>关键流程的实时状态</p></div><StatusPill tone={statusTone}>{statusLabel}</StatusPill></div><div className="admin-status-list"><div><span className="admin-status-icon">✓</span><div><strong>数据库迁移</strong><small>0000–0006 已通过演练</small></div><StatusPill>已完成</StatusPill></div><div><span className="admin-status-icon">↗</span><div><strong>账号与安全</strong><small>S01-01、S01-03、S01-04、S01-05 已验收</small></div><StatusPill>进行中</StatusPill></div><div><span className="admin-status-icon admin-status-warm">!</span><div><strong>接口契约</strong><small>按业务 Story 继续补齐</small></div><StatusPill tone="warning">待补齐</StatusPill></div></div></article><article className="admin-panel"><div className="admin-panel-head"><div><h3>最近活动</h3><p>审计链最近写入</p></div></div><ul className="admin-activity"><li><span /><div><strong>授权创建</strong><small>2 分钟前 · 管理员</small></div></li><li><span /><div><strong>登录失败锁定</strong><small>18 分钟前 · 安全策略</small></div></li><li><span /><div><strong>教员资料提交</strong><small>32 分钟前 · 待审核</small></div></li></ul></article></section></AppShell>;
}
