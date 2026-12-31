import assert from 'node:assert/strict';
import { MemoryApplicationRepository } from '../dist/nest/memory-application.repository.js';

const requirements = new Map();
for (let index = 0; index < 30; index += 1) {
  const id = `req-${String(index + 1).padStart(2, '0')}`;
  requirements.set(id, { status: '已发布', regionCode: 'region_tianjin_nankai', subjectCode: 'subject_math' });
}
requirements.set('req-draft', { status: '草稿', regionCode: 'region_tianjin_nankai', subjectCode: 'subject_math' });
requirements.set('req-closed', { status: '已关闭', regionCode: 'region_tianjin_nankai', subjectCode: 'subject_math' });

const rules = { enabled: true, calls: [] };
const source = {
  getRequirement: async (id) => requirements.get(id) ?? null,
  assertEnabled: async (regionCode, subjectCode) => {
    rules.calls.push({ regionCode, subjectCode });
    if (!rules.enabled) throw new Error('REGION_SUBJECT_DISABLED');
  }
};
const repository = new MemoryApplicationRepository(source, { assertEnabled: (regionCode, subjectCode) => source.assertEnabled(regionCode, subjectCode) });

async function expectToken(promise, token) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof Error, `expected Error but got ${String(error)}`);
    assert.equal(error.message, token);
    return true;
  });
}

function apply(teacherId, requirementId, extra = {}) {
  return repository.createApplication({ teacherId, requirementId, quotedRate: extra.quotedRate ?? null, message: extra.message ?? null });
}

// 首次投递与查询。
const first = await apply('teacher-a', 'req-01', { message: '  数学硕士，耐心负责  ' });
assert.equal(first.status, '待审');
assert.equal(first.quotedRate, null);
assert.equal(first.message, '  数学硕士，耐心负责  ');
assert.equal(first.version, 1);
assert.equal(first.reviewedBy, null);
assert.equal(first.reviewedAt, null);
assert.equal(first.rejectReason, null);
assert.equal((await repository.getApplication(first.id))?.id, first.id);
assert.equal(await repository.getApplication('missing-id'), null);
assert.equal((await repository.listByTeacher('teacher-a')).length, 1);
assert.equal((await repository.listByTeacher('teacher-b')).length, 0);

// 需求存在性与发布状态。
await expectToken(apply('teacher-a', 'missing-req'), 'REQUIREMENT_NOT_FOUND');
await expectToken(apply('teacher-a', 'req-draft'), 'REQUIREMENT_NOT_PUBLISHED');
await expectToken(apply('teacher-a', 'req-closed'), 'REQUIREMENT_NOT_PUBLISHED');

// 重复活跃投递与运营开关。
await expectToken(apply('teacher-a', 'req-01'), 'ACTIVE_APPLICATION_EXISTS');
rules.enabled = false;
await expectToken(apply('teacher-a', 'req-02'), 'REGION_SUBJECT_DISABLED');
rules.enabled = true;
assert.equal(rules.calls.at(-1).regionCode, 'region_tianjin_nankai');
assert.equal(rules.calls.at(-1).subjectCode, 'subject_math');

// 撤回：仅本人、仅待审、报价作废、允许重投。
await expectToken(repository.withdrawApplication('teacher-b', first.id), 'APPLICATION_NOT_FOUND');
await expectToken(repository.exitCandidate('teacher-b', first.id), 'APPLICATION_NOT_FOUND');
const withdrawn = await repository.withdrawApplication('teacher-a', first.id);
assert.equal(withdrawn.status, '已撤回');
assert.equal(withdrawn.quotedRate, null);
assert.equal(withdrawn.version, 2);
await expectToken(repository.withdrawApplication('teacher-a', first.id), 'APPLICATION_STATE_CONFLICT');
await expectToken(repository.exitCandidate('teacher-a', first.id), 'APPLICATION_STATE_CONFLICT');

const quoted = await apply('teacher-a', 'req-01', { quotedRate: 15000 });
assert.notEqual(quoted.id, first.id);
assert.equal(quoted.status, '待审');
assert.equal(quoted.quotedRate, 15000);

// 审核通过锁定报价；仅候选可退出，退出后报价作废、允许重投。
await expectToken(repository.reviewApplication('admin-1', quoted.id, '待定', null), 'INVALID_REVIEW_DECISION');
await expectToken(repository.reviewApplication('admin-1', quoted.id, '拒绝', '  '), 'REJECT_REASON_REQUIRED');
const approved = await repository.reviewApplication('admin-1', quoted.id, '通过', null);
assert.equal(approved.status, '通过');
assert.equal(approved.quotedRate, 15000);
assert.equal(approved.reviewedBy, 'admin-1');
assert.notEqual(approved.reviewedAt, null);
assert.equal(approved.rejectReason, null);
await expectToken(repository.withdrawApplication('teacher-a', quoted.id), 'APPLICATION_STATE_CONFLICT');
await expectToken(repository.reviewApplication('admin-1', quoted.id, '拒绝', '重复审核'), 'APPLICATION_STATE_CONFLICT');
await expectToken(repository.exitCandidate('teacher-b', quoted.id), 'APPLICATION_NOT_FOUND');
const exited = await repository.exitCandidate('teacher-a', quoted.id);
assert.equal(exited.status, '已退出');
assert.equal(exited.quotedRate, null);
assert.equal(exited.version, approved.version + 1);
await expectToken(repository.exitCandidate('teacher-a', quoted.id), 'APPLICATION_STATE_CONFLICT');
await expectToken(repository.withdrawApplication('teacher-a', quoted.id), 'APPLICATION_STATE_CONFLICT');

const requoted = await apply('teacher-a', 'req-01', { quotedRate: 16000 });
assert.equal(requoted.status, '待审');
assert.equal(requoted.quotedRate, 16000);

// 拒绝必须带理由；被拒后不可再投同一需求；审核仅限待审。
await expectToken(repository.reviewApplication('admin-1', requoted.id, '拒绝', null), 'REJECT_REASON_REQUIRED');
const rejected = await repository.reviewApplication('admin-1', requoted.id, '拒绝', '教学经验不匹配');
assert.equal(rejected.status, '拒绝');
assert.equal(rejected.rejectReason, '教学经验不匹配');
await expectToken(repository.reviewApplication('admin-1', requoted.id, '通过', null), 'APPLICATION_STATE_CONFLICT');
await expectToken(apply('teacher-a', 'req-01'), 'APPLICATION_PREVIOUSLY_REJECTED');

// 并发：同一教员 + 同一需求的并发投递只允许一个成功。
const concurrent = await Promise.allSettled([
  apply('teacher-race', 'req-03'),
  apply('teacher-race', 'req-03')
]);
assert.equal(concurrent.filter((item) => item.status === 'fulfilled').length, 1);
const rejectedRace = concurrent.find((item) => item.status === 'rejected');
assert.equal(rejectedRace.reason.message, 'ACTIVE_APPLICATION_EXISTS');
assert.equal((await repository.listByTeacher('teacher-race')).length, 1);

// 每日投递上限 10：已撤回/已退出也计入当日次数。
const dailyTeacher = 'teacher-daily';
for (let index = 1; index <= 10; index += 1) {
  const record = await apply(dailyTeacher, `req-${String(index).padStart(2, '0')}`);
  if (index === 1) await repository.withdrawApplication(dailyTeacher, record.id);
}
await expectToken(apply(dailyTeacher, 'req-11'), 'DAILY_APPLICATION_LIMIT');

// 单需求活跃候选上限 20：待审 + 通过合计；释放一个活跃名额后可再投。
const candidateReq = 'req-cand';
requirements.set(candidateReq, { status: '已发布', regionCode: 'region_tianjin_nankai', subjectCode: 'subject_math' });
const candidateApps = [];
for (let index = 0; index < 20; index += 1) {
  candidateApps.push(await apply(`teacher-c-${index}`, candidateReq));
}
await expectToken(apply('teacher-c-20', candidateReq), 'REQUIREMENT_CANDIDATE_LIMIT');
await repository.reviewApplication('admin-1', candidateApps[0].id, '通过', null);
await expectToken(apply('teacher-c-20', candidateReq), 'REQUIREMENT_CANDIDATE_LIMIT');
await repository.withdrawApplication('teacher-c-1', candidateApps[1].id);
const replacement = await apply('teacher-c-20', candidateReq);
assert.equal(replacement.status, '待审');
await expectToken(apply('teacher-c-21', candidateReq), 'REQUIREMENT_CANDIDATE_LIMIT');

// 列表排序：按创建时间倒序，同秒按 id 稳定排序，且返回副本。
const listed = await repository.listByTeacher(dailyTeacher);
assert.equal(listed.length, 10);
for (let index = 1; index < listed.length; index += 1) {
  const previous = listed[index - 1];
  const current = listed[index];
  assert.ok(previous.createdAt > current.createdAt || (previous.createdAt === current.createdAt && String(previous.id).localeCompare(String(current.id)) <= 0));
}
listed[0].status = '被指改';
listed[0].quotedRate = 99999;
const reread = await repository.getApplication(listed[0].id);
assert.notEqual(reread.status, '被指改');
assert.notEqual(reread.quotedRate, 99999);

console.log('Application memory repository tests passed');
