import assert from 'node:assert/strict';
import { SqlServerApplicationRepository } from '../dist/index.js';

class FakePool {
  rows = [];
  queries = [];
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
        return { recordset: this.rows };
      }
    };
    return request;
  }
}

const pool = new FakePool();
const repository = new SqlServerApplicationRepository(pool);
const now = new Date('2026-12-29T02:00:00.000Z');
const applicationId = '00000000-0000-4000-8000-000000000101';
const requirementId = '00000000-0000-4000-8000-000000000102';
const teacherId = '00000000-0000-4000-8000-000000000103';
const reviewerId = '00000000-0000-4000-8000-000000000104';
const row = {
  id: applicationId,
  requirement_id: requirementId,
  teacher_id: teacherId,
  status: '待审',
  quoted_rate: '15000',
  message: '数学硕士',
  reviewed_by: null,
  reviewed_at: null,
  reject_reason: null,
  created_at: now,
  updated_at: now,
  version: 1
};

// 创建：事务 + 行锁 + 发布/运营开关/重复/被拒/三限校验 + 显式列读取。
pool.rows = [row];
const created = await repository.createApplication({ teacherId, requirementId, quotedRate: 15000, message: '数学硕士' });
assert.deepEqual(created, {
  id: applicationId,
  requirementId,
  teacherId,
  status: '待审',
  quotedRate: 15000,
  message: '数学硕士',
  reviewedBy: null,
  reviewedAt: null,
  rejectReason: null,
  createdAt: Math.floor(now.getTime() / 1000),
  updatedAt: Math.floor(now.getTime() / 1000),
  version: 1
});
const createQuery = pool.queries[0];
assert.match(createQuery.text, /SET XACT_ABORT ON/);
assert.match(createQuery.text, /BEGIN TRANSACTION/);
assert.match(createQuery.text, /COMMIT TRANSACTION/);
assert.match(createQuery.text, /FROM dbo\.\[user\] WITH \(UPDLOCK, HOLDLOCK\)/);
assert.match(createQuery.text, /FROM dbo\.requirement WITH \(UPDLOCK, HOLDLOCK\)/);
assert.match(createQuery.text, /IF @requirementStatus <> N'已发布' THROW 51002, N'REQUIREMENT_NOT_PUBLISHED'/);
assert.match(createQuery.text, /FROM dbo\.region_subject_rule WHERE region_code = @regionCode AND subject_code = @subjectCode/);
assert.match(createQuery.text, /IF @ruleEnabled = 0 THROW 51003, N'REGION_SUBJECT_DISABLED'/);
assert.match(createQuery.text, /IF EXISTS \(SELECT 1 FROM dbo\.application WITH \(UPDLOCK, HOLDLOCK\) WHERE requirement_id = @requirementId AND teacher_id = @teacherId AND status IN \(N'待审', N'通过'\)\)/);
assert.match(createQuery.text, /IF EXISTS .*status = N'拒绝'/);
assert.match(createQuery.text, /IF @dailyCount >= 10 THROW 51005, N'DAILY_APPLICATION_LIMIT'/);
assert.match(createQuery.text, /IF @activeCount >= 20 THROW 51006, N'REQUIREMENT_CANDIDATE_LIMIT'/);
assert.match(createQuery.text, /INSERT INTO dbo\.application \(id, requirement_id, teacher_id, status, quoted_rate, message, created_at, updated_at, version\)/);
assert.match(createQuery.text, /VALUES \(@id, @requirementId, @teacherId, N'待审', @quotedRate, @message, SYSUTCDATETIME\(\), SYSUTCDATETIME\(\), 1\)/);
assert.doesNotMatch(createQuery.text, /SELECT\s+\*/i);
assert.doesNotMatch(createQuery.text, /parent_id|child_profile_id|guardian_consent_id|\bdetail\b/);
assert.match(createQuery.inputs.get('id').value, /^[0-9a-f-]{36}$/);
assert.equal(createQuery.inputs.get('teacherId').value, teacherId);
assert.equal(createQuery.inputs.get('requirementId').value, requirementId);
assert.equal(createQuery.inputs.get('quotedRate').value, 15000);
assert.equal(createQuery.inputs.get('message').value, '数学硕士');
const dayStart = createQuery.inputs.get('dayStart').value;
const dayEnd = createQuery.inputs.get('dayEnd').value;
assert.ok(dayEnd.getTime() - dayStart.getTime() === 24 * 60 * 60 * 1000);
assert.ok(dayStart.getTime() <= Date.now() && Date.now() < dayEnd.getTime());
assert.equal(createQuery.inputs.get('dayStart').type.name, 'DateTime2');
assert.equal(createQuery.inputs.get('dayEnd').type.name, 'DateTime2');

// 查询本人：参数化、显式列、按时间倒序。
pool.queries = [];
pool.rows = [row, { ...row, id: '00000000-0000-4000-8000-000000000105', status: '通过', reviewed_by: reviewerId, reviewed_at: now }];
const listed = await repository.listByTeacher(teacherId);
assert.equal(listed.length, 2);
assert.equal(listed[1].reviewedBy, reviewerId);
assert.equal(listed[1].reviewedAt, Math.floor(now.getTime() / 1000));
const listQuery = pool.queries[0];
assert.match(listQuery.text, /FROM dbo\.application WHERE teacher_id = @teacherId ORDER BY created_at DESC, id ASC/);
assert.equal(listQuery.inputs.get('teacherId').value, teacherId);
assert.doesNotMatch(listQuery.text, /SELECT\s+\*/i);

pool.queries = [];
pool.rows = [];
assert.equal(await repository.getApplication(applicationId), null);
assert.equal(pool.queries[0].inputs.get('applicationId').value, applicationId);

// 撤回：仅本人 + 仅待审 + 报价作废。
pool.queries = [];
pool.rows = [{ ...row, status: '已撤回', quoted_rate: null, version: 2 }];
const withdrawn = await repository.withdrawApplication(teacherId, applicationId);
assert.equal(withdrawn.status, '已撤回');
assert.equal(withdrawn.quotedRate, null);
assert.equal(withdrawn.version, 2);
const withdrawQuery = pool.queries[0];
assert.match(withdrawQuery.text, /FROM dbo\.application WITH \(UPDLOCK, HOLDLOCK\) WHERE id = @applicationId AND teacher_id = @teacherId/);
assert.match(withdrawQuery.text, /IF @status <> N'待审' THROW 51008, N'APPLICATION_STATE_CONFLICT'/);
assert.match(withdrawQuery.text, /UPDATE dbo\.application SET status = N'已撤回', quoted_rate = NULL, updated_at = SYSUTCDATETIME\(\), version = version \+ 1/);
assert.match(withdrawQuery.text, /WHERE id = @applicationId AND teacher_id = @teacherId AND status = N'待审'/);
assert.equal(withdrawQuery.inputs.get('teacherId').value, teacherId);

// 退出候选：仅本人 + 仅通过 + 报价作废。
pool.queries = [];
pool.rows = [{ ...row, status: '已退出', quoted_rate: null, version: 2 }];
const exited = await repository.exitCandidate(teacherId, applicationId);
assert.equal(exited.status, '已退出');
assert.equal(exited.quotedRate, null);
const exitQuery = pool.queries[0];
assert.match(exitQuery.text, /IF @status <> N'通过' THROW 51008, N'APPLICATION_STATE_CONFLICT'/);
assert.match(exitQuery.text, /UPDATE dbo\.application SET status = N'已退出', quoted_rate = NULL/);
assert.match(exitQuery.text, /WHERE id = @applicationId AND teacher_id = @teacherId AND status = N'通过'/);

// 审核：仅待审可审；通过不修改 quoted_rate（报价锁定）；拒绝必须带理由。
await assert.rejects(repository.reviewApplication(reviewerId, applicationId, '待定', null), /INVALID_REVIEW_DECISION/);
await assert.rejects(repository.reviewApplication(reviewerId, applicationId, '拒绝', null), /REJECT_REASON_REQUIRED/);
pool.queries = [];
pool.rows = [{ ...row, status: '通过', quoted_rate: 15000, reviewed_by: reviewerId, reviewed_at: now, version: 2 }];
const approved = await repository.reviewApplication(reviewerId, applicationId, '通过', null);
assert.equal(approved.status, '通过');
assert.equal(approved.quotedRate, 15000);
assert.equal(approved.reviewedBy, reviewerId);
const reviewQuery = pool.queries[0];
assert.match(reviewQuery.text, /IF @status <> N'待审' THROW 51008, N'APPLICATION_STATE_CONFLICT'/);
const reviewUpdate = reviewQuery.text.match(/UPDATE dbo\.application SET([\s\S]*?)WHERE/);
assert.ok(reviewUpdate);
assert.doesNotMatch(reviewUpdate[1], /quoted_rate/);
assert.match(reviewQuery.text, /status = @decision, reviewed_by = @reviewerId, reviewed_at = SYSUTCDATETIME\(\), reject_reason = @rejectReason, updated_at = SYSUTCDATETIME\(\), version = version \+ 1/);
assert.equal(reviewQuery.inputs.get('decision').value, '通过');
assert.equal(reviewQuery.inputs.get('rejectReason').value, null);
assert.equal(reviewQuery.inputs.get('reviewerId').value, reviewerId);

pool.queries = [];
pool.rows = [{ ...row, status: '拒绝', reject_reason: '不匹配', reviewed_by: reviewerId, reviewed_at: now }];
const rejected = await repository.reviewApplication(reviewerId, applicationId, '拒绝', '不匹配');
assert.equal(rejected.status, '拒绝');
assert.equal(rejected.rejectReason, '不匹配');
assert.equal(pool.queries[0].inputs.get('rejectReason').value, '不匹配');

// 错误映射：SQL THROW 文本与唯一索引冲突都映射为稳定业务错误码。
pool.queries = [];
pool.rows = [];
pool.error = new Error("Request failed: THROW 51004, N'ACTIVE_APPLICATION_EXISTS', 1");
await assert.rejects(repository.createApplication({ teacherId, requirementId, quotedRate: null, message: null }), { message: /^ACTIVE_APPLICATION_EXISTS$/ });
pool.error = Object.assign(new Error('Violation of UNIQUE KEY constraint UX_application_active'), { number: 2601 });
await assert.rejects(repository.withdrawApplication(teacherId, applicationId), { message: /^ACTIVE_APPLICATION_EXISTS$/ });
pool.error = new Error("THROW 51008, N'APPLICATION_STATE_CONFLICT', 1");
await assert.rejects(repository.exitCandidate(teacherId, applicationId), { message: /^APPLICATION_STATE_CONFLICT$/ });
pool.error = null;

console.log('Application SQL Server repository tests passed');
