ALTER TABLE course_sessions ADD COLUMN assistant_source varchar(12),
    ADD CONSTRAINT chk_assistant_source CHECK (
        assistant_source IS NULL OR
        (manual_course_id IS NOT NULL AND assistant_source IN ('AI_TEXT', 'AI_IMAGE'))
    );

CREATE TABLE manual_course_batch_drafts (
    id uuid PRIMARY KEY,
    user_id varchar(64) NOT NULL REFERENCES users(id),
    semester_id varchar(32) NOT NULL,
    preview jsonb NOT NULL,
    expires_at timestamptz NOT NULL,
    receipt jsonb
);
CREATE INDEX idx_manual_course_batch_expiry ON manual_course_batch_drafts(expires_at);
