# S02-04 教员简历和展示视频验收记录

- 验收日期：2026-12-28
- 验收环境：Windows、Node.js 24.14.0、TypeScript 7.1.2、内存仓储、SQL Server LocalDB 2025（中文排序规则 `Chinese_PRC_CI_AS`）
- 执行人：开发代理（DeepSeek Harness）
- 代码版本：`develop` 分支未提交工作区（基于 `199d026`，含本次 S02-04 修改）
- Story 范围：S02-04 简历和展示视频；本次补齐视频元数据接口、Mock ASR 降级、SQL Server 字段读写、迁移、契约和测试

## 结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| 教员鉴权与角色限制 | 通过 | `POST /teacher/profile/video` 缺少 Token 返回 401，家长角色返回 403；集成测试 `Nest teacher profile video integration tests passed` |
| 视频时长上限 180 秒 | 通过 | 180 秒边界成功保存；180.01 秒返回 400 `VALIDATION_ERROR`，消息包含“180”；`durationSeconds=0` 和非数字均被拒绝 |
| 视频大小上限 100MB | 通过 | 104857600 字节边界成功保存；104857601 字节返回 400 `VALIDATION_ERROR`，消息包含“100MB”；0 字节和小数被拒绝 |
| 格式仅支持 mp4 | 通过 | `format=avi` 返回 400 `VALIDATION_ERROR`，消息包含“mp4”；上传只接收元数据，不接收二进制或公网 URL |
| 接入现有 Mock ASR | 通过 | 默认 `MockAsrProvider` 被调用且传入 `videoKey`；返回 `asrStatus=MANUAL_REVIEW`、`asrText=null` |
| ASR 不可用转人工复核 | 通过 | Mock 返回 `MANUAL_REVIEW` 或 `transcribe` 抛错时均保存 `videoStatus=人工复核`、`videoAsrSkipped=true`；ASR 成功时保存 `videoStatus=待审核`、`videoAsrSkipped=false` |
| `teacher_profile` 字段持久化 | 通过 | 内存仓储 GET 资料回读 `videoKey/videoStatus/videoAsrSkipped`；SQL Server 仓储测试覆盖 SELECT、MERGE 更新/插入和布尔映射 |
| 客户端不能伪造视频状态 | 通过 | 视频接口拒绝提交 `videoStatus/videoAsrSkipped/asrStatus/asrText`；`PATCH /teacher/profile` 拒绝视频字段 |
| 失败校验不清空已保存视频 | 通过 | 12 类非法上传后 GET 资料仍返回上一条合法视频及其状态 |
| SQL Server 迁移 | 通过 | 隔离 LocalDB 依次执行 `0000`–`0010`，重跑 `0010` 仍成功；`CK_teacher_profile_video_status` 接受“人工复核”、拒绝“无效状态”；迁移测试后已删除测试实例 |
| OpenAPI 契约 | 通过 | `openapi.yaml` 增加 `/teacher/profile/video`、请求/响应 Schema，并通过 YAML 解析断言 |

## 验证命令

```text
.\node_modules\.bin\tsc.cmd -p src/packages/db/tsconfig.json
.\node_modules\.bin\tsc.cmd -p src/apps/api/tsconfig.build.json
.\node_modules\.bin\tsc.cmd -p src/packages/audit/tsconfig.json --noEmit
.\node_modules\.bin\tsc.cmd -p src/packages/auth/tsconfig.json --noEmit
.\node_modules\.bin\tsc.cmd -p src/packages/db/tsconfig.json --noEmit
.\node_modules\.bin\tsc.cmd -p src/packages/providers/tsconfig.json --noEmit
.\node_modules\.bin\tsc.cmd -p src/packages/state-machine/tsconfig.json --noEmit
.\node_modules\.bin\tsc.cmd -p src/apps/admin/tsconfig.json --noEmit
.\node_modules\.bin\tsc.cmd -p src/apps/api/tsconfig.json --noEmit
.\node_modules\.bin\tsc.cmd -p src/apps/mini/tsconfig.json --noEmit
node scripts/validate-contracts.mjs
node scripts/validate-fixtures.mjs
node src/apps/api/scripts/test-health.mjs
node src/apps/api/scripts/test-auth-routes.mjs
node src/apps/api/scripts/test-nest-routes.mjs
node src/apps/api/scripts/test-teacher-video.mjs
node src/packages/db/scripts/test-teacher-video-repository.mjs
```

以上命令均通过。当前环境未加载 `pnpm` 命令，因此类型检查直接调用项目已有 `tsc`；构建产物与源码使用同一 `tsconfig`。`src/packages/config` 与 `src/packages/shared` 的现有 `typecheck` 脚本是占位 echo，没有可执行的 TypeScript 配置。

## 说明

- 既有 `teacher_profile` 已有 `video_key`、`video_status`、`video_asr_skipped` 三列，故复用原表；仅新增 `0010` 迁移扩展 `video_status` 的 CHECK 约束以允许任务要求的“人工复核”状态。
- 测试和证据不包含真实密钥、真实视频或个人信息。
