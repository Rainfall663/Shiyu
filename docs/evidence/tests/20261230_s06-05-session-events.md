# S06-05 试课事件不可篡改留痕验收证据

## 实现范围

- `POST /assignments/{sessionId}/events` 管理员追加事件
- `GET /assignments/{sessionId}/events` 管理员查询时间线
- 内存和 SQL Server `session_event` 仓储
- 事件只提供追加和查询接口，不提供更新或删除接口
- 保存事件类型、操作人、角色、前后状态、结构化 payload 和时间戳
- SQL Server 使用表级约束校验会话外键和 JSON payload

## 验证命令

```text
npx tsc -p src/packages/db/tsconfig.json
npx tsc -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-trial-event-memory.mjs
node src/apps/api/scripts/test-trial-start-memory.mjs
node src/apps/api/scripts/test-nest-routes.mjs
node src/apps/api/scripts/test-auth-routes.mjs
node scripts/validate-contracts.mjs
node scripts/validate-fixtures.mjs
node scripts/validate-dictionaries.mjs
```

## 结果

全部通过。内存测试覆盖追加顺序和查询结果，编译、Nest/API 回归、契约、Fixture 和字典检查通过。真实 SQL Server 服务联调和事件查询运行验证尚未执行。

