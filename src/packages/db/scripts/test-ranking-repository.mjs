import assert from 'node:assert/strict';
import { SqlServerMatchRunRepository } from '../dist/index.js';

class FakePool {
  queries = [];
  response = { recordset: [{ id: '00000000-0000-4000-8000-000000000301' }], recordsets: [[{ id: '00000000-0000-4000-8000-000000000301' }]] };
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
const runId = '00000000-0000-4000-8000-000000000301';
const rankingState = {
  rankingVersion: 'l4-1.0.0',
  current: {
    taskId: '00000000-0000-4000-8000-000000000302',
    status: '已完成',
    results: [{ teacherId: '00000000-0000-4000-8000-000000000303', baseRank: 1, finalRank: 1, reason: '匹配度较高' }]
  },
  archive: []
};

await repository.saveRankingState(runId, rankingState);
assert.equal(pool.queries.length, 1);
const query = pool.queries[0];
// 只更新 match_run.param_snapshot 的 l4Ranking 键，绝不更新 match_candidate 或原 param_snapshot 键。
assert.match(query.text, /UPDATE dbo\.match_run/);
assert.match(query.text, /SET param_snapshot = JSON_MODIFY\(param_snapshot, '\$\.l4Ranking', JSON_QUERY\(@rankingJson\)\)/);
assert.match(query.text, /OUTPUT INSERTED\.id/);
assert.match(query.text, /WHERE id = @runId AND status = N'已完成' AND ISJSON\(param_snapshot\) = 1/);
assert.doesNotMatch(query.text, /match_candidate/i);
assert.doesNotMatch(query.text, /SET param_snapshot\s*=\s*@/);
assert.equal(query.inputs.get('runId').value, runId);
assert.deepEqual(JSON.parse(query.inputs.get('rankingJson').value), rankingState);
assert.ok(query.inputs.get('rankingJson').value);

// 无匹配行（运行不存在或未完成）明确抛出 MATCH_RUN_NOT_COMPLETED，由服务映射为 409 CONFLICT。
pool.response = { recordset: [], recordsets: [[]] };
await assert.rejects(
  () => repository.saveRankingState(runId, { ...rankingState, archive: [rankingState.current] }),
  { message: /^MATCH_RUN_NOT_COMPLETED$/ }
);
// SQL 错误（如 ISJSON/JSON_MODIFY 失败）原样抛出，不伪装成功。
pool.error = new Error('JSON path is not properly formatted');
await assert.rejects(() => repository.saveRankingState(runId, rankingState), /JSON path is not properly formatted/);

console.log('Ranking archive SQL Server repository FakePool tests passed (no real SQL Server executed)');
