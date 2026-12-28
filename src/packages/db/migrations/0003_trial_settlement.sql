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

IF OBJECT_ID(N'dbo.trial_session', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.trial_session (
        id uniqueidentifier NOT NULL CONSTRAINT PK_trial_session PRIMARY KEY CONSTRAINT DF_trial_session_id DEFAULT NEWSEQUENTIALID(),
        assignment_id uniqueidentifier NOT NULL,
        state varchar(32) NOT NULL CONSTRAINT DF_trial_session_state DEFAULT '待教员确认时段',
        scheduled_at datetime2 NULL,
        reschedule_count smallint NOT NULL CONSTRAINT DF_trial_session_reschedule_count DEFAULT 0,
        hourly_rate_anchor bigint NOT NULL,
        started_at_parent datetime2 NULL,
        started_at_tutor datetime2 NULL,
        hour1_started_at datetime2 NULL,
        boundary_at datetime2 NULL,
        boundary_agree_parent datetime2 NULL,
        boundary_agree_tutor datetime2 NULL,
        hour2_started_at datetime2 NULL,
        ended_at datetime2 NULL,
        ended_by varchar(16) NULL,
        tutor_interrupted bit NOT NULL CONSTRAINT DF_trial_session_tutor_interrupted DEFAULT 0,
        arrears_claim_deadline datetime2 NULL,
        arrears_review_deadline datetime2 NULL,
        pay_state varchar(16) NOT NULL CONSTRAINT DF_trial_session_pay_state DEFAULT '未付',
        paid_at datetime2 NULL,
        declared_parent varchar(16) NULL,
        declared_tutor varchar(16) NULL,
        declared_at_parent datetime2 NULL,
        declared_at_tutor datetime2 NULL,
        counter_state varchar(16) NULL,
        counter_deadline datetime2 NULL,
        trigger_event varchar(24) NULL,
        fund_finalized bit NOT NULL CONSTRAINT DF_trial_session_fund_finalized DEFAULT 0,
        finalized_at datetime2 NULL,
        version int NOT NULL CONSTRAINT DF_trial_session_version DEFAULT 1,
        created_at datetime2 NOT NULL CONSTRAINT DF_trial_session_created_at DEFAULT SYSUTCDATETIME(),
        updated_at datetime2 NOT NULL CONSTRAINT DF_trial_session_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_trial_session_assignment UNIQUE (assignment_id),
        CONSTRAINT FK_trial_session_assignment FOREIGN KEY (assignment_id) REFERENCES dbo.assignment(id),
        CONSTRAINT CK_trial_session_pay_state CHECK (pay_state IN ('未付','已付','免付','已赔付')),
        CONSTRAINT CK_trial_session_counter_state CHECK (counter_state IS NULL OR counter_state IN ('未响应','已确认','已异议')),
        CONSTRAINT CK_trial_session_reschedule_count CHECK (reschedule_count >= 0)
    );
END;
GO

IF OBJECT_ID(N'dbo.session_event', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.session_event (
        id uniqueidentifier NOT NULL CONSTRAINT PK_session_event PRIMARY KEY CONSTRAINT DF_session_event_id DEFAULT NEWSEQUENTIALID(),
        session_id uniqueidentifier NOT NULL,
        event_type varchar(32) NOT NULL,
        actor_id uniqueidentifier NULL,
        actor_role varchar(16) NOT NULL,
        from_state varchar(32) NULL,
        to_state varchar(32) NULL,
        payload nvarchar(max) NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_session_event_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_session_event_session FOREIGN KEY (session_id) REFERENCES dbo.trial_session(id),
        CONSTRAINT FK_session_event_actor FOREIGN KEY (actor_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_session_event_payload_json CHECK (payload IS NULL OR ISJSON(payload) = 1)
    );
END;
GO

IF OBJECT_ID(N'dbo.lesson_payment', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.lesson_payment (
        id uniqueidentifier NOT NULL CONSTRAINT PK_lesson_payment PRIMARY KEY CONSTRAINT DF_lesson_payment_id DEFAULT NEWSEQUENTIALID(),
        session_id uniqueidentifier NOT NULL,
        parent_id uniqueidentifier NOT NULL,
        teacher_id uniqueidentifier NOT NULL,
        hourly_rate bigint NOT NULL,
        amount bigint NOT NULL,
        channel varchar(32) NULL,
        channel_txn_id varchar(128) NULL,
        inflight_operation_key varchar(160) NULL,
        state varchar(16) NOT NULL CONSTRAINT DF_lesson_payment_state DEFAULT '待支付',
        paid_at datetime2 NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_lesson_payment_created_at DEFAULT SYSUTCDATETIME(),
        updated_at datetime2 NOT NULL CONSTRAINT DF_lesson_payment_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_lesson_payment_session UNIQUE (session_id),
        CONSTRAINT UQ_lesson_payment_channel_txn UNIQUE (channel_txn_id),
        CONSTRAINT FK_lesson_payment_session FOREIGN KEY (session_id) REFERENCES dbo.trial_session(id),
        CONSTRAINT FK_lesson_payment_parent FOREIGN KEY (parent_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_lesson_payment_teacher FOREIGN KEY (teacher_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_lesson_payment_amount CHECK (hourly_rate > 0 AND amount > 0),
        CONSTRAINT CK_lesson_payment_state CHECK (state IN ('待支付','已支付','免付','已赔付'))
    );
END;
GO

IF OBJECT_ID(N'dbo.settlement_log', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.settlement_log (
        id uniqueidentifier NOT NULL CONSTRAINT PK_settlement_log PRIMARY KEY CONSTRAINT DF_settlement_log_id DEFAULT NEWSEQUENTIALID(),
        ref_type varchar(32) NOT NULL,
        assignment_id uniqueidentifier NULL,
        session_id uniqueidentifier NULL,
        deposit_account_id uniqueidentifier NULL,
        membership_order_id uniqueidentifier NULL,
        track varchar(16) NOT NULL,
        action varchar(16) NOT NULL,
        amount bigint NOT NULL,
        trigger_event varchar(32) NOT NULL,
        idempotency_key varchar(160) NOT NULL,
        channel_ref varchar(128) NULL,
        source_transactions nvarchar(max) NULL,
        related_session_id uniqueidentifier NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_settlement_log_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_settlement_log_idempotency UNIQUE (idempotency_key),
        CONSTRAINT FK_settlement_log_assignment FOREIGN KEY (assignment_id) REFERENCES dbo.assignment(id),
        CONSTRAINT FK_settlement_log_session FOREIGN KEY (session_id) REFERENCES dbo.trial_session(id),
        CONSTRAINT FK_settlement_log_deposit FOREIGN KEY (deposit_account_id) REFERENCES dbo.deposit_account(id),
        CONSTRAINT FK_settlement_log_related_session FOREIGN KEY (related_session_id) REFERENCES dbo.trial_session(id),
        CONSTRAINT CK_settlement_log_amount CHECK (amount > 0),
        CONSTRAINT CK_settlement_log_source_json CHECK (source_transactions IS NULL OR ISJSON(source_transactions) = 1),
        CONSTRAINT CK_settlement_log_ref_count CHECK ((CASE WHEN assignment_id IS NULL THEN 0 ELSE 1 END) + (CASE WHEN session_id IS NULL THEN 0 ELSE 1 END) + (CASE WHEN deposit_account_id IS NULL THEN 0 ELSE 1 END) + (CASE WHEN membership_order_id IS NULL THEN 0 ELSE 1 END) = 1)
    );
END;
GO

IF OBJECT_ID(N'dbo.escrow_notify', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.escrow_notify (
        id uniqueidentifier NOT NULL CONSTRAINT PK_escrow_notify PRIMARY KEY CONSTRAINT DF_escrow_notify_id DEFAULT NEWSEQUENTIALID(),
        txn_id varchar(128) NOT NULL,
        event_type varchar(32) NOT NULL,
        payload nvarchar(max) NOT NULL,
        matched_ref_type varchar(32) NULL,
        matched_ref_id varchar(128) NULL,
        reconciled bit NOT NULL CONSTRAINT DF_escrow_notify_reconciled DEFAULT 0,
        processed_at datetime2 NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_escrow_notify_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_escrow_notify_txn_id UNIQUE (txn_id),
        CONSTRAINT CK_escrow_notify_payload_json CHECK (ISJSON(payload) = 1)
    );
END;
GO

IF OBJECT_ID(N'dbo.fund_operation', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.fund_operation (
        id uniqueidentifier NOT NULL CONSTRAINT PK_fund_operation PRIMARY KEY CONSTRAINT DF_fund_operation_id DEFAULT NEWSEQUENTIALID(),
        operation_key varchar(160) NOT NULL,
        business_action_key varchar(160) NOT NULL,
        track varchar(24) NOT NULL,
        action varchar(24) NOT NULL,
        ref_type varchar(32) NOT NULL,
        assignment_id uniqueidentifier NULL,
        session_id uniqueidentifier NULL,
        deposit_account_id uniqueidentifier NULL,
        membership_order_id uniqueidentifier NULL,
        related_session_id uniqueidentifier NULL,
        amount bigint NOT NULL,
        source_transactions nvarchar(max) NULL,
        channel_profile_id uniqueidentifier NULL,
        channel_ref varchar(128) NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_fund_operation_status DEFAULT '待提交',
        created_at datetime2 NOT NULL CONSTRAINT DF_fund_operation_created_at DEFAULT SYSUTCDATETIME(),
        updated_at datetime2 NOT NULL CONSTRAINT DF_fund_operation_updated_at DEFAULT SYSUTCDATETIME(),
        resolved_at datetime2 NULL,
        last_result_ref varchar(160) NULL,
        CONSTRAINT UQ_fund_operation_operation_key UNIQUE (operation_key),
        CONSTRAINT UQ_fund_operation_business_action_key UNIQUE (business_action_key),
        CONSTRAINT FK_fund_operation_assignment FOREIGN KEY (assignment_id) REFERENCES dbo.assignment(id),
        CONSTRAINT FK_fund_operation_session FOREIGN KEY (session_id) REFERENCES dbo.trial_session(id),
        CONSTRAINT FK_fund_operation_deposit FOREIGN KEY (deposit_account_id) REFERENCES dbo.deposit_account(id),
        CONSTRAINT FK_fund_operation_channel_profile FOREIGN KEY (channel_profile_id) REFERENCES dbo.channel_profile(id),
        CONSTRAINT FK_fund_operation_related_session FOREIGN KEY (related_session_id) REFERENCES dbo.trial_session(id),
        CONSTRAINT CK_fund_operation_amount CHECK (amount > 0),
        CONSTRAINT CK_fund_operation_source_json CHECK (source_transactions IS NULL OR ISJSON(source_transactions) = 1),
        CONSTRAINT CK_fund_operation_status CHECK (status IN ('待提交','提交中','已受理','结果未知','成功','失败'))
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0003_trial_settlement')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0003_trial_settlement', 'sqlserver-trial-settlement-v1');
GO

COMMIT TRANSACTION;
GO
