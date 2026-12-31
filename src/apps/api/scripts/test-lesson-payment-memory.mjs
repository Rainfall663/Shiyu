import assert from 'node:assert/strict';
import { MemoryLessonPaymentRepository } from '../dist/nest/context.service.js';

const sessions = [{ id: 'lesson-session-001', state: '已结束·待支付', hourlyRateAnchorFen: 12000n, teacherId: 'teacher-001' }];
const repo = new MemoryLessonPaymentRepository(sessions);
const paid = await repo.pay({ sessionId: sessions[0].id, parentId: 'p2000000-0000-4000-8000-000000000001', channelTxnId: 'txn-lesson-001' });
assert.equal(paid.state, '已支付');
assert.equal(paid.amountFen, 12000n);
const retry = await repo.pay({ sessionId: sessions[0].id, parentId: paid.parentId, channelTxnId: 'txn-lesson-001' });
assert.equal(retry.id, paid.id);
console.log('Lesson payment memory tests passed');
