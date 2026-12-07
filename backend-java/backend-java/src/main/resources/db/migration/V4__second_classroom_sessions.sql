CREATE TABLE second_classroom_sessions (
    user_id VARCHAR(64) PRIMARY KEY REFERENCES users(id),
    school_id VARCHAR(16) NOT NULL CHECK (school_id = '10361'),
    student_code VARCHAR(64) NOT NULL,
    external_user_id VARCHAR(64) NOT NULL,
    encrypted_token TEXT,
    status VARCHAR(16) NOT NULL CHECK (status IN ('ACTIVE', 'INVALID')),
    created_at TIMESTAMPTZ NOT NULL,
    verified_at TIMESTAMPTZ NOT NULL,
    generation UUID NOT NULL,
    name VARCHAR(200) NOT NULL,
    college_name VARCHAR(200),
    major_name VARCHAR(200),
    class_name VARCHAR(200),
    grade INTEGER,
    CHECK (status <> 'ACTIVE' OR encrypted_token IS NOT NULL),
    UNIQUE(school_id, student_code),
    UNIQUE(school_id, external_user_id)
);
