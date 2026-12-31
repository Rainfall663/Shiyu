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
  const [section, setSection] = useState('总览');
  useEffect(() => { void client.health().then(() => setApiStatus('up')).catch(() => setApiStatus('offline')); }, [client]);
  const statusLabel = apiStatus === 'up' ? 'API 已连接' : apiStatus === 'offline' ? 'API 待连接' : 'API 检查中';
  const statusTone = apiStatus === 'offline' ? 'danger' : apiStatus === 'checking' ? 'warning' : 'success';
  const navigation = ['总览', '认证审核', '需求与匹配', '资金与对账', '审计日志'];
  return <AppShell eyebrow="管理后台" title="运营工作台" subtitle="把审核、匹配和资金状态放在同一个清晰的工作面板里。" navigation={navigation.map((label) => ({ label, active: section === label }))}>
    <section className="admin-welcome"><div><span className="admin-kicker">今日运营</span><h2>早上好，平台管理员</h2><p>当前系统运行状态实时来自 API。</p></div><div className="admin-welcome-actions"><StatusPill tone={statusTone}>{statusLabel}</StatusPill><button className="admin-primary" onClick={onLogout}>退出登录</button></div></section>
    <div className="admin-section-tabs">{navigation.map((label) => <button key={label} className={section === label ? 'is-active' : ''} onClick={() => setSection(label)}>{label}</button>)}</div>
    {section === '总览' && <Overview />}
    {section === '认证审核' && <CertificationPanel client={client} />}
    {section === '需求与匹配' && <MatchingPanel client={client} />}
    {section === '资金与对账' && <FundsPanel client={client} />}
    {section === '审计日志' && <AuditPanel client={client} />}
  </AppShell>;
}

function Overview() { return <><section className="admin-grid admin-stats"><StatCard label="待审核教员" value="—" hint="从认证审核页加载" /><StatCard label="匹配运行" value="—" hint="从需求与匹配页加载" tone="warm" /><StatCard label="审计查询" value="可用" hint="按试课会话查询" tone="danger" /></section><section className="admin-panel"><div className="admin-panel-head"><div><h3>工作台已连接</h3><p>左侧导航进入各业务页面，页面数据由管理员 API 提供。</p></div><StatusPill>在线</StatusPill></div></section></>; }

function CertificationPanel({ client }: { client: ShiyuApiClient }) { const [items, setItems] = useState<any[]>([]); const [message, setMessage] = useState(''); const load = () => void client.listAdminTeacherCertifications().then(setItems).catch((e) => setMessage(e.message)); useEffect(load, [client]); async function review(id: string, decision: '通过'|'拒绝') { await client.reviewAdminTeacherCertification(id, decision, decision === '拒绝' ? '后台复核未通过' : '资料审核通过'); load(); } return <section className="admin-panel"><div className="admin-panel-head"><div><h3>教员认证审核</h3><p>处理待审核认证材料并记录结果。</p></div><button className="admin-primary" onClick={load}>刷新</button></div>{message && <p className="admin-auth-error">{message}</p>}<div className="admin-table">{items.map((item) => <div className="admin-table-row" key={item.id}><div><strong>{item.realName || item.userId}</strong><small>{item.school || '未填写'} · {item.major || '未填写'} · {item.status}</small></div><div className="admin-row-actions"><button onClick={() => void review(item.id, '通过')}>通过</button><button className="danger" onClick={() => void review(item.id, '拒绝')}>拒绝</button></div></div>)}{items.length === 0 && <p className="admin-empty">暂无待审核记录。</p>}</div></section>; }

function MatchingPanel({ client }: { client: ShiyuApiClient }) { const [items, setItems] = useState<any[]>([]); useEffect(() => { void client.listAdminMatchRuns().then(setItems).catch(() => setItems([])); }, [client]); return <section className="admin-panel"><div className="admin-panel-head"><div><h3>需求与匹配</h3><p>查看匹配运行和候选状态。</p></div><button className="admin-primary" onClick={() => void client.listAdminMatchRuns().then(setItems)}>刷新</button></div><div className="admin-table">{items.map((item) => <div className="admin-table-row" key={item.id}><div><strong>{item.requirementId}</strong><small>运行状态：{item.status} · 候选：{item.candidateCount ?? '—'}</small></div><StatusPill>{item.status}</StatusPill></div>)}{items.length === 0 && <p className="admin-empty">暂无匹配运行记录。</p>}</div></section>; }

function FundsPanel({ client }: { client: ShiyuApiClient }) { const [items, setItems] = useState<any[]>([]); useEffect(() => { void client.listAdminChannelProfiles().then(setItems).catch(() => setItems([])); }, [client]); return <section className="admin-panel"><div className="admin-panel-head"><div><h3>资金与对账</h3><p>当前展示企业托管通道档案和运行状态。</p></div><button className="admin-primary" onClick={() => void client.listAdminChannelProfiles().then(setItems)}>刷新</button></div><div className="admin-table">{items.map((item) => <div className="admin-table-row" key={item.id}><div><strong>{item.providerCode}</strong><small>环境：{item.environment} · 能力：{Object.keys(item.capabilities || {}).filter((key) => item.capabilities[key]).join('、') || '未配置'}</small></div><StatusPill tone={item.status === '启用' ? 'success' : 'warning'}>{item.status}</StatusPill></div>)}{items.length === 0 && <p className="admin-empty">暂无通道档案。</p>}</div></section>; }

function AuditPanel({ client }: { client: ShiyuApiClient }) { const [sessionId, setSessionId] = useState(''); const [items, setItems] = useState<any[]>([]); const [error, setError] = useState(''); async function search() { if (!sessionId.trim()) return; try { setError(''); setItems(await client.listAdminTrialEvents(sessionId.trim())); } catch (e) { setError(e instanceof Error ? e.message : '审计查询失败'); } } return <section className="admin-panel"><div className="admin-panel-head"><div><h3>审计日志查询</h3><p>按试课会话 ID 查询不可篡改事件时间线。</p></div></div><div className="admin-search"><input value={sessionId} onChange={(event) => setSessionId(event.target.value)} placeholder="输入 sessionId" /><button className="admin-primary" onClick={() => void search()}>查询</button></div>{error && <p className="admin-auth-error">{error}</p>}<div className="admin-table">{items.map((item) => <div className="admin-table-row" key={item.id}><div><strong>{item.eventType}</strong><small>{item.actorRole} · {item.fromState || '—'} → {item.toState || '—'}</small></div><small>{new Date(item.createdAt * 1000).toLocaleString()}</small></div>)}{items.length === 0 && <p className="admin-empty">输入会话 ID 后查询。</p>}</div></section>; }
