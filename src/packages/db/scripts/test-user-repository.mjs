import assert from 'node:assert/strict';
import { createSqlServerPool, SqlServerAdminGrantRepository, SqlServerUserRepository } from '../dist/index.js';

const password = process.env.MSSQL_SA_PASSWORD || process.env.DB_PASSWORD;
if (!password) {
  if (process.argv.includes('--skip-if-no-config')) {
    console.log('SQL Server integration test skipped: MSSQL_SA_PASSWORD or DB_PASSWORD is not configured');
    process.exit(0);
  }
  throw new Error('MSSQL_SA_PASSWORD or DB_PASSWORD is required');
}

const pool = await createSqlServerPool({
  server: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 1433),
  database: process.env.DB_NAME || 'shiyu',
  user: process.env.DB_USER || 'sa',
  password
});

try {
  const repository = new SqlServerUserRepository(pool);
  const user = await repository.findByPhoneHash('f'.repeat(64));
  assert.equal(user, undefined);
  const grantRepository = new SqlServerAdminGrantRepository(pool);
  const grant = await grantRepository.find('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
  assert.equal(grant, undefined);
} finally {
  await pool.close();
}

console.log('SQL Server user repository connectivity test passed');
