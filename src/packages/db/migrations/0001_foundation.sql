SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET ARITHABORT ON;
SET NUMERIC_ROUNDABORT OFF;
SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.[user]', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.[user] (
        id uniqueidentifier NOT NULL CONSTRAINT PK_user PRIMARY KEY CONSTRAINT DF_user_id DEFAULT NEWSEQUENTIALID(),
        phone_enc nvarchar(256) NOT NULL,
        phone_hash char(64) NOT NULL,
        wx_openid varchar(64) NULL,
        wx_unionid varchar(64) NULL,
        role varchar(16) NOT NULL,
        name nvarchar(64) NOT NULL,
        real_name_hash char(64) NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_user_status DEFAULT '正常',
        admin_level varchar(16) NULL,
        credit_score decimal(5,1) NOT NULL CONSTRAINT DF_user_credit_score DEFAULT 85.0,
        password_hash nvarchar(256) NULL,
        deactivated_at datetime2 NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_user_created_at DEFAULT SYSUTCDATETIME(),
        updated_at datetime2 NOT NULL CONSTRAINT DF_user_updated_at DEFAULT SYSUTCDATETIME(),
        deleted_at datetime2 NULL,
        CONSTRAINT UQ_user_phone_hash UNIQUE (phone_hash),
        CONSTRAINT UQ_user_wx_openid UNIQUE (wx_openid),
        CONSTRAINT UQ_user_wx_unionid UNIQUE (wx_unionid),
        CONSTRAINT CK_user_role CHECK (role IN ('家长','教员','管理员')),
        CONSTRAINT CK_user_status CHECK (status IN ('正常','注销中','封禁')),
        CONSTRAINT CK_user_admin_level CHECK (admin_level IS NULL OR admin_level IN ('主管理员','副管理员')),
        CONSTRAINT CK_user_admin_level_role CHECK (admin_level IS NULL OR role = '管理员')
    );
END;
GO

IF OBJECT_ID(N'dbo.org_profile', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.org_profile (
        id uniqueidentifier NOT NULL CONSTRAINT PK_org_profile PRIMARY KEY CONSTRAINT DF_org_profile_id DEFAULT NEWSEQUENTIALID(),
        account_id uniqueidentifier NULL,
        org_name nvarchar(128) NOT NULL,
        license_hash char(64) NULL,
        annual_fee bigint NOT NULL CONSTRAINT DF_org_profile_annual_fee DEFAULT 199900,
        expire_at datetime2 NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_org_profile_status DEFAULT '待认证',
        admin_seat_limit smallint NOT NULL CONSTRAINT DF_org_profile_admin_seat_limit DEFAULT 1,
        created_by uniqueidentifier NOT NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_org_profile_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT CK_org_profile_status CHECK (status IN ('待认证','有效','已过期','已吊销')),
        CONSTRAINT CK_org_profile_admin_seat_limit CHECK (admin_seat_limit >= 1),
        CONSTRAINT CK_org_profile_annual_fee CHECK (annual_fee >= 0)
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_org_profile_created_by')
    ALTER TABLE dbo.org_profile ADD CONSTRAINT FK_org_profile_created_by FOREIGN KEY (created_by) REFERENCES dbo.[user](id);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_org_profile_account')
    ALTER TABLE dbo.org_profile ADD CONSTRAINT FK_org_profile_account FOREIGN KEY (account_id) REFERENCES dbo.[user](id);
GO

IF COL_LENGTH('dbo.[user]', 'org_id') IS NULL
    ALTER TABLE dbo.[user] ADD org_id uniqueidentifier NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_user_org')
    ALTER TABLE dbo.[user] ADD CONSTRAINT FK_user_org FOREIGN KEY (org_id) REFERENCES dbo.org_profile(id);
GO

IF OBJECT_ID(N'dbo.admin_grant', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.admin_grant (
        id uniqueidentifier NOT NULL CONSTRAINT PK_admin_grant PRIMARY KEY CONSTRAINT DF_admin_grant_id DEFAULT NEWSEQUENTIALID(),
        admin_user_id uniqueidentifier NOT NULL,
        org_id uniqueidentifier NOT NULL,
        permission_codes nvarchar(max) NOT NULL CONSTRAINT DF_admin_grant_permission_codes DEFAULT N'[]',
        data_scope nvarchar(max) NOT NULL CONSTRAINT DF_admin_grant_data_scope DEFAULT N'{}',
        granted_by uniqueidentifier NOT NULL,
        effective_at datetime2 NOT NULL,
        expire_at datetime2 NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_admin_grant_status DEFAULT '生效中',
        version int NOT NULL CONSTRAINT DF_admin_grant_version DEFAULT 1,
        created_at datetime2 NOT NULL CONSTRAINT DF_admin_grant_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_admin_grant_user FOREIGN KEY (admin_user_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_admin_grant_org FOREIGN KEY (org_id) REFERENCES dbo.org_profile(id),
        CONSTRAINT FK_admin_grant_granted_by FOREIGN KEY (granted_by) REFERENCES dbo.[user](id),
        CONSTRAINT CK_admin_grant_permission_codes_json CHECK (ISJSON(permission_codes) = 1),
        CONSTRAINT CK_admin_grant_data_scope_json CHECK (ISJSON(data_scope) = 1),
        CONSTRAINT CK_admin_grant_status CHECK (status IN ('待生效','生效中','已撤销','已过期')),
        CONSTRAINT CK_admin_grant_expire CHECK (expire_at IS NULL OR expire_at > effective_at)
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_admin_grant_active')
    CREATE UNIQUE INDEX UX_admin_grant_active ON dbo.admin_grant(admin_user_id, org_id) WHERE status IN ('待生效','生效中');
GO

IF OBJECT_ID(N'dbo.audit_log', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.audit_log (
        id uniqueidentifier NOT NULL CONSTRAINT PK_audit_log PRIMARY KEY CONSTRAINT DF_audit_log_id DEFAULT NEWSEQUENTIALID(),
        operator_id uniqueidentifier NULL,
        operator_role varchar(16) NULL,
        permission_snapshot nvarchar(max) NOT NULL CONSTRAINT DF_audit_log_permission_snapshot DEFAULT N'{}',
        action varchar(64) NOT NULL,
        target_type varchar(64) NOT NULL,
        target_id varchar(128) NULL,
        batch_id varchar(128) NULL,
        request_id varchar(128) NULL,
        ip varchar(64) NULL,
        device_fingerprint varchar(256) NULL,
        before_val nvarchar(max) NULL,
        after_val nvarchar(max) NULL,
        reason nvarchar(max) NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_audit_log_created_at DEFAULT SYSUTCDATETIME(),
        prev_hash char(64) NULL,
        record_hash char(64) NOT NULL,
        CONSTRAINT FK_audit_log_operator FOREIGN KEY (operator_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_audit_log_permission_snapshot_json CHECK (ISJSON(permission_snapshot) = 1),
        CONSTRAINT CK_audit_log_before_json CHECK (before_val IS NULL OR ISJSON(before_val) = 1),
        CONSTRAINT CK_audit_log_after_json CHECK (after_val IS NULL OR ISJSON(after_val) = 1),
        CONSTRAINT UQ_audit_log_record_hash UNIQUE (record_hash)
    );
END;
GO

IF OBJECT_ID(N'dbo.config', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.config (
        [key] varchar(128) NOT NULL CONSTRAINT PK_config PRIMARY KEY,
        [value] nvarchar(max) NOT NULL,
        value_type varchar(16) NOT NULL,
        description nvarchar(512) NOT NULL,
        updated_by uniqueidentifier NULL,
        updated_at datetime2 NOT NULL CONSTRAINT DF_config_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_config_updated_by FOREIGN KEY (updated_by) REFERENCES dbo.[user](id),
        CONSTRAINT CK_config_value_json CHECK (ISJSON([value]) = 1)
    );
END;
GO

IF OBJECT_ID(N'dbo.channel_profile', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.channel_profile (
        id uniqueidentifier NOT NULL CONSTRAINT PK_channel_profile PRIMARY KEY CONSTRAINT DF_channel_profile_id DEFAULT NEWSEQUENTIALID(),
        provider_code varchar(64) NOT NULL,
        account_ref varchar(128) NULL,
        environment varchar(16) NOT NULL CONSTRAINT DF_channel_profile_environment DEFAULT 'demo',
        capabilities nvarchar(max) NOT NULL CONSTRAINT DF_channel_profile_capabilities DEFAULT N'{}',
        webhook_secret_ref varchar(128) NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_channel_profile_status DEFAULT '启用',
        effective_at datetime2 NULL,
        expire_at datetime2 NULL,
        created_by uniqueidentifier NULL,
        updated_by uniqueidentifier NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_channel_profile_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_channel_profile_created_by FOREIGN KEY (created_by) REFERENCES dbo.[user](id),
        CONSTRAINT FK_channel_profile_updated_by FOREIGN KEY (updated_by) REFERENCES dbo.[user](id),
        CONSTRAINT CK_channel_profile_environment CHECK (environment IN ('demo','test','prod')),
        CONSTRAINT CK_channel_profile_status CHECK (status IN ('待接入','启用','停用','已失效')),
        CONSTRAINT CK_channel_profile_capabilities_json CHECK (ISJSON(capabilities) = 1)
    );
END;
GO

IF OBJECT_ID(N'dbo.child_profile', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.child_profile (
        id uniqueidentifier NOT NULL CONSTRAINT PK_child_profile PRIMARY KEY CONSTRAINT DF_child_profile_id DEFAULT NEWSEQUENTIALID(),
        parent_id uniqueidentifier NOT NULL,
        display_name_enc nvarchar(512) NOT NULL,
        age_scope varchar(16) NOT NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_child_profile_status DEFAULT '有效',
        created_at datetime2 NOT NULL CONSTRAINT DF_child_profile_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_child_profile_parent FOREIGN KEY (parent_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_child_profile_age_scope CHECK (age_scope IN ('成年人','未成年人','未确认')),
        CONSTRAINT CK_child_profile_status CHECK (status IN ('有效','已停用'))
    );
END;
GO

IF OBJECT_ID(N'dbo.guardian_consent', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.guardian_consent (
        id uniqueidentifier NOT NULL CONSTRAINT PK_guardian_consent PRIMARY KEY CONSTRAINT DF_guardian_consent_id DEFAULT NEWSEQUENTIALID(),
        child_profile_id uniqueidentifier NOT NULL,
        guardian_user_id uniqueidentifier NOT NULL,
        text_version varchar(32) NOT NULL,
        consent_scope nvarchar(max) NOT NULL CONSTRAINT DF_guardian_consent_scope DEFAULT N'{}',
        status varchar(16) NOT NULL CONSTRAINT DF_guardian_consent_status DEFAULT '有效',
        confirmed_at datetime2 NOT NULL,
        withdrawn_at datetime2 NULL,
        withdraw_reason nvarchar(512) NULL,
        CONSTRAINT FK_guardian_consent_child FOREIGN KEY (child_profile_id) REFERENCES dbo.child_profile(id),
        CONSTRAINT FK_guardian_consent_guardian FOREIGN KEY (guardian_user_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_guardian_consent_scope_json CHECK (ISJSON(consent_scope) = 1),
        CONSTRAINT CK_guardian_consent_status CHECK (status IN ('有效','已撤回','已失效')),
        CONSTRAINT CK_guardian_consent_withdraw CHECK (withdrawn_at IS NULL OR status = '已撤回')
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0001_foundation')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0001_foundation', 'sqlserver-foundation-v1');
GO

COMMIT TRANSACTION;
GO
