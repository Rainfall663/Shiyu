# NestJS API 骨架迁移验收记录

- 验收日期：2026-12-26
- 验收范围：NestJS 模块结构、统一响应、认证路由、管理员授权路由、前端 API Client
- 验收人：Codex（受用户授权的工作区维护评审）

## 已迁移路由

| 模块 | 路由 |
|---|---|
| 健康检查 | `GET /healthz` |
| 用户认证 | `POST /auth/request-code`、`/auth/register`、`/auth/login`、`/auth/refresh`、`/auth/logout` |
| 账号生命周期 | `POST /auth/deactivate`、`/auth/restore` |
| 管理员认证 | `POST /admin/login` |
| 副管理员授权 | `POST /admin/orgs/:orgId/grants`、`DELETE /admin/orgs/:orgId/grants/:grantId` |
| 权限校验 | `POST /admin/orgs/:orgId/permission-check` |

## 验收结果

- NestJS TypeScript 构建通过。
- `/healthz` 返回统一响应体和 `requestId`。
- 手机号验证码、注册、注销、恢复路由通过集成测试。
- 管理员登录、副管理员授权创建/撤销和权限允许/拒绝路径通过集成测试。
- 全局异常过滤器统一转换 AuthError 和 HTTP 状态码。
- `src/packages/api-client` 已被管理端和 H5 用户端使用，覆盖健康检查、登录、注册、刷新和登出。

## 命令

```text
tsc -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-nest-routes.mjs
```

以上命令通过。
