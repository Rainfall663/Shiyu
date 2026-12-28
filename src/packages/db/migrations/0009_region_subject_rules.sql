SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.region_subject_rule', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.region_subject_rule (
        id uniqueidentifier NOT NULL CONSTRAINT PK_region_subject_rule PRIMARY KEY CONSTRAINT DF_region_subject_rule_id DEFAULT NEWSEQUENTIALID(),
        region_code varchar(64) NOT NULL,
        subject_code varchar(64) NOT NULL,
        enabled bit NOT NULL CONSTRAINT DF_region_subject_rule_enabled DEFAULT 1,
        updated_by uniqueidentifier NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_region_subject_rule_created_at DEFAULT SYSUTCDATETIME(),
        updated_at datetime2 NOT NULL CONSTRAINT DF_region_subject_rule_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_region_subject_rule UNIQUE (region_code, subject_code),
        CONSTRAINT CK_region_subject_rule_code CHECK (region_code <> '' AND subject_code <> '')
    );
END;

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0009_region_subject_rules')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0009_region_subject_rules', 'sqlserver-region-subject-rules-v1');

COMMIT TRANSACTION;
GO
