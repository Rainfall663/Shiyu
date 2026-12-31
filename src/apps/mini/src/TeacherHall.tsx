import { useEffect, useState, type FormEvent } from 'react';
import type { RequirementHallFilters, RequirementHallItem, ShiyuApiClient, TeacherApplication, TeacherListingStatus } from '@shiyu/api-client';
import { StatusPill } from '@shiyu/ui';

const subjects = [
  { code: 'subject_math', name: '数学' },
  { code: 'subject_chinese', name: '语文' },
  { code: 'subject_english', name: '英语' },
  { code: 'subject_physics', name: '物理' },
  { code: 'subject_chemistry', name: '化学' },
  { code: 'subject_programming', name: '编程' },
];

const regions = [
  { code: 'region_tianjin_nankai', name: '天津市 · 南开区' },
  { code: 'region_tianjin', name: '天津市' },
];

const grades = ['小学', '初中', '高中'];
const serviceModes = ['上门', '网络'] as const;
const listTypes = ['频课', '次课'] as const;
const emptyFilters: RequirementHallFilters = { status: '已发布' };

function formatYuan(fen: number): string {
  const value = (fen / 100).toFixed(2);
  return `¥${value.endsWith('.00') ? value.slice(0, -3) : value}`;
}

function formatUpdatedAt(seconds: number): string {
  const date = new Date(seconds * 1000);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日更新`;
}

function applicationTone(status: TeacherApplication['status']): 'success' | 'warning' | 'danger' {
  if (status === '通过') return 'success';
  if (status === '拒绝') return 'danger';
  return 'warning';
}

export function TeacherHall(props: { client: ShiyuApiClient; apiStatus: string; onLogout: () => void }) {
  const [filters, setFilters] = useState<RequirementHallFilters>(emptyFilters);
  const [result, setResult] = useState<{ items: RequirementHallItem[]; total: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [listing, setListing] = useState<TeacherListingStatus | null>(null);
  const [listingLoading, setListingLoading] = useState(true);
  const [guardError, setGuardError] = useState('');
  const [applications, setApplications] = useState<TeacherApplication[]>([]);
  const [appsError, setAppsError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [pendingKey, setPendingKey] = useState('');
  const [quoteInputs, setQuoteInputs] = useState<Record<string, string>>({});
  const [messageInputs, setMessageInputs] = useState<Record<string, string>>({});

  async function load(next: RequirementHallFilters) {
    setLoading(true);
    setError('');
    setForbidden(false);
    try {
      setResult(await props.client.listTeacherRequirementHall(next));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '需求大厅加载失败，请稍后重试';
      setError(message);
      setForbidden(message.includes('教员') || message.includes('上架') || message.includes('认证'));
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  async function refreshListing() {
    setListingLoading(true);
    setGuardError('');
    setError('');
    try {
      const next = await props.client.getTeacherListingStatus();
      setListing(next);
      if (next.listed) {
        await Promise.all([load(emptyFilters), loadApplications()]);
      } else {
        setResult(null);
        setApplications([]);
        setLoading(false);
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '上架状态加载失败，请稍后重试';
      setGuardError(message);
      setListing(null);
      setResult(null);
      setLoading(false);
    } finally {
      setListingLoading(false);
    }
  }

  async function loadApplications() {
    setAppsError('');
    try {
      const next = await props.client.listTeacherApplications();
      setApplications(next.items);
    } catch (cause) {
      setAppsError(cause instanceof Error ? cause.message : '我的投递加载失败，请稍后重试');
    }
  }

  async function runAction(key: string, task: () => Promise<TeacherApplication>, successText: (application: TeacherApplication) => string, onSuccess?: () => void) {
    setPendingKey(key);
    setActionError('');
    setActionMessage('');
    try {
      const application = await task();
      setActionMessage(successText(application));
      onSuccess?.();
      await loadApplications();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : '操作失败，请稍后重试');
    } finally {
      setPendingKey('');
    }
  }

  function applyToRequirement(item: RequirementHallItem) {
    const quoteText = (quoteInputs[item.id] ?? '').trim();
    const quoteYuan = quoteText === '' ? null : Number(quoteText);
    if (item.hourlyRate == null) {
      if (quoteYuan === null || !Number.isFinite(quoteYuan)) {
        setActionError('该需求为报价单，请填写报价（20-500 元/小时）');
        return;
      }
    }
    const message = (messageInputs[item.id] ?? '').trim();
    void runAction(`apply:${item.id}`, () => props.client.applyToRequirement(item.id, {
      quotedRate: item.hourlyRate == null && quoteYuan !== null ? Math.round(quoteYuan * 100) : null,
      message: message || null,
    }), (application) => `已投递「${item.subjectName} · ${item.grade}」，当前状态：${application.status}`, () => {
      setQuoteInputs((current) => ({ ...current, [item.id]: '' }));
      setMessageInputs((current) => ({ ...current, [item.id]: '' }));
    });
  }

  function withdraw(application: TeacherApplication) {
    void runAction(`withdraw:${application.id}`, () => props.client.withdrawTeacherApplication(application.id), (next) => `已撤回投递，当前状态：${next.status}`);
  }

  function exitCandidate(application: TeacherApplication) {
    void runAction(`exit:${application.id}`, () => props.client.exitTeacherApplicationCandidate(application.id), (next) => `已退出候选，当前状态：${next.status}`);
  }

  const latestByRequirement: Record<string, TeacherApplication> = {};
  for (const application of applications) {
    const current = latestByRequirement[application.requirementId];
    if (!current) {
      latestByRequirement[application.requirementId] = application;
      continue;
    }
    const priority = (status: TeacherApplication['status']) => (status === '待审' || status === '通过' ? 0 : status === '拒绝' ? 1 : 2);
    const nextRank = priority(application.status);
    const currentRank = priority(current.status);
    if (nextRank < currentRank || (nextRank === currentRank && (application.createdAt > current.createdAt || (application.createdAt === current.createdAt && application.updatedAt > current.updatedAt)))) {
      latestByRequirement[application.requirementId] = application;
    }
  }

  useEffect(() => {
    void refreshListing();
  }, []);

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    const next: RequirementHallFilters = {};
    for (const key of ['status', 'subjectCode', 'regionCode', 'grade', 'serviceMode', 'listType'] as const) {
      const value = filters[key];
      if (value) (next as Record<string, string>)[key] = value;
    }
    void load(next);
  }

  function resetFilters() {
    setFilters(emptyFilters);
    void load(emptyFilters);
  }

  return (
    <div className="mini-app">
      <header className="mini-topbar">
        <div className="mini-brand"><span>师</span><strong>师遇</strong></div>
        <div className="mini-top-actions">
          <span className={`mini-api-dot mini-api-${props.apiStatus}`} />
          <span className="mini-role-badge">教员</span>
          <button className="mini-avatar" onClick={props.onLogout}>退出</button>
        </div>
      </header>
      <main className="mini-main">
        <section className="mini-hero mini-hall-hero">
          <div>
            <p className="mini-eyebrow">教员工作台 · 需求大厅</p>
            <h1>看看有哪些学生正在等待好老师</h1>
            <p>这里只展示状态为「已发布」且区域 × 科目运营开关开启的需求，家长与孩子信息已脱敏。</p>
          </div>
          <div className="mini-hero-card">
            <span className="mini-card-label">可浏览需求</span>
            <strong>{result ? `${result.total} 条` : '—'}</strong>
            <div className="mini-progress"><i /></div>
            <small>{result?.total ? '按最近更新排序' : '调整筛选条件试试'}</small>
          </div>
        </section>

        {listingLoading && !listing && !guardError && (
          <p className="mini-empty">正在查询上架状态…</p>
        )}

        {guardError && (
          <section className="mini-hall-guard" role="alert">
            <strong>暂不能浏览需求大厅</strong>
            <p>{guardError}</p>
          </section>
        )}

        {!listingLoading && listing && !listing.listed && (
          <section className="mini-listing-status mini-listing-status--blocked" role="alert">
            <strong>暂未上架，不能浏览需求大厅</strong>
            <p>请先满足以下条件，系统会在校验通过后自动为你上架：</p>
            <ul className="mini-listing-reasons">
              {listing.reasons.map((reason) => <li key={reason.code}>{reason.message}</li>)}
            </ul>
            <dl className="mini-listing-check">
              <div><dt>账号状态</dt><dd>{listing.accountStatus}</dd></div>
              <div><dt>认证状态</dt><dd>{listing.certificationStatus}</dd></div>
              {listing.missingProfileFieldLabels.length > 0 && (
                <div><dt>待补齐资料</dt><dd>{listing.missingProfileFieldLabels.join('、')}</dd></div>
              )}
            </dl>
            <button className="mini-text-button" type="button" onClick={refreshListing}>重新检查上架状态</button>
          </section>
        )}

        {listing?.listed && (
          <>
            <section className="mini-listing-status mini-listing-status--ok" aria-label="上架状态">
              <strong>已上架</strong>
              <p>账号状态正常、教员认证已通过、简历必填项完整，可浏览已发布需求并投递。</p>
            </section>

            {actionError && (
              <section className="mini-auth-error" role="alert">
                <strong>操作未完成</strong>
                <p>{actionError}</p>
              </section>
            )}
            {actionMessage && (
              <section className="mini-listing-status mini-listing-status--ok" role="status">
                <strong>操作成功</strong>
                <p>{actionMessage}</p>
              </section>
            )}
            {appsError && (
              <section className="mini-auth-error" role="alert">
                <strong>我的投递加载失败</strong>
                <p>{appsError}</p>
              </section>
            )}

            <form className="mini-hall-filters" onSubmit={applyFilters}>
              <label>状态
                <select value={filters.status ?? ''} onChange={(event) => setFilters({ ...filters, status: event.target.value as RequirementHallFilters['status'] })}>
                  <option value="已发布">已发布</option>
                </select>
              </label>
              <label>科目
                <select value={filters.subjectCode ?? ''} onChange={(event) => setFilters({ ...filters, subjectCode: event.target.value || undefined })}>
                  <option value="">全部科目</option>
                  {subjects.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
                </select>
              </label>
              <label>区域
                <select value={filters.regionCode ?? ''} onChange={(event) => setFilters({ ...filters, regionCode: event.target.value || undefined })}>
                  <option value="">全部区域</option>
                  {regions.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
                </select>
              </label>
              <label>年级
                <select value={filters.grade ?? ''} onChange={(event) => setFilters({ ...filters, grade: event.target.value || undefined })}>
                  <option value="">全部年级</option>
                  {grades.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label>服务方式
                <select value={filters.serviceMode ?? ''} onChange={(event) => setFilters({ ...filters, serviceMode: event.target.value as RequirementHallFilters['serviceMode'] || undefined })}>
                  <option value="">不限</option>
                  {serviceModes.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <label>需求类型
                <select value={filters.listType ?? ''} onChange={(event) => setFilters({ ...filters, listType: event.target.value as RequirementHallFilters['listType'] || undefined })}>
                  <option value="">不限</option>
                  {listTypes.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </label>
              <div className="mini-hall-filter-actions">
                <button className="mini-primary" type="submit" disabled={loading}>{loading ? '加载中…' : '筛选'}</button>
                <button className="mini-text-button" type="button" onClick={resetFilters} disabled={loading}>重置</button>
              </div>
            </form>

            {error && (
              <section className={forbidden ? 'mini-hall-guard' : 'mini-auth-error'} role="alert">
                <strong>{forbidden ? '暂不能浏览需求大厅' : '需求大厅加载失败'}</strong>
                <p>{error}</p>
              </section>
            )}

            {loading && !result && <p className="mini-empty">正在加载需求大厅…</p>}
            {!loading && !error && result && result.items.length === 0 && (
              <p className="mini-empty">当前筛选条件下没有可浏览的需求，调整筛选试试。</p>
            )}
            {result && result.items.length > 0 && (
              <section className="mini-hall-list" aria-label="需求列表">
                {result.items.map((item) => {
                  const application = latestByRequirement[item.id];
                  const pendingApply = pendingKey === `apply:${item.id}`;
                  const canReapply = !application || application.status === '已撤回' || application.status === '已退出';
                  return (
                  <article className="mini-hall-card" key={item.id}>
                    <div className="mini-hall-card-head">
                      <div>
                        <strong>{item.subjectName} · {item.grade}</strong>
                        <small>{item.regionName} · {item.serviceMode} · {item.listType}</small>
                      </div>
                      <div className="mini-application-status">
                        <StatusPill tone="success">{item.status}</StatusPill>
                        {application && <StatusPill tone={applicationTone(application.status)}>我的投递：{application.status}</StatusPill>}
                      </div>
                    </div>
                    <dl className="mini-hall-stats">
                      <div><dt>课时费</dt><dd>{item.hourlyRate != null ? `${formatYuan(item.hourlyRate)}/小时` : '面议（报价单）'}</dd></div>
                      <div><dt>每次课时</dt><dd>{item.sessionHours} 小时</dd></div>
                      <div><dt>每周频次</dt><dd>每周 {item.weeklyFreq} 次</dd></div>
                      <div><dt>总课次数</dt><dd>{item.totalSessions} 次</dd></div>
                    </dl>
                    {application?.rejectReason && (
                      <p className="mini-application-note">拒绝原因：{application.rejectReason}</p>
                    )}
                    {application?.status === '待审' && (
                      <div className="mini-application-actions">
                        <button className="mini-action-button" type="button" onClick={() => withdraw(application)} disabled={pendingKey !== ''}>
                          {pendingKey === `withdraw:${application.id}` ? '撤回中…' : '撤回投递'}
                        </button>
                      </div>
                    )}
                    {application?.status === '通过' && (
                      <div className="mini-application-actions">
                        <button className="mini-action-button" type="button" onClick={() => exitCandidate(application)} disabled={pendingKey !== ''}>
                          {pendingKey === `exit:${application.id}` ? '退出中…' : '退出候选'}
                        </button>
                      </div>
                    )}
                    {canReapply && (
                      <form className="mini-application-form" onSubmit={(event) => { event.preventDefault(); applyToRequirement(item); }}>
                        {item.hourlyRate == null && (
                          <label>我的报价（元/小时）
                            <input
                              type="number"
                              min="20"
                              max="500"
                              step="1"
                              placeholder="20-500"
                              value={quoteInputs[item.id] ?? ''}
                              onChange={(event) => setQuoteInputs({ ...quoteInputs, [item.id]: event.target.value })}
                            />
                          </label>
                        )}
                        <label>自我推荐（选填，50 字以内）
                          <input
                            type="text"
                            maxLength={50}
                            placeholder="一句话介绍你的教学优势"
                            value={messageInputs[item.id] ?? ''}
                            onChange={(event) => setMessageInputs({ ...messageInputs, [item.id]: event.target.value })}
                          />
                        </label>
                        <button className="mini-primary" type="submit" disabled={pendingKey !== ''}>
                          {pendingApply ? '投递中…' : application ? '重新投递' : '投递'}
                        </button>
                      </form>
                    )}
                    <footer className="mini-hall-card-foot">
                      <span>已脱敏展示 · 不含家长与孩子信息</span>
                      <span>{formatUpdatedAt(item.updatedAt)}</span>
                    </footer>
                  </article>
                  );
                })}
              </section>
            )}

            <div className="mini-section-head">
              <h2>我的投递</h2>
              <button className="mini-text-button" type="button" onClick={() => void loadApplications()} disabled={pendingKey !== ''}>刷新</button>
            </div>
            {applications.length === 0 ? (
              <p className="mini-empty">还没有投递记录，在上方需求卡片中点击「投递」。</p>
            ) : (
              <section className="mini-hall-list" aria-label="我的投递">
                {applications.map((application) => (
                  <article className="mini-hall-card" key={application.id}>
                    <div className="mini-hall-card-head">
                      <div>
                        <strong>{application.requirement.subjectName ?? '需求'} · {application.requirement.grade ?? ''}</strong>
                        <small>{application.requirement.regionName ?? ''} · {application.requirement.serviceMode ?? ''} · 需求状态：{application.requirement.status}</small>
                      </div>
                      <StatusPill tone={applicationTone(application.status)}>{application.status}</StatusPill>
                    </div>
                    <dl className="mini-hall-stats">
                      <div><dt>我的报价</dt><dd>{application.quotedRate != null ? `${formatYuan(application.quotedRate)}/小时` : '—'}</dd></div>
                      <div><dt>自我推荐</dt><dd className="mini-application-message">{application.message || '未填写'}</dd></div>
                      <div><dt>投递时间</dt><dd>{formatUpdatedAt(application.createdAt)}</dd></div>
                      <div><dt>最近更新</dt><dd>{formatUpdatedAt(application.updatedAt)}</dd></div>
                    </dl>
                    {application.rejectReason && (
                      <p className="mini-application-note">拒绝原因：{application.rejectReason}</p>
                    )}
                    {application.status === '待审' && (
                      <div className="mini-application-actions">
                        <button className="mini-action-button" type="button" onClick={() => withdraw(application)} disabled={pendingKey !== ''}>
                          {pendingKey === `withdraw:${application.id}` ? '撤回中…' : '撤回投递'}
                        </button>
                      </div>
                    )}
                    {application.status === '通过' && (
                      <div className="mini-application-actions">
                        <button className="mini-action-button" type="button" onClick={() => exitCandidate(application)} disabled={pendingKey !== ''}>
                          {pendingKey === `exit:${application.id}` ? '退出中…' : '退出候选'}
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
