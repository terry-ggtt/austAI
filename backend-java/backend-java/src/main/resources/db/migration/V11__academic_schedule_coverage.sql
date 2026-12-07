ALTER TABLE course_sessions ADD COLUMN academic_generation UUID;

CREATE TABLE academic_schedule_day (
    owner_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    semester_id VARCHAR(32) NOT NULL,
    class_date DATE NOT NULL,
    synced_at TIMESTAMPTZ NOT NULL,
    generation UUID NOT NULL,
    PRIMARY KEY (owner_id, semester_id, class_date)
);
CREATE INDEX idx_academic_schedule_day_owner_date ON academic_schedule_day(owner_id, class_date);
