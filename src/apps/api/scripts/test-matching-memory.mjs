import assert from 'node:assert/strict';
import { MemoryMatchRunRepository } from '../dist/nest/memory-match-run.repository.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const teachers = [
  { teacherId: 't1', status: '正常', subjects: ['subject_math'], gradeRange: ['高中'], serviceModes: ['上门'], availability: [], regionCode: 'region_tianjin', geoLat: 39.084, geoLng: 117.201, expectedPrice: 10000, creditScore: 90, certificationStatus: '通过', isListed: true, schoolTags: [], applicationStatus: null, viewed: false, hasActiveAssignment: false }
];
const snapshot = (requirementId, inputVersion = 1, snapshotHash = 'hash-1') => ({
  requirementId, inputVersion, snapshotHash, paramSnapshot: { pipelineVersion: 'test', snapshotHash, config: { weights: { subject: 35 } } },
  embeddingModel: 'fixture-embedding-1024', llmModel: null, status: '运行中', dedupMinutes: 10
});
const candidates = (prefix) => [
  { teacherId: `${prefix}-b`, sawRank: 1, finalRank: 2, totalScore: 81.5, subscores: { s_subj: 100 }, reason: 'b'.repeat(300), warnings: ['W'], degradedFlags: ['L1_GENDER_SOFT'] },
  { teacherId: `${prefix}-a`, sawRank: 2, finalRank: 1, totalScore: 90, subscores: { s_subj: 100 }, reason: '首选', warnings: [], degradedFlags: [] }
];

// 新建、候选落库、排序、字段裁剪与克隆隔离
{
  const repo = new MemoryMatchRunRepository(async () => teachers);
  const begun = await repo.beginRun(snapshot('req-1'));
  assert.equal(begun.reused, false);
  assert.match(begun.run.id, UUID);
  assert.equal(begun.run.status, '运行中');
  assert.equal(begun.run.completedAt, null);
  assert.equal(begun.run.inputVersion, 1);
  assert.equal(begun.run.llmModel, null);
  assert.deepEqual(begun.run.paramSnapshot.config, { weights: { subject: 35 } });
  begun.run.paramSnapshot.config.weights.subject = 999;
  const stored = await repo.getRun(begun.run.id);
  assert.equal(stored.run.paramSnapshot.config.weights.subject, 35);

  const finished = await repo.finishRun({ runId: begun.run.id, targetStatus: '已完成', candidates: candidates('x'), resultSnapshot: { degradation: [] } });
  assert.equal(finished.run.status, '已完成');
  assert.ok(finished.run.completedAt !== null);
  assert.deepEqual(finished.run.paramSnapshot.result, { degradation: [] });
  assert.deepEqual(finished.candidates.map((c) => c.teacherId), ['x-a', 'x-b']);
  assert.deepEqual(finished.candidates.map((c) => c.finalRank), [1, 2]);
  assert.deepEqual(finished.candidates.map((c) => c.outcome), ['未处理', '未处理']);
  assert.ok(finished.candidates.every((c) => c.outcomeAt === null));
  assert.ok(finished.candidates.every((c) => UUID.test(c.id)));
  assert.notEqual(finished.candidates[0].id, finished.candidates[1].id);
  assert.equal(finished.candidates[1].reason.length, 256);
  assert.equal(finished.candidates[0].reason, '首选');

  // finish 幂等：已完成运行再次 finish 不修改快照
  const again = await repo.finishRun({ runId: begun.run.id, targetStatus: '失败', candidates: candidates('z') });
  assert.equal(again.run.status, '已完成');
  assert.deepEqual(again.candidates.map((c) => c.teacherId), ['x-a', 'x-b']);

  // 返回值是副本
  finished.candidates[0].totalScore = 1;
  assert.equal((await repo.getRun(begun.run.id)).candidates[0].totalScore, 90);

  const listed = await repo.listCandidates(begun.run.id);
  assert.deepEqual(listed.map((c) => c.teacherId), ['x-a', 'x-b']);
  const loaded = await repo.loadTeacherCandidates('req-1');
  assert.equal(loaded.length, 1);
  loaded[0].subjects.push('subject_english');
  assert.deepEqual((await repo.loadTeacherCandidates('req-1'))[0].subjects, ['subject_math']);
}

// 同一需求+版本+窗口内复用；不同版本、不同需求、超过窗口分别新建
{
  const repo = new MemoryMatchRunRepository(async () => teachers);
  const first = await repo.beginRun(snapshot('req-1'));
  await repo.finishRun({ runId: first.run.id, targetStatus: '已完成', candidates: candidates('a') });
  const cached = await repo.beginRun(snapshot('req-1'));
  assert.equal(cached.reused, true);
  assert.equal(cached.run.id, first.run.id);
  assert.equal(cached.run.status, '已完成');

  const otherVersion = await repo.beginRun(snapshot('req-1', 2));
  assert.equal(otherVersion.reused, false);
  assert.notEqual(otherVersion.run.id, first.run.id);
  const otherSnapshot = await repo.beginRun(snapshot('req-1', 1, 'hash-2'));
  assert.equal(otherSnapshot.reused, false);
  assert.notEqual(otherSnapshot.run.id, first.run.id);
  const otherRequirement = await repo.beginRun(snapshot('req-2'));
  assert.equal(otherRequirement.reused, false);

  const noDedup = await repo.beginRun({ ...snapshot('req-3'), dedupMinutes: 0 });
  assert.equal(noDedup.reused, false);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await repo.beginRun({ ...snapshot('req-3'), dedupMinutes: 0 });
  assert.equal(second.reused, false);
  assert.notEqual(second.run.id, noDedup.run.id);
}

// 并发 beginRun：同一事件循环内合并为同一运行
{
  const repo = new MemoryMatchRunRepository(async () => teachers);
  const [a, b, c] = await Promise.all([repo.beginRun(snapshot('req-c')), repo.beginRun(snapshot('req-c')), repo.beginRun(snapshot('req-c'))]);
  assert.equal(a.reused, false);
  assert.equal(b.reused, true);
  assert.equal(c.reused, true);
  assert.equal(a.run.id, b.run.id);
  assert.equal(b.run.id, c.run.id);
  assert.equal((await repo.listRuns('req-c', 20)).length, 1);
}

// 失败终态、未知运行、列表过滤与排序、limit 边界
{
  const repo = new MemoryMatchRunRepository(async () => teachers);
  await assert.rejects(repo.finishRun({ runId: 'missing', targetStatus: '已完成', candidates: [] }), /MATCH_RUN_NOT_FOUND/);
  const r1 = await repo.beginRun(snapshot('req-a'));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const r2 = await repo.beginRun(snapshot('req-b'));
  const r3 = await repo.beginRun(snapshot('req-a', 2));
  const failed = await repo.finishRun({ runId: r1.run.id, targetStatus: '失败', candidates: [], resultSnapshot: { failure: 'X' } });
  assert.equal(failed.run.status, '失败');
  assert.equal(failed.candidates.length, 0);
  // 失败运行不进入 10 分钟复用
  const retry = await repo.beginRun(snapshot('req-a'));
  assert.equal(retry.reused, false);
  assert.notEqual(retry.run.id, r1.run.id);

  const all = await repo.listRuns(null, 50);
  assert.equal(all.length, 4);
  assert.ok(all[0].createdAt >= all[all.length - 1].createdAt);
  const onlyA = await repo.listRuns('req-a', 50);
  assert.equal(onlyA.length, 3);
  assert.equal((await repo.listRuns('req-a', 1)).length, 1);
  assert.equal((await repo.listRuns('req-a', 0)).length, 1);
  assert.equal((await repo.listRuns(null, 999)).length, 4);
  assert.equal((await repo.getRun('missing')), null);
  assert.deepEqual(await repo.listCandidates('missing'), []);
}

// 候选 ID 对同一 run+teacher 可复算，run 间不同
{
  const repo = new MemoryMatchRunRepository(async () => teachers);
  const r1 = await repo.beginRun(snapshot('req-id'));
  const f1 = await repo.finishRun({ runId: r1.run.id, targetStatus: '已完成', candidates: [candidates('same')[0]] });
  const r2 = await repo.beginRun(snapshot('req-id', 2));
  const f2 = await repo.finishRun({ runId: r2.run.id, targetStatus: '已完成', candidates: [candidates('same')[0]] });
  assert.notEqual(f1.candidates[0].id, f2.candidates[0].id);
}

console.log('Memory match run repository tests passed');
