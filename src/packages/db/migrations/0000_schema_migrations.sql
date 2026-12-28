IF OBJECT_ID(N'dbo.schema_migrations', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.schema_migrations (
        migration_id varchar(128) NOT NULL PRIMARY KEY,
        applied_at datetime2 NOT NULL CONSTRAINT DF_schema_migrations_applied_at DEFAULT SYSUTCDATETIME(),
        checksum varchar(128) NOT NULL
    );
END;
GO
