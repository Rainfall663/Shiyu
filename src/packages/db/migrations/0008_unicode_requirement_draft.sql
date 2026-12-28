SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.requirement') AND name = N'source_type' AND system_type_id = 167)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_requirement_source_type') ALTER TABLE dbo.requirement DROP CONSTRAINT CK_requirement_source_type;
    IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = N'DF_requirement_source_type') ALTER TABLE dbo.requirement DROP CONSTRAINT DF_requirement_source_type;
    ALTER TABLE dbo.requirement ALTER COLUMN source_type nvarchar(16) NOT NULL;
    ALTER TABLE dbo.requirement ADD CONSTRAINT DF_requirement_source_type DEFAULT N'家长直发' FOR source_type;
    ALTER TABLE dbo.requirement ADD CONSTRAINT CK_requirement_source_type CHECK (source_type IN (N'家长直发',N'机构代发'));
END
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.requirement') AND name = N'status' AND system_type_id = 167)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_requirement_status') ALTER TABLE dbo.requirement DROP CONSTRAINT CK_requirement_status;
    IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = N'DF_requirement_status') ALTER TABLE dbo.requirement DROP CONSTRAINT DF_requirement_status;
    ALTER TABLE dbo.requirement ALTER COLUMN status nvarchar(16) NOT NULL;
    UPDATE dbo.requirement SET status = N'草稿' WHERE status IS NULL OR status NOT IN (N'草稿',N'已发布',N'已锁定',N'已完成',N'已过期',N'已关闭',N'已封禁');
    ALTER TABLE dbo.requirement ADD CONSTRAINT DF_requirement_status DEFAULT N'草稿' FOR status;
    ALTER TABLE dbo.requirement ADD CONSTRAINT CK_requirement_status CHECK (status IN (N'草稿',N'已发布',N'已锁定',N'已完成',N'已过期',N'已关闭',N'已封禁'));
END
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.requirement') AND name = N'learner_age_scope' AND system_type_id = 167)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_requirement_age_scope') ALTER TABLE dbo.requirement DROP CONSTRAINT CK_requirement_age_scope;
    ALTER TABLE dbo.requirement ALTER COLUMN learner_age_scope nvarchar(16) NULL;
    ALTER TABLE dbo.requirement ADD CONSTRAINT CK_requirement_age_scope CHECK (learner_age_scope IS NULL OR learner_age_scope IN (N'成年人',N'未成年人',N'未确认'));
END

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0008_unicode_requirement_draft')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0008_unicode_requirement_draft', 'sqlserver-unicode-requirement-draft-v1');

COMMIT TRANSACTION;
GO
