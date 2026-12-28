import assert from 'node:assert/strict';
import { createApiServer } from '../src/server.mjs';

const server = createApiServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

try {
  const healthResponse = await fetch(`${baseUrl}/healthz`, {
    headers: { 'x-request-id': 'req_test_health' }
  });
  assert.equal(healthResponse.status, 200);
  assert.deepEqual(await healthResponse.json(), {
    code: 'OK',
    data: { status: 'UP' },
    requestId: 'req_test_health'
  });

  const missingResponse = await fetch(`${baseUrl}/missing`);
  assert.equal(missingResponse.status, 404);
  const missingBody = await missingResponse.json();
  assert.equal(missingBody.code, 'NOT_FOUND');
  assert.equal(typeof missingBody.requestId, 'string');
} finally {
  await new Promise((resolve) => server.close(resolve));
}

console.log('API health contract test passed');
