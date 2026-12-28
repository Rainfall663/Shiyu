# P-03 开发环境复验记录

- 验证日期：2026-12-26
- 验证方式：Docker Desktop GUI 运行确认 + 提升权限下只读命令验证
- 数据库：SQL Server 16.0.4245.2，数据库 `shiyu`

## 结果

| 检查项 | 结果 |
|---|---|
| Docker Engine | 通过，Server 版本 29.2.1 |
| SQL Server 容器 | 通过，容器 `sqlserver` 运行中，端口 `1433:1433` |
| SQL Server TCP | 通过，`127.0.0.1:1433` |
| SQL Server 仓储连接 | 通过，`pnpm --filter @shiyu/db test:integration` |
| Redis 容器 | 通过，Compose 服务启动，端口 `6379` 可连 |
| Redis 集成测试 | 通过，`pnpm --filter @shiyu/auth test:redis` |
| MinIO 容器 | 通过，Compose 服务启动，端口 `9000/9001` 可连 |
| MinIO 健康端点 | 通过，`/minio/health/live` 返回 HTTP 200 |

## 说明

普通受限命令环境仍可能无法访问 Docker Desktop 的 Windows 命名管道；提升权限后 Docker Engine 和容器均正常。这是执行环境权限差异，不是 Docker 服务未启动。

真实向量检索按 `evidence/requirements/vector-search-deferred.md` 后置，当前基础开发使用 Fixture 模式。
