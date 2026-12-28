SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

-- 0001 用 varchar(16) 存 operator_role，'管理员' 在 SQL_Latin1 排序规则下会被写成 '??'。
-- 管理端审核/授权审计会记录 operator_role，改为 nvarchar 并尽量还原已知的 '??' 行。
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.audit_log') AND name = N'operator_role' AND system_type_id = 167)
BEGIN
    ALTER TABLE dbo.audit_log ALTER COLUMN operator_role nvarchar(16) NULL;
    UPDATE dbo.audit_log SET operator_role = N'管理员' WHERE operator_role = '??';
END

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0012_unicode_audit_operator_role')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0012_unicode_audit_operator_role', 'sqlserver-unicode-audit-operator-role-v1');

COMMIT TRANSACTION;
GO
