# S03-04 区域与科目字典验收记录

- 验收日期：2026-12-28
- Story 范围：首批编码、字典版本校验、停用编码保护、AI 解析和需求草稿校验

## 结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| 首批科目编码 | 通过 | `subject-codes.v1.json`，数学、语文、英语、物理、化学、生物、历史、地理、道德与法治、奥数、编程、音乐、美术、书法、体育 |
| 首批区域编码 | 通过 | `region-codes.v1.json`，天津市、南开区及区域父级关系 |
| 字典版本校验 | 通过 | `subjectCode=1.0.0`、`regionCode=1.0.0`、`regionSubjectRules=1.0.0`，服务启动加载时拒绝错误版本和状态 |
| 停用编码保护 | 通过 | `retiredCodes` 永久保留 fixture 编码，校验器拒绝重复启用，草稿 PATCH 返回 `VALIDATION_ERROR` |
| AI 解析接入 | 通过 | 天津市南开区高中数学文本解析为 `subject_math` 和 `region_tianjin_nankai`，响应返回字典版本 |
| 草稿字段校验 | 通过 | PATCH 只接受当前字典中的 active 编码，未知和停用编码均拒绝 |

## 验证命令

```text
node scripts/validate-dictionaries.mjs
node scripts/validate-contracts.mjs
node node_modules/.bin/tsc.cmd -p src/apps/api/tsconfig.build.json
node node_modules/.bin/tsc.cmd -p src/apps/mini/tsconfig.json --noEmit
node src/apps/api/scripts/test-nest-routes.mjs
```

以上命令均通过。
