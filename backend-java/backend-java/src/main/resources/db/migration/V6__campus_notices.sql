CREATE TABLE campus_notice (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 source_code VARCHAR(80) NOT NULL, identity_key TEXT NOT NULL,
 external_notice_id VARCHAR(250), title VARCHAR(1000) NOT NULL,
 category VARCHAR(100), source_name VARCHAR(250), publish_date DATE,
 detail_url TEXT NOT NULL, canonical_url TEXT NOT NULL, content TEXT,
 content_hash CHAR(64) NOT NULL, crawl_status VARCHAR(40) NOT NULL,
 first_seen_at TIMESTAMPTZ NOT NULL, last_seen_at TIMESTAMPTZ NOT NULL,
 content_updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT campus_notice_identity UNIQUE(source_code,identity_key)
);
CREATE TABLE campus_notice_attachment (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 notice_id BIGINT NOT NULL REFERENCES campus_notice(id),
 filename VARCHAR(1000) NOT NULL, file_url TEXT NOT NULL,
 position INTEGER NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(notice_id,file_url)
);
CREATE TABLE campus_notice_version (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 notice_id BIGINT NOT NULL REFERENCES campus_notice(id),
 snapshot JSONB NOT NULL, content_hash CHAR(64) NOT NULL,
 replaced_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX campus_notice_publish ON campus_notice(publish_date DESC,id DESC);
CREATE INDEX campus_notice_category_publish ON campus_notice(category,publish_date DESC,id DESC);
CREATE INDEX campus_notice_created ON campus_notice(created_at);
CREATE INDEX campus_notice_updated ON campus_notice(updated_at);
CREATE INDEX campus_notice_version_owner ON campus_notice_version(notice_id);
