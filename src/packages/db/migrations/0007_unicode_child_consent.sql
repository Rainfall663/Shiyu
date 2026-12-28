SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.child_profile') AND name = N'age_scope' AND system_type_id = 167)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_child_profile_age_scope') ALTER TABLE dbo.child_profile DROP CONSTRAINT CK_child_profile_age_scope;
    ALTER TABLE dbo.child_profile ALTER COLUMN age_scope nvarchar(16) NOT NULL;
    ALTER TABLE dbo.child_profile ADD CONSTRAINT CK_child_profile_age_scope CHECK (age_scope IN (N'成年人',N'未成年人',N'未确认'));
END
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.child_profile') AND name = N'status' AND system_type_id = 167)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = N'DF_child_profile_status') ALTER TABLE dbo.child_profile DROP CONSTRAINT DF_child_profile_status;
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_child_profile_status') ALTER TABLE dbo.child_profile DROP CONSTRAINT CK_child_profile_status;
    ALTER TABLE dbo.child_profile ALTER COLUMN status nvarchar(16) NOT NULL;
    ALTER TABLE dbo.child_profile ADD CONSTRAINT DF_child_profile_status DEFAULT N'有效' FOR status;
    ALTER TABLE dbo.child_profile ADD CONSTRAINT CK_child_profile_status CHECK (status IN (N'有效',N'已停用'));
END
UPDATE dbo.child_profile SET status = N'有效' WHERE status IS NULL OR status NOT IN (N'有效', N'已停用');

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.guardian_consent') AND name = N'text_version' AND system_type_id = 167)
    ALTER TABLE dbo.guardian_consent ALTER COLUMN text_version nvarchar(32) NOT NULL;
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.guardian_consent') AND name = N'status' AND system_type_id = 167)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = N'DF_guardian_consent_status') ALTER TABLE dbo.guardian_consent DROP CONSTRAINT DF_guardian_consent_status;
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_guardian_consent_status') ALTER TABLE dbo.guardian_consent DROP CONSTRAINT CK_guardian_consent_status;
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_guardian_consent_withdraw') ALTER TABLE dbo.guardian_consent DROP CONSTRAINT CK_guardian_consent_withdraw;
    ALTER TABLE dbo.guardian_consent ALTER COLUMN status nvarchar(16) NOT NULL;
    ALTER TABLE dbo.guardian_consent ADD CONSTRAINT DF_guardian_consent_status DEFAULT N'有效' FOR status;
    ALTER TABLE dbo.guardian_consent ADD CONSTRAINT CK_guardian_consent_status CHECK (status IN (N'有效',N'已撤回',N'已失效'));
    ALTER TABLE dbo.guardian_consent ADD CONSTRAINT CK_guardian_consent_withdraw CHECK (withdrawn_at IS NULL OR status = N'已撤回');
END
UPDATE dbo.guardian_consent SET status = N'有效' WHERE status IS NULL OR status NOT IN (N'有效', N'已撤回', N'已失效');

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0007_unicode_child_consent')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0007_unicode_child_consent', 'sqlserver-unicode-child-consent-v1');

COMMIT TRANSACTION;
GO
