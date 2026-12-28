SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

-- I-19: ASR 不可用时 video_status 保存为「人工复核」，同时 video_asr_skipped=1。
IF EXISTS (
    SELECT 1
    FROM sys.check_constraints
    WHERE name = N'CK_teacher_profile_video_status'
      AND parent_object_id = OBJECT_ID(N'dbo.teacher_profile')
)
    ALTER TABLE dbo.teacher_profile DROP CONSTRAINT CK_teacher_profile_video_status;

ALTER TABLE dbo.teacher_profile ADD CONSTRAINT CK_teacher_profile_video_status
    CHECK (video_status IN ('无','待审核','人工复核','已上架','已驳回'));

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0010_teacher_video_manual_review')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0010_teacher_video_manual_review', 'sqlserver-teacher-video-manual-review-v1');

COMMIT TRANSACTION;
GO
