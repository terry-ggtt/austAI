ALTER TABLE manual_courses ADD COLUMN assistant_source varchar(12)
    CHECK (assistant_source IN ('AI_TEXT', 'AI_IMAGE')),
    ADD COLUMN assistant_batch_id uuid,
    ADD COLUMN revoked_at timestamptz;
UPDATE manual_courses m SET assistant_source = sources.source
FROM (SELECT manual_course_id, min(assistant_source) AS source
      FROM course_sessions WHERE assistant_source IS NOT NULL GROUP BY manual_course_id) sources
WHERE m.id = sources.manual_course_id;
UPDATE manual_courses m SET assistant_batch_id = d.id
FROM manual_course_batch_drafts d
WHERE m.user_id = d.user_id AND m.semester_id = d.semester_id
  AND m.assistant_source IS NOT NULL AND (d.receipt->'courseIds') ? m.id::text;
CREATE INDEX idx_manual_ai_user_created ON manual_courses(user_id, created_at DESC)
    WHERE assistant_source IS NOT NULL;
ALTER TABLE manual_course_batch_drafts ADD COLUMN cancelled_at timestamptz;
