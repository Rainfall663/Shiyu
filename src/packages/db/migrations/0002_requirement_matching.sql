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

IF OBJECT_ID(N'dbo.requirement', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.requirement (
        id uniqueidentifier NOT NULL CONSTRAINT PK_requirement PRIMARY KEY CONSTRAINT DF_requirement_id DEFAULT NEWSEQUENTIALID(),
        parent_id uniqueidentifier NOT NULL,
        child_profile_id uniqueidentifier NULL,
        guardian_consent_id uniqueidentifier NULL,
        guardian_consent_at datetime2 NULL,
        guardian_consent_version varchar(32) NULL,
        guardian_consent_by uniqueidentifier NULL,
        learner_age_scope varchar(16) NULL,
        org_id uniqueidentifier NULL,
        source_type varchar(16) NOT NULL CONSTRAINT DF_requirement_source_type DEFAULT '家长直发',
        list_type varchar(8) NULL,
        subject_code varchar(64) NULL,
        grade varchar(16) NULL,
        region_code varchar(64) NULL,
        address_detail_enc nvarchar(1024) NULL,
        service_mode varchar(16) NULL,
        time_req_slots nvarchar(max) NULL,
        time_req nvarchar(max) NULL,
        hourly_rate bigint NULL,
        session_hours decimal(3,1) NULL,
        weekly_freq smallint NULL,
        total_sessions int NULL,
        freq_min smallint NULL,
        freq_max smallint NULL,
        detail nvarchar(200) NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_requirement_status DEFAULT '草稿',
        close_reason nvarchar(256) NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_requirement_created_at DEFAULT SYSUTCDATETIME(),
        updated_at datetime2 NOT NULL CONSTRAINT DF_requirement_updated_at DEFAULT SYSUTCDATETIME(),
        version int NOT NULL CONSTRAINT DF_requirement_version DEFAULT 1,
        CONSTRAINT FK_requirement_parent FOREIGN KEY (parent_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_requirement_child FOREIGN KEY (child_profile_id) REFERENCES dbo.child_profile(id),
        CONSTRAINT FK_requirement_consent FOREIGN KEY (guardian_consent_id) REFERENCES dbo.guardian_consent(id),
        CONSTRAINT FK_requirement_consent_by FOREIGN KEY (guardian_consent_by) REFERENCES dbo.[user](id),
        CONSTRAINT FK_requirement_org FOREIGN KEY (org_id) REFERENCES dbo.org_profile(id),
        CONSTRAINT CK_requirement_source_type CHECK (source_type IN ('家长直发','机构代发')),
        CONSTRAINT CK_requirement_age_scope CHECK (learner_age_scope IS NULL OR learner_age_scope IN ('成年人','未成年人','未确认')),
        CONSTRAINT CK_requirement_list_type CHECK (list_type IS NULL OR list_type IN ('频课','次课')),
        CONSTRAINT CK_requirement_service_mode CHECK (service_mode IS NULL OR service_mode IN ('上门','网络')),
        CONSTRAINT CK_requirement_status CHECK (status IN ('草稿','已发布','已锁定','已完成','已过期','已关闭','已封禁')),
        CONSTRAINT CK_requirement_time_req_slots_json CHECK (time_req_slots IS NULL OR ISJSON(time_req_slots) = 1),
        CONSTRAINT CK_requirement_time_req_json CHECK (time_req IS NULL OR ISJSON(time_req) = 1),
        CONSTRAINT CK_requirement_hourly_rate CHECK (hourly_rate IS NULL OR hourly_rate BETWEEN 2000 AND 50000),
        CONSTRAINT CK_requirement_session_hours CHECK (session_hours IS NULL OR session_hours IN (1.0,1.5,2.0,2.5,3.0)),
        CONSTRAINT CK_requirement_freq CHECK ((weekly_freq IS NULL OR weekly_freq BETWEEN 1 AND 7) AND (freq_min IS NULL OR freq_min BETWEEN 1 AND 7) AND (freq_max IS NULL OR freq_max BETWEEN 1 AND 7))
    );
END;
GO

IF OBJECT_ID(N'dbo.requirement_view', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.requirement_view (
        id uniqueidentifier NOT NULL CONSTRAINT PK_requirement_view PRIMARY KEY CONSTRAINT DF_requirement_view_id DEFAULT NEWSEQUENTIALID(),
        requirement_id uniqueidentifier NOT NULL,
        teacher_id uniqueidentifier NOT NULL,
        viewed_at datetime2 NOT NULL CONSTRAINT DF_requirement_view_viewed_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_requirement_view_requirement FOREIGN KEY (requirement_id) REFERENCES dbo.requirement(id),
        CONSTRAINT FK_requirement_view_teacher FOREIGN KEY (teacher_id) REFERENCES dbo.[user](id),
        CONSTRAINT UQ_requirement_view UNIQUE (requirement_id, teacher_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.application', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.application (
        id uniqueidentifier NOT NULL CONSTRAINT PK_application PRIMARY KEY CONSTRAINT DF_application_id DEFAULT NEWSEQUENTIALID(),
        requirement_id uniqueidentifier NOT NULL,
        teacher_id uniqueidentifier NOT NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_application_status DEFAULT '待审',
        quoted_rate bigint NULL,
        message nvarchar(500) NULL,
        reviewed_by uniqueidentifier NULL,
        reviewed_at datetime2 NULL,
        reject_reason nvarchar(256) NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_application_created_at DEFAULT SYSUTCDATETIME(),
        updated_at datetime2 NOT NULL CONSTRAINT DF_application_updated_at DEFAULT SYSUTCDATETIME(),
        version int NOT NULL CONSTRAINT DF_application_version DEFAULT 1,
        CONSTRAINT FK_application_requirement FOREIGN KEY (requirement_id) REFERENCES dbo.requirement(id),
        CONSTRAINT FK_application_teacher FOREIGN KEY (teacher_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_application_reviewer FOREIGN KEY (reviewed_by) REFERENCES dbo.[user](id),
        CONSTRAINT CK_application_status CHECK (status IN ('待审','通过','拒绝','已撤回','已退出','已匹配他人','被指派')),
        CONSTRAINT CK_application_quoted_rate CHECK (quoted_rate IS NULL OR quoted_rate BETWEEN 2000 AND 50000)
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_application_active')
    CREATE UNIQUE INDEX UX_application_active ON dbo.application(requirement_id, teacher_id) WHERE status IN ('待审','通过');
GO

IF OBJECT_ID(N'dbo.match_run', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.match_run (
        id uniqueidentifier NOT NULL CONSTRAINT PK_match_run PRIMARY KEY CONSTRAINT DF_match_run_id DEFAULT NEWSEQUENTIALID(),
        requirement_id uniqueidentifier NOT NULL,
        input_version int NOT NULL,
        param_snapshot nvarchar(max) NOT NULL,
        embedding_model varchar(64) NULL,
        llm_model varchar(64) NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_match_run_status DEFAULT '运行中',
        created_at datetime2 NOT NULL CONSTRAINT DF_match_run_created_at DEFAULT SYSUTCDATETIME(),
        completed_at datetime2 NULL,
        CONSTRAINT FK_match_run_requirement FOREIGN KEY (requirement_id) REFERENCES dbo.requirement(id),
        CONSTRAINT CK_match_run_param_snapshot_json CHECK (ISJSON(param_snapshot) = 1),
        CONSTRAINT CK_match_run_status CHECK (status IN ('运行中','已完成','失败','已取消'))
    );
END;
GO

IF OBJECT_ID(N'dbo.match_candidate', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.match_candidate (
        id uniqueidentifier NOT NULL CONSTRAINT PK_match_candidate PRIMARY KEY CONSTRAINT DF_match_candidate_id DEFAULT NEWSEQUENTIALID(),
        run_id uniqueidentifier NOT NULL,
        teacher_id uniqueidentifier NOT NULL,
        saw_rank smallint NOT NULL,
        final_rank smallint NOT NULL,
        total_score decimal(5,2) NOT NULL,
        subscores nvarchar(max) NOT NULL CONSTRAINT DF_match_candidate_subscores DEFAULT N'{}',
        reason nvarchar(256) NULL,
        warnings nvarchar(max) NULL,
        degraded_flags nvarchar(max) NULL,
        outcome varchar(16) NOT NULL CONSTRAINT DF_match_candidate_outcome DEFAULT '未处理',
        outcome_at datetime2 NULL,
        CONSTRAINT FK_match_candidate_run FOREIGN KEY (run_id) REFERENCES dbo.match_run(id),
        CONSTRAINT FK_match_candidate_teacher FOREIGN KEY (teacher_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_match_candidate_subscores_json CHECK (ISJSON(subscores) = 1),
        CONSTRAINT CK_match_candidate_warnings_json CHECK (warnings IS NULL OR ISJSON(warnings) = 1),
        CONSTRAINT CK_match_candidate_degraded_flags_json CHECK (degraded_flags IS NULL OR ISJSON(degraded_flags) = 1),
        CONSTRAINT CK_match_candidate_outcome CHECK (outcome IN ('未处理','已指派','跳过','指派其他')),
        CONSTRAINT UQ_match_candidate_rank UNIQUE (run_id, teacher_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.assignment', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.assignment (
        id uniqueidentifier NOT NULL CONSTRAINT PK_assignment PRIMARY KEY CONSTRAINT DF_assignment_id DEFAULT NEWSEQUENTIALID(),
        requirement_id uniqueidentifier NOT NULL,
        teacher_id uniqueidentifier NOT NULL,
        application_id uniqueidentifier NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_assignment_status DEFAULT '待家长确认',
        escrow_state varchar(16) NOT NULL CONSTRAINT DF_assignment_escrow_state DEFAULT '未托管',
        info_fee_amount bigint NULL,
        quoted_rate bigint NULL,
        parent_confirmed_at datetime2 NULL,
        teacher_confirmed_at datetime2 NULL,
        close_requested_at datetime2 NULL,
        version int NOT NULL CONSTRAINT DF_assignment_version DEFAULT 1,
        created_at datetime2 NOT NULL CONSTRAINT DF_assignment_created_at DEFAULT SYSUTCDATETIME(),
        updated_at datetime2 NOT NULL CONSTRAINT DF_assignment_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_assignment_requirement FOREIGN KEY (requirement_id) REFERENCES dbo.requirement(id),
        CONSTRAINT FK_assignment_teacher FOREIGN KEY (teacher_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_assignment_application FOREIGN KEY (application_id) REFERENCES dbo.application(id),
        CONSTRAINT CK_assignment_status CHECK (status IN ('待家长确认','待教员确认','待押金','待支付','对接中','已完成','已终止')),
        CONSTRAINT CK_assignment_escrow_state CHECK (escrow_state IN ('未托管','托管中','已落袋','已退款','已罚没'))
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_assignment_active_requirement')
    CREATE UNIQUE INDEX UX_assignment_active_requirement ON dbo.assignment(requirement_id) WHERE status IN ('待家长确认','待教员确认','待押金','待支付','对接中');
GO

IF OBJECT_ID(N'dbo.deposit_account', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.deposit_account (
        id uniqueidentifier NOT NULL CONSTRAINT PK_deposit_account PRIMARY KEY CONSTRAINT DF_deposit_account_id DEFAULT NEWSEQUENTIALID(),
        requirement_id uniqueidentifier NOT NULL,
        parent_id uniqueidentifier NOT NULL,
        quota_base bigint NOT NULL CONSTRAINT DF_deposit_account_quota_base DEFAULT 0,
        frozen_amount bigint NOT NULL CONSTRAINT DF_deposit_account_frozen_amount DEFAULT 0,
        state varchar(16) NOT NULL CONSTRAINT DF_deposit_account_state DEFAULT '待冻结',
        updated_at datetime2 NOT NULL CONSTRAINT DF_deposit_account_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_deposit_account_requirement UNIQUE (requirement_id),
        CONSTRAINT FK_deposit_account_requirement FOREIGN KEY (requirement_id) REFERENCES dbo.requirement(id),
        CONSTRAINT FK_deposit_account_parent FOREIGN KEY (parent_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_deposit_account_amounts CHECK (quota_base >= 0 AND frozen_amount >= 0),
        CONSTRAINT CK_deposit_account_state CHECK (state IN ('待冻结','已冻结','退回中','已退回','赔付中','已赔付'))
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0002_requirement_matching')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0002_requirement_matching', 'sqlserver-requirement-matching-v1');
GO

COMMIT TRANSACTION;
GO
