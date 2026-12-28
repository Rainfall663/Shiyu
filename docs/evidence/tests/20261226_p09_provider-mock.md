# P-09 Provider Mock 验证记录

- 验证日期：2026-12-26
- 代码版本：待提交（本次验证）
- 包：`@shiyu/providers`
- 验证命令：`pnpm --filter @shiyu/providers test`

## 已验证能力

- 资金收款、冻结、退款和赔付接口共用 Provider 契约。
- `operationKey` 重复调用返回同一通道交易号，并将重试标记为幂等。
- 金额使用 `bigint` 分，币种固定为 `CNY`。
- 查单支持已存在和不存在两种结果。
- Mock 回调仅接受 `mock-signature`。
- SMS Mock 返回固定发送结果和请求关联 ID。
- LLM Mock 返回可追踪的任务结果。
- ASR Mock 在不可用时返回人工审核降级。
- Embedding Mock 返回固定 1024 维 Fixture 向量。

## 结果

`Provider mock tests passed`。

P-09 Provider Mock 已完成当前 V1 基础范围验收。真实供应商适配、超时重试和生产验签属于后置生产化工作。
