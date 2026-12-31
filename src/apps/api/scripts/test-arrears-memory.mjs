import assert from 'node:assert/strict';
import { MemoryArrearsRepository } from '../dist/nest/context.service.js';

const sessions = [{ id: 'arrears-session-001', teacherId: 'teacher-001', state: '待申报', payState: '未付', arrearsClaimDeadline: 2000 }];
const repo = new MemoryArrearsRepository(sessions);
const claimed = await repo.claim(sessions[0].id, 'teacher-001', 1000);
assert.equal(claimed.state, '待欠费复核');
assert.equal(claimed.arrearsReviewDeadline, 87400);
const reviewed = await repo.review(sessions[0].id, 'admin-001', '应付', 2000);
assert.equal(reviewed.state, '待申报');
console.log('Arrears memory tests passed');
