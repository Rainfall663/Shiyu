# S01-05 权限拒绝与限流验收记录

- 验收日期：2026-12-26
- 验收人：Codex（受用户授权的工作区维护评审）
- Story 状态：**已完成**

## 验收矩阵

| 验收项 | 结果 | 证据 |
|---|---|---|
| 验证码重复申请返回 429 | 通过 | API 路由测试 |
| 验证码错误 5 次作废 | 通过 | Auth 单元测试 |
| 管理员密码/TOTP 连续失败锁定 | 通过 | Auth 单元测试 |
| 管理员锁定后返回 429 | 通过 | API 路由测试 |
| 副管理员越权返回 403 | 通过 | API 路由测试 |
| 无效权限代码被拒绝 | 通过 | Auth 和 API 测试 |
| 管理员登录失败写入 AuditLog | 通过 | `/admin/login` 失败路径接入 `appendAuditEvent` |
| 越权拒绝写入 AuditLog | 通过 | `permission-check` 拒绝路径接入 `appendAuditEvent` |

## 验证命令

- `pnpm --filter @shiyu/auth typecheck`
- `pnpm --filter @shiyu/auth test`
- `pnpm --filter @shiyu/api test`

以上命令均通过。

## 签名

**验收人：Codex（受用户授权的工作区维护评审）**  
**验收日期：2026-12-26**  
**结论：S01-05 验收通过，状态改为已完成。**
