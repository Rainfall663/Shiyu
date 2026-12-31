# S06-01 试课会话创建验收证据

## 实现范围

- `POST /assignments/{assignmentId}/trial-sessions` 家长创建试课会话
- 仅允许 `对接中` 分配创建
- 押金账户状态必须为 `已冻结`，且冻结金额等于一小时课时费
- 同一需求前两次创建免费，第 3 次及以后要求 4000 分重匹服务费
- 时段必须为未来时间，并拒绝教员或家长已有未结束会话的冲突时段
- 内存和 SQL Server 试课会话仓储
- SQL Server 使用串行化事务和锁定读取，创建会话与重匹计数保持一致

## 验证命令

```text
npx tsc -p src/packages/db/tsconfig.json
npx tsc -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-nest-routes.mjs
node src/apps/api/scripts/test-auth-routes.mjs
node scripts/validate-contracts.mjs
node scripts/validate-fixtures.mjs
node scripts/validate-dictionaries.mjs
```

## 结果

全部通过。Nest 路由已注册，DB/API 编译、认证回归、契约、Fixture 和字典检查通过。真实 SQL Server 服务联调以及包含完整“对接中分配、押金冻结、两次历史试课、第 3 次收费”的端到端脚本尚未执行。

