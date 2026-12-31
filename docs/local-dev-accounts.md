# 本地开发测试账号

这些账号仅用于 `APP_ENV=dev` 或本地 mock 环境。

| 端 | 账号 | 登录方式 |
|---|---|---|
| 家长端 | `13800000031` | 验证码 `123456` |
| 教员端 | `13800000032` | 验证码 `123456` |
| 管理员端 | `admin@example.test` | 密码 `CorrectHorseBattery12!`，TOTP secret `JBSWY3DPEHPK3PXP` |

H5 登录页的开发构建会显示家长和教员测试账号快捷填充按钮。管理员当前只有后台 API 登录入口 `/admin/login`，工作区没有独立管理员前端。
