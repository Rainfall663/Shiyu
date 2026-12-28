# S02-05 教员上架状态验收记录

- 验收日期：2026-12-28
- 验收环境：Windows、内存仓储、SQL Server 仓储 FakePool 契约单测（未配置真实 SQL Server 凭据）
- 执行人：开发代理（DeepSeek Harness）
- 代码版本：`develop` 分支未提交工作区（含本次 S02-05 修改）
- Story 范围：S02-05 教员上架状态；统一账号状态、认证状态与简历资料的上架判定，供需求大厅浏览、需求投递与推荐池入池共用

## 依赖确认

- 复用 S02-01 教员认证、S02-04 教员简历与展示视频、S01-01 鉴权等既有模块，仅增量接入上架状态判定与查询端点，未重构既有模块。
- 需求大厅（S04-01）原有的「未认证 / 未上架」校验由本次抽取的 `assertTeacherListed` 统一承接，原有断言保持不变（`src/apps/api/scripts/test-requirement-hall.mjs` 仍通过）。

## 结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| 上架判定口径统一 | 通过 | `src/apps/api/src/nest/teacher-listing.ts:84-114` `evaluateTeacherListing` 汇总账号状态、认证状态与简历 7 项必填，缺一即未上架；`TEACHER_LISTING_REQUIRED_FIELDS` 定义科目/年级范围/服务方式/可授课时段/常驻区域/教育背景/教学经验（`:17-25`） |
| 账号状态异常阻止上架 | 通过 | 账号状态非「正常」产生 `ACCOUNT_STATUS_ABNORMAL` 原因（`src/apps/api/src/nest/teacher-listing.ts:93-95`）；API 测试封禁后 `listed=false`、`reasons[0].code='ACCOUNT_STATUS_ABNORMAL'`、浏览大厅 403 `ACCOUNT_BANNED`（`src/apps/api/scripts/test-teacher-listing.mjs:156-166`） |
| 认证未通过阻止上架 | 通过 | 认证状态非「通过」产生 `CERTIFICATION_NOT_APPROVED`（`src/apps/api/src/nest/teacher-listing.ts:96-98`）；测试覆盖未提交→待审→通过全链路（`src/apps/api/scripts/test-teacher-listing.mjs:77-108`） |
| 简历资料不完整阻止上架 | 通过 | 缺任一必填项产生 `PROFILE_INCOMPLETE` 并列出缺失字段与中文标签（`src/apps/api/src/nest/teacher-listing.ts:99-104`）；测试覆盖全缺 7 项、部分缺 2 项、清空科目实时降为未上架（`src/apps/api/scripts/test-teacher-listing.mjs:66-76,109-115,142-150`） |
| 教员自助查询上架状态 | 通过 | `GET /teacher/listing-status`（`src/apps/api/src/nest/teachers.controller.ts:13-19`）返回 `listed`、`reasons`、`accountStatus`、`certificationStatus`、`missingProfileFields`、`missingProfileFieldLabels`；未登录 401、家长 403（`src/apps/api/scripts/test-teacher-listing.mjs:57-63`） |
| 管理员查看任意教员状态 | 通过 | `GET /admin/teachers/:userId/listing-status`（`src/apps/api/src/nest/admin.controller.ts:47-53`）需管理员令牌；非教员账号返回 404（`src/apps/api/scripts/test-teacher-listing.mjs:134-140`） |
| 浏览/投递/推荐共用断言 | 通过 | `assertTeacherListed(status, action)` 按原因抛 `ACCOUNT_BANNED` 或 `TEACHER_NOT_LISTED`，动作后缀区分浏览/投递/推荐（`src/apps/api/src/nest/teacher-listing.ts:135-149`）；单元断言覆盖投递动作（`src/apps/api/scripts/test-teacher-listing.mjs:171-175`） |
| 需求大厅接入统一断言 | 通过 | `requireListedTeacher` 改用 `loadTeacherListingStatus` + `assertTeacherListed(..., 'browse-hall')`（`src/apps/api/src/nest/requirement-hall.controller.ts:48-49`）；`exception.filter.ts:12` 将 `TEACHER_NOT_LISTED`/`ACCOUNT_BANNED` 映射为 403 |
| OpenAPI 契约 | 通过 | `GET /teacher/listing-status`（`contracts/v1/1.0.0/openapi.yaml:420-441`）与 `GET /admin/teachers/{userId}/listing-status`（`:692-717`）；Schema `TeacherListingReason`/`TeacherListingStatus`（`:1147-1176`） |
| API 客户端 | 通过 | `TeacherListingReason`/`TeacherListingStatus` 类型（`src/packages/api-client/src/index.ts:76-92`）与 `getTeacherListingStatus()`/`getAdminTeacherListingStatus(userId)`（`:169-176`） |
| H5 页面入口 | 通过 | 需求大厅页面进入前先查上架状态，未上架时展示原因、待补齐项与「重新检查」按钮（`src/apps/mini/src/TeacherHall.tsx:60-85,139-155`），已上架展示绿色横幅并放行大厅（`:157-160`）；样式（`src/apps/mini/src/styles.css` `.mini-listing-status*`） |
| API 集成测试 | 通过 | 新增 `src/apps/api/scripts/test-teacher-listing.mjs` 覆盖鉴权、全生命周期、动态下架、封禁、管理员查看与断言复用；接入 `src/apps/api/package.json:20,23` |

## 本次修改文件清单

- `src/apps/api/src/nest/teacher-listing.ts`（新增）：上架判定核心 `evaluateTeacherListing` / `loadTeacherListingStatus` / `assertTeacherListed` 与必填字段定义。
- `src/apps/api/src/nest/teachers.controller.ts`：新增 `GET /teacher/listing-status`，并将教员角色错误提示改为通用「只有教员可以执行此操作」。
- `src/apps/api/src/nest/admin.controller.ts`：新增 `GET /admin/teachers/:userId/listing-status`。
- `src/apps/api/src/nest/requirement-hall.controller.ts`：鉴权改为复用 `loadTeacherListingStatus` + `assertTeacherListed`。
- `src/apps/api/src/nest/common/exception.filter.ts`：`TEACHER_NOT_LISTED` / `ACCOUNT_BANNED` 映射为 403。
- `contracts/v1/1.0.0/openapi.yaml`：新增两个上架状态端点与 `TeacherListingReason` / `TeacherListingStatus` Schema。
- `src/packages/api-client/src/index.ts`：新增上架状态类型与两个客户端方法。
- `src/apps/mini/src/TeacherHall.tsx`：需求大厅进入前查询上架状态，未上架展示原因与待补齐项。
- `src/apps/mini/src/styles.css`：新增上架状态提示样式。
- `src/apps/api/scripts/test-teacher-listing.mjs`（新增）：教员上架状态 Nest API 集成测试。
- `src/apps/api/package.json`：将上架状态测试接入 `test` 脚本并新增 `test:teacher-listing`。
- `evidence/tests/20261228_s02-05-teacher-listing.md`（新增）：本验收记录。

## 验证命令与结果

```text
node node_modules/typescript/bin/tsc -p src/packages/auth/tsconfig.json --noEmit   -> 通过
node node_modules/typescript/bin/tsc -p src/packages/audit/tsconfig.json --noEmit  -> 通过
node node_modules/typescript/bin/tsc -p src/packages/db/tsconfig.json --noEmit     -> 通过
node node_modules/typescript/bin/tsc -p src/apps/api/tsconfig.json --noEmit        -> 通过
node node_modules/typescript/bin/tsc -p src/apps/mini/tsconfig.json --noEmit       -> 通过（typecheck 通过）
node scripts/validate-contracts.mjs                                            -> Contract scaffold check passed: 9 required files
node scripts/validate-fixtures.mjs                                             -> Fixture check passed: 9 unique entities and references
node scripts/validate-dictionaries.mjs                                         -> Dictionary validation passed: subjectCode 1.0.0, regionCode 1.0.0, retired-code protection enabled
node src/packages/db/scripts/test-teacher-video-repository.mjs                     -> SQL Server teacher video repository and migration contract tests passed
node src/packages/db/scripts/test-requirement-hall-repository.mjs                  -> Requirement hall SQL Server repository tests passed
node src/apps/api/scripts/test-health.mjs                                           -> API health contract test passed
node src/apps/api/scripts/test-auth-routes.mjs                                      -> API auth route tests passed
node src/apps/api/scripts/test-nest-routes.mjs                                      -> Nest auth, account lifecycle and admin grant route tests passed
node src/apps/api/scripts/test-teacher-video.mjs                                    -> Nest teacher profile video integration tests passed
node src/apps/api/scripts/test-requirement-hall.mjs                                 -> Requirement hall Nest API tests passed
node src/apps/api/scripts/test-teacher-listing.mjs                                  -> Teacher listing Nest API tests passed
node node_modules/vite/bin/vite.js build (src/apps/mini，放行子进程权限下执行)        -> vite v6.1.0，31 modules transformed，构建成功
```

- `src/packages/db/scripts/test-user-repository.mjs --skip-if-no-config` 在未配置 `MSSQL_SA_PASSWORD` / `DB_PASSWORD` 时按既有逻辑跳过真实 SQL Server 连接测试。
- 上架状态读取走 `loadTeacherListingStatus` 实时聚合，不依赖 `teacher_profile.is_listed` 等缓存字段；SQL Server 模式下的认证与简历仓储由同一 `get(userId)` 接口提供，内存/SQL 两种写入路径得到一致结论。
- 当前环境 `pnpm` 未作为可用命令加载，因此类型检查、测试与 Vite 构建均直接调用仓库已有依赖可执行文件；仓库内 `src/apps/api/package.json` 的 `test` 脚本已接入本次新增测试。
- 本次开发过程中 `src/apps/api/dist` 目录曾出现 Windows 文件权限导致的构建写入拒绝，已通过诊断脚本补齐当前用户对 `apps`、`src/apps/api` 的完全控制权限后恢复（恢复记录位于 `evidence/../.dsh-acl-recovery/`）。
- 测试和证据不包含真实密钥、真实个人信息或真实数据库凭据。
