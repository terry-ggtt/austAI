CREATE TABLE users (
    id VARCHAR(64) PRIMARY KEY,
    auth_provider VARCHAR(32) NOT NULL,
    student_id VARCHAR(64),
    display_name VARCHAR(200) NOT NULL,
    account_status VARCHAR(16) NOT NULL CHECK (account_status IN ('ACTIVE', 'DISABLED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_login_at TIMESTAMPTZ,
    CONSTRAINT uq_user_identity UNIQUE (auth_provider, student_id),
    CONSTRAINT chk_verified_identity CHECK (auth_provider = 'legacy' OR student_id IS NOT NULL)
);

-- Preserve every historical owner and row verbatim. Legacy accounts cannot authenticate.
-- No first-login claiming, matching by hash, deletion, or rewrite of personal course data.
INSERT INTO users(id, auth_provider, display_name, account_status)
SELECT DISTINCT owner_id, 'legacy', 'Historical unclaimed data', 'DISABLED'
FROM course_sessions;

ALTER TABLE course_sessions ADD CONSTRAINT fk_course_user
    FOREIGN KEY (owner_id) REFERENCES users(id);

CREATE TABLE auth_sessions (
    id UUID PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL REFERENCES users(id),
    token_hash CHAR(64) NOT NULL UNIQUE,
    device_label VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    CONSTRAINT chk_session_expiry CHECK (expires_at > created_at)
);
CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX idx_auth_sessions_expiry ON auth_sessions(expires_at) WHERE revoked_at IS NULL;
