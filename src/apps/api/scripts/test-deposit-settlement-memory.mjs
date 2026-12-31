import assert from 'node:assert/strict';
import { MemoryDepositSettlementRepository } from '../dist/nest/context.service.js';
const sessions=[{id:'deposit-session-001',state:'已结束·已签约(S4)',depositAmountFen:12000n,depositRequiredFen:12000n,depositRefundedFen:0n,sourceTransactions:[{operationKey:'freeze-1'}]}];
const repo=new MemoryDepositSettlementRepository(sessions);const r=await repo.refund(sessions[0].id,'admin','refund-1');assert.equal(r.amountFen,12000n);const retry=await repo.refund(sessions[0].id,'admin','refund-1');assert.equal(retry.amountFen,12000n);const rec=await repo.reconcile(sessions[0].id);assert.equal(rec.balanced,true);
console.log('Deposit settlement memory tests passed');
