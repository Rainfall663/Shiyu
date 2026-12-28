import { createSqlServerPool, SqlServerUserRepository } from '../dist/index.js';

const password = process.env.MSSQL_SA_PASSWORD || process.env.DB_PASSWORD;
if (!password) throw new Error('MSSQL_SA_PASSWORD or DB_PASSWORD is required');

const pool = await createSqlServerPool({
  server: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 1433),
  database: process.env.DB_NAME || 'shiyu',
  user: process.env.DB_USER || 'sa',
  password
});

try {
  const count = await new SqlServerUserRepository(pool).anonymizeExpiredAccounts(Math.floor(Date.now() / 1000));
  console.log(`Account anonymization completed: ${count} account(s)`);
} finally {
  await pool.close();
}
