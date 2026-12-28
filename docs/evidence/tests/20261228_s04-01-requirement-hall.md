# S04-01 需求大厅与教员侧浏览验收记录

- 验收日期：2026-12-28
- 验收环境：Windows、内存仓储、SQL Server 仓储 FakePool 契约单测（未配置真实 SQL Server 凭据）
- 执行人：开发代理（DeepSeek Harness）
- 代码版本：`develop` 分支未提交工作区（含本次 S04-01 修改）
- Story 范围：S04-01 需求大厅与教员侧浏览；按依赖在 S02-04 完成后增量接入

## 依赖确认

- S02-04（教员简历和展示视频）已验收通过，见 `evidence/tests/20261228_s02-04-teacher-profile-video.md`；其教员认证、简历资料、Token 鉴权与 SQL Server 仓储均被本次需求大厅复用。
- 本次仅增量接入需求大厅相关控制器、仓储方法、契约、客户端与 H5 入口，未重构既有模块。

## 结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| 教员浏览已发布需求 | 通过 | `GET /teacher/requirements/hall`：`src/apps/api/src/nest/requirement-hall.controller.ts:12-38`；内存仓储只保留 `status === '已发布'`（`src/apps/api/src/nest/context.service.ts:41`）；SQL Server 仓储 WHERE 限定 `status = N'已发布'`（`src/packages/db/src/index.ts:329-364`）；API 测试仅返回 3 条已发布需求（`src/apps/api/scripts/test-requirement-hall.mjs:163-167`） |
| 区域×科目运营开关 | 通过 | 控制器读取运营规则并剔除关闭组合（`src/apps/api/src/nest/requirement-hall.controller.ts:16-20`）；未配置默认启用（`src/apps/api/src/nest/admin.controller.ts:18-23`）；API 测试关闭“南开区×数学”后仅剩 2 条、重新开启后恢复 3 条并验证区级规则（`src/apps/api/scripts/test-requirement-hall.mjs:204-229`） |
| 列表脱敏展示 | 通过 | 控制器显式映射 14 个公开字段（`src/apps/api/src/nest/requirement-hall.controller.ts:21-36`）；API 测试精确断言响应字段集合，并检查不含家长/孩子/授权标识、手机号、私密称呼与地址（`src/apps/api/scripts/test-requirement-hall.mjs:168-184`）；SQL 仓储测试断言 SQL 不查询家长、孩子、授权与 detail 字段且不使用 `SELECT *`（`src/packages/db/scripts/test-requirement-hall-repository.mjs:75-76`） |
| 状态/区域/科目等必要筛选 | 通过 | 支持 `status`、`subjectCode`、`regionCode`、`grade`、`serviceMode`、`listType` 并校验字典与枚举（`src/apps/api/src/nest/requirement-hall.controller.ts:55-77`）；API 测试覆盖单项、组合、无结果与 400 非法参数（`src/apps/api/scripts/test-requirement-hall.mjs:186-202`）；SQL 仓储测试覆盖参数化筛选（`src/packages/db/scripts/test-requirement-hall-repository.mjs:44-92`） |
| 家长归属与关闭需求不可见 | 通过 | 响应字段白名单不含任何家长归属或孩子字段（`src/apps/api/src/nest/requirement-hall.controller.ts:21-36`）；内存仓储按已发布状态过滤（`src/apps/api/src/nest/context.service.ts:41`）；API 测试同时准备草稿与已关闭需求并断言两者 ID、家长 ID、孩子 ID、授权 ID 均不在响应中（`src/apps/api/scripts/test-requirement-hall.mjs:115-119,178-184`） |
| 未认证或未上架教员权限保护 | 通过 | 鉴权校验 Bearer Token、教员角色、账号存在且状态正常、认证通过、资料完整已上架（`src/apps/api/src/nest/requirement-hall.controller.ts:40-53`；统一上架资料判定 `src/apps/api/src/nest/teacher-listing.ts:15-26`），未登录 401、家长 403、未认证 403、认证未上架 403（`src/apps/api/scripts/test-requirement-hall.mjs:121-146`），清空科目后立即降为未上架 403、恢复资料后可再次访问（`:231-238`） |
| 复用内存仓储与 SQL Server 模式 | 通过 | 内存仓储 `listHall`（`src/apps/api/src/nest/context.service.ts:38-64`）与 SQL Server 仓储 `listHall`（`src/packages/db/src/index.ts:329-364`、字段映射 `:407`）均投影公开字段；SQL Server 仓储测试通过 `src/packages/db/scripts/test-requirement-hall-repository.mjs:44-94` |
| Nest API | 通过 | 路由 `@Get('hall')`（`src/apps/api/src/nest/requirement-hall.controller.ts:12`），集成测试 `src/apps/api/scripts/test-requirement-hall.mjs:240` 输出 `Requirement hall Nest API tests passed` |
| OpenAPI 契约 | 通过 | `contracts/v1/1.0.0/openapi.yaml:420-490` 定义 `GET /teacher/requirements/hall` 与 6 个查询参数、400/401/403 响应；Schema 位于 `:1025-1068`；YAML 解析校验成功，输出 `listTeacherRequirementHall ['grade', 'listType', 'regionCode', 'serviceMode', 'status', 'subjectCode'] True` |
| H5 页面入口 | 通过 | 登录身份切换与路由（`src/apps/mini/src/App.tsx:5,18,49-51,59,63-64`）；需求大厅页面（`src/apps/mini/src/TeacherHall.tsx:34,46,101,160,172`）含筛选、卡片、脱敏提示与登录失效处理；样式（`src/apps/mini/src/styles.css:20-42`）；mini Vite 构建成功并包含“需求大厅”入口 |
| API 集成测试 | 通过 | 新增 `src/apps/api/scripts/test-requirement-hall.mjs` 覆盖鉴权、运营开关、脱敏、筛选、非法参数、下架恢复；接入 `src/apps/api/package.json:20,23` |
| 验收证据 | 通过 | 本记录 |

## 本次修改文件清单

- `src/apps/api/src/nest/requirement-hall.controller.ts`（新增）：需求大厅 Nest 路由、教员上架/认证鉴权、筛选校验、运营开关过滤与脱敏映射。
- `src/apps/api/src/nest/teacher-listing.ts`（新增）：统一 T5 上架资料完整性判定 `isTeacherListed`，供需求大厅鉴权复用。
- `src/apps/api/src/nest/app.module.ts`：注册 `RequirementHallController`。
- `src/apps/api/src/nest/context.service.ts`：内存仓储新增 `listHall`，只返回已发布且字段完整的需求并应用筛选。
- `src/packages/auth/src/index.ts`：`AuthService` 新增 `findUserById` 供鉴权读取真实账号状态。
- `src/packages/db/src/index.ts`：新增 `RequirementHallFilters` / `RequirementHallRecord` 与 `SqlServerRequirementRepository.listHall`，公开列白名单、参数化筛选与行映射。
- `contracts/v1/1.0.0/openapi.yaml`：新增 `GET /teacher/requirements/hall`、6 个查询参数、400/401/403 响应及 `RequirementHallItem` / `RequirementHallListResponse`。
- `src/packages/api-client/src/index.ts`：新增 `RequirementHallFilters`、`RequirementHallItem`、`RequirementHallResult` 与 `listTeacherRequirementHall`。
- `src/apps/mini/src/App.tsx`：新增家长/教员身份选择、角色持久化与教员登录后进入需求大厅。
- `src/apps/mini/src/TeacherHall.tsx`（新增）：需求大厅 H5 页面、筛选表单、卡片列表、脱敏提示与 401/403 提示。
- `src/apps/mini/src/styles.css`：新增身份切换与需求大厅筛选/卡片样式。
- `src/apps/api/scripts/test-requirement-hall.mjs`（新增）：需求大厅 Nest API 集成测试。
- `src/packages/db/scripts/test-requirement-hall-repository.mjs`（新增）：SQL Server 仓储 FakePool 测试。
- `src/apps/api/package.json`：将需求大厅 API 测试接入 `test` 脚本并新增 `test:requirement-hall`。
- `src/packages/db/package.json`：将需求大厅仓储测试接入 `test` 脚本并新增 `test:requirement-hall`。
- `evidence/tests/20261228_s04-01-requirement-hall.md`（新增）：本验收记录。

## 验证命令与结果

```text
node node_modules/typescript/bin/tsc -p src/packages/auth/tsconfig.json --noEmit           -> 通过
node node_modules/typescript/bin/tsc -p src/packages/audit/tsconfig.json --noEmit          -> 通过
node node_modules/typescript/bin/tsc -p src/packages/db/tsconfig.json --noEmit             -> 通过
node node_modules/typescript/bin/tsc -p src/packages/providers/tsconfig.json --noEmit      -> 通过
node node_modules/typescript/bin/tsc -p src/packages/state-machine/tsconfig.json --noEmit  -> 通过
node node_modules/typescript/bin/tsc -p src/apps/admin/tsconfig.json --noEmit              -> 通过
node node_modules/typescript/bin/tsc -p src/apps/api/tsconfig.json --noEmit                -> 通过
node node_modules/typescript/bin/tsc -p src/apps/mini/tsconfig.json --noEmit               -> 通过
node scripts/validate-contracts.mjs                                                    -> Contract scaffold check passed: 9 required files
node scripts/validate-fixtures.mjs                                                     -> Fixture check passed: 9 unique entities and references
node scripts/validate-dictionaries.mjs                                                 -> Dictionary validation passed: subjectCode 1.0.0, regionCode 1.0.0, retired-code protection enabled
node src/packages/auth/scripts/test-auth.mjs                                               -> Auth and permission tests passed
node src/packages/providers/scripts/test-providers.mjs                                     -> Provider mock tests passed
node src/packages/db/scripts/test-teacher-video-repository.mjs                             -> SQL Server teacher video repository and migration contract tests passed
node src/packages/db/scripts/test-requirement-hall-repository.mjs                          -> Requirement hall SQL Server repository tests passed
node src/apps/api/scripts/test-health.mjs                                                   -> API health contract test passed
node src/apps/api/scripts/test-auth-routes.mjs                                              -> API auth route tests passed
node src/apps/api/scripts/test-nest-routes.mjs                                              -> Nest auth, account lifecycle and admin grant route tests passed
node src/apps/api/scripts/test-teacher-video.mjs                                            -> Nest teacher profile video integration tests passed
node src/apps/api/scripts/test-requirement-hall.mjs                                         -> Requirement hall Nest API tests passed
node node_modules/vite/bin/vite.js build (src/apps/mini，在放行子进程的权限下执行)          -> vite v6.1.0，31 modules transformed，dist/assets/index-Drfxe9RB.js 164.36 kB，构建成功
python -c "import yaml; ... openapi.yaml ..."                                          -> listTeacherRequirementHall ['grade', 'listType', 'regionCode', 'serviceMode', 'status', 'subjectCode'] True
```

- `src/packages/db/scripts/test-user-repository.mjs --skip-if-no-config` 在未配置 `MSSQL_SA_PASSWORD` / `DB_PASSWORD` 时按既有逻辑跳过真实 SQL Server 连接测试。
- 本次 S04-01 的 SQL Server 模式通过 `FakePool` 捕获 SQL 并验证参数化、过滤、字段白名单与行映射；未使用真实数据库凭据执行联调。
- 当前环境 `pnpm` 未作为可用命令加载，因此类型检查、测试与 Vite 构建均直接调用仓库已有依赖可执行文件；仓库内 `src/apps/api/package.json` 与 `src/packages/db/package.json` 的 `test` 脚本已接入本次新增测试。
- 测试和证据不包含真实密钥、真实个人信息或真实数据库凭据。
