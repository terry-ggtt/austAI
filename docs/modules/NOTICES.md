# 公告采集、存储与查询

按需入口：[索引](../PROJECT_MAP.md) / [采集规则](../../notice_crawler/AGENTS.md)。与学校私有二课通知不同，本模块采集公开官网公告。

## 数据链路

`source_audit.notice_links/inspect → verify_sources.verify → crawler.Client/parse_list/parse_detail/collect → import_client.to_wire/submit → Java NoticeController → NoticeService.ingest → NoticeRepository`

入口发现/样本验证用于确认来源，不代表已经启用持续调度。运行调度为 `scheduler.registry/run_source/sync`，向Java读取来源配置并回报运行结果；`pipeline.run`组织既有采集导入流程；`source_lock.py`控制来源级并发。具体路径见 [采集目录](../../notice_crawler)。

Java读取侧：NoticeController.search/detail/sources/coverage → NoticeService/Repository。Agent公告图先识别学院/日期并检查覆盖，再检索/详情/引用；Android展示本地notice ID和官方链接，不以标题猜详情ID。

## 完整性边界

- 来源+identity_key承担去重，正文变化有历史版本与附件；重放不能生成重复公告。
- 列表日期不完整时用可验证详情日期，不能猜年份。图片/附件公告允许正文稀少，不等于解析失败或可编造正文。
- robots/拒绝访问/超时有独立失败结果；增量和重试保留checkpoint。空结果、无来源、未同步、过期来源必须区分。
- 目录23个教学单位的逐项情况只维护在 [COLLEGE-SOURCE-INVENTORY](../../COLLEGE-SOURCE-INVENTORY.md)，此处不复制大表。新学院配置在V15/V17，旧配置不覆盖。
- V20 注册 5 个部门的 8 个栏目。体育部接入部务公开、赛事快报和体育健康测试，研究生院接入通知公告和培养公告，学生工作处、校团委、总务部各接入通知公告。部门通过来源编码查询，公告页可按来源筛选，聊天在索引无记录时提供官网栏目入口。
- 大量证据存crawler_evidence/agent-upgrade；仅按当前来源/失败样本读取。采集配置和样本成功不证明真实工作库完成导入。

## 契约与测试

内部导入鉴权与接口见 [API_CONTRACTS](../API_CONTRACTS.md)。已有使用说明保留 [README](../../notice_crawler/README.md)，不另造重复CLI手册。

测试：[test_crawler](../../notice_crawler/tests/test_crawler.py)、[test_import](../../notice_crawler/tests/test_import.py)、[test_multisource](../../notice_crawler/tests/test_multisource.py)、[test_v2](../../notice_crawler/tests/test_v2.py)、[test_source_audit](../../notice_crawler/tests/test_source_audit.py)。从项目根执行 `.venv/Scripts/python.exe -m pytest notice_crawler/tests`；实际导入需指定隔离目标，不能默认使用工作库。

