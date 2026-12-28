# S01-03 账号注销与恢复验收记录

- 验收日期：2026-12-26
- 验收人：Codex（受用户授权的工作区维护评审）
- Story 状态：**已完成**

## 验收矩阵

| 验收项 | 结果 | 证据 |
|---|---|---|
| 注销前置校验 | 通过 | SQL Server 用户仓储事务校验需求、分配、试课和押金状态 |
| 账号进入 30 天注销冷却 | 通过 | Auth 和 API 测试 |
| 注销中账号不可正常登录 | 通过 | Auth 服务测试 |
| 冷却期内手机号验证码恢复 | 通过 | API 路由测试 |
| 冷却期到期匿名化 | 通过 | `InMemoryUserRepository` T02 测试 |
| 匿名化处理 | 通过 | 手机号密文替换为匿名标记，盲索引替换为匿名哈希，状态和审计关联保留 |
| SQL Server T02 执行入口 | 通过 | `pnpm --filter @shiyu/db anonymize:accounts` |

## 验证命令

- `pnpm --filter @shiyu/auth typecheck`
- `pnpm --filter @shiyu/auth test`
- `pnpm --filter @shiyu/db typecheck`
- `pnpm --filter @shiyu/api test`

以上命令均通过。

## 签名

**验收人：Codex（受用户授权的工作区维护评审）**  
**验收日期：2026-12-26**  
**结论：S01-03 验收通过，状态改为已完成。**
