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

IF OBJECT_ID(N'dbo.knowledge_point', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.knowledge_point (
        id uniqueidentifier NOT NULL CONSTRAINT PK_knowledge_point PRIMARY KEY CONSTRAINT DF_knowledge_point_id DEFAULT NEWSEQUENTIALID(),
        parent_id uniqueidentifier NULL,
        subject_code varchar(64) NOT NULL,
        grade varchar(16) NOT NULL,
        name nvarchar(128) NOT NULL,
        sort_order int NOT NULL CONSTRAINT DF_knowledge_point_sort_order DEFAULT 0,
        embedding nvarchar(max) NULL,
        CONSTRAINT FK_knowledge_point_parent FOREIGN KEY (parent_id) REFERENCES dbo.knowledge_point(id)
    );
END;
GO

IF OBJECT_ID(N'dbo.knowledge_point_prereq', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.knowledge_point_prereq (
        kp_id uniqueidentifier NOT NULL,
        prereq_kp_id uniqueidentifier NOT NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_knowledge_point_prereq_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_knowledge_point_prereq PRIMARY KEY (kp_id, prereq_kp_id),
        CONSTRAINT FK_knowledge_point_prereq_kp FOREIGN KEY (kp_id) REFERENCES dbo.knowledge_point(id),
        CONSTRAINT FK_knowledge_point_prereq_prereq FOREIGN KEY (prereq_kp_id) REFERENCES dbo.knowledge_point(id),
        CONSTRAINT CK_knowledge_point_prereq_not_self CHECK (kp_id <> prereq_kp_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.resource', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.resource (
        id uniqueidentifier NOT NULL CONSTRAINT PK_resource PRIMARY KEY CONSTRAINT DF_resource_id DEFAULT NEWSEQUENTIALID(),
        uploader_id uniqueidentifier NOT NULL,
        title nvarchar(128) NOT NULL,
        layer varchar(16) NOT NULL,
        subject_code varchar(64) NOT NULL,
        kp_id uniqueidentifier NULL,
        file_keys nvarchar(max) NOT NULL CONSTRAINT DF_resource_file_keys DEFAULT N'[]',
        summary nvarchar(512) NULL,
        original_declared bit NOT NULL CONSTRAINT DF_resource_original_declared DEFAULT 0,
        uploader_signature nvarchar(128) NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_resource_status DEFAULT '待审',
        download_count int NOT NULL CONSTRAINT DF_resource_download_count DEFAULT 0,
        like_count int NOT NULL CONSTRAINT DF_resource_like_count DEFAULT 0,
        embedding nvarchar(max) NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_resource_created_at DEFAULT SYSUTCDATETIME(),
        updated_at datetime2 NOT NULL CONSTRAINT DF_resource_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_resource_uploader FOREIGN KEY (uploader_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_resource_kp FOREIGN KEY (kp_id) REFERENCES dbo.knowledge_point(id),
        CONSTRAINT CK_resource_file_keys_json CHECK (ISJSON(file_keys) = 1),
        CONSTRAINT CK_resource_layer CHECK (layer IN ('随手','讲解')),
        CONSTRAINT CK_resource_status CHECK (status IN ('待审','已上架','已驳回','已下架'))
    );
END;
GO

IF OBJECT_ID(N'dbo.resource_tag', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.resource_tag (
        resource_id uniqueidentifier NOT NULL,
        tag_name varchar(32) NOT NULL,
        CONSTRAINT PK_resource_tag PRIMARY KEY (resource_id, tag_name),
        CONSTRAINT FK_resource_tag_resource FOREIGN KEY (resource_id) REFERENCES dbo.resource(id)
    );
END;
GO

IF OBJECT_ID(N'dbo.contribution_log', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.contribution_log (
        id uniqueidentifier NOT NULL CONSTRAINT PK_contribution_log PRIMARY KEY CONSTRAINT DF_contribution_log_id DEFAULT NEWSEQUENTIALID(),
        user_id uniqueidentifier NOT NULL,
        actor_id uniqueidentifier NOT NULL,
        resource_id uniqueidentifier NOT NULL,
        action varchar(16) NOT NULL,
        points int NOT NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_contribution_log_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_contribution_log_user FOREIGN KEY (user_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_contribution_log_actor FOREIGN KEY (actor_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_contribution_log_resource FOREIGN KEY (resource_id) REFERENCES dbo.resource(id),
        CONSTRAINT CK_contribution_log_action CHECK (action IN ('下载','好评','兑换扣减'))
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_contribution_log_dedup')
    CREATE UNIQUE INDEX UX_contribution_log_dedup ON dbo.contribution_log(actor_id, resource_id, action) WHERE action IN ('下载','好评');
GO

IF OBJECT_ID(N'dbo.coupon', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.coupon (
        id uniqueidentifier NOT NULL CONSTRAINT PK_coupon PRIMARY KEY CONSTRAINT DF_coupon_id DEFAULT NEWSEQUENTIALID(),
        teacher_id uniqueidentifier NOT NULL,
        amount bigint NOT NULL,
        source varchar(32) NOT NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_coupon_status DEFAULT '未使用',
        used_assignment_id uniqueidentifier NULL,
        expire_at datetime2 NOT NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_coupon_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_coupon_teacher FOREIGN KEY (teacher_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_coupon_assignment FOREIGN KEY (used_assignment_id) REFERENCES dbo.assignment(id),
        CONSTRAINT CK_coupon_amount CHECK (amount > 0),
        CONSTRAINT CK_coupon_status CHECK (status IN ('未使用','已锁定','已核销','已过期'))
    );
END;
GO

IF OBJECT_ID(N'dbo.report', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.report (
        id uniqueidentifier NOT NULL CONSTRAINT PK_report PRIMARY KEY CONSTRAINT DF_report_id DEFAULT NEWSEQUENTIALID(),
        reporter_id uniqueidentifier NOT NULL,
        target_type varchar(32) NOT NULL,
        target_id varchar(128) NOT NULL,
        reason nvarchar(512) NOT NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_report_status DEFAULT '待处理',
        handler_id uniqueidentifier NULL,
        action_taken nvarchar(512) NULL,
        counter_appealed bit NOT NULL CONSTRAINT DF_report_counter_appealed DEFAULT 0,
        created_at datetime2 NOT NULL CONSTRAINT DF_report_created_at DEFAULT SYSUTCDATETIME(),
        handled_at datetime2 NULL,
        CONSTRAINT FK_report_reporter FOREIGN KEY (reporter_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_report_handler FOREIGN KEY (handler_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_report_status CHECK (status IN ('待处理','已处置','已驳回','已反诉撤销'))
    );
END;
GO

IF OBJECT_ID(N'dbo.moderation_record', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.moderation_record (
        id uniqueidentifier NOT NULL CONSTRAINT PK_moderation_record PRIMARY KEY CONSTRAINT DF_moderation_record_id DEFAULT NEWSEQUENTIALID(),
        target_type varchar(32) NOT NULL,
        target_id varchar(128) NOT NULL,
        layer1_hit bit NOT NULL CONSTRAINT DF_moderation_record_layer1_hit DEFAULT 0,
        layer2_result varchar(16) NOT NULL,
        matched_rules nvarchar(max) NULL,
        sampled_for_audit bit NOT NULL CONSTRAINT DF_moderation_record_sampled DEFAULT 0,
        auditor_id uniqueidentifier NULL,
        audit_result nvarchar(512) NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_moderation_record_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_moderation_record_auditor FOREIGN KEY (auditor_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_moderation_record_layer2 CHECK (layer2_result IN ('正常','风险','违规','降级待复核')),
        CONSTRAINT CK_moderation_record_rules_json CHECK (matched_rules IS NULL OR ISJSON(matched_rules) = 1)
    );
END;
GO

IF OBJECT_ID(N'dbo.notification', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.notification (
        id uniqueidentifier NOT NULL CONSTRAINT PK_notification PRIMARY KEY CONSTRAINT DF_notification_id DEFAULT NEWSEQUENTIALID(),
        user_id uniqueidentifier NOT NULL,
        category varchar(16) NOT NULL,
        title nvarchar(128) NOT NULL,
        content nvarchar(max) NOT NULL,
        related_id varchar(128) NULL,
        is_read bit NOT NULL CONSTRAINT DF_notification_is_read DEFAULT 0,
        strong_remind bit NOT NULL CONSTRAINT DF_notification_strong_remind DEFAULT 0,
        aggregated_count int NOT NULL CONSTRAINT DF_notification_aggregated_count DEFAULT 1,
        created_at datetime2 NOT NULL CONSTRAINT DF_notification_created_at DEFAULT SYSUTCDATETIME(),
        read_at datetime2 NULL,
        CONSTRAINT FK_notification_user FOREIGN KEY (user_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_notification_category CHECK (category IN ('分配','审核','支付','解锁','会话','申报','裁定风控'))
    );
END;
GO

IF OBJECT_ID(N'dbo.notification_pref', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.notification_pref (
        id uniqueidentifier NOT NULL CONSTRAINT PK_notification_pref PRIMARY KEY CONSTRAINT DF_notification_pref_id DEFAULT NEWSEQUENTIALID(),
        user_id uniqueidentifier NOT NULL,
        category varchar(16) NOT NULL,
        in_app_enabled bit NOT NULL CONSTRAINT DF_notification_pref_in_app DEFAULT 1,
        sms_enabled bit NOT NULL CONSTRAINT DF_notification_pref_sms DEFAULT 0,
        updated_at datetime2 NOT NULL CONSTRAINT DF_notification_pref_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_notification_pref_user FOREIGN KEY (user_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_notification_pref_category CHECK (category IN ('分配','审核','支付','解锁','会话','申报','裁定风控')),
        CONSTRAINT UQ_notification_pref_user_category UNIQUE (user_id, category)
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0005_resources_notifications')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0005_resources_notifications', 'sqlserver-resources-notifications-v1');
GO

COMMIT TRANSACTION;
GO
