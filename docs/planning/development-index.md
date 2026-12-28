# 师遇开发文档索引

## 核心依据

- [产品需求文档](../product/prd.md)
- [Epic & Story 文档](../product/epic-stories.md)

## 开发前置与执行

- [开发前置工作清单](development-prerequisites.md)
- [开发顺序与执行手册](development-runbook.md)
- [质量与可靠性度量口径](../quality/metrics.md)

## 接口契约

- [V1 接口契约包说明](../../contracts/v1/1.0.0/README.md)
- [OpenAPI 骨架](../../contracts/v1/1.0.0/openapi.yaml)
- [权限矩阵](../../contracts/v1/1.0.0/permissions.yaml)
- [错误码](../../contracts/v1/1.0.0/error-codes.yaml)
- [状态迁移契约](../../contracts/v1/1.0.0/state-transitions.yaml)
- [幂等规则](../../contracts/v1/1.0.0/idempotency.yaml)
- [Mock 资金回调](../../contracts/v1/1.0.0/callbacks/fund-provider.mock.json)

## 代码仓库

- [师遇代码仓库](../../README.md)

## 使用顺序

1. 先阅读 PRD 和 Epic & Story。
2. 按开发前置工作清单完成 P-01 至 P-14。
3. 按开发顺序与执行手册推进 Epic。
4. 每次开发结束更新 Epic & Story 状态、证据和变更记录。
