import assert from 'node:assert/strict';
import { MemoryR1DisputeRepository } from '../dist/nest/context.service.js';
const sessions=[{id:'r1-session-001',state:'待申报'}];const repo=new MemoryR1DisputeRepository(sessions);
const d=await repo.create(sessions[0].id,'parent',['payment-proof','timeline']);assert.equal(d.state,'待裁定');
const ruled=await repo.rule(d.id,'admin','成功','双方证据显示试课已达成','双方申报与时间线一致',['payment-proof','timeline']);assert.equal(ruled.state,'已裁定');assert.equal(sessions[0].state,'已结束·已签约(S4)');
console.log('R1 dispute memory tests passed');
