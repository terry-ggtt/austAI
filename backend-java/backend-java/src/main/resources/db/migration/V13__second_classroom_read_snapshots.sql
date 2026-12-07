CREATE TABLE second_classroom_read_snapshots (
    user_id varchar(64) NOT NULL REFERENCES second_classroom_sessions(user_id) ON DELETE CASCADE,
    operation varchar(24) NOT NULL,
    generation uuid NOT NULL,
    status varchar(8) NOT NULL CHECK (status IN ('SUCCESS','FAILED')),
    error_code varchar(64),
    attempted_at timestamptz NOT NULL,
    last_success_at timestamptz,
    payload jsonb,
    PRIMARY KEY (user_id, operation)
);
