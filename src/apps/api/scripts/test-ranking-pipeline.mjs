import assert from 'node:assert/strict';
import {
  RANKING_DEFAULT_TIMEOUT_MS, RANKING_MAX_RETRIES, RANKING_RETRY_WINDOW_MS, RANKING_CACHE_TTL_MS,
  RANKING_TOP_N, RANKING_GUARDRAIL_MAX_SWAP_DELTA, RANKING_VERSION,
  applyRankingGuardrail, computeCandidateSnapshotHash
} from '../dist/nest/ranking.service.js';

assert.equal(RANKING_DEFAULT_TIMEOUT_MS, 3000);
assert.equal(RANKING_MAX_RETRIES, 2);
assert.equal(RANKING_RETRY_WINDOW_MS, 10 * 60 * 1000);
assert.equal(RANKING_CACHE_TTL_MS, 24 * 60 * 60 * 1000);
assert.equal(RANKING_TOP_N, 10);
assert.equal(RANKING_GUARDRAIL_MAX_SWAP_DELTA, 8);
assert.equal(RANKING_VERSION, 'l4-1.0.0');

const baseCandidates = [
  { teacherId: 't-a', finalRank: 1, totalScore: 100, reason: '原始理由A' },
  { teacherId: 't-b', finalRank: 2, totalScore: 95, reason: '原始理由B' },
  { teacherId: 't-c', finalRank: 3, totalScore: 80, reason: '原始理由C' }
];
const proposal = (teacherId, reason = 'LLM 可解释理由') => ({ teacherId, reason, riskNotice: null });

// 8 分护栏：相邻差距 <=8 可以交换；差距 >8 必须回退并留痕。
{
  const allowed = applyRankingGuardrail(
    [proposal('t-b'), proposal('t-a'), proposal('t-c')],
    baseCandidates, 8
  );
  assert.deepEqual(allowed.results.map((item) => item.teacherId), ['t-b', 't-a', 't-c']);
  assert.deepEqual(allowed.results.map((item) => item.finalRank), [1, 2, 3]);
  assert.ok(allowed.results.every((item) => item.guardrailAdjusted === false));
  assert.equal(allowed.adjusted, false);
  assert.deepEqual(allowed.results.map((item) => item.llmRank), [1, 2, 3]);
  assert.equal(allowed.results[0].baseRank, 2);
  assert.equal(allowed.results[0].baseScore, 95);

  const revoked = applyRankingGuardrail(
    [proposal('t-b'), proposal('t-a'), proposal('t-c')],
    [
      { teacherId: 't-a', finalRank: 1, totalScore: 100, reason: 'A' },
      { teacherId: 't-b', finalRank: 2, totalScore: 91, reason: 'B' },
      { teacherId: 't-c', finalRank: 3, totalScore: 80, reason: 'C' }
    ], 8
  );
  assert.deepEqual(revoked.results.map((item) => item.teacherId), ['t-a', 't-b', 't-c']);
  assert.equal(revoked.adjusted, true);
  assert.equal(revoked.results.find((item) => item.teacherId === 't-b').llmRank, 1);
  assert.equal(revoked.results.find((item) => item.teacherId === 't-b').finalRank, 2);
  assert.equal(revoked.results.find((item) => item.teacherId === 't-b').guardrailAdjusted, true);
  assert.equal(revoked.results.find((item) => item.teacherId === 't-a').finalRank, 1);

  const blocked = applyRankingGuardrail(
    [proposal('t-c'), proposal('t-a'), proposal('t-b')],
    baseCandidates, 8
  );
  assert.deepEqual(blocked.results.map((item) => item.teacherId), ['t-a', 't-b', 't-c']);
  assert.ok(blocked.results.every((item) => item.guardrailAdjusted === true));
  assert.equal(blocked.adjusted, true);
  assert.deepEqual(blocked.results.map((item) => item.llmRank), [2, 3, 1]);
}

// 候选快照哈希：稳定、与顺序无关、快照任意字段变化都会改变哈希。
{
  const candidates = [
    { id: 'c1', runId: 'r1', teacherId: 't-a', sawRank: 1, finalRank: 1, totalScore: 96.13, subscores: { s_subj: 100 }, reason: 'A', warnings: ['w1'], degradedFlags: [], outcome: '未处理', outcomeAt: null },
    { id: 'c2', runId: 'r1', teacherId: 't-b', sawRank: 2, finalRank: 2, totalScore: 66.46, subscores: { s_subj: 100 }, reason: 'B', warnings: [], degradedFlags: ['L1_GENDER_SOFT'], outcome: '未处理', outcomeAt: null }
  ];
  const hash = computeCandidateSnapshotHash(candidates);
  assert.equal(hash.length, 64);
  assert.equal(/^[0-9a-f]{64}$/.test(hash), true);
  assert.equal(computeCandidateSnapshotHash([...candidates].reverse()), hash);
  assert.notEqual(computeCandidateSnapshotHash([{ ...candidates[0], totalScore: 95 }, candidates[1]]), hash);
  assert.notEqual(computeCandidateSnapshotHash([candidates[0], { ...candidates[1], finalRank: 3 }]), hash);
  assert.notEqual(computeCandidateSnapshotHash([candidates[0], { ...candidates[1], warnings: ['changed'] }]), hash);
}

console.log('L4 ranking pipeline tests passed (guardrail, snapshot hash, config constants)');
