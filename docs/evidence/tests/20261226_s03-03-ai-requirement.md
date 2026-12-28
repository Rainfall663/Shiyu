# S03-03 AI 一句话发需求验收记录

- 验收日期：2026-12-27
- 验收人：Codex（受用户授权的工作区维护评审）
- Story 范围：LLM Mock、需求字段校验、草稿更新、H5 页面

## 验收结果

| 验收项 | 结果 | 证据 |
|---|---|---|
| LLM Mock 解析自然语言 | 通过 | `MockLlmProvider`，返回 `mode=mock` |
| 需求字段结构化 | 通过 | 科目、年级、区域、服务方式、需求类型、预算和课时字段 |
| 预算范围校验 | 通过 | 20–500 元/小时，对应 2000–50000 分 |
| 课时档位校验 | 通过 | 1/1.5/2/2.5/3 小时 |
| 频次和课次数量校验 | 通过 | 每周 1–7 次，总课次数为正整数 |
| 草稿字段更新 | 通过 | `PATCH /requirements/drafts/:draftId` |
| 草稿状态保护 | 通过 | 仅更新当前家长的 `草稿` 记录 |
| H5 页面接入 | 通过 | 孩子档案页创建草稿并展示解析入口 |
| API 集成测试 | 通过 | Mock 解析、字段结果和草稿更新断言 |
| 非法字段回归 | 通过 | 预算越界、空 PATCH、未知草稿分别返回 `VALIDATION_ERROR` 或 `NOT_FOUND` |
| H5 页面回归 | 通过 | H5 类型检查、Vite production build，AI 输入、解析保存和字段卡片回显代码路径 |

## 验证命令

```text
node_modules/.bin/tsc.cmd -p src/packages/providers/tsconfig.build.json
node_modules/.bin/tsc.cmd -p src/packages/db/tsconfig.json
node_modules/.bin/tsc.cmd -p src/apps/api/tsconfig.build.json
node src/apps/api/scripts/test-nest-routes.mjs
node_modules/.bin/tsc.cmd -p src/apps/mini/tsconfig.json --noEmit
src/apps/mini/node_modules/.bin/vite.cmd build（src/apps/mini）
```

以上命令均通过。

说明：初次验收时浏览器自动化环境无法访问工作区 localhost 端口，页面回归先以类型检查、production build 和 API 链路结果为准。本次已通过提升权限启动并绑定 `0.0.0.0` 完成真实点击回归。

## 真实 H5 点击回归（2026-12-28）

浏览器访问地址：`http://127.0.0.1:4020/`。API 绑定 `0.0.0.0:3000`，H5 Vite 绑定 `0.0.0.0:4020`。

1. 输入 fixture 手机号 `13800000031`，点击“获取验证码”，页面显示 `60s 后重试`。
2. 输入 Mock 验证码 `123456`，勾选协议，点击“登录 / 注册”，进入首页。
3. 点击“新增孩子”，输入“小雨”，点击“保存并确认监护授权”，页面出现“未成年人 · 监护授权有效”。
4. 点击“创建需求草稿”，页面出现“1 个需求草稿”和“AI 一句话发需求”输入区。
5. 输入“临江区高中数学上门辅导，每周 2 次，每次 2 小时，预算 120 元”，点击“解析并保存草稿”。
6. 页面显示“AI 已解析并保存草稿字段”，并回显数学、高中、临江区域、上门、频课、12000 分、2 小时、每周 2 次。
7. 重新登录后，草稿和上述已保存字段从接口恢复并继续回显。

真实浏览器点击链路通过。先前的 localhost 访问问题由未持久化的非提升权限服务进程导致，改为提升权限启动并监听 `0.0.0.0` 后已解决。
