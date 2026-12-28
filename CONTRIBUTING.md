# 开发协作规范

## 分支

- `main` 只接受已验收版本
- `develop` 汇总当前开发阶段
- 功能分支使用 `feature/Sxx-xx-short-name`
- 修复分支使用 `fix/Sxx-xx-short-name`

## 提交

- `feat(Sxx-xx): 功能实现`
- `fix(Sxx-xx): 缺陷修复`
- `test(Sxx-xx): 测试补充`
- `docs(Sxx-xx): 文档更新`

## 合并前门禁

- lint、typecheck、test 通过
- 数据库迁移可重复执行
- OpenAPI 和 JSON Schema 校验通过
- 不提交 `.env`、密钥或真实账号信息
- Story 状态和验收证据已更新
