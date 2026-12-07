CREATE TABLE current_schedule_sync (
    user_id varchar(64) PRIMARY KEY REFERENCES users(id),
    semester_id varchar(32),
    term_started_on date,
    job_id uuid NOT NULL,
    status varchar(10) NOT NULL CHECK (status IN ('WAITING','RUNNING','SUCCESS','FAILED')),
    error_code varchar(80),
    changed_at timestamptz NOT NULL DEFAULT now(),
    success_semester_id varchar(32),
    success_term_started_on date,
    last_success_at timestamptz
);

CREATE TABLE manual_courses (
    id uuid PRIMARY KEY,
    user_id varchar(64) NOT NULL REFERENCES users(id),
    semester_id varchar(32) NOT NULL,
    definition jsonb NOT NULL,
    created_by varchar(64) NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (created_by = user_id),
    UNIQUE (id, user_id, semester_id)
);

ALTER TABLE course_sessions ADD COLUMN manual_course_id uuid,
    ADD CONSTRAINT fk_manual_occurrence FOREIGN KEY (manual_course_id, owner_id, semester_id)
        REFERENCES manual_courses(id, user_id, semester_id) ON DELETE CASCADE,
    ADD CONSTRAINT chk_manual_no_academic_generation CHECK (manual_course_id IS NULL OR academic_generation IS NULL);
CREATE INDEX idx_manual_occurrence ON course_sessions(manual_course_id) WHERE manual_course_id IS NOT NULL;

CREATE TABLE manual_course_drafts (
    id uuid PRIMARY KEY,
    user_id varchar(64) NOT NULL REFERENCES users(id),
    semester_id varchar(32) NOT NULL,
    definition jsonb NOT NULL,
    conflicts jsonb NOT NULL,
    expires_at timestamptz NOT NULL,
    confirmed_at timestamptz
);
CREATE INDEX idx_manual_course_drafts_expiry ON manual_course_drafts(expires_at);
