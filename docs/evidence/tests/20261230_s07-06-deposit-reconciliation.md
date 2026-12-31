# S07-06 押金退回和结算对账验收证据

## 实现范围

- `POST /assignments/{sessionId}/deposit/refund` T+1 押金退回
- `GET /assignments/{sessionId}/reconciliation` 来源流水对账查询
- 内存和 SQL Server 押金结算仓储
- 结算流水与 `deposit_account` 关联
- 押金退款幂等键和串行化事务
- 重启后通过本地 `settlement_log` 和押金账户重新计算对账结果

## 验证命令

```text
npx tsc -p src/packages/db/tsconfig.json
npx tsc -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-deposit-settlement-memory.mjs
node src/apps/api/scripts/test-r1-dispute-memory.mjs
node src/apps/api/scripts/test-w1-settlement-memory.mjs
node src/apps/api/scripts/test-nest-routes.mjs
node src/apps/api/scripts/test-auth-routes.mjs
node scripts/validate-contracts.mjs
node scripts/validate-fixtures.mjs
node scripts/validate-dictionaries.mjs
```

## 结果

全部通过。内存测试覆盖 T+1 退款、重复退款和余额对账，编译、Nest/API 回归、契约、Fixture 和字典检查通过。真实 SQL Server 服务联调、备份恢复和资金通道运行验证尚未执行。

