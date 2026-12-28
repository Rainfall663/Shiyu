import { readFile } from 'node:fs/promises';
import { access } from 'node:fs/promises';

const root = new URL('../contracts/v1/1.0.0/', import.meta.url);
const requiredFiles = [
  'README.md',
  'openapi.yaml',
  'error-codes.yaml',
  'permissions.yaml',
  'state-transitions.yaml',
  'idempotency.yaml',
  'schemas/common.response.schema.json',
  'schemas/error.response.schema.json',
  'callbacks/fund-provider.mock.json'
];

for (const relativePath of requiredFiles) {
  const fileUrl = new URL(relativePath, root);
  await access(fileUrl);
}

for (const relativePath of [
  'schemas/common.response.schema.json',
  'schemas/error.response.schema.json',
  'callbacks/fund-provider.mock.json'
]) {
  const fileUrl = new URL(relativePath, root);
  JSON.parse(await readFile(fileUrl, 'utf8'));
}

console.log(`Contract scaffold check passed: ${requiredFiles.length} required files`);
