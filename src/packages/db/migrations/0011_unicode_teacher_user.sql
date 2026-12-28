SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;

-- 0001/0004 在 SQL_Latin1 排序规则下用 varchar + 非 N 字面量建表，中文状态值会变成 '?'。
-- 与 0007/0008 保持一致：将 S02-05 依赖的账号/认证/简历字段改为 nvarchar 并使用 N 字面量约束。
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.[user]') AND name = N'role' AND system_type_id = 167)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_user_role') ALTER TABLE dbo.[user] DROP CONSTRAINT CK_user_role;
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_user_status') ALTER TABLE dbo.[user] DROP CONSTRAINT CK_user_status;
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_user_admin_level') ALTER TABLE dbo.[user] DROP CONSTRAINT CK_user_admin_level;
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_user_admin_level_role') ALTER TABLE dbo.[user] DROP CONSTRAINT CK_user_admin_level_role;
    IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = N'DF_user_status') ALTER TABLE dbo.[user] DROP CONSTRAINT DF_user_status;
    ALTER TABLE dbo.[user] ALTER COLUMN role nvarchar(16) NOT NULL;
    ALTER TABLE dbo.[user] ALTER COLUMN status nvarchar(16) NOT NULL;
    ALTER TABLE dbo.[user] ALTER COLUMN admin_level nvarchar(16) NULL;
    UPDATE dbo.[user] SET status = N'正常' WHERE status IS NULL OR status NOT IN (N'正常', N'注销中', N'封禁');
    UPDATE dbo.[user] SET role = N'家长' WHERE role IS NULL OR role NOT IN (N'家长', N'教员', N'管理员');
    UPDATE dbo.[user] SET admin_level = NULL WHERE admin_level IS NOT NULL AND (admin_level NOT IN (N'主管理员', N'副管理员') OR role <> N'管理员');
    ALTER TABLE dbo.[user] ADD CONSTRAINT DF_user_status DEFAULT N'正常' FOR status;
    ALTER TABLE dbo.[user] ADD CONSTRAINT CK_user_role CHECK (role IN (N'家长', N'教员', N'管理员'));
    ALTER TABLE dbo.[user] ADD CONSTRAINT CK_user_status CHECK (status IN (N'正常', N'注销中', N'封禁'));
    ALTER TABLE dbo.[user] ADD CONSTRAINT CK_user_admin_level CHECK (admin_level IS NULL OR admin_level IN (N'主管理员', N'副管理员'));
    ALTER TABLE dbo.[user] ADD CONSTRAINT CK_user_admin_level_role CHECK (admin_level IS NULL OR role = N'管理员');
END

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.teacher_certification') AND name = N'status' AND system_type_id = 167)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = N'DF_teacher_certification_status') ALTER TABLE dbo.teacher_certification DROP CONSTRAINT DF_teacher_certification_status;
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_teacher_certification_status') ALTER TABLE dbo.teacher_certification DROP CONSTRAINT CK_teacher_certification_status;
    ALTER TABLE dbo.teacher_certification ALTER COLUMN status nvarchar(16) NOT NULL;
    UPDATE dbo.teacher_certification SET status = N'待审' WHERE status IS NULL OR status NOT IN (N'待审', N'通过', N'拒绝', N'已撤销');
    ALTER TABLE dbo.teacher_certification ADD CONSTRAINT DF_teacher_certification_status DEFAULT N'待审' FOR status;
    ALTER TABLE dbo.teacher_certification ADD CONSTRAINT CK_teacher_certification_status CHECK (status IN (N'待审', N'通过', N'拒绝', N'已撤销'));
END

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.teacher_profile') AND name = N'video_status' AND system_type_id = 167)
BEGIN
    IF EXISTS (SELECT 1 FROM sys.default_constraints WHERE name = N'DF_teacher_profile_video_status') ALTER TABLE dbo.teacher_profile DROP CONSTRAINT DF_teacher_profile_video_status;
    IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_teacher_profile_video_status') ALTER TABLE dbo.teacher_profile DROP CONSTRAINT CK_teacher_profile_video_status;
    ALTER TABLE dbo.teacher_profile ALTER COLUMN video_status nvarchar(24) NOT NULL;
    UPDATE dbo.teacher_profile SET video_status = N'无' WHERE video_status IS NULL OR video_status NOT IN (N'无', N'待审核', N'人工复核', N'已上架', N'已驳回');
    ALTER TABLE dbo.teacher_profile ADD CONSTRAINT DF_teacher_profile_video_status DEFAULT N'无' FOR video_status;
    ALTER TABLE dbo.teacher_profile ADD CONSTRAINT CK_teacher_profile_video_status CHECK (video_status IN (N'无', N'待审核', N'人工复核', N'已上架', N'已驳回'));
END

IF NOT EXISTS (SELECT 1 FROM dbo.schema_migrations WHERE migration_id = '0011_unicode_teacher_user')
    INSERT INTO dbo.schema_migrations (migration_id, checksum) VALUES ('0011_unicode_teacher_user', 'sqlserver-unicode-teacher-user-v1');

COMMIT TRANSACTION;
GO
