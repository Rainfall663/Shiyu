# S01 账号注册、登录与权限基础验证

- 验证日期：2026-12-25
- 代码范围：`@shiyu/auth`、API `/auth/*`
- 通道：SMS mock，固定验证码 `123456`

## 已实现

- 中国大陆 11 位手机号格式校验。
- 验证码 5 分钟有效、错误 5 次作废、发送间隔 60 秒、手机号每日 10 次限制。
- 用户协议、隐私政策和免责声明必须主动同意。
- 角色仅允许家长或教员，首次注册后不可自行切换。
- 手机号 AES-256-GCM 加密保存，HMAC-SHA256 盲索引查找。
- Access Token 15 分钟、Refresh Token 7 天，载荷不返回手机号密文或盲索引。
- 主管理员直接拥有机构范围权限，副管理员按固定权限代码和 `dataScope` 校验。
- 管理员口令使用 `scrypt` 哈希，TOTP MFA 必须通过，账户和 IP 连续失败 5 次锁定 30 分钟。
- API 注册和登录接口统一返回 `requestId`，错误返回统一错误码。

## 测试结果

- `pnpm --filter @shiyu/auth typecheck` 通过。
- `pnpm --filter @shiyu/auth test` 通过。
- API 健康、验证码申请、注册、角色不可切换和重复申请限流测试通过。
- API 响应不会返回 `phoneEnc` 或 `phoneHash`。
- 管理员口令、TOTP 和双维度失败锁定测试通过。
- Refresh Token 轮转、旧 Token 重放拒绝和登出黑名单测试通过。
- Redis 容器真实连接测试通过，验证码状态、验证码频控和 Refresh Token 黑名单已支持 Redis 存储。
- SQL Server 用户仓储连接测试通过，API 已支持通过 `USER_STORE=sqlserver` 读取和保存用户。
- SQL Server `admin_grant` 只读仓储查询测试通过，授权持久化和 AuditLog 追加写入接口已建立。
- `/admin/login` 和 `/admin/orgs/{orgId}/grants` API 测试通过，授权创建会生成 AuditLog 哈希链记录。
- 管理员登录支持从 SQL Server `user` 表按账号名加载密码哈希、状态和管理员级别。
- 机构副管理员名额在事务内检查，撤销授权后可重新分配名额，相关操作均写入 AuditLog。
- 副管理员权限检查 API 已验证允许和拒绝两条路径，越权返回 403。
- SQL Server 授权创建/撤销与 AuditLog 追加已提供同事务方法，并校验审计哈希链并发冲突。
- 账号注销前置、30 天冷却状态和手机号验证码恢复流程已通过 API 测试。

## 后续待完成

- Redis 故障切换策略、用户注销冷却和 T02 匿名化任务。
- 真实 SMS Provider 接入和微信登录降级路径。
- 高敏操作 10 分钟重新验证、Redis 持久化和高敏操作 AuditLog 接入。
- User 表持久化、注销冷却和 T02 匿名化任务。
