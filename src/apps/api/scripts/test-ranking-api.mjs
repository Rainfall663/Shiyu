import assert from 'node:assert/strict';
import { generateTotp } from '@shiyu/auth';
import { NEW_STATE, resolveTransition } from '@shiyu/state-machine';
import { createNestApp } from '../dist/nest/bootstrap.js';
import { ApiContextService } from '../dist/nest/context.service.js';

process.env.AUTH_PHONE_ENCRYPTION_KEY_HEX = '01'.repeat(32);
process.env.AUTH_PHONE_INDEX_KEY_HEX = '02'.repeat(32);
process.env.AUTH_JWT_SECRET = 'nest-api-ranking-test-secret-012345678901234567890';
process.env.ADMIN_LOGIN = 'admin@example.test';
process.env.ADMIN_PASSWORD = 'CorrectHorseBattery12!';
process.env.ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
process.env.ADMIN_USER_ID = '00000000-0000-4000-8000-000000000010';
process.env.ADMIN_DEPUTY_LOGIN = 'deputy@example.test';
process.env.ADMIN_DEPUTY_PASSWORD = 'DeputyHorseBattery12!';
process.env.ADMIN_DEPUTY_USER_ID = '00000000-0000-4000-8000-000000000011';
process.env.AUTH_STATE_STORE = 'memory';
process.env.USER_STORE = 'memory';
process.env.RANKING_TIMEOUT_MS = '1000';
process.env.RANKING_RETRY_DELAY_MS = '5';
process.env.RANKING_RETRY_WINDOW_MS = '5000';

// 统一状态机：L4 ranking 的创建、完成、降级、重试、耗尽和存档只允许约定角色。
{
  assert.equal(resolveTransition({ entity: 'ranking', from: NEW_STATE, event: 'trigger', actor: 'admin' }).to, '运行中');
  assert.equal(resolveTransition({ entity: 'ranking', from: '运行中', event: 'complete', actor: 'system' }).to, '已完成');
  assert.equal(resolveTransition({ entity: 'ranking', from: '运行中', event: 'degrade', actor: 'system' }).to, '降级');
  assert.equal(resolveTransition({ entity: 'ranking', from: '降级', event: 'retry', actor: 'system' }).to, '运行中');
  assert.equal(resolveTransition({ entity: 'ranking', from: '降级', event: 'exhaust', actor: 'system' }).to, '失败');
  assert.equal(resolveTransition({ entity: 'ranking', from: '失败', event: 'archive', actor: 'system' }).to, '已存档');
  assert.throws(() => resolveTransition({ entity: 'ranking', from: NEW_STATE, event: 'trigger', actor: 'teacher' }), /Invalid state transition/);
  assert.throws(() => resolveTransition({ entity: 'ranking', from: '运行中', event: 'retry', actor: 'system' }), /Invalid state transition/);
  assert.throws(() => resolveTransition({ entity: 'ranking', from: '降级', event: 'complete', actor: 'system' }), /Invalid state transition/);
}

const app = await createNestApp();
await app.listen(0, '127.0.0.1');
const address = app.getHttpServer().address();
const base = `http://127.0.0.1:${address.port}`;
const apiContext = app.get(ApiContextService).get();

const request = (method, path, body, token, headers = {}) => fetch(`${base}${path}`, {
  method,
  headers: {
    'content-type': 'application/json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...headers
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) })
});
const get = (path, token) => request('GET', path, undefined, token);
const post = (path, body, token, headers) => request('POST', path, body, token, headers);
const patch = (path, body, token) => request('PATCH', path, body, token);

async function expectError(response, status, code) {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  if (code) assert.equal(body.code, code, JSON.stringify(body));
  return body;
}

async function register(phone, role) {
  const requested = await post('/auth/request-code', { phone });
  assert.equal(requested.status, 201);
  const registered = await post('/auth/register', {
    phone,
    code: '123456',
    role,
    consent: { userAgreement: true, privacyPolicy: true, disclaimer: true }
  });
  assert.equal(registered.status, 201, JSON.stringify(await registered.clone().json()));
  const body = await registered.json();
  return { token: body.data.accessToken, userId: body.data.user.id };
}

async function createRequirement(parentToken, context, fields, publish = true) {
  const child = await post('/children', { displayName: `${context}孩子`, ageScope: '未成年人' }, parentToken);
  assert.equal(child.status, 201);
  const childBody = await child.json();
  const consent = await post(`/children/${childBody.data.id}/consents`, { textVersion: 'guardian-consent-v1', consentScope: { purpose: '需求发布', dataScope: ['需求匹配'] } }, parentToken);
  assert.equal(consent.status, 201);
  const consentBody = await consent.json();
  const draft = await post('/requirements/drafts', { childProfileId: childBody.data.id, guardianConsentId: consentBody.data.id, learnerAgeScope: '未成年人' }, parentToken);
  assert.equal(draft.status, 201);
  const draftBody = await draft.json();
  const updated = await patch(`/requirements/drafts/${draftBody.data.id}`, fields, parentToken);
  assert.equal(updated.status, 200, JSON.stringify(await updated.clone().json()));
  if (publish) {
    const published = await post(`/requirements/drafts/${draftBody.data.id}/publish`, {}, parentToken);
    assert.equal(published.status, 201);
  }
  return draftBody.data.id;
}

const profile = {
  subjects: ['subject_math'],
  gradeRange: ['高中'],
  serviceModes: ['上门'],
  availability: ['周六上午', '周日下午'],
  regionCode: 'region_tianjin_nankai',
  expectedPrice: 12000,
  schoolTags: ['师范类'],
  education: '临江大学 数学 硕士',
  experience: '3年经验',
  bio: '高中数学教员'
};

let adminToken = '';

async function onboardTeacher(phone, realName, idCardHash) {
  const teacher = await register(phone, '教员');
  const certification = await post('/teacher/certification', {
    realName, school: '临江大学', major: '数学', degree: '硕士',
    idCardHash, idCardKey: `private/teacher/${phone}`
  }, teacher.token);
  assert.equal(certification.status, 201);
  const certificationBody = await certification.json();
  const reviewed = await post(`/admin/teacher-certifications/${certificationBody.data.id}/review`, { decision: '通过' }, adminToken);
  assert.equal(reviewed.status, 201);
  const saved = await patch('/teacher/profile', profile, teacher.token);
  assert.equal(saved.status, 200);
  return teacher;
}

const baseFields = {
  subjectCode: 'subject_math',
  grade: '高中',
  regionCode: 'region_tianjin_nankai',
  serviceMode: '上门',
  listType: '频课',
  hourlyRate: 12000,
  sessionHours: 2,
  weeklyFreq: 2,
  totalSessions: 8,
  timeReq: [{ dow: 6, start: '09:00', end: '12:00' }, { dow: 7, start: '14:00', end: '18:00' }],
  detail: '高中数学函数与竞赛辅导'
};

try {
  const parent = await register('13900002001', '家长');
  const adminLogin = await post('/admin/login', {
    login: 'admin@example.test', password: 'CorrectHorseBattery12!', totpCode: generateTotp('JBSWY3DPEHPK3PXP')
  });
  assert.equal(adminLogin.status, 201);
  adminToken = (await adminLogin.json()).data.accessToken;
  const deputyLogin = await post('/admin/login', {
    login: 'deputy@example.test', password: 'DeputyHorseBattery12!', totpCode: generateTotp('JBSWY3DPEHPK3PXP')
  });
  assert.equal(deputyLogin.status, 201);
  const deputyToken = (await deputyLogin.json()).data.accessToken;

  const reqA = await createRequirement(parent.token, '精排', baseFields);
  const teacherA = await onboardTeacher('13900002011', '李老师', 'a1'.repeat(32));
  const teacherB = await onboardTeacher('13900002012', '王老师', 'b2'.repeat(32));
  const teacherC = await onboardTeacher('13900002013', '赵老师', 'c3'.repeat(32));

  const apply = async (teacher, requirementId, key) => {
    const response = await post(`/teacher/requirements/${requirementId}/applications`, { clientRequestId: key, message: '可试课' }, teacher.token);
    assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
    return (await response.json()).data;
  };
  const appA = await apply(teacherA, reqA, 'rank-apply-a');
  const appB = await apply(teacherB, reqA, 'rank-apply-b');
  assert.equal(appB.status, '待审');
  const approvedA = await post(`/admin/applications/${appA.id}/review`, { clientRequestId: 'rank-review-a', decision: '通过' }, adminToken);
  assert.equal(approvedA.status, 201);

  const runResponse = await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'rank-run-1' }, adminToken);
  assert.equal(runResponse.status, 201, JSON.stringify(await runResponse.clone().json()));
  const run = (await runResponse.json()).data.run;
  const originalRun = JSON.parse(JSON.stringify(run));
  const originalCandidates = (await (await get(`/admin/matches/runs/${run.id}/candidates`, adminToken)).json()).data.items;
  assert.equal(originalCandidates.length, 3);

  // 权限拒绝：匿名 401，家长/教员/副管理员 403。
  await expectError(await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: 'perm-anon' }), 401, 'UNAUTHORIZED');
  await expectError(await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: 'perm-parent' }, parent.token), 403, 'FORBIDDEN');
  await expectError(await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: 'perm-teacher' }, teacherA.token), 403, 'FORBIDDEN');
  await expectError(await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: 'perm-deputy' }, deputyToken), 403, 'FORBIDDEN');
  await expectError(await get(`/admin/matches/runs/${run.id}/ranking`), 401, 'UNAUTHORIZED');
  await expectError(await get(`/admin/matches/runs/${run.id}/ranking`, parent.token), 403, 'FORBIDDEN');
  await expectError(await get(`/admin/matches/runs/${run.id}/ranking`, deputyToken), 403, 'FORBIDDEN');
  // 参数与存在性校验。
  await expectError(await post(`/admin/matches/runs/not-a-uuid/ranking`, { clientRequestId: 'v-1' }, adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await post(`/admin/matches/runs/${run.id}/ranking`, {}, adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: 'v-2', extra: true }, adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await post(`/admin/matches/runs/${crypto.randomUUID()}/ranking`, { clientRequestId: 'v-3' }, adminToken), 404, 'NOT_FOUND');
  await expectError(await get('/admin/matches/runs/not-a-uuid/ranking', adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await get(`/admin/matches/runs/${crypto.randomUUID()}/ranking`, adminToken), 404, 'NOT_FOUND');
  // 运行状态冲突：仅已完成运行可以精排。
  const running = await apiContext.matchRunRepository.beginRun({
    requirementId: reqA, inputVersion: 9001, paramSnapshot: { snapshotHash: 'running-rank-test' },
    snapshotHash: 'running-rank-test', embeddingModel: 'fixture-embedding-1024', llmModel: null,
    status: '运行中', dedupMinutes: 0
  });
  await expectError(await post(`/admin/matches/runs/${running.run.id}/ranking`, { clientRequestId: 'v-running' }, adminToken), 409, 'CONFLICT');
  const runningStatus = await get(`/admin/matches/runs/${running.run.id}/ranking`, adminToken);
  assert.equal(runningStatus.status, 200);
  assert.equal((await runningStatus.json()).data.current, null);
  assert.equal(apiContext.audit.entries.filter((entry) => entry.action === 'LLM_RANKING_TRIGGER').length, 0);

  // 成功路径：MockLlmProvider 返回理由，原始 L1-L3 候选与 paramSnapshot 原键保持不变。
  let providerCalls = 0;
  const defaultProvider = apiContext.llm;
  apiContext.llm = {
    run: async (input) => { providerCalls += 1; return defaultProvider.run(input); }
  };
  const ranked = await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: 'rank-success-1' }, adminToken);
  assert.equal(ranked.status, 202, JSON.stringify(await ranked.clone().json()));
  const rankedBody = (await ranked.json()).data;
  assert.equal(rankedBody.applied, true);
  assert.equal(rankedBody.reused, false);
  assert.equal(rankedBody.task.status, '已完成');
  assert.equal(rankedBody.task.degraded, false);
  assert.equal(rankedBody.task.reasonMode, 'llm');
  assert.equal(rankedBody.task.model, 'mock-llm-rerank-1.0');
  assert.equal(rankedBody.task.retryCount, 0);
  assert.equal(rankedBody.task.maxRetries, 2);
  assert.equal(rankedBody.task.archived, false);
  assert.equal(rankedBody.task.rankingVersion, 'l4-1.0.0');
  assert.equal(rankedBody.task.templateVersion, 'l4-template-1.0.0');
  assert.equal(rankedBody.task.inputSnapshotHash.length, 64);
  assert.equal(rankedBody.task.candidateSnapshotHash.length, 64);
  assert.equal(rankedBody.task.results.length, originalCandidates.length);
  assert.ok(rankedBody.task.results.every((item) => typeof item.reason === 'string' && [...item.reason].length <= 30));
  assert.ok(rankedBody.task.results.every((item) => Number.isInteger(item.finalRank) && Number.isInteger(item.baseRank)));
  assert.equal(providerCalls, 1);

  const afterCandidates = (await (await get(`/admin/matches/runs/${run.id}/candidates`, adminToken)).json()).data.items;
  assert.deepEqual(afterCandidates, originalCandidates);
  const afterRunResponse = await get(`/admin/matches/runs/${run.id}`, adminToken);
  assert.equal(afterRunResponse.status, 200);
  const afterRun = (await afterRunResponse.json()).data.run;
  assert.equal(afterRun.llmModel, null);
  assert.deepEqual(afterRun.paramSnapshot.l4Ranking.current.taskId, rankedBody.task.taskId);
  for (const key of ['pipelineVersion', 'config', 'mappingVersions', 'requirement', 'snapshotHash', 'teacherSnapshotHash', 'embeddingModel', 'llmModel']) {
    assert.deepEqual(afterRun.paramSnapshot[key], originalRun.paramSnapshot[key]);
  }

  // 查询当前结果与存档。
  const statusResponse = await get(`/admin/matches/runs/${run.id}/ranking`, adminToken);
  assert.equal(statusResponse.status, 200);
  const statusBody = (await statusResponse.json()).data;
  assert.equal(statusBody.runId, run.id);
  assert.equal(statusBody.current.taskId, rankedBody.task.taskId);
  assert.deepEqual(statusBody.archive, []);
  assert.equal(statusBody.total, 1);

  // 幂等重放与同快照缓存：同 clientRequestId 重放原结果，不同 key 同快照命中缓存，不再调用 Provider。
  const replay = await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: 'rank-success-1' }, adminToken);
  assert.equal(replay.status, 202);
  const replayBody = (await replay.json()).data;
  assert.equal(replayBody.task.taskId, rankedBody.task.taskId);
  assert.equal(replayBody.reused, false);
  const cached = await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: 'rank-success-2' }, adminToken);
  assert.equal(cached.status, 202);
  const cachedBody = (await cached.json()).data;
  assert.equal(cachedBody.task.taskId, rankedBody.task.taskId);
  assert.equal(cachedBody.reused, true);
  assert.equal(cachedBody.applied, true);
  assert.equal(providerCalls, 1);
  // 同一幂等键用于不同运行 -> 409 IDEMPOTENCY_HIT。
  await expectError(await post(`/admin/matches/runs/${running.run.id}/ranking`, { clientRequestId: 'rank-success-1' }, adminToken), 409, 'IDEMPOTENCY_HIT');
  // Header 幂等键。
  const headerReplay = await post(`/admin/matches/runs/${run.id}/ranking`, undefined, adminToken, { 'x-client-request-id': 'rank-success-1' });
  assert.equal(headerReplay.status, 202);
  assert.equal((await headerReplay.json()).data.reused, false);
  await expectError(await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: '' }, adminToken, { 'x-client-request-id': 'rank-header-invalid' }), 400, 'VALIDATION_ERROR');

  // 审计：权限快照解析自主管理员策略。
  const rankingAudits = apiContext.audit.entries.filter((entry) => entry.action === 'LLM_RANKING_TRIGGER');
  assert.ok(rankingAudits.length >= 1);
  const auditSnapshot = JSON.parse(rankingAudits[0].permissionSnapshot);
  assert.deepEqual(auditSnapshot.permissions, ['MATCH_RUN_TRIGGER', 'MATCH_RUN_VIEW', 'LLM_RANKING_TRIGGER', 'LLM_RANKING_VIEW']);
  assert.equal(auditSnapshot.checkedPermission, 'LLM_RANKING_TRIGGER');
  assert.equal(auditSnapshot.adminLevel, '主管理员');
  assert.equal(auditSnapshot.policy, 'MATCH_RUN_POLICIES');
  assert.equal(auditSnapshot.decision, 'ALLOW');
  assert.equal(rankingAudits[0].targetType, 'match_run');
  assert.equal(rankingAudits[0].targetId, run.id);
  assert.equal(JSON.parse(rankingAudits[0].afterVal).taskId, rankedBody.task.taskId);

  // 候选快照变化：新结果只存档，不覆盖旧 current，也不改原 L1-L3 候选。
  const mutableCandidate = apiContext.matchRunRepository.candidates.find((item) => item.runId === run.id);
  mutableCandidate.totalScore = Number(mutableCandidate.totalScore) - 1;
  const candidatesAfterMutation = JSON.parse(JSON.stringify(apiContext.matchRunRepository.candidates.filter((item) => item.runId === run.id)));
  const changed = await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: 'rank-snapshot-changed' }, adminToken);
  assert.equal(changed.status, 202, JSON.stringify(await changed.clone().json()));
  const changedBody = (await changed.json()).data;
  assert.equal(changedBody.reused, false);
  assert.equal(changedBody.applied, false);
  assert.equal(changedBody.task.archived, true);
  assert.equal(changedBody.task.status, '已存档');
  assert.notEqual(changedBody.task.taskId, rankedBody.task.taskId);
  assert.notEqual(changedBody.task.candidateSnapshotHash, rankedBody.task.candidateSnapshotHash);
  assert.equal(changedBody.task.inputSnapshotHash, rankedBody.task.inputSnapshotHash);
  const changedStatus = (await (await get(`/admin/matches/runs/${run.id}/ranking`, adminToken)).json()).data;
  assert.equal(changedStatus.current.taskId, rankedBody.task.taskId);
  assert.deepEqual(changedStatus.current.results, rankedBody.task.results);
  assert.ok(changedStatus.archive.some((task) => task.taskId === changedBody.task.taskId && task.archived === true));
  assert.equal(changedStatus.total, changedStatus.archive.length + 1);
  assert.deepEqual(JSON.parse(JSON.stringify(apiContext.matchRunRepository.candidates.filter((item) => item.runId === run.id))), candidatesAfterMutation);
  // 再次触发相同变化后快照：命中 archive 缓存，不新增任务。
  const changedCached = await post(`/admin/matches/runs/${run.id}/ranking`, { clientRequestId: 'rank-snapshot-changed-2' }, adminToken);
  assert.equal(changedCached.status, 202);
  const changedCachedBody = (await changedCached.json()).data;
  assert.equal(changedCachedBody.task.taskId, changedBody.task.taskId);
  assert.equal(changedCachedBody.reused, true);
  assert.equal(changedCachedBody.applied, false);

  // 3 秒超时模板（测试缩短到 25ms）+ 后台最多重试 2 次 + 失败降级模板。
  const reqTimeout = await createRequirement(parent.token, '超时', { ...baseFields, detail: '高中数学超时测试' });
  const timeoutRun = (await (await post('/admin/matches/runs', { requirementId: reqTimeout, clientRequestId: 'rank-timeout-run' }, adminToken)).json()).data.run;
  assert.equal(timeoutRun.status, '已完成');
  process.env.RANKING_TIMEOUT_MS = '25';
  process.env.RANKING_RETRY_DELAY_MS = '5';
  process.env.RANKING_RETRY_WINDOW_MS = '5000';
  let timeoutCalls = 0;
  apiContext.llm = { run: () => { timeoutCalls += 1; return new Promise(() => {}); } };
  const startedAt = Date.now();
  const timedOut = await post(`/admin/matches/runs/${timeoutRun.id}/ranking`, { clientRequestId: 'rank-timeout-1' }, adminToken);
  const elapsed = Date.now() - startedAt;
  assert.equal(timedOut.status, 202, JSON.stringify(await timedOut.clone().json()));
  assert.ok(elapsed < 2000, `timeout template should return quickly, took ${elapsed}ms`);
  const timedOutBody = (await timedOut.json()).data;
  assert.equal(timedOutBody.task.status, '降级');
  assert.equal(timedOutBody.task.degraded, true);
  assert.equal(timedOutBody.task.reasonMode, 'template');
  assert.equal(timeoutCalls, 1);
  assert.ok(timedOutBody.task.results.every((item) => item.llmRank === null && item.finalRank === item.baseRank));
  assert.ok(timedOutBody.task.results.some((item) => item.reason.includes('匹配度较高')));
  assert.ok(timedOutBody.task.degradedFlags.includes('LLM_TIMEOUT_TEMPLATE'));
  await apiContext.rankingService.waitForIdle();
  const exhausted = (await (await get(`/admin/matches/runs/${timeoutRun.id}/ranking`, adminToken)).json()).data;
  assert.equal(exhausted.current.status, '失败');
  assert.equal(exhausted.current.retryCount, 2);
  assert.equal(exhausted.current.maxRetries, 2);
  assert.equal(exhausted.current.degraded, true);
  assert.equal(exhausted.current.reasonMode, 'template');
  assert.ok(exhausted.current.warnings.includes('LLM_RETRY_EXHAUSTED'));
  assert.ok(exhausted.current.results.every((item) => item.llmRank === null && item.finalRank === item.baseRank));
  assert.equal(timeoutCalls, 3);

  // 失败一次后后台重试成功：前台先返回模板降级，重试成功后状态变为已完成并写入 LLM 理由。
  const reqRetry = await createRequirement(parent.token, '重试', { ...baseFields, detail: '高中数学重试测试' });
  const retryRun = (await (await post('/admin/matches/runs', { requirementId: reqRetry, clientRequestId: 'rank-retry-run' }, adminToken)).json()).data.run;
  assert.equal(retryRun.status, '已完成');
  process.env.RANKING_TIMEOUT_MS = '1000';
  let retryCalls = 0;
  const candidateIdsByRun = (await (await get(`/admin/matches/runs/${retryRun.id}/candidates`, adminToken)).json()).data.items.map((item) => item.teacherId);
  apiContext.llm = {
    run: async () => {
      retryCalls += 1;
      if (retryCalls === 1) return { status: 'FAILED', error: 'provider down' };
      return {
        status: 'SUCCEEDED',
        payload: {
          model: 'retry-success-model',
          items: candidateIdsByRun.map((teacherId, index) => ({
            teacherId,
            reason: index === 0 ? '学科时间匹配，建议沟通' : '条件基本匹配，可以沟通',
            riskNotice: null
          }))
        }
      };
    }
  };
  const retried = await post(`/admin/matches/runs/${retryRun.id}/ranking`, { clientRequestId: 'rank-retry-success' }, adminToken);
  assert.equal(retried.status, 202, JSON.stringify(await retried.clone().json()));
  const retriedBody = (await retried.json()).data;
  assert.equal(retriedBody.task.status, '降级');
  assert.equal(retriedBody.task.degraded, true);
  assert.equal(retriedBody.task.reasonMode, 'template');
  await apiContext.rankingService.waitForIdle();
  const retriedStatus = (await (await get(`/admin/matches/runs/${retryRun.id}/ranking`, adminToken)).json()).data;
  assert.equal(retriedStatus.current.status, '已完成');
  assert.equal(retriedStatus.current.retryCount, 1);
  assert.equal(retriedStatus.current.degraded, false);
  assert.equal(retriedStatus.current.reasonMode, 'llm');
  assert.equal(retriedStatus.current.model, 'retry-success-model');
  assert.ok(retriedStatus.current.results.some((item) => item.reason === '学科时间匹配，建议沟通'));
  assert.equal(retryCalls, 2);

  // 后台重试等待期间候选快照变化：统一状态机将任务迁移为已存档并留痕，不写入旧快照结果。
  process.env.RANKING_RETRY_DELAY_MS = '80';
  const reqArchive = await createRequirement(parent.token, '运行中存档', { ...baseFields, detail: '高中数学运行中快照变化' });
  const archiveRun = (await (await post('/admin/matches/runs', { requirementId: reqArchive, clientRequestId: 'rank-archive-run' }, adminToken)).json()).data.run;
  let archiveProviderCalls = 0;
  apiContext.llm = { run: async () => { archiveProviderCalls += 1; return { status: 'FAILED' }; } };
  const archiveTrigger = await post(`/admin/matches/runs/${archiveRun.id}/ranking`, { clientRequestId: 'rank-archive-1' }, adminToken);
  assert.equal(archiveTrigger.status, 202, JSON.stringify(await archiveTrigger.clone().json()));
  const archiveTriggerBody = (await archiveTrigger.json()).data;
  assert.equal(archiveTriggerBody.task.status, '降级');
  const archiveCandidate = apiContext.matchRunRepository.candidates.find((item) => item.runId === archiveRun.id);
  archiveCandidate.totalScore = Number(archiveCandidate.totalScore) - 1;
  await apiContext.rankingService.waitForIdle();
  const archivedStatus = (await (await get(`/admin/matches/runs/${archiveRun.id}/ranking`, adminToken)).json()).data;
  assert.equal(archivedStatus.current, null);
  const archivedTask = archivedStatus.archive.find((task) => task.taskId === archiveTriggerBody.task.taskId);
  assert.ok(archivedTask);
  assert.equal(archivedTask.status, '已存档');
  assert.equal(archivedTask.archived, true);
  assert.ok(archivedTask.warnings.includes('SNAPSHOT_CHANGED_ARCHIVED'));
  assert.equal(archiveProviderCalls, 1);

  // 总重试窗口耗尽：窗口小于首次重试延迟时不得再调用 Provider，任务收敛为失败且 retryCount=0。
  process.env.RANKING_TIMEOUT_MS = '50';
  process.env.RANKING_RETRY_DELAY_MS = '200';
  process.env.RANKING_RETRY_WINDOW_MS = '30';
  const reqWindow = await createRequirement(parent.token, '重试窗口', { ...baseFields, detail: '高中数学重试窗口测试' });
  const windowRun = (await (await post('/admin/matches/runs', { requirementId: reqWindow, clientRequestId: 'rank-window-run' }, adminToken)).json()).data.run;
  let windowCalls = 0;
  apiContext.llm = { run: async () => { windowCalls += 1; return { status: 'FAILED' }; } };
  const windowTrigger = await post(`/admin/matches/runs/${windowRun.id}/ranking`, { clientRequestId: 'rank-window-1' }, adminToken);
  assert.equal(windowTrigger.status, 202, JSON.stringify(await windowTrigger.clone().json()));
  await apiContext.rankingService.waitForIdle();
  const windowStatus = (await (await get(`/admin/matches/runs/${windowRun.id}/ranking`, adminToken)).json()).data;
  assert.equal(windowStatus.current.status, '失败');
  assert.equal(windowStatus.current.retryCount, 0, 'retry window exhausted before any retry call');
  assert.ok(windowStatus.current.warnings.includes('LLM_RETRY_EXHAUSTED'));
  assert.equal(windowCalls, 1);

  // 缺少 paramSnapshot.snapshotHash 的回退分支：哈希排除 l4Ranking 自身，二次触发仍命中同快照缓存。
  process.env.RANKING_TIMEOUT_MS = '1000';
  process.env.RANKING_RETRY_DELAY_MS = '5';
  process.env.RANKING_RETRY_WINDOW_MS = '5000';
  apiContext.llm = defaultProvider;
  const reqFallback = await createRequirement(parent.token, '回退哈希', { ...baseFields, detail: '高中数学回退哈希测试' });
  const fallbackRun = (await (await post('/admin/matches/runs', { requirementId: reqFallback, clientRequestId: 'rank-fallback-run' }, adminToken)).json()).data.run;
  const storedFallbackRun = apiContext.matchRunRepository.runs.find((item) => item.id === fallbackRun.id);
  delete storedFallbackRun.paramSnapshot.snapshotHash;
  const fallbackFirst = await post(`/admin/matches/runs/${fallbackRun.id}/ranking`, { clientRequestId: 'rank-fallback-1' }, adminToken);
  assert.equal(fallbackFirst.status, 202, JSON.stringify(await fallbackFirst.clone().json()));
  const fallbackFirstBody = (await fallbackFirst.json()).data;
  assert.ok(storedFallbackRun.paramSnapshot.l4Ranking);
  const fallbackSecond = await post(`/admin/matches/runs/${fallbackRun.id}/ranking`, { clientRequestId: 'rank-fallback-2' }, adminToken);
  assert.equal(fallbackSecond.status, 202, JSON.stringify(await fallbackSecond.clone().json()));
  const fallbackSecondBody = (await fallbackSecond.json()).data;
  assert.equal(fallbackSecondBody.task.taskId, fallbackFirstBody.task.taskId);
  assert.equal(fallbackSecondBody.reused, true);

  // 回退到默认 Provider，避免影响 finally。
  apiContext.llm = defaultProvider;
  console.log('LLM async ranking Nest API tests passed (permissions, timeout template, retries, cache, archive, audit)');
} finally {
  await apiContext.rankingService.waitForIdle().catch(() => undefined);
  await app.close();
}
