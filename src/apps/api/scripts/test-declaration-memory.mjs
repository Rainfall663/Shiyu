import assert from 'node:assert/strict';
import { MemoryDeclarationRepository } from '../dist/nest/context.service.js';
const sessions=[{id:'decl-001',state:'待申报',createdAt:Math.floor(Date.now()/1000)-31*86400}];
const repo=new MemoryDeclarationRepository(sessions);
const first=await repo.declare('decl-001','parent','家长','成功',1000); assert.equal(first.state,'待对方响应');
const final=await repo.declare('decl-001','teacher','教员','成功',2000); assert.equal(final.state,'已结束·已签约(S4)');
const dead=[{id:'dead-001',state:'待申报',createdAt:Math.floor(Date.now()/1000)-31*86400}]; const deadRepo=new MemoryDeclarationRepository(dead); const expired=await deadRepo.expireDeadlock('dead-001'); assert.equal(expired.state,'已结束·失败(S5)');
console.log('Declaration memory tests passed');
