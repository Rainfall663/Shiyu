import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SqlServerTeacherProfileRepository } from '../dist/index.js';

class FakePool {
  rows = new Map();
  queries = [];

  request() {
    const inputs = new Map();
    const request = {
      input: (name, type, value) => {
        inputs.set(name, { type, value });
        return request;
      },
      query: async (text) => {
        this.queries.push({ text, inputs: new Map(inputs) });
        if (text.startsWith('SELECT TOP 1')) {
          const row = this.rows.get(inputs.get('userId')?.value);
          return { recordset: row ? [row] : [] };
        }
        if (!text.startsWith('MERGE dbo.teacher_profile')) throw new Error(`Unexpected query: ${text}`);
        const value = (name) => inputs.get(name)?.value;
        const userId = value('userId');
        this.rows.set(userId, {
          user_id: userId,
          subjects: value('subjects'),
          grade_range: value('gradeRange'),
          service_modes: value('serviceModes'),
          education: value('education'),
          school_tags: value('schoolTags'),
          experience: value('experience'),
          availability: value('availability'),
          region_code: value('regionCode'),
          expected_price: value('expectedPrice'),
          bio: value('bio'),
          video_key: value('videoKey'),
          video_status: value('videoStatus'),
          video_asr_skipped: Boolean(value('videoAsrSkipped')),
          updated_at: new Date()
        });
        return { recordset: [], rowsAffected: [1] };
      }
    };
    return request;
  }
}

const pool = new FakePool();
const repository = new SqlServerTeacherProfileRepository(pool);
const userId = '00000000-0000-4000-8000-000000000061';

assert.equal(await repository.get(userId), null);
const created = await repository.save(userId, {
  subjects: ['subject_math'],
  gradeRange: ['高中'],
  serviceModes: ['上门'],
  education: '临江大学 数学 硕士',
  schoolTags: ['师范类'],
  experience: '3年经验',
  availability: [],
  regionCode: 'region_tianjin_nankai',
  expectedPrice: 15000,
  bio: '数学教员'
});
assert.equal(created.videoKey, null);
assert.equal(created.videoStatus, '无');
assert.equal(created.videoAsrSkipped, false);

const uploaded = await repository.save(userId, {
  videoKey: 'private/teacher/video-001',
  videoStatus: '人工复核',
  videoAsrSkipped: true
});
assert.equal(uploaded.videoKey, 'private/teacher/video-001');
assert.equal(uploaded.videoStatus, '人工复核');
assert.equal(uploaded.videoAsrSkipped, true);
assert.equal(uploaded.bio, '数学教员');

const merge = pool.queries.filter((query) => query.text.startsWith('MERGE dbo.teacher_profile')).at(-1);
for (const assignment of ['video_key=@videoKey', 'video_status=@videoStatus', 'video_asr_skipped=@videoAsrSkipped']) {
  assert.ok(merge.text.includes(assignment), `MERGE must update ${assignment}`);
}
for (const column of ['video_key, video_status, video_asr_skipped']) {
  assert.ok(merge.text.includes(column), `MERGE must insert ${column}`);
}
assert.equal(merge.inputs.get('videoKey').value, 'private/teacher/video-001');
assert.equal(merge.inputs.get('videoStatus').value, '人工复核');
assert.equal(merge.inputs.get('videoAsrSkipped').value, 1);
assert.ok(pool.queries.at(-1).text.startsWith('SELECT TOP 1'), 'save must reload persisted video fields');
assert.ok(pool.queries.at(-1).text.includes('video_asr_skipped'));

const profileOnly = await repository.save(userId, { bio: '更新后的自我介绍' });
assert.equal(profileOnly.bio, '更新后的自我介绍');
assert.equal(profileOnly.videoKey, 'private/teacher/video-001');
assert.equal(profileOnly.videoStatus, '人工复核');
assert.equal(profileOnly.videoAsrSkipped, true);

const migration = await readFile(new URL('../migrations/0010_teacher_video_manual_review.sql', import.meta.url), 'utf8');
assert.ok(migration.includes("N'CK_teacher_profile_video_status'"));
assert.ok(migration.includes("CHECK (video_status IN ('无','待审核','人工复核','已上架','已驳回'))"));
assert.ok(migration.includes("'0010_teacher_video_manual_review'"));

console.log('SQL Server teacher video repository and migration contract tests passed');
