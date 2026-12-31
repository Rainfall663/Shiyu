import assert from 'node:assert/strict';
import {
  MATCHING_PARAMS, cosineSimilarity, fixtureEmbedding, gradeOrdinalRange, haversineKm,
  runMatchingPipeline, timeOverlapHours
} from '../dist/nest/matching.pipeline.js';

const SLOT = { dow: 6, start: '09:00', end: '13:00' };
const EMB = [1, 0];
const ORTHOGONAL = [0, 1];
const NEUTRAL = [0.5, Math.sqrt(3) / 2];
const requirement = {
  id: 'req-1', status: '已发布', version: 1, subjectCode: 'subject_math', grade: '高中',
  regionCode: 'region_tianjin', serviceMode: '上门', listType: '频课', hourlyRate: 10000,
  sessionHours: 2, weeklyFreq: 2, totalSessions: 8, timeReq: [SLOT], detail: '高中数学'
};
const teacher = (id, overrides = {}) => ({
  teacherId: id, status: '正常', subjects: ['subject_math'], gradeRange: ['高中'], serviceModes: ['上门'],
  availability: [SLOT], regionCode: 'region_tianjin', geoLat: 39.084, geoLng: 117.201,
  expectedPrice: 10000, creditScore: 90, certificationStatus: '通过', isListed: true,
  schoolTags: ['师范类'], applicationStatus: '通过', viewed: true, embedding: NEUTRAL, ...overrides
});
const run = (requirementOverrides, teachers, requirementEmbedding = EMB) =>
  runMatchingPipeline({ requirement: { ...requirement, ...requirementOverrides }, teachers, requirementEmbedding });

// 基础分与显式语义修正：SAW=99.5（语义中性 ΔS=0）
{
  const result = run({}, ['b', 'a', 'c'].map((id) => teacher(id)));
  assert.equal(result.degradedStages.length, 0);
  assert.equal(result.candidates.length, 3);
  assert.deepEqual(result.candidates.map((c) => c.teacherId), ['a', 'b', 'c']);
  assert.deepEqual(result.candidates.map((c) => c.finalRank), [1, 2, 3]);
  const first = result.candidates[0];
  assert.equal(first.totalScore, 99.5);
  assert.equal(first.subscores.sawScore, 99.5);
  assert.equal(first.subscores.s_subj, 100);
  assert.equal(first.subscores.s_time, 100);
  assert.equal(first.subscores.s_dist, 100);
  assert.equal(first.subscores.s_price, 100);
  assert.equal(first.subscores.s_will, 100);
  assert.equal(first.subscores.s_credit, 90);
  assert.equal(first.subscores.semanticCosine, 0.5);
  assert.equal(first.subscores.semanticDelta, 0);
  assert.deepEqual(first.degradedFlags, []);
  assert.deepEqual(result.candidates, run({}, ['b', 'a', 'c'].map((id) => teacher(id))).candidates);
  assert.equal(MATCHING_PARAMS.weights.subject + MATCHING_PARAMS.weights.time + MATCHING_PARAMS.weights.distance + MATCHING_PARAMS.weights.price + MATCHING_PARAMS.weights.will + MATCHING_PARAMS.weights.credit, 100);
}

// 语义：cos=1 → +5；cos=0 → -5；缺向量 → ΔS=0 且告警
{
  const result = run({}, [
    teacher('semantic-full', { embedding: EMB }),
    teacher('semantic-orthogonal', { embedding: ORTHOGONAL }),
    teacher('semantic-missing', { embedding: [] }),
    teacher('semantic-undefined', { embedding: undefined }),
    teacher('semantic-null', { embedding: null })
  ]);
  const byId = Object.fromEntries(result.candidates.map((c) => [c.teacherId, c]));
  assert.equal(byId['semantic-full'].subscores.semanticCosine, 1);
  assert.equal(byId['semantic-full'].subscores.semanticDelta, 5);
  assert.equal(byId['semantic-full'].totalScore, 100);
  assert.equal(byId['semantic-orthogonal'].subscores.semanticDelta, -5);
  assert.equal(byId['semantic-orthogonal'].totalScore, 94.5);
  assert.equal(byId['semantic-missing'].subscores.semanticCosine, 0.5);
  assert.equal(byId['semantic-missing'].subscores.semanticDelta, 0);
  assert.equal(byId['semantic-missing'].totalScore, 99.5);
  assert.ok(byId['semantic-missing'].warnings.includes('SEMANTIC_MISSING_NEUTRAL'));
  for (const id of ['semantic-undefined', 'semantic-null']) {
    assert.equal(byId[id].subscores.semanticCosine, 0.5);
    assert.equal(byId[id].subscores.semanticDelta, 0);
    assert.equal(byId[id].totalScore, 99.5);
    assert.ok(byId[id].warnings.includes('SEMANTIC_MISSING_NEUTRAL'));
  }
}

// L1 性别放宽：2 人满足 → <3 触发 L1，男性教员以 -30 意愿惩罚纳入
{
  const result = run({ genderPref: '女' }, [
    teacher('female-1', { gender: '女' }), teacher('female-2', { gender: '女' }), teacher('male-1', { gender: '男' })
  ]);
  assert.deepEqual(result.degradedStages, ['L1_GENDER_SOFT']);
  assert.equal(result.candidates.length, 3);
  const male = result.candidates.find((c) => c.teacherId === 'male-1');
  assert.equal(male.totalScore, 69.5);
  assert.ok(male.degradedFlags.includes('L1_GENDER_SOFT'));
  // L0 有至少 3 名符合性别偏好的候选时，性别不符的教员必须在 L0 即被排除。
  const l0 = run({ genderPref: '女' }, [
    teacher('f1', { gender: '女' }), teacher('f2', { gender: '女' }), teacher('f3', { gender: '女' }),
    teacher('m0', { gender: '男' })
  ]);
  assert.deepEqual(l0.degradedStages, []);
  assert.deepEqual(l0.candidates.map((c) => c.teacherId).sort(), ['f1', 'f2', 'f3']);
  // 只有 0 名符合性别偏好时可逐级放宽至 L1。
  const strict = run({ genderPref: '女' }, [teacher('m2', { gender: '男' }), teacher('m3', { gender: '男' }), teacher('m4', { gender: '男' })]);
  assert.deepEqual(strict.degradedStages, ['L1_GENDER_SOFT']);
  assert.equal(strict.candidates.length, 3);
}

// L2 距离放宽到 40km：近 2 人 <3，30km 处第 3 人进入
{
  const far = teacher('far-1', { geoLat: 39.354, geoLng: 117.201 });
  const result = run({}, [teacher('near-1'), teacher('near-2'), far]);
  assert.deepEqual(result.degradedStages, ['L1_GENDER_SOFT', 'L2_DISTANCE_40KM']);
  assert.equal(result.candidates.length, 3);
  const farCandidate = result.candidates.find((c) => c.teacherId === 'far-1');
  assert.ok(farCandidate.subscores.distanceKm > 25 && farCandidate.subscores.distanceKm <= 40);
  assert.ok(farCandidate.degradedFlags.includes('L2_DISTANCE_40KM'));
  assert.equal(result.counterfactuals.distance40km, 3);
}

// L3 年级全放开：小学教员仅在第 3 级进入；服务方式永不放开
{
  const gradeResult = run({}, [teacher('g1'), teacher('g2'), teacher('primary', { gradeRange: ['小学'] })]);
  assert.deepEqual(gradeResult.degradedStages, ['L1_GENDER_SOFT', 'L2_DISTANCE_40KM', 'L3_GRADE_RELEASED']);
  assert.equal(gradeResult.candidates.length, 3);
  assert.ok(gradeResult.candidates.find((c) => c.teacherId === 'primary').degradedFlags.includes('L3_GRADE_RELEASED'));
  const serviceResult = run({}, [teacher('s1'), teacher('s2'), teacher('online', { serviceModes: ['网络'] })]);
  assert.deepEqual(serviceResult.degradedStages, ['L1_GENDER_SOFT', 'L2_DISTANCE_40KM', 'L3_GRADE_RELEASED']);
  assert.equal(serviceResult.candidates.length, 2);
  assert.ok(!serviceResult.candidates.some((c) => c.teacherId === 'online'));
}

// 科目相邻表（物理需求可接受数学教员）与完全不匹配排除
{
  const adjacent = run({ subjectCode: 'subject_physics' }, [teacher('p1'), teacher('p2'), teacher('p3')]);
  assert.equal(adjacent.candidates.length, 3);
  const mismatch = run({ subjectCode: 'subject_chinese' }, [teacher('c1'), teacher('c2'), teacher('c3')]);
  assert.equal(mismatch.candidates.length, 0);
}

// 价格硬过滤：带价单 1.15 容差，报价单中性；反事实预算 +25%
{
  const priced = run({}, [
    teacher('price-ok', { expectedPrice: 10000 }),
    teacher('price-top', { expectedPrice: 11500 }),
    teacher('price-over', { expectedPrice: 11501 })
  ]);
  assert.deepEqual(priced.candidates.map((c) => c.teacherId).sort(), ['price-ok', 'price-top']);
  assert.equal(priced.candidates.find((c) => c.teacherId === 'price-top').subscores.s_price, 70);
  const counter = run({}, [
    teacher('cf-1', { expectedPrice: 10000 }), teacher('cf-2', { expectedPrice: 10000 }), teacher('cf-3', { expectedPrice: 12000 })
  ]);
  assert.equal(counter.candidates.length, 2);
  assert.equal(counter.counterfactuals.budgetPlus25Percent, 3);
  const quoted = run({ hourlyRate: null }, [
    teacher('q1', { expectedPrice: null }), teacher('q2', { expectedPrice: null }), teacher('q3', { expectedPrice: 999999 })
  ]);
  assert.equal(quoted.candidates.length, 3);
  assert.ok(quoted.candidates.every((c) => c.subscores.s_price === 70));
  // 带价单中未填写期望价格的教员不得被硬过滤，价格分按中性 70 计算。
  const unpriced = run({}, [
    teacher('np1', { expectedPrice: null }), teacher('np2', { expectedPrice: null }), teacher('np3', { expectedPrice: null })
  ]);
  assert.equal(unpriced.candidates.length, 3);
  assert.ok(unpriced.candidates.every((c) => c.subscores.s_price === 70));
  assert.equal(unpriced.candidates[0].subscores.sawScore, 96.5);
}

// 固定验收锚点：R-1001 主候选 96.13 → 展示 96.1；对照候选 SAW 66.26 + 语义 0.2 = 66.46 → 展示 66.5。
{
  const vectorWithCosine = (cosine) => [cosine, Math.sqrt(1 - cosine * cosine)];
  const anchorRequirement = {
    id: 'R-1001', status: '已发布', version: 1, subjectCode: 'subject_math', grade: '初二',
    regionCode: 'region_tianjin', serviceMode: '上门', listType: '频课', hourlyRate: 12000,
    sessionHours: 2, weeklyFreq: 2, totalSessions: 8,
    timeReq: [{ dow: 6, start: '09:00', end: '12:00' }, { dow: 7, start: '14:00', end: '17:00' }],
    detail: '初二数学', genderPref: '不限', schoolPref: '不限'
  };
  const li = teacher('T-012', {
    gradeRange: ['初中'], subjects: ['subject_math'],
    availability: [{ dow: 6, start: '08:30', end: '11:30' }, { dow: 7, start: '14:00', end: '16:30' }],
    geoLat: 39.084 + 2.7 / 111.195, geoLng: 117.201, expectedPrice: 12000, creditScore: 88,
    applicationStatus: '通过', viewed: true, schoolTags: ['师范类'], embedding: vectorWithCosine(0.74)
  });
  const liResult = runMatchingPipeline({ requirement: anchorRequirement, teachers: [li], requirementEmbedding: EMB });
  const liCandidate = liResult.candidates.find((c) => c.teacherId === 'T-012');
  assert.equal(liCandidate.subscores.semanticCosine, 0.74);
  assert.equal(liCandidate.subscores.s_time, 83.33);
  assert.equal(liCandidate.subscores.s_dist, 90);
  assert.equal(liCandidate.subscores.sawScore, 93.73);
  assert.equal(liCandidate.subscores.semanticDelta, 2.4);
  assert.equal(liCandidate.totalScore, 96.13);
  assert.equal(liCandidate.totalScore.toFixed(1), '96.1');

  const wangRequirement = { ...anchorRequirement, listType: '次课', sessionHours: 1.5, freqMin: 1 };
  const wang = teacher('T-034', {
    gradeRange: ['初中'], subjects: ['subject_math'],
    availability: [{ dow: 6, start: '09:00', end: '10:48' }],
    geoLat: 39.084 + 11.5 / 111.195, geoLng: 117.201, expectedPrice: 13554, creditScore: 82,
    applicationStatus: null, viewed: false, schoolTags: [], embedding: vectorWithCosine(0.52)
  });
  const wangResult = runMatchingPipeline({ requirement: wangRequirement, teachers: [wang], requirementEmbedding: EMB });
  const wangCandidate = wangResult.candidates.find((c) => c.teacherId === 'T-034');
  assert.equal(wangCandidate.subscores.s_dist, 55);
  assert.equal(wangCandidate.subscores.s_will, 40);
  assert.equal(wangCandidate.subscores.s_credit, 82);
  assert.equal(wangCandidate.subscores.semanticCosine, 0.52);
  assert.equal(wangCandidate.subscores.sawScore, 66.26);
  assert.equal(wangCandidate.subscores.semanticDelta, 0.2);
  assert.equal(wangCandidate.totalScore, 66.46);
  assert.equal(wangCandidate.totalScore.toFixed(1), '66.5');
}

// 时间硬过滤：频课 A>=n、次课 A>=a；缺 timeReq 记中性 50 并告警
{
  const weekly = run({ weeklyFreq: 2 }, [teacher('full', {}), teacher('half', { availability: [{ dow: 6, start: '09:00', end: '11:00' }] }), teacher('other-day', { availability: [{ dow: 7, start: '09:00', end: '13:00' }] })]);
  assert.deepEqual(weekly.candidates.map((c) => c.teacherId), ['full']);
  assert.equal(weekly.candidates[0].subscores.fitSessions, 2);
  const tooFrequent = run({ weeklyFreq: 3 }, [teacher('full', {}), teacher('half', { availability: [{ dow: 6, start: '09:00', end: '11:00' }] }), teacher('other-day', { availability: [{ dow: 7, start: '09:00', end: '13:00' }] })]);
  assert.equal(tooFrequent.candidates.length, 0);
  const overlap = timeOverlapHours([{ dow: 6, start: '09:00', end: '12:00' }], [{ dow: 6, start: '10:00', end: '11:00' }]);
  assert.deepEqual(overlap, { overlapHours: 1, requiredHours: 3 });
  const neutral = run({ timeReq: [] }, [teacher('t1', {}), teacher('t2', {}), teacher('t3', {})]);
  assert.equal(neutral.candidates.length, 3);
  assert.ok(neutral.candidates.every((c) => c.subscores.s_time === 50));
  assert.ok(neutral.candidates.every((c) => c.warnings.includes('TIME_REQ_MISSING_NEUTRAL')));
}

// 网络授课：距离权重置 0 后其余权重归一化
{
  const networkTeacher = (id) => teacher(id, {
    serviceModes: ['网络'], applicationStatus: '待审', viewed: false, creditScore: 85
  });
  const result = run({ serviceMode: '网络', timeReq: [] }, [networkTeacher('n1'), networkTeacher('n2'), networkTeacher('n3')]);
  assert.equal(result.degradedStages.length, 0);
  assert.equal(result.candidates.length, 3);
  assert.equal(result.candidates[0].totalScore, 83.24);
  assert.equal(result.candidates[0].subscores.s_dist, 0);
}

// 教员状态、认证、上架、已有指派、已拒绝投递均排除
{
  const result = run({}, [
    teacher('ok-1'), teacher('ok-2'), teacher('ok-3'),
    teacher('banned', { status: '封禁' }), teacher('unverified', { certificationStatus: '待审' }),
    teacher('unlisted', { isListed: false }), teacher('assigned', { hasActiveAssignment: true }),
    teacher('rejected', { applicationStatus: '拒绝' })
  ]);
  assert.deepEqual(result.candidates.map((c) => c.teacherId).sort(), ['ok-1', 'ok-2', 'ok-3']);
}

// 工具函数与固定指纹
{
  assert.deepEqual(gradeOrdinalRange('初中'), [7, 8, 9]);
  assert.deepEqual(gradeOrdinalRange('高三'), [12]);
  assert.deepEqual(gradeOrdinalRange('小学三'), [3]);
  assert.deepEqual(gradeOrdinalRange(''), []);
  assert.equal(haversineKm(39.084, 117.201, 39.084, 117.201), 0);
  assert.ok(Math.abs(haversineKm(39.084, 117.201, 40.084, 117.201) - 111.19) < 0.2);
  assert.equal(cosineSimilarity([], []), null);
  assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), null);
  const vector = fixtureEmbedding('高中数学 函数 竞赛');
  assert.equal(vector.length, 1024);
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  assert.ok(Math.abs(norm - 1) < 1e-9);
  assert.ok(cosineSimilarity(vector, fixtureEmbedding('高中数学 函数 竞赛')) > 0.999999);
  assert.notEqual(cosineSimilarity(vector, fixtureEmbedding('小学语文 阅读')), 1);
  assert.equal(typeof fixtureEmbedding(''), 'object');
}

console.log('Matching L1-L3 pipeline tests passed (16 scenarios)');
