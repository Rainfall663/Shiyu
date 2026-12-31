# S07-01 课时费直付和 24 小时宽限验收证据

## 实现范围

- `POST /assignments/{sessionId}/payment` 家长支付第二小时课时费
- `POST /assignments/{sessionId}/payment/grace-expire` 宽限到期提醒
- 内存和 SQL Server `lesson_payment` 仓储
- `已结束·待支付 → 已付` 支付状态迁移
- 支付金额按一小时锁定课时费写入 `LessonPayment`
- 同一会话重复支付返回同一流水，不重复入账
- 24 小时宽限到期进入 `待申报` 提醒状态

## 验证命令

```text
npx tsc -p src/packages/db/tsconfig.json
npx tsc -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-lesson-payment-memory.mjs
node src/apps/api/scripts/test-trial-event-memory.mjs
node src/apps/api/scripts/test-nest-routes.mjs
node src/apps/api/scripts/test-auth-routes.mjs
node scripts/validate-contracts.mjs
node scripts/validate-fixtures.mjs
node scripts/validate-dictionaries.mjs
```

## 结果

全部通过。内存测试覆盖支付成功和重复支付幂等，编译、Nest/API 回归、契约、Fixture 和字典检查通过。真实 SQL Server 服务联调和 24 小时定时任务运行验证尚未执行。

