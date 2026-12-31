import assert from 'node:assert/strict';
import { MemoryTrialSessionEventRepository } from '../dist/nest/context.service.js';

const repo = new MemoryTrialSessionEventRepository();
const first = await repo.append({ sessionId: 's1000000-0000-4000-8000-000000000001', eventType: 'START_PARENT', actorId: 'u1000000-0000-4000-8000-000000000001', actorRole: '家长', fromState: '待开课', toState: '待开课', payload: { clickedAt: 1 } });
const second = await repo.append({ sessionId: first.sessionId, eventType: 'START_TEACHER', actorId: 'u1000000-0000-4000-8000-000000000002', actorRole: '教员', fromState: '待开课', toState: '试课中·第1小时', payload: null });
const events = await repo.list(first.sessionId);
assert.equal(events.length, 2);
assert.equal(events[0].eventType, 'START_PARENT');
assert.equal(events[1].toState, '试课中·第1小时');
console.log('Trial event memory tests passed');
