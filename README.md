# 师遇（Shiyu）

师遇是面向家长、教员和运营人员的家教撮合与首课交割平台。本仓库统一保存产品文档、pnpm 工作区源码、接口契约、工程脚本和验收证据。

## 仓库结构

| 目录 | 内容 |
|---|---|
| [`docs/`](docs/README.md) | 产品需求、Epic & Stories、开发计划、设计参考、验收证据和质量口径 |
| [`src/apps/`](src/apps) | 三个可运行应用：`api`、`mini`、`admin` |
| [`src/packages/`](src/packages) | 九个共享包：接口、审计、认证、配置、数据库、Provider、公共领域、状态机和组件 |
| [`contracts/`](contracts) | V1 接口契约、权限与错误码、状态迁移、幂等规则和资金回调样例 |
| [`scripts/`](scripts) | 接口契约、Fixture 和字典校验脚本 |
| [`.github/`](.github) | CI 配置 |
| [`docs/design/diagrams/`](docs/design/diagrams) | 架构图（HTML） |

## 文档入口

- [文档总索引](docs/README.md)
- [产品需求文档（PRD）](docs/product/prd.md) — 当前业务规则基线
- [Epic & Stories](docs/product/epic-stories.md) — 范围、验收标准与状态
- [开发文档索引](docs/planning/development-index.md) — 接口契约、执行手册和证据入口
- [设计文档与版本基线](docs/design/README.md) — 早期设计与现行实现的差异说明
- [验收证据目录](docs/evidence/README.md)
- [质量与可靠性度量口径](docs/quality/metrics.md)

## 代码架构

```text
src/
├─ apps/
│  ├─ api/      # 后端服务
│  ├─ mini/     # 用户端应用
│  └─ admin/    # 运营管理端
└─ packages/
   ├─ api-client/     # API 客户端
   ├─ audit/          # 审计哈希链
   ├─ auth/           # 登录、令牌与权限基础设施
   ├─ config/         # 环境与运行配置
   ├─ db/             # 数据库迁移、模型与访问层
   ├─ providers/      # 外部能力抽象及 Mock Provider
   ├─ shared/         # 共享类型、响应体、错误码与字典
   ├─ state-machine/  # 统一状态迁移入口
   └─ ui/             # 共享界面组件
```

应用依赖通过 pnpm workspace 引用共享包，依赖方向与边界应继续遵守现有契约和包内说明。

## 本地开发

环境需要 Node.js、pnpm 10 和 Docker Desktop。SQL Server、Redis 与 MinIO 的容器配置见 [`docker-compose.yml`](docker-compose.yml)，连接参数模板见 [`.env.example`](.env.example)。

```powershell
# 1. 创建本地环境变量并替换占位值
Copy-Item .env.example .env

# 2. 启动基础服务
docker compose up -d

# 3. 安装依赖并启动 API、用户端和管理端
pnpm install
pnpm dev
```

`.env` 已被忽略，不得提交真实密钥、账号或个人数据。`pnpm dev` 并行启动 `@shiyu/api`、`@shiyu/mini` 和 `@shiyu/admin`；也可以在各应用目录单独启动。

### 校验命令

```powershell
pnpm contracts:check       # OpenAPI / Schema 契约
pnpm fixtures:check        # 测试 Fixture
pnpm dictionaries:check    # 区域、科目字典
pnpm typecheck             # 全工作区 TypeScript 检查
pnpm test                  # 全工作区测试
pnpm lint                  # 全工作区静态检查
```

### 数据库迁移

迁移位于 [`src/packages/db/migrations/`](src/packages/db/migrations)。数据库前置、SQL Server 配置及迁移步骤见 [`src/packages/db/README.md`](src/packages/db/README.md)。

## 文档与实现基线

- 业务规则以 [PRD](docs/product/prd.md) 为准；范围、验收标准与进展以 [Epic & Stories](docs/product/epic-stories.md) 为准。
- 实现事实以当前 `src/`、`contracts/` 和数据库迁移为准，可复核结果保存在 `docs/evidence/`。
- `docs/design/` 中部分文档基于早期 PRD 和旧仓库骨架，存在与现行实现不一致的内容；阅读前先看[设计文档基线说明](docs/design/README.md)。
- 开发流程、分支和提交规范见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。
