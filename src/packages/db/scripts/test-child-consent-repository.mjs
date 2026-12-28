import assert from 'node:assert/strict';
import sql from 'mssql';
import { createSqlServerPool, SqlServerChildConsentRepository } from '../dist/index.js';

const password = process.env.MSSQL_SA_PASSWORD || process.env.DB_PASSWORD;
if (!password) throw new Error('MSSQL_SA_PASSWORD or DB_PASSWORD is required');
const pool = await createSqlServerPool({ server: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 1433), database: process.env.DB_NAME || 'shiyu', user: process.env.DB_USER || 'sa', password });
const parentId = '00000000-0000-4000-8000-000000000041';
const phoneHash = 'a'.repeat(64);

try {
  await pool.request()
    .input('id', sql.UniqueIdentifier, parentId)
    .input('phoneEnc', sql.NVarChar(256), 'v1:test-parent')
    .input('phoneHash', sql.Char(64), phoneHash)
    .query("INSERT INTO dbo.[user] (id, phone_enc, phone_hash, role, name, status, created_at, updated_at) VALUES (@id, @phoneEnc, @phoneHash, N'家长', N'测试家长 S03', N'正常', SYSUTCDATETIME(), SYSUTCDATETIME())");
  const repository = new SqlServerChildConsentRepository(pool);
  const child = await repository.createChild(parentId, 'v1:test-child', '未成年人');
  assert.equal(child.parentId, parentId);
  assert.equal((await repository.listChildren(parentId)).length, 1);
  const consent = await repository.createConsent(child.id, parentId, 'guardian-consent-v1', { purpose: '需求发布', dataScope: ['需求匹配'] });
  assert.equal(consent.status, '有效');
  assert.equal((await repository.listConsents(child.id, parentId)).length, 1);
  console.log('SQL Server child and guardian consent repository test passed');
} finally {
  await pool.request().input('parentId', sql.UniqueIdentifier, parentId).query('DELETE FROM dbo.guardian_consent WHERE guardian_user_id = @parentId; DELETE FROM dbo.child_profile WHERE parent_id = @parentId; DELETE FROM dbo.[user] WHERE id = @parentId;');
  await pool.close();
}
