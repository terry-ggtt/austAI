CREATE TABLE college (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code VARCHAR(80) NOT NULL UNIQUE,
    name VARCHAR(150) NOT NULL UNIQUE,
    short_name VARCHAR(100),
    aliases TEXT[] NOT NULL DEFAULT '{}',
    official_url TEXT,
    source_url TEXT NOT NULL,
    source_verified_at TIMESTAMPTZ,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (official_url IS NULL OR source_verified_at IS NOT NULL)
);

CREATE TABLE notice_source (
    code VARCHAR(80) PRIMARY KEY,
    name VARCHAR(250) NOT NULL,
    base_url TEXT NOT NULL,
    college_id BIGINT REFERENCES college(id),
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    last_success_at TIMESTAMPTZ,
    last_full_success_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX notice_source_college ON notice_source(college_id);

-- This public bulletin belongs to 创新创业学院, outside the 23 teaching units.
INSERT INTO notice_source(code, name, base_url, enabled)
VALUES ('aust_cxcy', '安徽理工大学创新创业学院', 'https://cxcy.aust.edu.cn/', TRUE);

-- Existing import namespaces retain their records and need explicit activation for freshness.
INSERT INTO notice_source(code, name, base_url)
SELECT DISTINCT ON (source_code) source_code, COALESCE(source_name, source_code),
       substring(canonical_url FROM '^https?://[^/?#]+') || '/'
FROM campus_notice
ORDER BY source_code, id
ON CONFLICT (code) DO NOTHING;

ALTER TABLE campus_notice
    ADD CONSTRAINT campus_notice_source_fk FOREIGN KEY (source_code) REFERENCES notice_source(code),
    ADD CONSTRAINT campus_notice_canonical UNIQUE (source_code, canonical_url),
    ADD COLUMN fetched_at TIMESTAMPTZ;

-- V6 retained only the latest observation time. Backfill where it recorded a successful detail.
UPDATE campus_notice SET fetched_at = last_seen_at
WHERE crawl_status = 'complete' AND content IS NOT NULL;

CREATE INDEX campus_notice_source_publish ON campus_notice
    (source_code, publish_date DESC NULLS LAST, id DESC);
CREATE INDEX campus_notice_publish_nulls_last ON campus_notice
    (publish_date DESC NULLS LAST, id DESC);
