import assert from 'node:assert/strict';
import { generateTotp } from '@shiyu/auth';
import { NEW_STATE, resolveTransition } from '@shiyu/state-machine';
import { createNestApp } from '../dist/nest/bootstrap.js';
import { ApiContextService } from '../dist/nest/context.service.js';

process.env.AUTH_PHONE_ENCRYPTION_KEY_HEX = '01'.repeat(32);
process.env.AUTH_PHONE_INDEX_KEY_HEX = '02'.repeat(32);
process.env.AUTH_JWT_SECRET = 'nest-api-matching-test-secret-012345678901234567890';
process.env.ADMIN_LOGIN = 'admin@example.test';
process.env.ADMIN_PASSWORD = 'CorrectHorseBattery12!';
process.env.ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
process.env.ADMIN_USER_ID = '00000000-0000-4000-8000-000000000010';
process.env.ADMIN_DEPUTY_LOGIN = 'deputy@example.test';
process.env.ADMIN_DEPUTY_PASSWORD = 'DeputyHorseBattery12!';
process.env.ADMIN_DEPUTY_USER_ID = '00000000-0000-4000-8000-000000000011';
process.env.AUTH_STATE_STORE = 'memory';
process.env.USER_STORE = 'memory';

// 统一状态机：matchRun 的创建/完成/失败/取消只允许文档约定的角色。
{
  assert.equal(resolveTransition({ entity: 'matchRun', from: NEW_STATE, event: 'trigger', actor: 'admin' }).to, '运行中');
  assert.equal(resolveTransition({ entity: 'matchRun', from: '运行中', event: 'complete', actor: 'system' }).to, '已完成');
  assert.equal(resolveTransition({ entity: 'matchRun', from: '运行中', event: 'fail', actor: 'admin' }).to, '失败');
  assert.equal(resolveTransition({ entity: 'matchRun', from: '运行中', event: 'cancel', actor: 'admin' }).to, '已取消');
  assert.throws(() => resolveTransition({ entity: 'matchRun', from: NEW_STATE, event: 'trigger', actor: 'teacher' }), /Invalid state transition/);
  assert.throws(() => resolveTransition({ entity: 'matchRun', from: '运行中', event: 'complete', actor: 'admin' }), /Invalid state transition/);
  assert.throws(() => resolveTransition({ entity: 'matchRun', from: '运行中', event: 'cancel', actor: 'teacher' }), /Invalid state transition/);
  assert.throws(() => resolveTransition({ entity: 'matchRun', from: '已完成', event: 'complete', actor: 'system' }), /Invalid state transition/);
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
const json = (response) => response.json();

async function expectError(response, status, code) {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  if (code) assert.equal(body.code, code, JSON.stringify(body));
  return body;
}

async function register(phone, role) {
  const requested = await post('/auth/request-code', { phone });
  if (requested.status !== 201) throw new Error(`request-code ${phone} failed: ${requested.status} ${await requested.text()}`);
  const registered = await post('/auth/register', {
    phone,
    code: '123456',
    role,
    consent: { userAgreement: true, privacyPolicy: true, disclaimer: true }
  });
  if (registered.status !== 201) throw new Error(`register ${phone} failed: ${registered.status} ${await registered.text()}`);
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
let adminUserId = '';

async function onboardTeacher(phone, realName, idCardHash) {
  const teacher = await register(phone, '教员');
  const certification = await post('/teacher/certification', {
    realName,
    school: '临江大学',
    major: '数学',
    degree: '硕士',
    idCardHash,
    idCardKey: `private/teacher/${phone}`
  }, teacher.token);
  assert.equal(certification.status, 201, JSON.stringify(await certification.clone().json()));
  const certificationBody = await certification.json();
  const reviewed = await post(`/admin/teacher-certifications/${certificationBody.data.id}/review`, { decision: '通过' }, adminToken);
  assert.equal(reviewed.status, 201);
  const saved = await patch('/teacher/profile', profile, teacher.token);
  assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  return teacher;
}

const auditEntries = () => apiContext.audit.entries.filter((entry) => entry.action === 'MATCH_RUN_TRIGGER');

try {
  const parent = await register('13900001001', '家长');
  const adminLogin = await post('/admin/login', {
    login: 'admin@example.test',
    password: 'CorrectHorseBattery12!',
    totpCode: generateTotp('JBSWY3DPEHPK3PXP')
  });
  assert.equal(adminLogin.status, 201);
  const adminData = (await adminLogin.json()).data;
  adminToken = adminData.accessToken;
  adminUserId = process.env.ADMIN_USER_ID;
  const deputyLogin = await post('/admin/login', {
    login: 'deputy@example.test',
    password: 'DeputyHorseBattery12!',
    totpCode: generateTotp('JBSWY3DPEHPK3PXP')
  });
  assert.equal(deputyLogin.status, 201);
  const deputyToken = (await deputyLogin.json()).data.accessToken;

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
    timeReq: [
      { dow: 6, start: '09:00', end: '12:00' },
      { dow: 7, start: '14:00', end: '18:00' }
    ],
    detail: '高中数学函数与竞赛辅导'
  };
  const reqA = await createRequirement(parent.token, '甲', baseFields);
  const reqDraft = await createRequirement(parent.token, '草稿', baseFields, false);
  const reqC = await createRequirement(parent.token, '并发', { ...baseFields, detail: '高中数学同步提升' });

  const teacherA = await onboardTeacher('13900001011', '李老师', '11'.repeat(32));
  const teacherB = await onboardTeacher('13900001012', '王老师', '22'.repeat(32));
  const teacherC = await onboardTeacher('13900001013', '赵老师', '33'.repeat(32));
  const teacherD = await onboardTeacher('13900001014', '钱老师', '44'.repeat(32));

  const apply = async (teacher, requirementId, key) => {
    const response = await post(`/teacher/requirements/${requirementId}/applications`, { clientRequestId: key, message: '可试课' }, teacher.token);
    assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
    return (await response.json()).data;
  };
  const appA = await apply(teacherA, reqA, 'match-apply-a');
  const appB = await apply(teacherB, reqA, 'match-apply-b');
  const appD = await apply(teacherD, reqA, 'match-apply-d');
  assert.equal(appB.status, '待审');
  const approvedA = await post(`/admin/applications/${appA.id}/review`, { clientRequestId: 'match-review-a', decision: '通过' }, adminToken);
  assert.equal(approvedA.status, 201);
  const rejectedD = await post(`/admin/applications/${appD.id}/review`, { clientRequestId: 'match-review-d', decision: '拒绝', reason: '不匹配' }, adminToken);
  assert.equal(rejectedD.status, 201);

  // 权限：仅正常状态管理员可以触发和查看匹配运行。
  await expectError(await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'perm-anon' }), 401, 'UNAUTHORIZED');
  await expectError(await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'perm-parent' }, parent.token), 403, 'FORBIDDEN');
  await expectError(await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'perm-teacher' }, teacherA.token), 403, 'FORBIDDEN');
  await expectError(await get(`/admin/matches/runs?requirementId=${reqA}`), 401, 'UNAUTHORIZED');
  await expectError(await get(`/admin/matches/runs?requirementId=${reqA}`, parent.token), 403, 'FORBIDDEN');
  await expectError(await get(`/admin/matches/runs?requirementId=${reqA}`, teacherA.token), 403, 'FORBIDDEN');
  await expectError(await get(`/admin/matches/runs/${crypto.randomUUID()}`, parent.token), 403, 'FORBIDDEN');
  await expectError(await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'perm-deputy' }, deputyToken), 403, 'FORBIDDEN');
  await expectError(await get('/admin/matches/runs', deputyToken), 403, 'FORBIDDEN');
  await expectError(await get(`/admin/matches/runs/${crypto.randomUUID()}`, deputyToken), 403, 'FORBIDDEN');
  await expectError(await get(`/admin/matches/runs/${crypto.randomUUID()}/candidates`, deputyToken), 403, 'FORBIDDEN');

  // 参数校验：需求 ID 必须是 UUID、clientRequestId 必填、未知字段拒绝。
  await expectError(await post('/admin/matches/runs', { requirementId: 'not-a-uuid', clientRequestId: 'v-1' }, adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await post('/admin/matches/runs', { requirementId: reqA }, adminToken), 400, 'VALIDATION_ERROR');
  // body 显式提供空值/空串/空白串时不得回退合法请求头，必须 400。
  await expectError(await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: '' }, adminToken, { 'x-client-request-id': 'header-fallback-invalid' }), 400, 'VALIDATION_ERROR');
  await expectError(await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: '   ' }, adminToken, { 'x-client-request-id': 'header-fallback-invalid' }), 400, 'VALIDATION_ERROR');
  await expectError(await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: null }, adminToken, { 'x-client-request-id': 'header-fallback-invalid' }), 400, 'VALIDATION_ERROR');
  await expectError(await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'v-unknown', extra: true }, adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await get('/admin/matches/runs?limit=0', adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await get('/admin/matches/runs?limit=51', adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await get('/admin/matches/runs?limit=abc', adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await get('/admin/matches/runs?requirementId=bad', adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await get('/admin/matches/runs/not-a-uuid', adminToken), 400, 'VALIDATION_ERROR');
  await expectError(await get(`/admin/matches/runs/${crypto.randomUUID()}`, adminToken), 404, 'NOT_FOUND');
  await expectError(await get(`/admin/matches/runs/${crypto.randomUUID()}/candidates`, adminToken), 404, 'NOT_FOUND');
  assert.equal(auditEntries().length, 0);

  // 需求状态与运营开关：草稿、不存在、区域×科目停用均拒绝且不写入运行。
  await expectError(await post('/admin/matches/runs', { requirementId: reqDraft, clientRequestId: 'draft-1' }, adminToken), 409, 'CONFLICT');
  await expectError(await post('/admin/matches/runs', { requirementId: crypto.randomUUID(), clientRequestId: 'missing-1' }, adminToken), 404, 'NOT_FOUND');
  const disabled = await post('/admin/region-subject-rules', { regionCode: 'region_tianjin_nankai', subjectCode: 'subject_math', enabled: false, reason: 'S04-03 匹配测试' }, adminToken);
  assert.equal(disabled.status, 201);
  await expectError(await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'rule-off-1' }, adminToken), 409, 'CONFLICT');
  const enabled = await post('/admin/region-subject-rules', { regionCode: 'region_tianjin_nankai', subjectCode: 'subject_math', enabled: true, reason: 'S04-03 匹配测试恢复' }, adminToken);
  assert.equal(enabled.status, 201);
  assert.equal(auditEntries().length, 0);
  assert.equal((await get(`/admin/matches/runs?requirementId=${reqA}`, adminToken).then(json)).data.total, 0);

  // 触发：已通过投递 100、待审 90、无投递 40；被拒投递排除，前 3 不降级。
  const triggered = await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'run-1' }, adminToken);
  assert.equal(triggered.status, 201, JSON.stringify(await triggered.clone().json()));
  const detail = (await triggered.json()).data;
  assert.equal(detail.reused, false);
  assert.equal(detail.run.requirementId, reqA);
  // 草稿创建 v1 → PATCH v2 → 发布 v3。
  assert.equal(detail.run.inputVersion, 3);
  assert.equal(detail.run.status, '已完成');
  assert.equal(typeof detail.run.completedAt, 'number');
  assert.equal(detail.run.embeddingModel, 'fixture-embedding-1024');
  assert.equal(detail.run.llmModel, null);
  assert.equal(detail.run.paramSnapshot.pipelineVersion, 'l1-l3-1.0.0');
  assert.equal(detail.run.paramSnapshot.embeddingModel, 'fixture-embedding-1024');
  assert.deepEqual(detail.run.paramSnapshot.config.weights, { subject: 35, time: 25, distance: 15, price: 10, will: 10, credit: 5 });
  assert.equal(detail.run.paramSnapshot.config.degradeThreshold, 3);
  assert.equal(detail.run.paramSnapshot.config.degradedDistanceKm, 40);
  assert.equal(detail.run.paramSnapshot.config.priceTolerance, 1.15);
  assert.equal(detail.run.paramSnapshot.requirement.id, reqA);
  assert.equal(detail.run.paramSnapshot.requirement.version, 3);
  assert.equal(detail.run.paramSnapshot.requirement.hourlyRate, 12000);
  assert.equal(detail.run.paramSnapshot.requirement.timeReq.length, 2);
  assert.equal(detail.run.paramSnapshot.mappingVersions.subjectCode, '1.0.0');
  assert.match(detail.run.paramSnapshot.teacherSnapshotHash, /^[0-9a-f]{64}$/);
  assert.equal(detail.run.paramSnapshot.teacherCount, 4);
  assert.ok('gitSha' in detail.run.paramSnapshot);
  assert.equal(typeof detail.run.paramSnapshot.snapshotHash, 'string');
  assert.equal(detail.run.paramSnapshot.snapshotHash.length, 64);
  assert.deepEqual(detail.run.paramSnapshot.result.degradation, []);
  assert.equal(typeof detail.run.paramSnapshot.result.counterfactuals.budgetPlus25Percent, 'number');
  assert.equal(detail.candidates.length, 3);
  assert.deepEqual(detail.candidates.map((candidate) => candidate.teacherId), [teacherA.userId, teacherB.userId, teacherC.userId]);
  assert.deepEqual(detail.candidates.map((candidate) => candidate.finalRank), [1, 2, 3]);
  assert.deepEqual(detail.candidates.map((candidate) => candidate.sawRank), [1, 2, 3]);
  const [first, second, third] = detail.candidates;
  assert.ok(first.totalScore > second.totalScore && second.totalScore > third.totalScore);
  assert.equal(first.subscores.s_will, 100);
  assert.equal(second.subscores.s_will, 90);
  assert.equal(third.subscores.s_will, 40);
  assert.equal(first.subscores.s_subj, 100);
  assert.equal(first.subscores.s_time, 100);
  assert.equal(first.subscores.s_dist, 100);
  assert.equal(first.subscores.s_price, 100);
  assert.equal(first.subscores.s_dist, 100);
  assert.equal(typeof first.subscores.semanticCosine, 'number');
  assert.equal(typeof first.subscores.semanticDelta, 'number');
  assert.equal(typeof first.subscores.sawScore, 'number');
  assert.equal(first.subscores.semDelta, first.subscores.semanticDelta);
  assert.equal(first.subscores.A, first.subscores.fitSessions);
  assert.equal(first.subscores.H_I, first.subscores.overlapHours);
  assert.equal(first.subscores.memberBonus, 0);
  assert.deepEqual(first.degradedFlags, []);
  assert.equal(first.outcome, '未处理');
  assert.equal(first.outcomeAt, null);
  assert.match(first.id, /^[0-9a-f-]{36}$/);
  assert.equal(detail.candidates.some((candidate) => candidate.teacherId === teacherD.userId), false);
  const runId = detail.run.id;
  assert.equal(auditEntries().length, 1);
  {
    const entry = auditEntries()[0];
    assert.equal(entry.operatorId, adminUserId);
    assert.equal(entry.operatorRole, '管理员');
    const snapshot = JSON.parse(entry.permissionSnapshot);
    assert.deepEqual(snapshot.permissions, ['MATCH_RUN_TRIGGER', 'MATCH_RUN_VIEW', 'LLM_RANKING_TRIGGER', 'LLM_RANKING_VIEW']);
    assert.equal(snapshot.checkedPermission, 'MATCH_RUN_TRIGGER');
    assert.equal(snapshot.policy, 'MATCH_RUN_POLICIES');
    assert.equal(snapshot.decision, 'ALLOW');
    assert.equal(snapshot.dataScope.allowAllOrgData, true);
    assert.equal(snapshot.dataScope.regionCodes, 'ALL');
    assert.equal(snapshot.dataScope.requirementIds, 'ALL');
    assert.equal(JSON.parse(entry.permissionSnapshot).adminLevel, '主管理员');
    assert.equal(entry.targetType, 'match_run');
    assert.equal(entry.targetId, runId);
    const after = JSON.parse(entry.afterVal);
    assert.equal(after.requirementId, reqA);
    assert.equal(after.inputVersion, 3);
    assert.equal(after.status, '已完成');
    assert.equal(after.reused, false);
    assert.equal(after.candidateCount, 3);
    assert.match(entry.recordHash, /^[0-9a-f]{64}$/);
    assert.match(entry.prevHash, /^[0-9a-f]{64}$/);
  }

  // 读写接口：详情、列表、候选与 404。
  const runDetail = await get(`/admin/matches/runs/${runId}`, adminToken);
  assert.equal(runDetail.status, 200);
  const runDetailBody = (await runDetail.json()).data;
  assert.equal(runDetailBody.run.id, runId);
  assert.equal(runDetailBody.candidates.length, 3);
  const candidatesResponse = await get(`/admin/matches/runs/${runId}/candidates`, adminToken);
  assert.equal(candidatesResponse.status, 200);
  const candidatesBody = (await candidatesResponse.json()).data;
  assert.equal(candidatesBody.runId, runId);
  assert.equal(candidatesBody.total, 3);
  assert.equal(candidatesBody.items.length, 3);
  const runsForA = await get(`/admin/matches/runs?requirementId=${reqA}`, adminToken);
  assert.equal(runsForA.status, 200);
  const runsForABody = (await runsForA.json()).data;
  assert.equal(runsForABody.total, 1);
  assert.equal(runsForABody.items[0].id, runId);
  const allRuns = await get('/admin/matches/runs', adminToken);
  assert.equal(allRuns.status, 200);
  assert.equal((await allRuns.json()).data.total, 1);

  // 10 分钟内同需求同版本复用运行（缓存），不重复生成候选。
  const cached = await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'run-cache' }, adminToken);
  assert.equal(cached.status, 201);
  const cachedBody = (await cached.json()).data;
  assert.equal(cachedBody.reused, true);
  assert.equal(cachedBody.run.id, runId);
  assert.equal(cachedBody.candidates.length, 3);
  assert.equal((await get(`/admin/matches/runs?requirementId=${reqA}`, adminToken).then(json)).data.total, 1);
  assert.equal(auditEntries().length, 2);
  assert.equal(auditEntries()[1].afterVal.includes('"reused":true'), true);

  // 幂等：同 key 同载荷返回缓存结果且不重复审计；同 key 异载荷 409；Header 可承载 key。
  const beforeReplayAudit = auditEntries().length;
  const replay = await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'run-1' }, adminToken);
  assert.equal(replay.status, 201);
  const replayBody = (await replay.json()).data;
  assert.equal(replayBody.run.id, runId);
  assert.equal(replayBody.candidates.length, 3);
  assert.equal(replayBody.reused, false);
  assert.equal(auditEntries().length, beforeReplayAudit);
  await expectError(await post('/admin/matches/runs', { requirementId: reqC, clientRequestId: 'run-1' }, adminToken), 409, 'IDEMPOTENCY_HIT');
  assert.equal((await get('/admin/matches/runs', adminToken).then(json)).data.total, 1);
  const viaHeader = await post('/admin/matches/runs', { requirementId: reqA }, adminToken, { 'x-client-request-id': 'run-header' });
  assert.equal(viaHeader.status, 201);
  const viaHeaderBody = (await viaHeader.json()).data;
  assert.equal(viaHeaderBody.run.id, runId);
  assert.equal(viaHeaderBody.reused, true);
  assert.equal(auditEntries().length, beforeReplayAudit + 1);

  // 需求版本变化生成新运行（内存上下文直接升版本模拟需求编辑，避免绕过状态机）。
  const requirement = await apiContext.requirementRepository.getRequirement(reqA);
  requirement.version = Number(requirement.version) + 1;
  const secondRun = await post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'run-v2' }, adminToken);
  assert.equal(secondRun.status, 201);
  const secondRunBody = (await secondRun.json()).data;
  assert.equal(secondRunBody.reused, false);
  assert.notEqual(secondRunBody.run.id, runId);
  assert.equal(secondRunBody.run.inputVersion, 4);
  assert.equal(secondRunBody.run.paramSnapshot.requirement.version, 4);
  assert.equal(secondRunBody.candidates.length, 3);
  const runsForA2 = (await get(`/admin/matches/runs?requirementId=${reqA}`, adminToken).then(json)).data;
  assert.equal(runsForA2.total, 2);
  assert.deepEqual(new Set(runsForA2.items.map((run) => run.id)), new Set([runId, secondRunBody.run.id]));
  assert.equal(auditEntries().length, beforeReplayAudit + 2);

  // 并发：两个不同幂等键同时触发同一需求，只创建一个运行，另一请求复用并等待完成。
  const concurrentHeaders = 'x-client-request-id';
  const [concurrentA, concurrentB] = await Promise.all([
    post('/admin/matches/runs', { requirementId: reqC }, adminToken, { [concurrentHeaders]: 'concurrent-a' }),
    post('/admin/matches/runs', { requirementId: reqC }, adminToken, { [concurrentHeaders]: 'concurrent-b' })
  ]);
  assert.equal(concurrentA.status, 201);
  assert.equal(concurrentB.status, 201);
  const concurrentABody = (await concurrentA.json()).data;
  const concurrentBBody = (await concurrentB.json()).data;
  assert.equal(concurrentABody.run.id, concurrentBBody.run.id);
  assert.equal(concurrentABody.run.status, '已完成');
  assert.equal(concurrentBBody.run.status, '已完成');
  assert.deepEqual([concurrentABody.reused, concurrentBBody.reused].sort(), [false, true]);
  // reqC 没有投递记录，四名已上架教员（含被 reqA 拒绝过的钱老师）都进入候选。
  assert.equal(concurrentBBody.candidates.length, 4);
  assert.equal(concurrentBBody.candidates.some((candidate) => candidate.teacherId === teacherD.userId), true);
  assert.equal((await get(`/admin/matches/runs?requirementId=${reqC}`, adminToken).then(json)).data.total, 1);
  assert.equal(auditEntries().length, beforeReplayAudit + 4);
  const reqCRunId = concurrentABody.run.id;

  // 并发：同一幂等键同时触发，共享同一执行，只追加一条审计。
  requirement.version = Number(requirement.version) + 1;
  const beforeSameKeyAudit = auditEntries().length;
  const [sameA, sameB] = await Promise.all([
    post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'run-v3-same' }, adminToken),
    post('/admin/matches/runs', { requirementId: reqA, clientRequestId: 'run-v3-same' }, adminToken)
  ]);
  assert.equal(sameA.status, 201);
  assert.equal(sameB.status, 201);
  const sameABody = (await sameA.json()).data;
  const sameBBody = (await sameB.json()).data;
  assert.equal(sameABody.run.id, sameBBody.run.id);
  assert.equal(sameABody.run.inputVersion, 5);
  assert.equal(sameABody.candidates.length, 3);
  assert.notEqual(sameABody.run.id, secondRunBody.run.id);
  assert.equal(auditEntries().length, beforeSameKeyAudit + 1);
  assert.equal((await get(`/admin/matches/runs?requirementId=${reqA}`, adminToken).then(json)).data.total, 3);

  // 次课频次下限 freqMin 参与硬过滤与输入快照：freqMin=4 排除所有仅能排 3 次的教员；
  // 调低为 3 后输入版本与快照哈希变化，重新运行得到 4 名候选。
  const reqFreq = await createRequirement(parent.token, '次课频次', {
    ...baseFields, listType: '次课', freqMin: 4, freqMax: 4, weeklyFreq: 2, sessionHours: 2
  });
  const freqFirst = await post('/admin/matches/runs', { requirementId: reqFreq, clientRequestId: 'freq-min-1' }, adminToken);
  assert.equal(freqFirst.status, 201, JSON.stringify(await freqFirst.clone().json()));
  const freqFirstBody = (await freqFirst.json()).data;
  assert.equal(freqFirstBody.run.status, '已完成');
  assert.equal(freqFirstBody.run.inputVersion, 3);
  assert.equal(freqFirstBody.run.paramSnapshot.requirement.freqMin, 4);
  assert.equal(freqFirstBody.candidates.length, 0);
  const firstSnapshotHash = freqFirstBody.run.paramSnapshot.snapshotHash;
  const freqRequirement = await apiContext.requirementRepository.getRequirement(reqFreq);
  freqRequirement.freqMin = 3;
  freqRequirement.version = Number(freqRequirement.version) + 1;
  const freqSecond = await post('/admin/matches/runs', { requirementId: reqFreq, clientRequestId: 'freq-min-2' }, adminToken);
  assert.equal(freqSecond.status, 201, JSON.stringify(await freqSecond.clone().json()));
  const freqSecondBody = (await freqSecond.json()).data;
  assert.equal(freqSecondBody.reused, false);
  assert.equal(freqSecondBody.run.inputVersion, 4);
  assert.equal(freqSecondBody.run.paramSnapshot.requirement.freqMin, 3);
  assert.notEqual(freqSecondBody.run.paramSnapshot.snapshotHash, firstSnapshotHash);
  assert.equal(freqSecondBody.candidates.length, 4);
  assert.ok(freqSecondBody.candidates.every((candidate) => candidate.subscores.A >= 3));

  // 审计链完整且字段齐全。
  const entries = auditEntries();
  assert.equal(entries.length, beforeSameKeyAudit + 3);
  let previousHash = entries[0].prevHash;
  for (const entry of entries) {
    assert.equal(entry.operatorId, adminUserId);
    assert.equal(entry.operatorRole, '管理员');
    const snapshot = JSON.parse(entry.permissionSnapshot);
    assert.deepEqual(snapshot.permissions, ['MATCH_RUN_TRIGGER', 'MATCH_RUN_VIEW', 'LLM_RANKING_TRIGGER', 'LLM_RANKING_VIEW']);
    assert.equal(snapshot.checkedPermission, 'MATCH_RUN_TRIGGER');
    assert.equal(snapshot.adminLevel, '主管理员');
    assert.equal(snapshot.dataScope.allowAllOrgData, true);
    assert.equal(entry.targetType, 'match_run');
    assert.match(entry.targetId, /^[0-9a-f-]{36}$/);
    assert.equal(entry.prevHash, previousHash);
    assert.match(entry.recordHash, /^[0-9a-f]{64}$/);
    previousHash = entry.recordHash;
  }
  assert.notEqual(entries.at(-1).targetId, reqCRunId);

  console.log('Matching Nest API route tests passed (permissions, filters, idempotency, cache, concurrency, audit)');
} finally {
  await app.close();
}
