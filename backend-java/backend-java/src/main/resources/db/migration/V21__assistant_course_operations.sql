CREATE SEQUENCE assistant_course_apply_order;
CREATE TABLE assistant_course_operations (
    id uuid PRIMARY KEY,
    user_id varchar(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind varchar(10) NOT NULL CHECK (kind IN ('REMOVE', 'RESTORE', 'UPDATE')),
    snapshot jsonb NOT NULL,
    expires_at timestamptz NOT NULL,
    applied_at timestamptz,
    applied_order bigint,
    restores_id uuid REFERENCES assistant_course_operations(id)
);
CREATE INDEX idx_assistant_course_operations_owner ON assistant_course_operations (user_id, applied_order DESC) WHERE applied_order IS NOT NULL;
ALTER TABLE manual_courses ADD COLUMN revision bigint NOT NULL DEFAULT 0;
