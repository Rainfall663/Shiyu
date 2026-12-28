# S03-01 孩子档案和监护人授权验收记录

- 验收日期：2026-12-26
- 验收人：Codex（受用户授权的工作区维护评审）
- Story 范围：SQL Server 持久化、NestJS API、H5 页面、API Client

## 验收结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| 家长创建孩子档案 | 通过 | NestJS 集成测试 |
| 只有家长可以管理孩子档案 | 通过 | `ChildrenController` Bearer 角色校验 |
| 孩子称呼必填 | 通过 | API 验证路径 |
| 年龄范围白名单 | 通过 | `成年人/未成年人/未确认` |
| 孩子称呼加密保存 | 通过 | API 使用 `PhoneProtector.encrypt`，数据库字段 `display_name_enc` |
| 监护授权版本和范围保存 | 通过 | `guardian_consent` 持久化 |
| 孩子归属校验 | 通过 | 仓储按 `parent_id` 校验 |
| SQL Server 写入、查询和清理 | 通过 | 隔离数据库真实仓储测试 |
| H5 孩子档案入口 | 通过 | 登录后展示档案列表、新增表单和授权提交 |
| OpenAPI 契约 | 通过 | `children` 和 `consents` 路由已补齐 |

## 验证命令

```text
tsc -p src/packages/db/tsconfig.json
tsc -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-nest-routes.mjs
node src/packages/db/scripts/test-child-consent-repository.mjs
tsc -p src/apps/mini/tsconfig.json --noEmit
vite build（src/apps/mini）
```

NestJS 内存集成测试、共享 `shiyu` SQL Server 仓储测试和 H5 构建均通过。0007 Unicode 修正迁移已执行到共享数据库，迁移账本和四个关键字段类型已核对。
