# V1 测试 Fixture

## 范围

`v1-minimal.fixture.json` 提供一条脱敏的最小业务链路，包含家长、教员、管理员、孩子、监护授权、需求、押金、试课、资金操作和风险信号。

## 使用规则

- Fixture 只用于自动化测试和本地开发准备，不会自动写入当前 `shiyu` 数据库。
- 所有 ID、手机号和姓名均为合成值，不代表真实用户。
- 金额字段统一使用分，`amountFen` 和 `hourlyRateFen` 不使用小数。
- `regionCode` 和 `subjectCode` 使用 `src/packages/shared/dictionaries/` 中的 V1.0.0 active 编码。
- 加载器实现前，测试代码应先运行 `pnpm fixtures:check`。
