# 师遇 Provider

本包定义外部服务的统一接口。V1 使用本地 mock，真实企业托管资金通道接入时只替换 Provider 实现，不改变业务服务调用契约。

资金动作使用 `operationKey` 幂等。金额统一使用分，代码层使用 `bigint` 保留 SQL Server `BIGINT` 的精度。mock 回调验签只接受 `mock-signature`，生产实现必须替换为通道官方验签逻辑。

当前已覆盖资金、SMS、LLM、ASR 和 Embedding Provider 的 Mock 接口与测试。真实通道适配器仍以后置生产化接入处理；ASR Mock 明确返回人工审核降级，Embedding Mock 固定生成 1024 维 Fixture 向量。
