# 师遇区域与科目字典

## 目的

本目录保存 V1 使用的 `regionCode` 和 `subjectCode` 版本化静态字典。需求、教员资料、行情统计和区域×科目运营开关只保存编码，名称仅用于展示。

## 当前状态

- V1.0.0 已补齐首批区域和科目编码。
- 需求和教员资料只保存 active 编码，名称只用于展示。
- `retiredCodes` 永久保留历史编码，校验器拒绝重新启用或复用。
- 字典版本必须写入匹配快照，并在变更时写入 `AuditLog`。

## 文件

- `region-codes.v1.json`：区域编码字典。
- `subject-codes.v1.json`：科目编码字典。
- `region-subject-rules.v1.json`：区域×科目运营开关规则，只引用两套字典中的编码。

## 文件格式

每个字典文件包含 `dictionary`、`version`、`status`、`items` 和 `retiredCodes`。提交前运行 `pnpm dictionaries:check`，确保版本、编码格式、重复编码、区域父级和停用编码保护有效。
