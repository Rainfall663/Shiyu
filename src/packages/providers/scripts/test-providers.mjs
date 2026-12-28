import assert from 'node:assert/strict';
import {
  MockAsrProvider,
  MockEmbeddingProvider,
  MockFundProvider,
  MockLlmProvider,
  MockSmsProvider
} from '../dist/index.js';

const provider = new MockFundProvider();
const input = { operationKey: 'provider_test_deposit_001', amountFen: 12000n, currency: 'CNY' };

const first = await provider.freezeDeposit(input);
assert.equal(first.status, 'SUCCEEDED');
assert.equal(first.idempotent, false);
assert.equal(first.amountFen, 12000n);

const retry = await provider.freezeDeposit(input);
assert.equal(retry.operationKey, first.operationKey);
assert.equal(retry.channelTxnId, first.channelTxnId);
assert.equal(retry.idempotent, true);

const queried = await provider.query(input.operationKey);
assert.equal(queried?.operationKey, retry.operationKey);
assert.equal(queried?.channelTxnId, retry.channelTxnId);
assert.equal(queried?.amountFen, retry.amountFen);
assert.equal(queried?.idempotent, false);
assert.equal(await provider.query('provider_test_missing'), null);
assert.equal(provider.verifyCallback('{}', 'mock-signature'), true);
assert.equal(provider.verifyCallback('{}', 'bad-signature'), false);

const sms = await new MockSmsProvider().sendCode({ phone: '13800000001', code: '123456', requestId: 'sms_001' });
assert.equal(sms.status, 'SENT');
assert.equal(sms.providerMessageId, 'mock_sms_sms_001');

const llm = await new MockLlmProvider().run({ task: 'parse_requirement', input: '高中数学', requestId: 'llm_001' });
assert.equal(llm.mode, 'mock');
assert.equal(llm.status, 'SUCCEEDED');

const asr = await new MockAsrProvider().transcribe({ mediaKey: 'video_001', requestId: 'asr_001' });
assert.equal(asr.status, 'MANUAL_REVIEW');
assert.equal(asr.text, null);

const embedding = await new MockEmbeddingProvider().embed({ text: 'fixture', requestId: 'embedding_001' });
assert.equal(embedding.vector.length, 1024);
assert.equal(embedding.vector[0], 1);
assert.equal(embedding.vector.slice(1).every((value) => value === 0), true);

console.log('Provider mock tests passed');
