CREATE TABLE user_memory (
 memory_id uuid PRIMARY KEY,
 user_id varchar(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 memory_type varchar(40) NOT NULL,
 memory_key varchar(80) NOT NULL,
 memory_value jsonb NOT NULL CHECK(jsonb_typeof(memory_value) = 'array'),
 source varchar(40) NOT NULL CHECK(source = 'explicit_user_instruction'),
 confidence numeric(4,3) NOT NULL CHECK(confidence BETWEEN 0 AND 1),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz,
 UNIQUE(user_id,memory_type,memory_key)
);
CREATE INDEX user_memory_owner_expiry ON user_memory(user_id,expires_at);
