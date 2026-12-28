# S03-06 需求管理与撤回授权验收记录

- 验收日期：2026-12-28
- Story 范围：需求列表、需求关闭、学生字段清理、监护授权撤回

## 结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| 家长需求列表 | 通过 | `GET /requirements` 只返回当前家长自己的需求记录 |
| 草稿/已发布需求关闭 | 通过 | `POST /requirements/:requirementId/close` 支持草稿和已发布状态 |
| 关闭后的学生字段清理 | 通过 | 关闭后状态为 `已关闭`，孩子、授权、科目、区域、预算和课时字段清空 |
| 已匹配/已开课保护 | 通过 | 非草稿/已发布阶段返回 `CONFLICT`，保留后续交割所需数据 |
| 监护授权撤回 | 通过 | `POST /children/:childId/consents/:consentId/withdraw` 写入撤回时间和原因 |
| 撤回后的需求处理 | 通过 | 未完成需求关闭并清理学生字段，已完成/已锁定记录保留后续流程数据 |
| H5 入口 | 通过 | 需求卡片提供“关闭需求”操作，关闭后显示清理结果 |

## 验证命令

```text
node node_modules/.bin/tsc.cmd -p src/packages/db/tsconfig.json
node node_modules/.bin/tsc.cmd -p src/apps/api/tsconfig.build.json
node node_modules/.bin/tsc.cmd -p src/apps/mini/tsconfig.json --noEmit
node src/apps/api/scripts/test-nest-routes.mjs
```

以上命令均通过。
