import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { BrowserTokenStorage, ShiyuApiClient, type RequirementDraft } from '@shiyu/api-client';
import { StatusPill } from '@shiyu/ui';
import { TeacherHall } from './TeacherHall';

type View = 'checking' | 'login' | 'home' | 'teacher';

export function App() {
  const client = useMemo(() => new ShiyuApiClient('/api', new BrowserTokenStorage('shiyu:user')), []);
  const [view, setView] = useState<View>('checking');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [consent, setConsent] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [error, setError] = useState('');
  const [apiStatus, setApiStatus] = useState<'checking' | 'up' | 'offline'>('checking');
  const [role, setRole] = useState<'家长' | '教员'>(() => window.localStorage.getItem('shiyu:role') === '教员' ? '教员' : '家长');

  useEffect(() => {
    let active = true;
    void client.health().then(() => active && setApiStatus('up')).catch(() => active && setApiStatus('offline'));
    void client.restoreSession().then((restored) => {
      if (!active) return;
      setView(restored ? (window.localStorage.getItem('shiyu:role') === '教员' ? 'teacher' : 'home') : 'login');
    });
    return () => { active = false; };
  }, [client]);

  useEffect(() => {
    if (countdown <= 0) return undefined;
    const timer = window.setInterval(() => setCountdown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [countdown]);

  async function requestCode() {
    setError('');
    if (!/^1[3-9]\d{9}$/.test(phone)) { setError('请输入正确的手机号'); return; }
    try { await client.requestCode(phone); setCountdown(60); } catch (cause) { setError(cause instanceof Error ? cause.message : '验证码发送失败'); }
  }

  async function submitLogin(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!consent) { setError('请先同意用户协议、隐私政策和免责声明'); return; }
    try {
      const result = await client.login(phone, code, role, { userAgreement: true, privacyPolicy: true, disclaimer: true });
      const loggedInRole = result.user.role === '教员' ? '教员' : '家长';
      window.localStorage.setItem('shiyu:role', loggedInRole);
      setRole(loggedInRole);
      setView(loggedInRole === '教员' ? 'teacher' : 'home');
    } catch (cause) { setError(cause instanceof Error ? cause.message : '登录失败，请稍后重试'); }
  }

  async function logout() { await client.logout(); setView('login'); setPhone(''); setCode(''); }

  if (view === 'checking') return <div className="mini-auth-loading">正在恢复登录状态…</div>;
  async function usePreset(presetRole: '家长' | '教员', presetPhone: string) { setRole(presetRole); setPhone(presetPhone); setCode('123456'); setConsent(true); setError(''); try { await client.requestCode(presetPhone); setCountdown(60); } catch (cause) { setError(cause instanceof Error ? cause.message : '测试验证码申请失败'); } }
  if (view === 'login') return <LoginPage phone={phone} code={code} consent={consent} countdown={countdown} error={error} apiStatus={apiStatus} role={role} onRole={setRole} onPhone={setPhone} onCode={setCode} onConsent={setConsent} onRequestCode={requestCode} onSubmit={submitLogin} onPreset={usePreset} />;
  if (view === 'teacher') return <TeacherHall client={client} apiStatus={apiStatus} onLogout={logout} />;
  return <HomePage client={client} apiStatus={apiStatus} onLogout={logout} />;
}

function LoginPage(props: { phone: string; code: string; consent: boolean; countdown: number; error: string; apiStatus: string; role: '家长' | '教员'; onRole: (value: '家长' | '教员') => void; onPhone: (value: string) => void; onCode: (value: string) => void; onConsent: (value: boolean) => void; onRequestCode: () => void; onSubmit: (event: FormEvent) => void; onPreset: (role: '家长' | '教员', phone: string) => void | Promise<void> }) {
  return <div className="mini-auth-page"><div className="mini-auth-brand"><span>师</span><strong>师遇</strong></div><section className="mini-auth-card"><p className="mini-eyebrow">手机号登录</p><h1>{props.role === '教员' ? '发现值得辅导的需求' : '从一个真实需求开始'}</h1><p className="mini-auth-lead">{props.role === '教员' ? '登录后可浏览已发布需求，查看科目、区域与预算信息。' : '登录后可以发布需求、查看匹配和跟踪试课状态。'}</p>{import.meta.env.DEV && <div className="mini-dev-accounts"><small>开发测试账号</small><button type="button" onClick={() => void props.onPreset('家长', '13800000031')}>家长测试账号</button><button type="button" onClick={() => void props.onPreset('教员', '13800000032')}>教员测试账号</button></div>}<form onSubmit={props.onSubmit}><div className="mini-role-toggle" role="group" aria-label="选择登录身份"><button type="button" className={props.role === '家长' ? 'is-active' : ''} onClick={() => props.onRole('家长')}>家长</button><button type="button" className={props.role === '教员' ? 'is-active' : ''} onClick={() => props.onRole('教员')}>教员</button></div><label>手机号<input value={props.phone} onChange={(event) => props.onPhone(event.target.value)} placeholder="请输入 11 位手机号" inputMode="tel" /></label><div className="mini-code-row"><label>验证码<input value={props.code} onChange={(event) => props.onCode(event.target.value)} placeholder="6 位验证码" inputMode="numeric" maxLength={6} /></label><button type="button" className="mini-code-button" disabled={props.countdown > 0} onClick={props.onRequestCode}>{props.countdown ? `${props.countdown}s 后重试` : '获取验证码'}</button></div>{props.error && <div className="mini-auth-error">{props.error}</div>}<label className="mini-consent"><input type="checkbox" checked={props.consent} onChange={(event) => props.onConsent(event.target.checked)} /><span>我已阅读并同意用户协议、隐私政策和免责声明</span></label><button className="mini-auth-submit" type="submit">登录 / 注册</button></form><div className="mini-auth-footer"><span className={`mini-api-dot mini-api-${props.apiStatus}`} />API {props.apiStatus === 'up' ? '连接正常' : '等待连接'}</div></section></div>;
}

function HomePage({ client, apiStatus, onLogout }: { client: ShiyuApiClient; apiStatus: string; onLogout: () => void }) {
  const [children, setChildren] = useState<Array<{ id: string; displayName: string; ageScope: string; consentId?: string }>>([]);
  const [showChildForm, setShowChildForm] = useState(false);
  const [childName, setChildName] = useState('');
  const [childError, setChildError] = useState('');
  const [draftMessage, setDraftMessage] = useState('');
  const [draftId, setDraftId] = useState('');
  const [draft, setDraft] = useState<RequirementDraft | null>(null);
  const [requirementText, setRequirementText] = useState('');
  const [parsedFields, setParsedFields] = useState<Record<string, unknown> | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [publishMessage, setPublishMessage] = useState('');
  useEffect(() => {
    void Promise.all([client.listChildren(), client.listRequirementDrafts()]).then(async ([items, drafts]) => {
      const withConsents = await Promise.all(items.map(async (child) => ({ ...child, consentId: (await client.listGuardianConsents(child.id))[0]?.id })));
      setChildren(withConsents);
      const latest = drafts[0];
      if (latest) {
        setDraft(latest);
        setDraftId(latest.id);
        setParsedFields({
          subjectCode: latest.subjectCode ?? null,
          grade: latest.grade ?? null,
          regionCode: latest.regionCode ?? null,
          serviceMode: latest.serviceMode ?? null,
          listType: latest.listType ?? null,
          hourlyRate: latest.hourlyRate ?? null,
          sessionHours: latest.sessionHours ?? null,
          weeklyFreq: latest.weeklyFreq ?? null,
          totalSessions: latest.totalSessions ?? null
        });
      }
    }).catch(() => { setChildren([]); });
  }, [client]);
  async function createDraft(child: { id: string; consentId?: string; ageScope: string }) {
    setDraftMessage('');
    if (!child.consentId) { setDraftMessage('该孩子还没有有效监护授权'); return; }
    try {
      const created = await client.createRequirementDraft(child.id, child.consentId, child.ageScope);
      setDraft(created); setDraftId(created.id); setParsedFields(null); setRequirementText('');
      setDraftMessage('需求草稿已保存，可以继续补充课程信息');
    } catch (cause) { setDraftMessage(cause instanceof Error ? cause.message : '需求草稿保存失败'); }
  }
  async function parseRequirement(event: FormEvent) {
    event.preventDefault();
    if (!draftId || !requirementText.trim()) { setDraftMessage('请先创建草稿并输入需求描述'); return; }
    setIsParsing(true); setDraftMessage('');
    try {
      const result = await client.parseRequirementDraft(draftId, requirementText);
      const updated = await client.updateRequirementDraft(draftId, result.fields);
      setParsedFields(result.fields); setDraft(updated); setDraftMessage('AI 已解析并保存草稿字段');
    } catch (cause) { setDraftMessage(cause instanceof Error ? cause.message : 'AI 解析失败'); }
    finally { setIsParsing(false); }
  }
  async function publishRequirement() {
    if (!draftId) return;
    setPublishMessage('');
    try { const published = await client.publishRequirementDraft(draftId); setDraft(published); setPublishMessage('需求已发布，等待匹配'); }
    catch (cause) { setPublishMessage(cause instanceof Error ? cause.message : '需求发布失败'); }
  }
  async function closeCurrentRequirement() {
    if (!draftId) return;
    setPublishMessage('');
    try { const closed = await client.closeRequirement(draftId); setDraft(closed); setParsedFields(null); setPublishMessage('需求已关闭，学生字段已清理'); }
    catch (cause) { setPublishMessage(cause instanceof Error ? cause.message : '需求关闭失败'); }
  }
  function startDraftFlow() {
    if (children[0]) { void createDraft(children[0]); return; }
    setShowChildForm(true); setDraftMessage('请先新增孩子档案并确认监护授权');
  }
  async function addChild(event: FormEvent) { event.preventDefault(); setChildError(''); try { const child = await client.createChild(childName, '未成年人'); const consent = await client.createGuardianConsent(child.id, 'guardian-consent-v1', { purpose: '需求发布', dataScope: ['需求匹配'] }); setChildren((items) => [...items, { ...child, consentId: consent.id }]); setChildName(''); setShowChildForm(false); } catch (cause) { setChildError(cause instanceof Error ? cause.message : '保存失败'); } }
  const fieldLabels: Record<string, string> = { subjectCode: '科目', grade: '年级', regionCode: '区域', serviceMode: '服务方式', listType: '需求类型', hourlyRate: '预算（分）', sessionHours: '每次课时', weeklyFreq: '每周频次', totalSessions: '总课次数' };
  const dictionaryLabels: Record<string, string> = { subject_math: '数学', subject_chinese: '语文', subject_english: '英语', subject_physics: '物理', subject_chemistry: '化学', subject_programming: '编程', region_tianjin: '天津市', region_tianjin_nankai: '南开区' };
  const formatFieldValue = (key: string, value: unknown) => value === null || value === '' ? '待补充' : (key === 'subjectCode' || key === 'regionCode' ? dictionaryLabels[String(value)] || String(value) : String(value));
  return <div className="mini-app"><header className="mini-topbar"><div className="mini-brand"><span>师</span><strong>师遇</strong></div><div className="mini-top-actions"><span className={`mini-api-dot mini-api-${apiStatus}`} /><button className="mini-avatar" onClick={onLogout}>退出</button></div></header><main className="mini-main"><section className="mini-hero"><div><p className="mini-eyebrow">青屿·暖学院</p><h1>让每一次找老师，都有清晰的下一步。</h1><p>发布需求，查看候选，完成试课交割。所有关键状态都在这里可追踪。</p><button className="mini-primary" onClick={startDraftFlow}>AI 发需求</button></div><div className="mini-hero-card"><span className="mini-card-label">当前进度</span><strong>{draft ? '1 个需求草稿' : '还没有需求'}</strong><div className="mini-progress"><i /></div><small>{draft ? '草稿已保存 · 等待补充课程信息' : '从一句话开始创建需求'}</small></div></section><section className="mini-section-head"><div><p className="mini-eyebrow">孩子档案</p><h2>先建立监护授权</h2></div><button className="mini-text-button" onClick={() => setShowChildForm((value) => !value)}>{showChildForm ? '收起' : '新增孩子'}</button></section>{showChildForm && <form className="mini-child-form" onSubmit={addChild}><label>孩子称呼<input value={childName} onChange={(event) => setChildName(event.target.value)} placeholder="例如：小雨" /></label>{childError && <div className="mini-auth-error">{childError}</div>}<button className="mini-auth-submit">保存并确认监护授权</button></form>}<section className="mini-child-list">{children.length === 0 && !showChildForm && <p className="mini-empty">还没有孩子档案，点击“新增孩子”开始。</p>}{children.map((child) => <div className="mini-child-row" key={child.id}><div className="mini-child-avatar">孩</div><div><strong>{child.displayName}</strong><small>{child.ageScope} · 监护授权有效</small></div><button className="mini-draft-button" onClick={() => void createDraft(child)}>创建需求草稿</button></div>)}{draftMessage && <p className="mini-draft-message">{draftMessage}</p>}</section>{draftId && <section className="mini-ai-card"><div className="mini-section-head"><div><p className="mini-eyebrow">AI 一句话发需求</p><h2>说说你想找什么样的老师</h2></div><span className="mini-draft-state">{draft?.status || '草稿'}</span></div><form className="mini-ai-form" onSubmit={parseRequirement}><textarea value={requirementText} onChange={(event) => setRequirementText(event.target.value)} maxLength={200} placeholder="例如：天津市南开区高中数学上门辅导，每周 2 次，每次 2 小时，共 8 次，预算 120 元" /><div className="mini-ai-form-footer"><small>{requirementText.length}/200</small><button className="mini-auth-submit" disabled={isParsing}>{isParsing ? '解析中…' : '解析并保存草稿'}</button></div></form>{parsedFields && <div className="mini-field-grid">{Object.entries(parsedFields).filter(([key]) => key !== 'detail').map(([key, value]) => <div className="mini-field-item" key={key}><small>{fieldLabels[key] || key}</small><strong>{formatFieldValue(key, value)}</strong></div>)}</div>}{publishMessage && <p className="mini-draft-message">{publishMessage}</p>}{draft?.status === '草稿' && <button className="mini-auth-submit mini-publish-button" type="button" onClick={() => void publishRequirement()}>发布需求</button>}{(draft?.status === '草稿' || draft?.status === '已发布') && <button className="mini-text-button" type="button" onClick={() => void closeCurrentRequirement()}>关闭需求</button>}</section>}<section className="mini-section-head"><div><p className="mini-eyebrow">我的需求</p><h2>最近状态</h2></div><button className="mini-text-button">查看全部</button></section><section className="mini-demand"><div className="mini-demand-icon">数</div><div className="mini-demand-copy"><div className="mini-demand-title"><strong>高中数学 · 上门辅导</strong><StatusPill>已发布</StatusPill></div><p>天津市南开区 · 周六上午 · 120 元/小时</p><div className="mini-demand-track"><span className="is-done">发布</span><span className="is-current">匹配</span><span>确认</span><span>试课</span></div></div><span className="mini-arrow">›</span></section><section className="mini-section-head mini-quick-head"><div><p className="mini-eyebrow">快捷入口</p><h2>你可以从这里开始</h2></div></section><section className="mini-quick-grid"><button onClick={startDraftFlow}><span>＋</span><strong>发布新需求</strong><small>说一句话，AI 帮你整理</small></button><button><span>⌁</span><strong>查看候选老师</strong><small>只展示必要的学习信息</small></button></section></main><nav className="mini-tabbar"><button className="is-active"><span>⌂</span>首页</button><button><span>◎</span>需求</button><button><span>◌</span>消息</button><button><span>○</span>我的</button></nav></div>;
}


