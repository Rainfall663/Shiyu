import assert from 'node:assert/strict';
import { SqlServerRequirementRepository } from '../dist/index.js';

class FakePool {
  rows = [];
  queries = [];

  request() {
    const inputs = new Map();
    const request = {
      input: (name, type, value) => {
        inputs.set(name, { type, value });
        return request;
      },
      query: async (text) => {
        this.queries.push({ text, inputs: new Map(inputs) });
        return { recordset: this.rows };
      }
    };
    return request;
  }
}

const pool = new FakePool();
const repository = new SqlServerRequirementRepository(pool);
const now = new Date('2026-12-28T08:00:00.000Z');
const requirementId = '00000000-0000-4000-8000-000000000071';
pool.rows = [{
  id: requirementId,
  status: '已发布',
  subject_code: 'subject_math',
  grade: '高中',
  region_code: 'region_tianjin_nankai',
  service_mode: '上门',
  list_type: '频课',
  hourly_rate: '12000',
  session_hours: '2.0',
  weekly_freq: 2,
  total_sessions: 8,
  created_at: now,
  updated_at: now
}];

const rows = await repository.listHall({
  subjectCode: 'subject_math',
  regionCode: 'region_tianjin_nankai',
  grade: '高中',
  serviceMode: '上门',
  listType: '频课'
});
assert.equal(rows.length, 1);
assert.deepEqual(rows[0], {
  id: requirementId,
  status: '已发布',
  subjectCode: 'subject_math',
  grade: '高中',
  regionCode: 'region_tianjin_nankai',
  serviceMode: '上门',
  listType: '频课',
  hourlyRate: 12000,
  sessionHours: 2,
  weeklyFreq: 2,
  totalSessions: 8,
  createdAt: Math.floor(now.getTime() / 1000),
  updatedAt: Math.floor(now.getTime() / 1000)
});
assert.equal(Object.keys(rows[0]).includes('parentId'), false);
assert.equal(Object.keys(rows[0]).includes('detail'), false);

const first = pool.queries[0];
assert.match(first.text, /status = N'已发布'/);
for (const column of ['subject_code', 'grade', 'region_code', 'service_mode', 'list_type', 'session_hours', 'weekly_freq', 'total_sessions']) {
  assert.match(first.text, new RegExp(`${column} IS NOT NULL`));
}
assert.doesNotMatch(first.text, /hourly_rate IS NOT NULL/);
assert.doesNotMatch(first.text, /parent_id|child_profile_id|guardian_consent_id|\bdetail\b/);
assert.doesNotMatch(first.text, /SELECT\s+\*/i);
assert.match(first.text, /ORDER BY updated_at DESC, id ASC/);
for (const [name, value] of Object.entries({
  subjectCode: 'subject_math',
  regionCode: 'region_tianjin_nankai',
  grade: '高中',
  serviceMode: '上门',
  listType: '频课'
})) {
  assert.equal(first.inputs.get(name).value, value);
  assert.match(first.text, new RegExp(`${name === 'subjectCode' ? 'subject_code' : name === 'regionCode' ? 'region_code' : name === 'serviceMode' ? 'service_mode' : name === 'listType' ? 'list_type' : name} = @${name}`));
}

await repository.listHall();
const second = pool.queries[1];
assert.equal(second.inputs.size, 0);
assert.doesNotMatch(second.text, /subject_code = @subjectCode|region_code = @regionCode|grade = @grade|service_mode = @serviceMode|list_type = @listType/);

// 报价单（hourly_rate 为空）也可进入需求大厅，由教员在投递时报价。
pool.rows = [{ ...pool.rows[0], hourly_rate: null }];
const unpriced = await repository.listHall({ subjectCode: 'subject_math' });
assert.equal(unpriced[0].hourlyRate, null);

console.log('Requirement hall SQL Server repository tests passed');
