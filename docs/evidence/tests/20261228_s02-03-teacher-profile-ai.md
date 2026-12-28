# S02-03 教员简历 AI 导入验收记录

- 验收日期：2026-12-28
- Story 范围：简历 Mock 解析、字段保存、未知字段置空和联系方式拦截

## 结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| 自然语言解析 | 通过 | `POST /teacher/profile/ai-parse` 返回数学、区域、教育背景、经验和价格字段 |
| 未知字段置空 | 通过 | 未识别的可用时段返回 `null`，客户端可继续手填 |
| 联系方式拦截 | 通过 | 手机号、微信、QQ、邮箱等联系方式内容返回 `VALIDATION_ERROR` |
| 字典字段校验 | 通过 | subjects 和 regionCode 必须引用 active 字典编码 |
| 资料保存 | 通过 | `PATCH /teacher/profile` 保存结构化字段，期望价格单位为分 |

## 验证命令

```text
node node_modules/.bin/tsc.cmd -p src/packages/db/tsconfig.json
node node_modules/.bin/tsc.cmd -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-nest-routes.mjs
```

以上命令均通过。
