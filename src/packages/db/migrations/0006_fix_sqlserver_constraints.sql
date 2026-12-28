SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

-- SQL Server unique constraints permit only one NULL. Use filtered indexes for nullable identifiers.
IF EXISTS (SELECT 1 FROM sys.objects WHERE name = N'UQ_user_wx_openid' AND parent_object_id = OBJECT_ID(N'dbo.[user]'))
    ALTER TABLE dbo.[user] DROP CONSTRAINT UQ_user_wx_openid;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_user_wx_openid' AND object_id = OBJECT_ID(N'dbo.[user]'))
    CREATE UNIQUE INDEX UX_user_wx_openid ON dbo.[user](wx_openid) WHERE wx_openid IS NOT NULL;

IF EXISTS (SELECT 1 FROM sys.objects WHERE name = N'UQ_user_wx_unionid' AND parent_object_id = OBJECT_ID(N'dbo.[user]'))
    ALTER TABLE dbo.[user] DROP CONSTRAINT UQ_user_wx_unionid;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_user_wx_unionid' AND object_id = OBJECT_ID(N'dbo.[user]'))
    CREATE UNIQUE INDEX UX_user_wx_unionid ON dbo.[user](wx_unionid) WHERE wx_unionid IS NOT NULL;

IF EXISTS (SELECT 1 FROM sys.objects WHERE name = N'UQ_lesson_payment_channel_txn' AND parent_object_id = OBJECT_ID(N'dbo.lesson_payment'))
    ALTER TABLE dbo.lesson_payment DROP CONSTRAINT UQ_lesson_payment_channel_txn;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_lesson_payment_channel_txn' AND object_id = OBJECT_ID(N'dbo.lesson_payment'))
    CREATE UNIQUE INDEX UX_lesson_payment_channel_txn ON dbo.lesson_payment(channel_txn_id) WHERE channel_txn_id IS NOT NULL;

IF EXISTS (SELECT 1 FROM sys.objects WHERE name = N'DF_review_visibility' AND parent_object_id = OBJECT_ID(N'dbo.review'))
    ALTER TABLE dbo.review DROP CONSTRAINT DF_review_visibility;
IF NOT EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = N'DF_review_visibility' AND parent_object_id = OBJECT_ID(N'dbo.review'))
    ALTER TABLE dbo.review ADD CONSTRAINT DF_review_visibility DEFAULT '内部' FOR visibility;

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_settlement_log_membership' AND parent_object_id = OBJECT_ID(N'dbo.settlement_log'))
    ALTER TABLE dbo.settlement_log ADD CONSTRAINT FK_settlement_log_membership FOREIGN KEY (membership_order_id) REFERENCES dbo.membership_order(id);
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_fund_operation_membership' AND parent_object_id = OBJECT_ID(N'dbo.fund_operation'))
    ALTER TABLE dbo.fund_operation ADD CONSTRAINT FK_fund_operation_membership FOREIGN KEY (membership_order_id) REFERENCES dbo.membership_order(id);

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0006_fix_sqlserver_constraints')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0006_fix_sqlserver_constraints', 'sqlserver-constraints-v2');

COMMIT TRANSACTION;
GO

