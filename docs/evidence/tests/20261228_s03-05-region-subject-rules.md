# S03-05 区域×科目运营开关验收记录

- 验收日期：2026-12-28
- 区域：天津市南开区 `region_tianjin_nankai`
- 科目：数学 `subject_math`

## 结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| 管理员读取运营开关 | 通过 | `GET /admin/region-subject-rules`，默认未配置组合为启用 |
| 主管理员配置开关 | 通过 | `POST /admin/region-subject-rules`，写入 enabled、操作人和审计记录 |
| 发布校验 | 通过 | 关闭天津市南开区×数学后，`POST /requirements/drafts/:draftId/publish` 返回 409 |
| 匹配校验 | 通过 | 已发布需求在开关关闭时，`POST /matches/check` 返回 409 |
| 恢复运营 | 通过 | 重新启用组合后，需求发布和匹配校验均返回成功 |
| H5/API 接入 | 通过 | H5 增加“发布需求”入口，API 集成测试覆盖关闭、恢复和匹配分支 |

## 真实 H5 点击回归

1. 使用 fixture 手机号 `13800000031` 登录。
2. 创建孩子“小雨”和需求草稿。
3. 输入“天津市南开区高中数学上门辅导，每周 2 次，每次 2 小时，共 8 次，预算 120 元”。
4. 页面回显“数学、高中、南开区、上门、频课、12000 分、2 小时、每周 2 次、总课次数 8”。
5. 点击“发布需求”，页面显示“需求已发布，等待匹配”。

## 验证命令

```text
node scripts/validate-dictionaries.mjs
node scripts/validate-contracts.mjs
node node_modules/.bin/tsc.cmd -p src/apps/api/tsconfig.build.json
node node_modules/.bin/tsc.cmd -p src/apps/mini/tsconfig.json --noEmit
node src/apps/api/scripts/test-nest-routes.mjs
src/apps/mini/node_modules/.bin/vite.cmd build（src/apps/mini）
```

以上命令均通过。
