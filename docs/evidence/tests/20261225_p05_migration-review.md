# P-05 SQL Server 迁移正式评审记录

- 评审日期：2026-12-25
- 数据库：`shiyu`
- SQL Server：16.0.4245.2
- 迁移范围：`0000`–`0006`
- 当前结论：待人工评审确认

## 结构检查结果

| 检查项 | 结果 |
|---|---:|
| PRD 业务表 | 40 |
| 物理表总数 | 41，含 `schema_migrations` |
| 外键约束 | 82 |
| CHECK 约束 | 93 |
| 唯一索引和约束 | 227 |
| 已登记 JSON 字段 | 12 |
| `embedding` 字段 | 3，真实向量能力按后置记录处理 |
| 迁移账本记录 | 6 |

## 迁移账本

| migration_id | checksum |
|---|---|
| `0001_foundation` | `sqlserver-foundation-v1` |
| `0002_requirement_matching` | `sqlserver-requirement-matching-v1` |
| `0003_trial_settlement` | `sqlserver-trial-settlement-v1` |
| `0004_identity_credit_governance` | `sqlserver-identity-credit-governance-v1` |
| `0005_resources_notifications` | `sqlserver-resources-notifications-v1` |
| `0006_fix_sqlserver_constraints` | `sqlserver-constraints-v2` |

## 已验证事项

- 空间表结构已创建。
- 0001–0006 迁移已执行。
- 迁移脚本重复执行通过。
- SQL Server 可空唯一字段已改为过滤唯一索引。
- 资金关联外键已补齐。
- JSON 字段有 `ISJSON` 校验。

## 待人工确认

- 逐表对照 PRD 数据字典并签名。
- 在干净数据库执行全量初始化演练。
- 记录备份恢复和失败回滚演练结果。
- 指定评审人并将结论回写到 P-05 和 S13-01。
