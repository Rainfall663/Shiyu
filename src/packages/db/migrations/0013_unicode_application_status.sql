SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET ARITHABORT ON;
SET NUMERIC_ROUNDABORT OFF;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF EXISTS (SELECT 1 FROM dbo.application)
    THROW 51130, N'0013_unicode_application_status requires an empty application table because existing varchar status values may already be lossy', 1;

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_application_active' AND object_id = OBJECT_ID(N'dbo.application'))
    DROP INDEX UX_application_active ON dbo.application;
IF COL_LENGTH('dbo.application', 'is_active_application') IS NOT NULL
    ALTER TABLE dbo.application DROP COLUMN is_active_application;
IF COL_LENGTH('dbo.application', 'active_unique_key') IS NOT NULL
    ALTER TABLE dbo.application DROP COLUMN active_unique_key;

IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = 'DF_application_status' AND parent_object_id = OBJECT_ID(N'dbo.application'))
    ALTER TABLE dbo.application DROP CONSTRAINT DF_application_status;
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_application_status')
    ALTER TABLE dbo.application DROP CONSTRAINT CK_application_status;

ALTER TABLE dbo.application ALTER COLUMN status nvarchar(16) NOT NULL;
ALTER TABLE dbo.application ADD CONSTRAINT DF_application_status DEFAULT N'待审' FOR status;
ALTER TABLE dbo.application ADD CONSTRAINT CK_application_status CHECK (status IN (N'待审',N'通过',N'拒绝',N'已撤回',N'已退出',N'已匹配他人',N'被指派'));

ALTER TABLE dbo.application ADD active_unique_key AS
  (CASE WHEN status IN (N'待审',N'通过')
        THEN CONVERT(nvarchar(36), N'ACTIVE')
        ELSE CONVERT(nvarchar(36), id)
   END) PERSISTED;

CREATE UNIQUE INDEX UX_application_active
  ON dbo.application(requirement_id, teacher_id, active_unique_key);

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0013_unicode_application_status')
    INSERT INTO dbo.schema_migrations (migration_id, checksum)
    VALUES ('0013_unicode_application_status', 'sqlserver-unicode-application-status-v1');

COMMIT TRANSACTION;
