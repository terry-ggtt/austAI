-- Additional individually verified official list/detail rules. No existing source is overwritten.

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_dhxy',name,official_url,id,TRUE,'https://dhxy.aust.edu.cn/index/tzgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "地球与环境学院", "source_code": "aust_dhxy"}'::jsonb FROM college WHERE code='dhxy'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_jxx',name,official_url,id,TRUE,'https://jxx.aust.edu.cn/index/tzgg.htm','{"row": "li:has(> time)", "link": "a[href]", "date": "time", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "机电工程学院", "source_code": "aust_jxx"}'::jsonb FROM college WHERE code='jxx'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_scbe',name,official_url,id,TRUE,'https://scbe.aust.edu.cn/tzgg.htm','{"row": "li:has(> .line2)", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "化工与爆破学院", "source_code": "aust_scbe"}'::jsonb FROM college WHERE code='scbe'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_lxy',name,official_url,id,TRUE,'https://lxy.aust.edu.cn/section.jsp?urltype=tree.TreeTempUrl&wbtreeid=1058','{"row": "li:has(> .line2)", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "力学与光电物理学院", "source_code": "aust_lxy"}'::jsonb FROM college WHERE code='lxy'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_sfl',name,official_url,id,TRUE,'https://sfl.aust.edu.cn/index/tzgg.htm','{"row": "li:has(> .line2)", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "外国语学院", "source_code": "aust_sfl"}'::jsonb FROM college WHERE code='sfl'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_yxy',name,official_url,id,TRUE,'https://yxy.aust.edu.cn/tzgg.htm','{"row": "li:has(> .line2)", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "医学院", "source_code": "aust_yxy"}'::jsonb FROM college WHERE code='yxy'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_jgxy',name,official_url,id,TRUE,'https://jgxy.aust.edu.cn/tzgg/tz.htm','{"row": "li:has(> .line2)", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "经济与管理学院", "source_code": "aust_jgxy"}'::jsonb FROM college WHERE code='jgxy'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_chxy',name,official_url,id,TRUE,'https://chxy.aust.edu.cn/list.jsp?urltype=tree.TreeTempUrl&wbtreeid=1012','{"row": "li:has(> .line2)", "link": "a[href]", "date": ".line2", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "空间信息与测绘工程学院", "source_code": "aust_chxy"}'::jsonb FROM college WHERE code='chxy'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_qichexy',name,official_url,id,TRUE,'https://qichexy.aust.edu.cn/tzgg.htm','{"row": "li[id^=line_]", "link": "a[href]", "date": "span", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "新能源与智能网联汽车学院", "source_code": "aust_qichexy"}'::jsonb FROM college WHERE code='qichexy'
ON CONFLICT (code) DO NOTHING;

INSERT INTO notice_source(code,name,base_url,college_id,enabled,list_url,selectors)
SELECT 'aust_tzhxy',name,official_url,id,TRUE,'https://tzhxy.aust.edu.cn/tzgg.htm','{"row": ".article_list > li", "link": "a[href]", "date": "span", "date_pattern": "(?P<year>\\d{4})[-/年](?P<month>\\d{1,2})[-/月](?P<day>\\d{1,2})", "body": ".v_news_content", "next": ".p_next a", "attachments": "a[href*=\"/system/_content/download.jsp\"]", "body_media": true, "table_cells": true, "same_host_only": true, "encoding": "utf-8", "category": "通知公告", "source_name": "碳中和科学与工程学院", "source_code": "aust_tzhxy", "title": "p", "detail_date": ".title_time"}'::jsonb FROM college WHERE code='tzhxy'
ON CONFLICT (code) DO NOTHING;
