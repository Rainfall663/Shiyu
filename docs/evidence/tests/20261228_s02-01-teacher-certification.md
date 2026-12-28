# S02-01 教员认证材料提交验收记录

- 验收日期：2026-12-28
- Story 范围：教员认证申请、证件哈希校验、私有文件 key 元数据、角色和重复提交保护

## 结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| 教员角色校验 | 通过 | 教员可访问认证接口，家长角色返回 `FORBIDDEN` |
| 必填资料校验 | 通过 | 姓名、学校、专业、学历缺失返回 `VALIDATION_ERROR` |
| 证件哈希校验 | 通过 | 仅接受 64 位十六进制 `idCardHash` |
| 原始证件拦截 | 通过 | 请求包含原始 `idCard` 字段时拒绝，接口只接收私有文件 key |
| 待审状态落库 | 通过 | 首次提交返回 `status=待审` |
| 重复申请保护 | 通过 | 已有待审申请时再次提交返回 `409` |

## 验证命令

```text
node node_modules/.bin/tsc.cmd -p src/packages/db/tsconfig.json
node node_modules/.bin/tsc.cmd -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-nest-routes.mjs
```

以上命令均通过。
