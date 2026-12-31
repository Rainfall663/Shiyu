SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET ARITHABORT ON;
SET NUMERIC_ROUNDABORT OFF;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF EXISTS (SELECT 1 FROM dbo.match_run) OR EXISTS (SELECT 1 FROM dbo.match_candidate)
    THROW 51140, N'0014_unicode_match_states requires empty match_run and match_candidate tables', 1;

IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = 'DF_match_run_status' AND parent_object_id = OBJECT_ID(N'dbo.match_run'))
    ALTER TABLE dbo.match_run DROP CONSTRAINT DF_match_run_status;
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_match_run_status')
    ALTER TABLE dbo.match_run DROP CONSTRAINT CK_match_run_status;
IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = 'DF_match_candidate_outcome' AND parent_object_id = OBJECT_ID(N'dbo.match_candidate'))
    ALTER TABLE dbo.match_candidate DROP CONSTRAINT DF_match_candidate_outcome;
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_match_candidate_outcome')
    ALTER TABLE dbo.match_candidate DROP CONSTRAINT CK_match_candidate_outcome;

ALTER TABLE dbo.match_run ALTER COLUMN status nvarchar(16) NOT NULL;
ALTER TABLE dbo.match_candidate ALTER COLUMN outcome nvarchar(16) NOT NULL;

ALTER TABLE dbo.match_run ADD CONSTRAINT DF_match_run_status DEFAULT N'运行中' FOR status;
ALTER TABLE dbo.match_run ADD CONSTRAINT CK_match_run_status CHECK (status IN (N'运行中',N'已完成',N'失败',N'已取消'));
ALTER TABLE dbo.match_candidate ADD CONSTRAINT DF_match_candidate_outcome DEFAULT N'未处理' FOR outcome;
ALTER TABLE dbo.match_candidate ADD CONSTRAINT CK_match_candidate_outcome CHECK (outcome IN (N'未处理',N'已指派',N'跳过',N'指派其他'));

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0014_unicode_match_states')
    INSERT INTO dbo.schema_migrations (migration_id, checksum)
    VALUES ('0014_unicode_match_states', 'sqlserver-unicode-match-states-v1');

COMMIT TRANSACTION;
