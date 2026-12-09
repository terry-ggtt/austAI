CREATE TABLE cpdaily_authorizations (
    user_id VARCHAR(64) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    generation UUID NOT NULL,
    encrypted_cookies TEXT NOT NULL,
    verified_at TIMESTAMPTZ NOT NULL
);
