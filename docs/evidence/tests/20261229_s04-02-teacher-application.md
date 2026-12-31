# S04-02 教员投递与撤回验收记录

- 验收日期：2026-12-29
- 验收环境：Windows、Nest 内存上下文、SQL Server 2022 Developer 容器、真实 SQL Server 联调、H5 Vite 生产构建
- 执行人：开发代理（DeepSeek Harness）
- 代码版本：当前工作区未提交修改（未执行 git add/commit/push）
- Story 范围：S04-02 教员投递与撤回；依赖 S04-01 需求大厅与教员上架断言
- 当前状态：`已完成`

## 依赖确认

- 复用了既有的 Token 鉴权、`teacher-listing` 上架断言、统一响应拦截器、异常过滤器与 `dbo.application` 表（`src/packages/db/migrations/0002_requirement_matching.sql:80-102`，含状态检查约束与部分唯一索引 `UX_application_active`）。
- 未新增迁移或重复表；未重构无关模块。

## 结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| 契约：投递、撤回、退出候选、本人投递查询 | 通过 | `contracts/v1/1.0.0/openapi.yaml:525,593,625,686,747`；新增或更新 `TeacherApplication*` 请求/响应 Schema，定义 400/401/403/404/409 错误响应 |
| 契约：错误码 | 通过 | `contracts/v1/1.0.0/error-codes.yaml:35-46` 新增 `APPLICATION_STATE_CONFLICT`、`QUOTA_EXCEEDED`、`IDEMPOTENCY_HIT`；服务端映射见 `src/apps/api/src/nest/application-support.ts:131-153` 与 `src/apps/api/src/nest/common/exception.filter.ts:12` |
| 契约：幂等语义 | 通过 | `contracts/v1/1.0.0/idempotency.yaml:3-33`：四类 POST 必须携带 `clientRequestId`（body 或 `X-Client-Request-Id` 请求头，≤160 字，账号+操作作用域）；同键同载荷返回首次成功结果，同键不同载荷 409 `IDEMPOTENCY_HIT`，同键并发合并，失败不缓存；幂等判定位于鉴权/上架断言/请求校验之后，重放需通过当前授权检查（`:31-33`） |
| 契约：权限与状态 | 通过 | `contracts/v1/1.0.0/permissions.yaml:36-81` 明确教员本人/上架要求（`TEACHER_NOT_LISTED`、`ACCOUNT_BANNED` 均为 403）、投递错误清单（含 `CONFLICT`、`VALIDATION_ERROR`）与管理员审核权限；`contracts/v1/1.0.0/state-transitions.yaml:5-25,42` 明确 待审→已撤回、通过→已退出、待审→通过/拒绝 及报价锁定/作废效果 |
| API：教员投递 | 通过 | `src/apps/api/src/nest/applications.controller.ts:20-49`：校验 Bearer、教员角色、账号状态、认证与上架资料、需求 ID、请求体、报价/推荐语与幂等键；需求非已发布返回 409 `APPLICATION_STATE_CONFLICT`；投递失败按仓储错误码映射 |
| API：本人投递查询 | 通过 | `applications.controller.ts:52-58`：仅返回当前 Token 教员本人的投递，并组装需求公开摘要 |
| API：撤回与退出候选 | 通过 | `applications.controller.ts:60-100`：撤回/退出候选均以 `claims.userId` 限定归属、校验上架与幂等；仓储校验 待审/通过 状态 |
| API：管理员审核（状态迁移支持） | 通过 | `src/apps/api/src/nest/admin-applications.controller.ts:13-47`：管理员角色校验、decision 校验、拒绝理由必填、状态迁移与审计记录；用于验证“待审→通过/拒绝”和报价锁定 |
| 权限与归属隔离 | 通过 | 路由测试覆盖匿名 401、家长 403、未认证/未补齐资料 403、他人撤回/退出 404 `NOT_FOUND`、清空科目后列表/撤回 403 `TEACHER_NOT_LISTED`：`src/apps/api/scripts/test-application.mjs:144-156,232-234`；实现见 `src/apps/api/src/nest/application-support.ts:80-96`、`src/apps/api/src/nest/teacher-listing.ts:53,139,146` |
| 需求发布状态与区域×科目运营开关 | 通过 | 投递前控制器校验需求存在且已发布（`applications.controller.ts:34-36`）；SQL Server 仓储在事务内再次校验需求状态与 `dbo.region_subject_rule.enabled`（`src/packages/db/src/index.ts:499-504`）；内存仓储同样校验（`src/apps/api/src/nest/memory-application.repository.ts:68-72`）；路由测试见 `test-application.mjs:221-230`，内存测试见 `test-application-memory.mjs:48-59` |
| 三限校验（重复活跃、每日 10 次、单需求活跃候选 20 人） | 通过 | SQL 事务内校验与 `THROW`（`src/packages/db/src/index.ts:505-512`）；内存仓储等价校验（`memory-application.repository.ts:74-86`）；内存测试覆盖每日 10 次（含已撤回计数）与候选 20 人上限及释放名额（`test-application-memory.mjs:111-141`）；路由测试覆盖重复活跃投递 409 `QUOTA_EXCEEDED` 与并发只成功一次（`test-application.mjs:186-192,294-309`） |
| 状态迁移与报价锁定 | 通过 | 待审→通过保留 `quotedRate` 且不可撤回；通过→已退出/待审→已撤回将 `quotedRate` 置空；被拒后不可重投。SQL Server 仓储审核 UPDATE 不写 `quoted_rate`（`src/packages/db/src/index.ts:589-610`），撤回/退出显式 `quoted_rate = NULL`（`:539-587`）；内存测试与路由测试覆盖报价保留、撤回/退出作废、被拒不可重投（`test-application-memory.mjs:76-109`、`test-application.mjs:236-292`） |
| 幂等行为 | 通过 | `src/apps/api/src/nest/idempotency.ts:29-65` 进程内成功结果 24 小时存储与同键并发合并；路由测试覆盖同键同载荷重放返回原结果、同键不同载荷 409 `IDEMPOTENCY_HIT`、缺键 400、`X-Client-Request-Id` 请求头（`test-application.mjs:194-208,242-245,265-268,284-287`） |
| 并发安全（SQL 设计） | 通过（契约级） | 创建事务先对 `dbo.[user]`、`dbo.requirement` 加 `UPDLOCK, HOLDLOCK`，再校验与插入，并使用既有部分唯一索引 `UX_application_active` 兜底重复活跃投递（`src/packages/db/src/index.ts:486-517`、`src/packages/db/migrations/0002_requirement_matching.sql:102`）；撤回/退出/审核均先加行锁并在带状态条件的 UPDATE 中递增 `version`。FakePool 测试断言事务、锁提示和状态条件（`src/packages/db/scripts/test-application-repository.mjs:48-170`） |
| API Client 类型与方法 | 通过 | `src/packages/api-client/src/index.ts:91-123,220-241` 新增 `ApplicationStatus`、`TeacherApplication`、`TeacherApplicationRequirement`、列表结果及查询/投递/撤回/退出/审核方法，自动生成 `clientRequestId` |
| H5 需求大厅入口 | 通过 | `src/apps/mini/src/TeacherHall.tsx:101-149,313-439` 接入“我的投递”加载、带价单/报价单投递表单、撤回投递、退出候选、状态/拒绝原因/报价可见反馈；Vite 生产构建通过，产物生成于 `src/apps/mini/dist/` |
| 测试：API 路由 | 通过 | `src/apps/api/scripts/test-application.mjs`（新增），输出 `Teacher application Nest API tests passed`；已接入 `src/apps/api/package.json:20,26-27` |
| 测试：内存仓储 | 通过 | `src/apps/api/scripts/test-application-memory.mjs`（新增），输出 `Application memory repository tests passed`；已接入 `src/apps/api/package.json:20,28` |
| 测试：SQL Server 仓储（FakePool） | 通过 | `src/packages/db/scripts/test-application-repository.mjs`（新增），输出 `Application SQL Server repository tests passed`；已接入 `src/packages/db/package.json:11,18` |
| 既有需求大厅回归 | 通过 | 需求大厅列表不再强制 `hourly_rate IS NOT NULL`，报价单（`hourlyRate = null`）可进入大厅并由教员投递时报价；更新 `src/packages/db/scripts/test-requirement-hall-repository.mjs` 并回归通过 |
| 状态同步 | 通过 | `doc/product/epic-stories.md` 将 S04-02 标记为 `已完成`，更新汇总、基线说明和变更记录 v1.51 |

## 本次修改文件清单

- `contracts/v1/1.0.0/openapi.yaml`：新增 5 个 S04-02 路径与 `TeacherApplication*` Schema；`RequirementHallItem.hourlyRate` 允许 `null`。
- `contracts/v1/1.0.0/error-codes.yaml`：新增 `APPLICATION_STATE_CONFLICT`、`QUOTA_EXCEEDED`、`IDEMPOTENCY_HIT`。
- `contracts/v1/1.0.0/idempotency.yaml`：新增 `teacherApplication` 幂等规则，并明确鉴权/上架断言/请求校验先于幂等判定。
- `contracts/v1/1.0.0/permissions.yaml`：新增 `application` 权限与状态/错误约束（含 `TEACHER_NOT_LISTED`、`ACCOUNT_BANNED` 与 `CONFLICT`、`VALIDATION_ERROR`）。
- `contracts/v1/1.0.0/state-transitions.yaml`：登记 `application` 的投递相关迁移与报价效果。
- `src/apps/api/src/nest/applications.controller.ts`（新增）：教员投递、本人投递查询、撤回、退出候选路由。
- `src/apps/api/src/nest/admin-applications.controller.ts`（新增）：管理员审核路由。
- `src/apps/api/src/nest/application-support.ts`（新增）：请求体/ID/幂等键/投递入参/审核入参校验、教员上架鉴权、响应视图组装、仓储错误码到 HTTP 错误码映射。
- `src/apps/api/src/nest/idempotency.ts`（新增）：进程内幂等键存储与并发合并。
- `src/apps/api/src/nest/memory-application.repository.ts`（新增）：内存 application 仓储，与 SQL Server 规则一致。
- `src/apps/api/src/nest/context.service.ts`：接入 `applicationRepository` 与 `idempotency`，SQL Server 模式使用 `SqlServerApplicationRepository`。
- `src/apps/api/src/nest/app.module.ts`：注册两个新控制器。
- `src/apps/api/src/nest/teacher-listing.ts`：新增 `manage-application` 上架断言动作。
- `src/apps/api/src/nest/common/exception.filter.ts`：新增错误码到 409 的映射。
- `src/packages/db/src/index.ts`：新增 `ApplicationRecord` 等类型、`SqlServerApplicationRepository`（事务、行锁、三限、归属、状态校验、报价锁定/作废、错误映射）；需求大厅不再要求 `hourly_rate IS NOT NULL`。
- `src/packages/api-client/src/index.ts`：新增 application 类型与 5 个客户端方法；`hourlyRate` 允许 `null`。
- `src/apps/mini/src/TeacherHall.tsx`、`src/apps/mini/src/styles.css`：接入投递/撤回/退出候选与“我的投递”反馈，并修复同需求多条历史投递时的最新状态选取。
- `src/apps/api/scripts/test-application.mjs`、`src/apps/api/scripts/test-application-memory.mjs`、`src/packages/db/scripts/test-application-repository.mjs`（新增）：路由、内存仓储、SQL Server 仓储 FakePool 测试。
- `src/packages/db/scripts/test-requirement-hall-repository.mjs`：适配报价单可进入大厅。
- `src/apps/api/package.json`、`src/packages/db/package.json`：接入新增测试脚本。
- `evidence/tests/20261229_s04-02-teacher-application.md`（新增）：本记录。
- `doc/product/epic-stories.md`：S04-02 状态、汇总计数与变更记录。

## 验证命令与结果

```text
node node_modules/typescript/bin/tsc -p src/packages/auth/tsconfig.json        -> 通过（exit 0）
node node_modules/typescript/bin/tsc -p src/packages/audit/tsconfig.json       -> 通过（exit 0）
node node_modules/typescript/bin/tsc -p src/packages/db/tsconfig.json          -> 通过（exit 0）
node node_modules/typescript/bin/tsc -p src/apps/api/tsconfig.build.json       -> 通过（exit 0）
node node_modules/typescript/bin/tsc -p src/apps/mini/tsconfig.json --noEmit   -> 通过（exit 0）
node scripts/validate-contracts.mjs                                            -> Contract scaffold check passed: 9 required files
node scripts/validate-fixtures.mjs                                             -> Fixture check passed: 9 unique entities and references
node scripts/validate-dictionaries.mjs                                         -> Dictionary validation passed: subjectCode 1.0.0, regionCode 1.0.0, retired-code protection enabled
python -c "import yaml; yaml.safe_load(open('contracts/v1/1.0.0/openapi.yaml', encoding='utf-8'))" -> 通过；新路径与 TeacherApplication* Schema 可解析；RequirementHallItem.hourlyRate 为 integer|null
node src/packages/db/scripts/test-user-repository.mjs --skip-if-no-config        -> SQL Server integration test skipped: MSSQL_SA_PASSWORD or DB_PASSWORD is not configured
node src/packages/db/scripts/test-teacher-video-repository.mjs                   -> SQL Server teacher video repository and migration contract tests passed
node src/packages/db/scripts/test-requirement-hall-repository.mjs                -> Requirement hall SQL Server repository tests passed
node src/packages/db/scripts/test-application-repository.mjs                     -> Application SQL Server repository tests passed
node src/apps/api/scripts/test-health.mjs                                        -> API health contract test passed
node src/apps/api/scripts/test-auth-routes.mjs                                   -> API auth route tests passed
node src/apps/api/scripts/test-nest-routes.mjs                                   -> Nest auth, account lifecycle and admin grant route tests passed
node src/apps/api/scripts/test-teacher-video.mjs                                 -> Nest teacher profile video integration tests passed
node src/apps/api/scripts/test-requirement-hall.mjs                              -> Requirement hall Nest API tests passed
node src/apps/api/scripts/test-teacher-listing.mjs                               -> Teacher listing Nest API tests passed
node src/apps/api/scripts/test-application.mjs                                   -> Teacher application Nest API tests passed
node src/apps/api/scripts/test-application-memory.mjs                            -> Application memory repository tests passed
```

## 风险与限制

- 已在 SQL Server 2022 Developer 容器执行真实联调，覆盖带价单投递、管理员审核、退出候选、报价作废、报价单投递和撤回，测试数据使用隔离 UUID 并在 finally 中清理。
- 幂等存储为 API 进程内内存（成功结果保留 24 小时），多实例/重启场景不共享幂等结果；并发同键在当前进程内合并。SQL Server 共享幂等存储需后续 Story 补齐。
- H5 Vite 生产构建在提升权限下通过，未执行浏览器端到端点击测试。
- 上架断言仅在 API 控制器进入仓储前校验，仓储事务内复核教员存在、需求状态与运营开关，但未再次计算上架状态；若上架断言通过后到事务提交之间教员被下架，存在极小时间窗。当前 API 是唯一写入口，需在真实联调或后续加固时评估。
- 管理员审核接口是为验证 S04-02 的“待审→通过/拒绝”和报价锁定补的最小路由，未扩展其他后台管理能力。
- 未执行 git add/commit/push；工作区包含项目既有未提交修改。
