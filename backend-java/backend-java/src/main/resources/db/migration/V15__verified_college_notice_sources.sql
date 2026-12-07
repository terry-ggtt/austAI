-- Official list and detail samples verified 2026-11-25; preserves existing source settings.

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_aqkxygc',name,official_url,id,TRUE,'https://aqkxygc.aust.edu.cn/index/tzgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "安全科学与工程学院", "source_code": "aust_aqkxygc"}'::jsonb FROM college WHERE code='aqkxygc'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_kygc',name,official_url,id,TRUE,'https://kygc.aust.edu.cn/index/tzgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "矿业工程学院", "source_code": "aust_kygc"}'::jsonb FROM college WHERE code='kygc'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_tmxy',name,official_url,id,TRUE,'https://tmxy.aust.edu.cn/tzgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "土木建筑学院", "source_code": "aust_tmxy"}'::jsonb FROM college WHERE code='tmxy'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_clx',name,official_url,id,TRUE,'https://clx.aust.edu.cn/index/tzgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "材料科学与工程学院", "source_code": "aust_clx"}'::jsonb FROM college WHERE code='clx'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_sxydsjxy',name,official_url,id,TRUE,'https://sxydsjxy.aust.edu.cn/index/tzgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "数学与大数据学院", "source_code": "aust_sxydsjxy"}'::jsonb FROM college WHERE code='sxydsjxy'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_rwxy',name,official_url,id,TRUE,'https://rwxy.aust.edu.cn/index/tzgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "人文社会科学学院", "source_code": "aust_rwxy"}'::jsonb FROM college WHERE code='rwxy'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_szb',name,official_url,id,TRUE,'https://szb.aust.edu.cn/tzgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "马克思主义学院", "source_code": "aust_szb"}'::jsonb FROM college WHERE code='szb'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_ggaq',name,official_url,id,TRUE,'https://ggaq.aust.edu.cn/xywgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "公共安全与应急管理学院", "source_code": "aust_ggaq"}'::jsonb FROM college WHERE code='ggaq'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_ggwsxy',name,official_url,id,TRUE,'https://ggwsxy.aust.edu.cn/index/tzgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "公共卫生学院", "source_code": "aust_ggwsxy"}'::jsonb FROM college WHERE code='ggwsxy'
ON CONFLICT (code) DO NOTHING;
