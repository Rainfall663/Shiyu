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

IF OBJECT_ID(N'dbo.teacher_profile', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.teacher_profile (
        user_id uniqueidentifier NOT NULL CONSTRAINT PK_teacher_profile PRIMARY KEY,
        subjects nvarchar(max) NOT NULL CONSTRAINT DF_teacher_profile_subjects DEFAULT N'[]',
        grade_range nvarchar(max) NOT NULL CONSTRAINT DF_teacher_profile_grade_range DEFAULT N'[]',
        service_modes nvarchar(max) NOT NULL CONSTRAINT DF_teacher_profile_service_modes DEFAULT N'[]',
        education nvarchar(128) NOT NULL CONSTRAINT DF_teacher_profile_education DEFAULT N'',
        school_tags nvarchar(max) NOT NULL CONSTRAINT DF_teacher_profile_school_tags DEFAULT N'[]',
        experience nvarchar(max) NOT NULL CONSTRAINT DF_teacher_profile_experience DEFAULT N'',
        availability_slots nvarchar(max) NOT NULL CONSTRAINT DF_teacher_profile_availability_slots DEFAULT N'[]',
        availability nvarchar(max) NOT NULL CONSTRAINT DF_teacher_profile_availability DEFAULT N'[]',
        region_code varchar(64) NOT NULL,
        geo_lat decimal(10,7) NULL,
        geo_lng decimal(10,7) NULL,
        expected_price bigint NULL,
        bio nvarchar(300) NULL,
        verified bit NOT NULL CONSTRAINT DF_teacher_profile_verified DEFAULT 0,
        is_listed bit NOT NULL CONSTRAINT DF_teacher_profile_is_listed DEFAULT 0,
        rating_avg decimal(5,2) NULL,
        video_key nvarchar(512) NULL,
        video_status varchar(24) NOT NULL CONSTRAINT DF_teacher_profile_video_status DEFAULT '无',
        video_asr_skipped bit NOT NULL CONSTRAINT DF_teacher_profile_video_asr_skipped DEFAULT 0,
        contribution_score int NOT NULL CONSTRAINT DF_teacher_profile_contribution_score DEFAULT 0,
        badges nvarchar(max) NOT NULL CONSTRAINT DF_teacher_profile_badges DEFAULT N'[]',
        embedding nvarchar(max) NULL,
        updated_at datetime2 NOT NULL CONSTRAINT DF_teacher_profile_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_teacher_profile_user FOREIGN KEY (user_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_teacher_profile_subjects_json CHECK (ISJSON(subjects) = 1),
        CONSTRAINT CK_teacher_profile_grade_range_json CHECK (ISJSON(grade_range) = 1),
        CONSTRAINT CK_teacher_profile_service_modes_json CHECK (ISJSON(service_modes) = 1),
        CONSTRAINT CK_teacher_profile_school_tags_json CHECK (ISJSON(school_tags) = 1),
        CONSTRAINT CK_teacher_profile_availability_slots_json CHECK (ISJSON(availability_slots) = 1),
        CONSTRAINT CK_teacher_profile_availability_json CHECK (ISJSON(availability) = 1),
        CONSTRAINT CK_teacher_profile_badges_json CHECK (ISJSON(badges) = 1),
        CONSTRAINT CK_teacher_profile_video_status CHECK (video_status IN ('无','待审核','已上架','已驳回'))
    );
END;
GO

IF OBJECT_ID(N'dbo.teacher_certification', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.teacher_certification (
        id uniqueidentifier NOT NULL CONSTRAINT PK_teacher_certification PRIMARY KEY CONSTRAINT DF_teacher_certification_id DEFAULT NEWSEQUENTIALID(),
        user_id uniqueidentifier NOT NULL,
        real_name nvarchar(64) NOT NULL,
        school nvarchar(64) NOT NULL,
        major nvarchar(64) NOT NULL,
        degree nvarchar(64) NOT NULL,
        id_card_key nvarchar(512) NULL,
        student_card_key nvarchar(512) NULL,
        id_card_hash char(64) NOT NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_teacher_certification_status DEFAULT '待审',
        reviewer_id uniqueidentifier NULL,
        reject_reason nvarchar(512) NULL,
        reviewed_at datetime2 NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_teacher_certification_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_teacher_certification_user FOREIGN KEY (user_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_teacher_certification_reviewer FOREIGN KEY (reviewer_id) REFERENCES dbo.[user](id),
        CONSTRAINT UQ_teacher_certification_id_card_hash UNIQUE (id_card_hash),
        CONSTRAINT CK_teacher_certification_status CHECK (status IN ('待审','通过','拒绝','已撤销'))
    );
END;
GO

IF OBJECT_ID(N'dbo.parent_credit', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.parent_credit (
        user_id uniqueidentifier NOT NULL CONSTRAINT PK_parent_credit PRIMARY KEY,
        confirm_timeliness decimal(5,2) NOT NULL CONSTRAINT DF_parent_credit_confirm DEFAULT 85.00,
        feedback_rate decimal(5,2) NOT NULL CONSTRAINT DF_parent_credit_feedback DEFAULT 85.00,
        rating_avg decimal(5,2) NOT NULL CONSTRAINT DF_parent_credit_rating DEFAULT 85.00,
        score decimal(5,1) NOT NULL CONSTRAINT DF_parent_credit_score DEFAULT 85.0,
        sample_count int NOT NULL CONSTRAINT DF_parent_credit_sample_count DEFAULT 0,
        updated_at datetime2 NOT NULL CONSTRAINT DF_parent_credit_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_parent_credit_user FOREIGN KEY (user_id) REFERENCES dbo.[user](id)
    );
END;
GO

IF OBJECT_ID(N'dbo.credit_log', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.credit_log (
        id uniqueidentifier NOT NULL CONSTRAINT PK_credit_log PRIMARY KEY CONSTRAINT DF_credit_log_id DEFAULT NEWSEQUENTIALID(),
        user_id uniqueidentifier NOT NULL,
        delta decimal(5,1) NOT NULL,
        score_before decimal(5,1) NOT NULL,
        score_after decimal(5,1) NOT NULL,
        reason nvarchar(512) NOT NULL,
        ref_type varchar(32) NULL,
        ref_id uniqueidentifier NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_credit_log_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_credit_log_user FOREIGN KEY (user_id) REFERENCES dbo.[user](id)
    );
END;
GO

IF OBJECT_ID(N'dbo.membership_order', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.membership_order (
        id uniqueidentifier NOT NULL CONSTRAINT PK_membership_order PRIMARY KEY CONSTRAINT DF_membership_order_id DEFAULT NEWSEQUENTIALID(),
        teacher_id uniqueidentifier NOT NULL,
        amount bigint NOT NULL CONSTRAINT DF_membership_order_amount DEFAULT 2900,
        channel varchar(16) NOT NULL CONSTRAINT DF_membership_order_channel DEFAULT 'mock',
        operator_id uniqueidentifier NULL,
        start_at datetime2 NOT NULL,
        expire_at datetime2 NOT NULL,
        status varchar(16) NOT NULL CONSTRAINT DF_membership_order_status DEFAULT '生效中',
        created_at datetime2 NOT NULL CONSTRAINT DF_membership_order_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_membership_order_teacher FOREIGN KEY (teacher_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_membership_order_operator FOREIGN KEY (operator_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_membership_order_channel CHECK (channel IN ('mock','wechat','admin_grant')),
        CONSTRAINT CK_membership_order_status CHECK (status IN ('生效中','已过期','已退款')),
        CONSTRAINT CK_membership_order_amount CHECK (amount > 0),
        CONSTRAINT CK_membership_order_expire CHECK (expire_at > start_at)
    );
END;
GO

IF OBJECT_ID(N'dbo.review', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.review (
        id uniqueidentifier NOT NULL CONSTRAINT PK_review PRIMARY KEY CONSTRAINT DF_review_id DEFAULT NEWSEQUENTIALID(),
        session_id uniqueidentifier NOT NULL,
        from_user_id uniqueidentifier NOT NULL,
        to_user_id uniqueidentifier NOT NULL,
        rating smallint NOT NULL,
        axes nvarchar(max) NOT NULL CONSTRAINT DF_review_axes DEFAULT N'{}',
        content nvarchar(200) NULL,
        anonymous bit NOT NULL CONSTRAINT DF_review_anonymous DEFAULT 0,
        visibility varchar(16) NOT NULL CONSTRAINT DF_review_visibility DEFAULT '确认期',
        status varchar(16) NOT NULL CONSTRAINT DF_review_status DEFAULT '确认期',
        confirm_deadline datetime2 NOT NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_review_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_review_session FOREIGN KEY (session_id) REFERENCES dbo.trial_session(id),
        CONSTRAINT FK_review_from_user FOREIGN KEY (from_user_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_review_to_user FOREIGN KEY (to_user_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_review_rating CHECK (rating BETWEEN 1 AND 5),
        CONSTRAINT CK_review_axes_json CHECK (ISJSON(axes) = 1),
        CONSTRAINT CK_review_visibility CHECK (visibility IN ('公开','隐藏','内部')),
        CONSTRAINT CK_review_status CHECK (status IN ('确认期','已公开','已申诉','已隐藏')),
        CONSTRAINT UQ_review_session_from_user UNIQUE (session_id, from_user_id)
    );
END;
GO

IF OBJECT_ID(N'dbo.dispute', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.dispute (
        id uniqueidentifier NOT NULL CONSTRAINT PK_dispute PRIMARY KEY CONSTRAINT DF_dispute_id DEFAULT NEWSEQUENTIALID(),
        session_id uniqueidentifier NOT NULL,
        type varchar(8) NOT NULL,
        initiator_id uniqueidentifier NOT NULL,
        state varchar(16) NOT NULL CONSTRAINT DF_dispute_state DEFAULT '待裁定',
        ruling_summary nvarchar(max) NULL,
        evidence_refs nvarchar(max) NULL,
        rule_basis nvarchar(512) NULL,
        ruled_by uniqueidentifier NULL,
        ruled_at datetime2 NULL,
        sla_deadline datetime2 NOT NULL,
        reconsider_deadline datetime2 NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_dispute_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_dispute_session FOREIGN KEY (session_id) REFERENCES dbo.trial_session(id),
        CONSTRAINT FK_dispute_initiator FOREIGN KEY (initiator_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_dispute_ruled_by FOREIGN KEY (ruled_by) REFERENCES dbo.[user](id),
        CONSTRAINT CK_dispute_type CHECK (type IN ('R1','R2','R3','R4','R5')),
        CONSTRAINT CK_dispute_state CHECK (state IN ('待裁定','已裁定','已改判','自动驳回')),
        CONSTRAINT CK_dispute_evidence_refs_json CHECK (evidence_refs IS NULL OR ISJSON(evidence_refs) = 1)
    );
END;
GO

IF OBJECT_ID(N'dbo.appeal_evidence', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.appeal_evidence (
        id uniqueidentifier NOT NULL CONSTRAINT PK_appeal_evidence PRIMARY KEY CONSTRAINT DF_appeal_evidence_id DEFAULT NEWSEQUENTIALID(),
        dispute_id uniqueidentifier NOT NULL,
        uploader_id uniqueidentifier NOT NULL,
        evidence_type varchar(16) NOT NULL,
        file_key nvarchar(512) NOT NULL,
        description nvarchar(512) NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_appeal_evidence_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_appeal_evidence_dispute FOREIGN KEY (dispute_id) REFERENCES dbo.dispute(id),
        CONSTRAINT FK_appeal_evidence_uploader FOREIGN KEY (uploader_id) REFERENCES dbo.[user](id),
        CONSTRAINT CK_appeal_evidence_type CHECK (evidence_type IN ('时间截图','支付凭证','沟通记录','其他'))
    );
END;
GO

IF OBJECT_ID(N'dbo.user_penalty', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.user_penalty (
        id uniqueidentifier NOT NULL CONSTRAINT PK_user_penalty PRIMARY KEY CONSTRAINT DF_user_penalty_id DEFAULT NEWSEQUENTIALID(),
        user_id uniqueidentifier NOT NULL,
        type varchar(16) NOT NULL,
        signal_ref varchar(8) NOT NULL,
        trial_session_id uniqueidentifier NULL,
        source_event_id varchar(160) NULL,
        strikes smallint NOT NULL CONSTRAINT DF_user_penalty_strikes DEFAULT 0,
        excluded bit NOT NULL CONSTRAINT DF_user_penalty_excluded DEFAULT 0,
        status varchar(16) NOT NULL CONSTRAINT DF_user_penalty_status DEFAULT '待复核',
        review_state varchar(16) NOT NULL CONSTRAINT DF_user_penalty_review_state DEFAULT '待复核',
        reviewed_by uniqueidentifier NULL,
        reviewed_at datetime2 NULL,
        detail nvarchar(max) NULL,
        appeal_state varchar(16) NOT NULL CONSTRAINT DF_user_penalty_appeal_state DEFAULT '未申诉',
        lift_at datetime2 NULL,
        created_at datetime2 NOT NULL CONSTRAINT DF_user_penalty_created_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_user_penalty_user FOREIGN KEY (user_id) REFERENCES dbo.[user](id),
        CONSTRAINT FK_user_penalty_session FOREIGN KEY (trial_session_id) REFERENCES dbo.trial_session(id),
        CONSTRAINT FK_user_penalty_reviewer FOREIGN KEY (reviewed_by) REFERENCES dbo.[user](id),
        CONSTRAINT CK_user_penalty_detail_json CHECK (detail IS NULL OR ISJSON(detail) = 1),
        CONSTRAINT CK_user_penalty_rs5_context CHECK (signal_ref <> 'RS5' OR (trial_session_id IS NOT NULL AND source_event_id IS NOT NULL))
    );
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_user_penalty_signal_event')
    CREATE UNIQUE INDEX UX_user_penalty_signal_event ON dbo.user_penalty(user_id, signal_ref, source_event_id) WHERE source_event_id IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0004_identity_credit_governance')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0004_identity_credit_governance', 'sqlserver-identity-credit-governance-v1');
GO

COMMIT TRANSACTION;
GO
