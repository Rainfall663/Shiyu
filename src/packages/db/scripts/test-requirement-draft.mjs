import assert from 'node:assert/strict';
import sql from 'mssql';
import { createSqlServerPool, SqlServerChildConsentRepository, SqlServerRequirementRepository } from '../dist/index.js';

const password = process.env.MSSQL_SA_PASSWORD || process.env.DB_PASSWORD;
if (!password) throw new Error('MSSQL_SA_PASSWORD or DB_PASSWORD is required');
const pool = await createSqlServerPool({ server: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 1433), database: process.env.DB_NAME || 'shiyu', user: process.env.DB_USER || 'sa', password });
const parentId = '00000000-0000-4000-8000-000000000051';
try {
  await pool.request().input('id', sql.UniqueIdentifier, parentId).input('phoneEnc', sql.NVarChar(256), 'v1:test-parent').input('phoneHash', sql.Char(64), 'c'.repeat(64)).query("INSERT INTO dbo.[user] (id, phone_enc, phone_hash, role, name, status, created_at, updated_at) VALUES (@id, N'v1:test-parent', @phoneHash, N'家长', N'S03-02测试家长', N'正常', SYSUTCDATETIME(), SYSUTCDATETIME())");
  const childRepo = new SqlServerChildConsentRepository(pool);
  const child = await childRepo.createChild(parentId, 'v1:child', '未成年人');
  const consent = await childRepo.createConsent(child.id, parentId, 'guardian-consent-v1', { purpose: '需求发布' });
  const requirementRepo = new SqlServerRequirementRepository(pool);
  const draft = await requirementRepo.createDraft(parentId, child.id, consent.id, '未成年人');
  assert.equal(draft.status, '草稿');
  assert.equal((await requirementRepo.listDrafts(parentId)).length, 1);
  console.log('SQL Server requirement draft repository test passed');
} finally {
  await pool.request().input('parentId', sql.UniqueIdentifier, parentId).query('DELETE FROM dbo.requirement WHERE parent_id = @parentId; DELETE FROM dbo.guardian_consent WHERE guardian_user_id = @parentId; DELETE FROM dbo.child_profile WHERE parent_id = @parentId; DELETE FROM dbo.[user] WHERE id = @parentId;');
  await pool.close();
}
