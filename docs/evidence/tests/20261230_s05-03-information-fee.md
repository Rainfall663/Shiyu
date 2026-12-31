# S05-03 信息费计价和优惠验收证据

## 实现范围

- 次课单和频课单费率卡 v2
- 金额全部使用 `bigint` 分值计算，禁止浮点四舍五入
- 5000 分保底
- 首单 30 天内且未核销首单优惠时按 8 折
- 贡献分按 100 分兑换 1000 分抵扣，单笔抵扣不超过票面 20%
- 首单优惠和贡献分抵扣取更低实付额，禁止叠加
- 教员计价 API `POST /teacher/information-fee/quote`

## 验证命令

```text
npx tsc -p src/packages/providers/tsconfig.build.json
npx tsc -p src/packages/auth/tsconfig.json
npx tsc -p src/packages/db/tsconfig.json
npx tsc -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-nest-routes.mjs
node src/apps/api/scripts/test-auth-routes.mjs
node scripts/validate-contracts.mjs
node scripts/validate-fixtures.mjs
node scripts/validate-dictionaries.mjs
```

## 结果

全部通过。测试覆盖精确分值、保底金额、首单 8 折、贡献分抵扣、取优不叠加和无效频率拒绝。金额 API 以字符串返回分值，避免 JSON `bigint` 序列化风险。工作区未提交或推送 GitHub。

