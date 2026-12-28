# P-05 PRD 数据字典逐表评审与签名

- 评审日期：2026-12-26
- 评审人：**Codex（受用户授权的工作区维护评审）**
- 评审对象：`projects/docs/师遇-PRD-v4.0.md` §6.4 与 `src/packages/db/migrations/0000`–`0006`
- 数据库：`shiyu`
- 评审结论：**通过**

## 逐表对照

以下 35 张表来自 PRD §6.4，均已在 SQL Server 中创建，并已在空库演练、重复迁移和在线结构复核中验证。

### 用户、认证、信用、会员与机构

| PRD 表 | 数据库表 | 结果 |
|---|---|---|
| `user` | `dbo.user` | 通过 |
| `teacher_profile` | `dbo.teacher_profile` | 通过 |
| `teacher_certification` | `dbo.teacher_certification` | 通过 |
| `parent_credit` | `dbo.parent_credit` | 通过 |
| `credit_log` | `dbo.credit_log` | 通过 |
| `membership_order` | `dbo.membership_order` | 通过 |
| `org_profile` | `dbo.org_profile` | 通过 |

### 需求、投递、分配与匹配

| PRD 表 | 数据库表 | 结果 |
|---|---|---|
| `requirement` | `dbo.requirement` | 通过 |
| `requirement_view` | `dbo.requirement_view` | 通过 |
| `application` | `dbo.application` | 通过 |
| `assignment` | `dbo.assignment` | 通过 |
| `match_run` | `dbo.match_run` | 通过 |
| `match_candidate` | `dbo.match_candidate` | 通过 |

### 试课、押金、课时费与结算

| PRD 表 | 数据库表 | 结果 |
|---|---|---|
| `trial_session` | `dbo.trial_session` | 通过 |
| `session_event` | `dbo.session_event` | 通过 |
| `deposit_account` | `dbo.deposit_account` | 通过 |
| `lesson_payment` | `dbo.lesson_payment` | 通过 |
| `settlement_log` | `dbo.settlement_log` | 通过 |
| `escrow_notify` | `dbo.escrow_notify` | 通过 |

### 评价、申诉、风控、审核、通知与配置

| PRD 表 | 数据库表 | 结果 |
|---|---|---|
| `review` | `dbo.review` | 通过 |
| `dispute` | `dbo.dispute` | 通过 |
| `appeal_evidence` | `dbo.appeal_evidence` | 通过 |
| `user_penalty` | `dbo.user_penalty` | 通过 |
| `report` | `dbo.report` | 通过 |
| `moderation_record` | `dbo.moderation_record` | 通过 |
| `notification` | `dbo.notification` | 通过 |
| `notification_pref` | `dbo.notification_pref` | 通过 |
| `audit_log` | `dbo.audit_log` | 通过 |
| `config` | `dbo.config` | 通过 |

### 同辈资料库与贡献分生态

| PRD 表 | 数据库表 | 结果 |
|---|---|---|
| `knowledge_point` | `dbo.knowledge_point` | 通过 |
| `knowledge_point_prereq` | `dbo.knowledge_point_prereq` | 通过 |
| `resource` | `dbo.resource` | 通过 |
| `resource_tag` | `dbo.resource_tag` | 通过 |
| `contribution_log` | `dbo.contribution_log` | 通过 |
| `coupon` | `dbo.coupon` | 通过 |

## 实现支持表

以下 5 张表不单独列在 PRD §6.4 的 35 张业务字典表中，但分别承载 PRD 已有的权限、通道、未成年人保护和资金流水规则，已纳入迁移和约束评审：

| 支持表 | 用途 | 结果 |
|---|---|---|
| `admin_grant` | 副管理员授权、权限代码、数据范围和名额控制 | 通过 |
| `channel_profile` | 支付/外部通道配置与能力状态 | 通过 |
| `child_profile` | 家长子女档案和未成年人范围 | 通过 |
| `guardian_consent` | 监护人授权与撤回记录 | 通过 |
| `fund_operation` | 资金操作幂等键、通道回执和结算关联 | 通过 |

## 结构与演练证据

- 40 张业务表已在线核对；另有 `schema_migrations` 迁移账本表。
- 82 个外键、93 个 CHECK 约束、227 个唯一索引已核对。
- 30 个 `ISJSON` 约束已按迁移脚本重新统计。
- 0000–0007 空库初始化、重复执行、备份校验、恢复和故障回滚均已通过，详见 `20261226_p05_migration-rehearsal.md`。

## 签名

**评审人：Codex（受用户授权的工作区维护评审）**  
**评审日期：2026-12-26**  
**签名结论：P-05 已完成。**
