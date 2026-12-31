# 师遇 V1 接口契约包

## 当前状态

契约包已建立基础骨架，并已按 Story 增量补齐 S04-02 教员投递/撤回、S04-03 匹配运行/候选查询与 S04-04 LLM 异步精排接口及跨接口约束。后续业务接口必须在对应 Story 开始开发前补齐并绑定实现版本。

## 必备文件

- `openapi.yaml`：REST 接口和统一响应体。
- `schemas/common.response.schema.json`：成功响应结构。
- `schemas/error.response.schema.json`：错误响应结构。
- `error-codes.yaml`：错误码清单。
- `permissions.yaml`：角色和固定权限代码。
- `state-transitions.yaml`：状态迁移契约登记。
- `idempotency.yaml`：幂等键和重试规则。
- `callbacks/fund-provider.mock.json`：资金 Provider mock 回调样例。

## 验收要求

每个阶段必须补齐接口编号、调用角色、数据范围、请求与响应字段、必填条件、错误码、状态迁移、幂等要求、资金操作编号、回调规则、负责人和评审记录，并绑定实现提交。缺项不得通过阶段验收。
