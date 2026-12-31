import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { SqlServerMatchRunRepository } from '../dist/index.js';

class FakePool {
  queries = [];
  response = { recordset: [], recordsets: [[]] };
  error = null;

  request() {
    const inputs = new Map();
    const request = {
      input: (name, type, value) => {
        inputs.set(name, { type, value });
        return request;
      },
      query: async (text) => {
        this.queries.push({ text, inputs: new Map(inputs) });
        if (this.error) throw this.error;
        return this.response;
      }
    };
    return request;
  }
}

const pool = new FakePool();
const repository = new SqlServerMatchRunRepository(pool);
const runId = '00000000-0000-4000-8000-000000000201';
const requirementId = '00000000-0000-4000-8000-000000000202';
const teacherId = '00000000-0000-4000-8000-000000000203';
const teacherId2 = '00000000-0000-4000-8000-000000000204';
const createdAt = new Date('2026-12-29T02:00:00.000Z');
const completedAt = new Date('2026-12-29T02:00:05.000Z');
const runRow = {
  id: runId,
  requirement_id: requirementId,
  input_version: 3,
  param_snapshot: JSON.stringify({ pipelineVersion: 'l1-l3-1.0.0', config: { weights: { subject: 35 } }, requirement: { version: 3 } }),
  embedding_model: 'fixture-embedding-1024',
  llm_model: null,
  status: '运行中',
  created_at: createdAt,
  completed_at: null
};
const candidateRow = {
  id: '00000000-0000-4000-8000-000000000205',
  run_id: runId,
  teacher_id: teacherId,
  saw_rank: 1,
  final_rank: 1,
  total_score: '96.13',
  subscores: JSON.stringify({ s_subj: 100, semanticDelta: 2.4, fitSessions: 3 }),
  reason: '科目匹配；时间重叠5h；距离1.0km',
  warnings: JSON.stringify(['VIEW_EVIDENCE_MISSING']),
  degraded_flags: JSON.stringify([]),
  outcome: '未处理',
  outcome_at: null
};
const beginInput = {
  requirementId, inputVersion: 3, paramSnapshot: { pipelineVersion: 'l1-l3-1.0.0', config: { weights: { subject: 35 } } },
  snapshotHash: 'snapshot-hash-1',
  embeddingModel: 'fixture-embedding-1024', llmModel: null, status: '运行中', dedupMinutes: 10
};

// beginRun：事务 + 需求行锁 + 发布/版本校验 + 10 分钟复用查询 + 快照写入
pool.response = { recordsets: [[{ ...runRow, reused: true }]] };
const begunReused = await repository.beginRun(beginInput);
assert.equal(begunReused.reused, true);
assert.deepEqual(begunReused.run, {
  id: runId,
  requirementId,
  inputVersion: 3,
  paramSnapshot: { pipelineVersion: 'l1-l3-1.0.0', config: { weights: { subject: 35 } }, requirement: { version: 3 } },
  embeddingModel: 'fixture-embedding-1024',
  llmModel: null,
  status: '运行中',
  createdAt: Math.floor(createdAt.getTime() / 1000),
  completedAt: null
});
let query = pool.queries[0];
assert.match(query.text, /SET XACT_ABORT ON/);
assert.match(query.text, /BEGIN TRANSACTION/);
assert.match(query.text, /COMMIT TRANSACTION/);
assert.match(query.text, /FROM dbo\.requirement WITH \(UPDLOCK, HOLDLOCK\) WHERE id = @requirementId/);
assert.match(query.text, /IF @requirementStatus IS NULL THROW 51031, N'MATCH_REQUIREMENT_NOT_FOUND'/);
assert.match(query.text, /IF @requirementStatus <> N'已发布' THROW 51032, N'MATCH_REQUIREMENT_NOT_READY'/);
assert.match(query.text, /IF @requirementVersion <> @inputVersion THROW 51033, N'MATCH_INPUT_VERSION_CHANGED'/);
assert.match(query.text, /FROM dbo\.match_run WITH \(UPDLOCK, HOLDLOCK\)/);
assert.match(query.text, /created_at >= DATEADD\(MINUTE, -@dedupMinutes, SYSUTCDATETIME\(\)\)/);
assert.match(query.text, /JSON_VALUE\(param_snapshot, '\$\.snapshotHash'\) = @snapshotHash/);
assert.match(query.text, /status IN \(N'运行中', N'已完成'\)/);
assert.match(query.text, /ORDER BY created_at DESC/);
assert.match(query.text, /CAST\(1 AS bit\) AS reused/);
assert.match(query.text, /INSERT INTO dbo\.match_run \(id, requirement_id, input_version, param_snapshot, embedding_model, llm_model, status\)/);
assert.match(query.text, /VALUES \(@id, @requirementId, @inputVersion, @paramSnapshot, @embeddingModel, @llmModel, @status\)/);
assert.doesNotMatch(query.text, /SELECT\s+\*/i);
assert.match(query.inputs.get('id').value, /^[0-9a-f-]{36}$/);
assert.equal(query.inputs.get('requirementId').value, requirementId);
assert.equal(query.inputs.get('inputVersion').value, 3);
assert.equal(query.inputs.get('dedupMinutes').value, 10);
assert.equal(query.inputs.get('snapshotHash').value, 'snapshot-hash-1');
assert.equal(query.inputs.get('status').value, '运行中');
assert.equal(query.inputs.get('llmModel').value, null);
assert.deepEqual(JSON.parse(query.inputs.get('paramSnapshot').value), beginInput.paramSnapshot);

pool.queries = [];
pool.response = { recordsets: [[{ ...runRow, reused: false }]] };
const begunNew = await repository.beginRun(beginInput);
assert.equal(begunNew.reused, false);
assert.equal(begunNew.run.status, '运行中');

// 错误码映射（THROW 错误消息原样透传，其他数据库错误不被改写）
pool.queries = [];
pool.error = new Error('Request failed: MATCH_REQUIREMENT_NOT_READY');
await assert.rejects(repository.beginRun(beginInput), (error) => error.message === 'MATCH_REQUIREMENT_NOT_READY');
pool.error = new Error('Connection lost while writing match_run');
await assert.rejects(repository.beginRun(beginInput), /Connection lost while writing match_run/);
pool.error = null;
pool.response = { recordset: [] };
await assert.rejects(repository.beginRun(beginInput), /MATCH_RUN_NOT_CREATED/);

// finishRun：行锁、幂等短路、确定性候选 ID、OPENJSON 落库、结果快照 JSON_MODIFY
pool.queries = [];
pool.response = {
  recordsets: [[{ ...runRow, status: '已完成', completed_at: completedAt }], [candidateRow]]
};
const longReason = '长'.repeat(300);
const finishInput = {
  runId, targetStatus: '已完成',
  candidates: [{
    teacherId, sawRank: 1, finalRank: 1, totalScore: 96.13,
    subscores: { s_subj: 100, semanticDelta: 2.4, fitSessions: 3 },
    reason: longReason, warnings: ['VIEW_EVIDENCE_MISSING'], degradedFlags: []
  }],
  resultSnapshot: { degradation: [], counterfactuals: { budgetPlus25Percent: 3, distance40km: 2 } }
};
const finished = await repository.finishRun(finishInput);
assert.equal(finished.run.status, '已完成');
assert.equal(finished.run.completedAt, Math.floor(completedAt.getTime() / 1000));
assert.equal(finished.candidates.length, 1);
assert.deepEqual(finished.candidates[0], {
  id: candidateRow.id,
  runId,
  teacherId,
  sawRank: 1,
  finalRank: 1,
  totalScore: 96.13,
  subscores: { s_subj: 100, semanticDelta: 2.4, fitSessions: 3 },
  reason: candidateRow.reason,
  warnings: ['VIEW_EVIDENCE_MISSING'],
  degradedFlags: [],
  outcome: '未处理',
  outcomeAt: null
});
query = pool.queries[0];
assert.match(query.text, /FROM dbo\.match_run WITH \(UPDLOCK, HOLDLOCK\) WHERE id = @runId/);
assert.match(query.text, /IF @status IS NULL THROW 51034, N'MATCH_RUN_NOT_FOUND'/);
assert.match(query.text, /IF @status <> N'运行中'/);
assert.match(query.text, /DELETE FROM dbo\.match_candidate WHERE run_id = @runId/);
assert.match(query.text, /INSERT INTO dbo\.match_candidate \(id, run_id, teacher_id, saw_rank, final_rank, total_score, subscores, reason, warnings, degraded_flags, outcome\)/);
assert.match(query.text, /FROM OPENJSON\(@candidatesJson\) WITH/);
assert.match(query.text, /teacherId uniqueidentifier '\$\.teacherId'/);
assert.match(query.text, /totalScore decimal\(5,2\) '\$\.totalScore'/);
assert.match(query.text, /N'未处理'/);
assert.match(query.text, /UPDATE dbo\.match_run/);
assert.match(query.text, /completed_at = SYSUTCDATETIME\(\)/);
assert.match(query.text, /JSON_MODIFY\(param_snapshot, '\$\.result', JSON_QUERY\(@resultJson\)\)/);
assert.match(query.text, /ORDER BY final_rank ASC, teacher_id ASC/);
const parsedCandidates = JSON.parse(query.inputs.get('candidatesJson').value);
assert.equal(parsedCandidates.length, 1);
const hex = createHash('sha256').update(`${runId}:${teacherId}`, 'utf8').digest('hex').slice(0, 32);
assert.equal(parsedCandidates[0].id, `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`);
assert.equal(parsedCandidates[0].reason.length, 256);
assert.equal(parsedCandidates[0].warnings, '["VIEW_EVIDENCE_MISSING"]');
assert.equal(parsedCandidates[0].degradedFlags, '[]');
assert.equal(query.inputs.get('runId').value, runId);
assert.equal(query.inputs.get('targetStatus').value, '已完成');
assert.deepEqual(JSON.parse(query.inputs.get('resultJson').value), finishInput.resultSnapshot);

// finishRun 失败终态可不写候选；未给 resultSnapshot 时 @resultJson 为 null
pool.queries = [];
pool.response = { recordsets: [[{ ...runRow, status: '失败', completed_at: completedAt }], []] };
const failed = await repository.finishRun({ runId, targetStatus: '失败', candidates: [], resultSnapshot: { failure: 'MATCH_EXECUTION_ERROR' } });
assert.equal(failed.run.status, '失败');
assert.equal(failed.candidates.length, 0);
assert.equal(JSON.parse(pool.queries[0].inputs.get('candidatesJson').value).length, 0);
pool.queries = [];
pool.response = { recordsets: [[{ ...runRow, status: '已取消', completed_at: completedAt }], []] };
await repository.finishRun({ runId, targetStatus: '已取消', candidates: [] });
assert.equal(pool.queries[0].inputs.get('resultJson').value, null);

// finishRun 不存在/错误码映射
pool.queries = [];
pool.response = { recordsets: [[], []] };
await assert.rejects(repository.finishRun({ runId, targetStatus: '已完成', candidates: [] }), /MATCH_RUN_NOT_FOUND/);
pool.error = new Error('Request failed: MATCH_RUN_NOT_FOUND');
await assert.rejects(repository.finishRun({ runId, targetStatus: '已完成', candidates: [] }), (error) => error.message === 'MATCH_RUN_NOT_FOUND');
pool.error = null;

// getRun：显式两段读取；不存在返回 null
pool.queries = [];
pool.response = { recordsets: [[runRow], [candidateRow]] };
const detail = await repository.getRun(runId);
assert.equal(detail.run.id, runId);
assert.equal(detail.candidates[0].totalScore, 96.13);
assert.equal(detail.candidates[0].subscores.semanticDelta, 2.4);
assert.equal(pool.queries[0].inputs.get('runId').value, runId);
assert.match(pool.queries[0].text, /FROM dbo\.match_run WHERE id = @runId/);
assert.match(pool.queries[0].text, /FROM dbo\.match_candidate WHERE run_id = @runId ORDER BY final_rank ASC, teacher_id ASC/);
assert.doesNotMatch(pool.queries[0].text, /SELECT\s+\*/i);
pool.queries = [];
pool.response = { recordsets: [[], []] };
assert.equal(await repository.getRun('missing'), null);

// listRuns / listCandidates：参数化、limit 边界、排序
pool.queries = [];
pool.response = { recordset: [runRow] };
assert.equal((await repository.listRuns(requirementId, 0)).length, 1);
query = pool.queries[0];
assert.equal(query.inputs.get('requirementId').value, requirementId);
assert.equal(query.inputs.get('limitRows').value, 1);
assert.match(query.text, /SELECT TOP \(@limitRows\)/);
assert.match(query.text, /WHERE requirement_id = @requirementId ORDER BY created_at DESC, id ASC/);
assert.doesNotMatch(query.text, /SELECT\s+\*/i);
pool.queries = [];
assert.equal((await repository.listRuns(null, 999)).length, 1);
query = pool.queries[0];
assert.equal(query.inputs.has('requirementId'), false);
assert.equal(query.inputs.get('limitRows').value, 50);
assert.doesNotMatch(query.text, /WHERE requirement_id/);
pool.queries = [];
pool.response = { recordset: [candidateRow] };
const candidates = await repository.listCandidates(runId);
assert.equal(candidates[0].teacherId, teacherId);
assert.match(pool.queries[0].text, /WHERE run_id = @runId ORDER BY final_rank ASC, teacher_id ASC/);

// loadTeacherCandidates：仅教员、最新认证、最新投递、浏览与活跃指派证据、JSON 解析与空值处理
pool.queries = [];
pool.response = {
  recordset: [
    {
      teacher_id: teacherId, user_status: '正常', credit_score: '87.5',
      subjects: '["subject_math","subject_physics"]', grade_range: '["高中"]', service_modes: '["上门","网络"]',
      availability: '[{"dow":6,"start":"09:00","end":"12:00"}]', school_tags: '["师范类"]', embedding: '[1,0,0]',
      region_code: 'region_tianjin', geo_lat: '39.0840000', geo_lng: '117.2010000', expected_price: '12000',
      is_listed: true, certification_status: '通过', application_status: '待审', viewed: 1, has_active_assignment: 0
    },
    {
      teacher_id: teacherId2, user_status: '正常', credit_score: null,
      subjects: null, grade_range: null, service_modes: null, availability: null, school_tags: null, embedding: null,
      region_code: null, geo_lat: null, geo_lng: null, expected_price: null,
      is_listed: false, certification_status: null, application_status: null, viewed: 0, has_active_assignment: 1
    }
  ]
};
const snapshots = await repository.loadTeacherCandidates(requirementId);
query = pool.queries[0];
assert.match(query.text, /FROM dbo\.\[user\] u JOIN dbo\.teacher_profile p ON p\.user_id = u\.id/);
assert.match(query.text, /WHERE u\.role = N'教员'/);
// 上架状态必须实时计算，不能读取从未由资料接口维护的缓存列 teacher_profile.is_listed。
assert.doesNotMatch(query.text, /p\.is_listed/);
assert.match(query.text, /CASE WHEN u\.status = N'正常'[\s\S]*OPENJSON\(p\.subjects\)[\s\S]*OPENJSON\(p\.grade_range\)[\s\S]*OPENJSON\(p\.service_modes\)[\s\S]*OPENJSON\(p\.availability\)[\s\S]*AS is_listed/);
assert.match(query.text, /c\.status[\s\S]*= N'通过'[\s\S]*THEN 1 ELSE 0 END AS is_listed/);
assert.match(query.text, /FROM dbo\.teacher_certification c WHERE c\.user_id = u\.id ORDER BY c\.created_at DESC/);
assert.match(query.text, /FROM dbo\.application a WHERE a\.requirement_id = @requirementId AND a\.teacher_id = u\.id ORDER BY a\.created_at DESC/);
assert.match(query.text, /FROM dbo\.requirement_view v WHERE v\.requirement_id = @requirementId AND v\.teacher_id = u\.id/);
assert.match(query.text, /FROM dbo\.assignment s WHERE s\.requirement_id = @requirementId AND s\.teacher_id = u\.id AND s\.status IN \(N'待家长确认', N'待教员确认', N'待押金', N'待支付', N'对接中'\)/);
assert.match(query.text, /p\.embedding/);
assert.equal(query.inputs.get('requirementId').value, requirementId);
assert.deepEqual(snapshots[0], {
  teacherId, status: '正常', subjects: ['subject_math', 'subject_physics'], gradeRange: ['高中'],
  serviceModes: ['上门', '网络'], availability: [{ dow: 6, start: '09:00', end: '12:00' }], schoolTags: ['师范类'],
  regionCode: 'region_tianjin', geoLat: 39.084, geoLng: 117.201, expectedPrice: 12000, creditScore: 87.5,
  certificationStatus: '通过', isListed: true, applicationStatus: '待审', viewed: true, hasActiveAssignment: false,
  gender: null, embedding: [1, 0, 0]
});
assert.deepEqual(snapshots[1], {
  teacherId: teacherId2, status: '正常', subjects: [], gradeRange: [], serviceModes: [], availability: [], schoolTags: [],
  regionCode: null, geoLat: null, geoLng: null, expectedPrice: null, creditScore: 85,
  certificationStatus: null, isListed: false, applicationStatus: null, viewed: false, hasActiveAssignment: true,
  gender: null, embedding: null
});

console.log('SQL Server match run repository FakePool tests passed (no real SQL Server executed)');
