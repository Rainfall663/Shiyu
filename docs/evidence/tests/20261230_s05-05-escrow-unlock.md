# S05-05 信息费托管与联系方式解锁验收证据

## 实现范围

- `POST /assignments/{assignmentId}/escrow/confirm` 托管到账确认
- `GET /assignments/{assignmentId}/contact-card` 联系方式白名单卡片
- 内存和 SQL Server 托管仓储
- `待支付 -> 对接中` 与 `未托管 -> 托管中` 状态迁移
- `settlement_log.idempotency_key` 唯一约束和串行化回调处理
- 托管前只返回区域，托管后按查看者角色返回手机号，教员额外获得上门单地址
- 托管确认响应不返回联系方式字段

## 验证命令

```text
npx tsc -p src/packages/db/tsconfig.json
npx tsc -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-auth-routes.mjs
node src/apps/api/scripts/test-nest-routes.mjs
node scripts/validate-contracts.mjs
node scripts/validate-fixtures.mjs
node scripts/validate-dictionaries.mjs
```

## 结果

全部通过。现有 Nest 回归、编译、契约、Fixture 和字典检查通过。SQL Server 仓储已使用 `SERIALIZABLE`、`UPDLOCK,HOLDLOCK` 和 `settlement_log` 唯一幂等键实现回调去重。真实 SQL Server 和完整分配到待支付的端到端运行联调尚未执行。

