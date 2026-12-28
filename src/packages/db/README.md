# SQL Server 数据库包

## 当前基线

- SQL Server 2022 Developer
- 数据库：`shiyu`
- 连接：`host.docker.internal:1433`
- 逻辑 JSON 类型映射为 `nvarchar(max)`，并使用 `ISJSON` 校验
- 逻辑数组映射为 JSON 数组字符串
- 时间统一存 UTC `datetime2`
- 主键使用 `uniqueidentifier`，默认 `NEWSEQUENTIALID()`

## 迁移规则

1. 每个迁移文件只做一组可回滚的结构变更。
2. 迁移执行前检查数据库版本表。
3. 不在业务启动时静默修改表结构。
4. 所有索引、唯一约束、条件约束和外键都写入迁移。
5. 迁移必须在 CI 使用空数据库和已有数据库各执行一次。
6. 生产迁移前必须有备份和回滚方案。

## 当前状态

`migrations/` 目前是迁移骨架。40 张业务表按 Epic 依赖顺序分批建立，先建立基础账号、权限、审计和配置表，再建立需求、匹配、资金和试课表。
