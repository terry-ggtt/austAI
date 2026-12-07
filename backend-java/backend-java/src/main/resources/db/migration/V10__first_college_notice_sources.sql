-- Public notification columns linked by the official college homepages.
INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_' || site.code, c.name, c.official_url, c.id, TRUE, site.list_url, site.rules::jsonb
FROM (VALUES
    ('jsj', 'https://jsj.aust.edu.cn/index/tzgg.htm',
     '{"row":".news-list a.news-list-item[href]","link":":self","title":"h3","date":".news-date","date_pattern":"(?P<day>\\d{1,2})\\s+(?P<year>\\d{4})-(?P<month>\\d{1,2})","body":".article-body .v_news_content","next":".p_next a","attachments":"a[href*=\"/system/_content/download.jsp\"]","body_media":true,"table_cells":true,"same_host_only":true,"encoding":"utf-8","category":"通知公告"}'),
    ('ai', 'https://ai.aust.edu.cn/tzgg.htm',
     '{"row":".wrap li.js[id^=line_]","link":"a[href]","title":"h6","date":"a > div > p","date_pattern":"(?P<month>\\d{1,2})-(?P<day>\\d{1,2})\\s+(?P<year>\\d{4})","body":".articleX .v_news_content","next":".p_next a","attachments":"a[href*=\"/system/_content/download.jsp\"]","body_media":true,"table_cells":true,"same_host_only":true,"encoding":"utf-8","category":"通知公告"}'),
    ('dq', 'https://dq.aust.edu.cn/index/tzgg.htm',
     '{"row":".xinwen_list li[id^=line_]","link":"a[href]","date":".line2","body":"#J_content .v_news_content","next":".p_next a","attachments":"a[href*=\"/system/_content/download.jsp\"]","body_media":true,"table_cells":true,"same_host_only":true,"encoding":"utf-8","category":"通知公告"}')
) AS site(code,list_url,rules)
JOIN college c ON c.code=site.code
ON CONFLICT (code) DO UPDATE SET
    name=EXCLUDED.name, base_url=EXCLUDED.base_url, college_id=EXCLUDED.college_id,
    enabled=EXCLUDED.enabled, list_url=EXCLUDED.list_url, selectors=EXCLUDED.selectors;
