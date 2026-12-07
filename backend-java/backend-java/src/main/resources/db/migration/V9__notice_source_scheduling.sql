ALTER TABLE notice_source
    ADD COLUMN list_url TEXT,
    ADD COLUMN selectors JSONB,
    ADD COLUMN crawl_interval_seconds INTEGER NOT NULL DEFAULT 3600 CHECK (crawl_interval_seconds >= 300),
    ADD COLUMN full_interval_seconds INTEGER NOT NULL DEFAULT 604800 CHECK (full_interval_seconds >= 3600),
    ADD COLUMN max_pages INTEGER NOT NULL DEFAULT 2 CHECK (max_pages BETWEEN 1 AND 1000),
    ADD COLUMN full_max_pages INTEGER NOT NULL DEFAULT 30 CHECK (full_max_pages BETWEEN max_pages AND 1000),
    ADD COLUMN request_interval_seconds INTEGER NOT NULL DEFAULT 1 CHECK (request_interval_seconds >= 1),
    ADD COLUMN last_attempt_at TIMESTAMPTZ,
    ADD COLUMN last_run_status VARCHAR(12) CHECK (last_run_status IN ('SUCCESS','FAILED','PARTIAL')),
    ADD COLUMN last_error VARCHAR(40) CHECK (last_error IN (
        'ROBOTS_DENIED','NETWORK','LIST_UNAVAILABLE','DETAIL_UNAVAILABLE',
        'PAGINATION_INCOMPLETE','IMPORT_FAILED','WORKER_ERROR')),
    ADD COLUMN recent_inserted_count INTEGER CHECK (recent_inserted_count >= 0),
    ADD COLUMN recent_updated_count INTEGER CHECK (recent_updated_count >= 0),
    ADD CONSTRAINT notice_source_scan_config CHECK (
        (list_url IS NULL AND selectors IS NULL) OR
        (list_url IS NOT NULL AND selectors IS NOT NULL AND jsonb_typeof(selectors) = 'object'));

-- Preserve V1 observations and its independently managed source.
UPDATE notice_source
SET list_url='https://cxcy.aust.edu.cn/jstz.htm',
    selectors='{"row":".xinwen_list li[id^=line_]","link":"a[href]","date":".line2",
      "next":".p_next a","body":"#wenzhang .v_news_content",
      "attachments":"a[href*=\"/system/_content/download.jsp\"]","category":"竞赛通知"}'::jsonb,
    last_attempt_at=last_success_at,
    last_run_status=CASE WHEN last_success_at IS NOT NULL THEN 'SUCCESS' END
WHERE code='aust_cxcy';
