# 师遇 AuditLog

本包提供 AuditLog 的规范化 JSON、SHA-256 `record_hash` 和 `prev_hash` 链计算。对象键按字典序排列，数组保持原顺序，空值统一保留为 JSON `null`。调用方必须把审计记录追加写入 SQL Server，禁止修改和删除已写入记录。
