# 师遇开发前置工作清单

> 依据：`家教匹配系统PRD.md`、`家教匹配系统-Epic-Story.md`
> 当前基线：V1 范围已由 Epic & Story 文档冻结，P-01 仓库骨架已建立，数据库迁移基线已完成执行，S01/S09 基础业务代码已开始并已有验证证据。

## 状态定义

| 状态 | 含义 |
|---|---|
| 待处理 | 尚未开始 |
| 进行中 | 正在处理 |
| 待验收 | 已完成执行，等待检查 |
| 已完成 | 有验收证据并通过 |
| 阻塞 | 依赖未完成 |
| 后置 | 明确安排到后续阶段 |

## 前置清单

| 编号 | 工作项 | 输出物 | 依赖 | 状态 | 验收证据 |
|---|---|---|---|---|---|
| P-01 | 确认开发仓库和目录结构 | `shiyu-platform` monorepo、README、src/apps/packages 目录 | 无 | 已完成 | `shiyu-platform/README.md` |
| P-02 | 初始化分支和提交规范 | `main`、`develop`、feature/fix 分支和提交格式 | P-01 | 已完成 | `CONTRIBUTING.md`、Commit `9d6e7ea` |
| P-03 | 初始化开发环境 | Node、pnpm、SQL Server、Redis、MinIO 配置 | P-01 | 已完成 | `evidence/tests/20261226_p03_environment-rerun.md`；Docker、SQL Server 1433、Redis 6379、MinIO 9000 和 SQL Server 登录已复验。真实 Embedding 属于后续匹配功能验收项，不阻塞基础开发 |
| P-04 | 创建环境变量模板 | `.env.example`、demo 配置、禁止提交密钥规则 | P-03 | 已完成 | SQL Server 2022 连接、shiyu 数据库和本地 .env 已验证 |
| P-05 | 建立数据库迁移 | PRD 40 张表、SQL Server 迁移、索引、约束和初始字典 | P-03 | 已完成 | `evidence/tests/20261226_p05_table-by-table-review.md`、`evidence/tests/20261226_p05_migration-rehearsal.md`；40 张业务表、82 个外键、93 个 CHECK、227 个唯一索引、30 个 ISJSON 约束和 8 条迁移账本已复核；空库、重复执行、备份恢复和回滚演练通过，已签名 |
| P-06 | 建立 regionCode/subjectCode 字典 | `src/packages/shared/dictionaries/` 版本文件 | P-05 | 已完成 | V1.0.0 首批区域、科目编码已补齐，`scripts/validate-dictionaries.mjs` 校验版本、重复编码、区域父级和停用编码保护；验收记录见 `shiyu-platform/evidence/tests/20261228_s03-04-dictionaries.md` |
| P-07 | 建立 V1 接口契约包 | `contracts/v1/1.0.0/` OpenAPI、Schema、权限、错误码 | P-06 | 进行中 | 已建立 OpenAPI、统一响应 Schema、错误码、权限矩阵、状态迁移登记、幂等规则和资金回调样例；业务接口清单待按 Story 补齐 |
| P-08 | 初始化 CI | lint、typecheck、unit test、OpenAPI/Schema 校验 | P-01/P-07 | 进行中 | 已添加 `.github/workflows/ci.yml`、契约检查和 Fixture 检查；`pnpm contracts:check`、`pnpm fixtures:check` 和 Audit/Provider/StateMachine 三个包的真实 TypeScript 检查已通过，完整业务 lint 和测试仍待接入 |
| P-09 | 建立 mock Provider | 资金、LLM、SMS、ASR、Embedding Provider mock | P-03/P-07 | 已完成 | `evidence/tests/20261226_p09_provider-mock.md`；五类 Provider Mock 均已覆盖基础接口和测试，真实供应商适配后置 |
| P-10 | 建立测试 Fixture | 用户、教员、需求、押金、试课、资金和风控种子数据 | P-05/P-09 | 已完成 | `evidence/tests/20261226_p10_fixture-review.md`；Fixture 校验通过，仅用于测试文件，未写入当前 `shiyu` 数据库 |
| P-11 | 建立审计和日志基础 | AuditLog 哈希链、结构化日志、敏感字段脱敏 | P-05/P-08 | 进行中 | 已建立 `@shiyu/audit` 规范化 JSON、SHA-256 `record_hash` 和 `prev_hash` 校验模块；SQL Server 追加写入和结构化日志接入待完成 |
| P-12 | 建立状态机统一入口 | Requirement、Assignment、TrialSession 状态迁移服务 | P-05/P-07 | 进行中 | 已建立 `@shiyu/state-machine` 统一迁移校验入口，覆盖 PRD 核心发布、指派、押金、试课、付款、申报、R1 和 W1 迁移；数据库乐观锁、事件追加和定时任务接入待完成 |
| P-13 | 建立验收证据目录 | 测试报告、截图、压测、对账和演练记录目录 | P-08 | 进行中 | 已建立 `evidence/` 及 requirements、tests、performance、security、reconciliation、recovery、quality、releases 子目录和归档规则 |
| P-14 | 建立质量与可靠性度量基线 | 可用性、错误率、MTBF、MTTR、变更失败率、缺陷逃逸率、测试覆盖率口径 | P-08 | 进行中 | 已建立 `src/packages/quality/metrics.md` 和阶段质量报告模板，覆盖 PRD NFR17 指标及对账差错率、需求追踪覆盖率；真实运行数据待业务上线后采集 |
| P-15 | CMMI 思路过程证据清单 | 需求追踪、变更、评审、测试、缺陷、发布和复盘证据目录 | P-14 | 进行中 | 已建立 `evidence/quality/cmmi-process-evidence.md`，覆盖需求追踪、变更控制、代码评审、CI、测试、发布、运行和复盘检查项 |
| P-16 | 开发前门禁评审 | P-01–P-15 全部通过 | 全部 | 待验收 | `evidence/quality/pre-development-gate.md` 已建立，当前结论为待验收，未放行业务 Story 编码 |

## 开工条件

只有 P-01 至 P-08 完成，或未完成项已经明确后置并有替代方案后，才进入不依赖后置能力的业务 Story 编码。当前真实向量检索使用 Fixture 模式，因此不阻塞基础业务开发。P-09 至 P-13 可以和首批基础业务并行，但不能缺少 mock、审计和测试 Fixture。

## 更新规则

每完成一个前置项，填写状态、完成日期、负责人、Commit/PR 和验收证据。出现阻塞时把依赖编号写入状态列旁的备注，不删除原记录。
