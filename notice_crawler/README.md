# 公告爬虫 V2

> Current project context: [local rules](AGENTS.md) | [module guide](../docs/modules/NOTICES.md) | [current state](../docs/CURRENT_STATE.md). Earlier sections below retain their original version scope.

独立模块沿用 V1，Java 业务未修改。依赖安装与运行（PowerShell，工作目录 D:\AustAI）：

```powershell
.\.venv\Scripts\python.exe -m pip install -r notice_crawler/requirements.txt
.\.venv\Scripts\python.exe -m notice_crawler.crawler --proxy-mode socks5h --max-pages 2 --output crawler_output/two --checkpoint crawler_output/two-state.json
.\.venv\Scripts\python.exe -m notice_crawler.crawler --proxy-mode socks5h --max-pages 20 --details --output crawler_output/full --checkpoint crawler_output/full-state.json
# 恢复时必须保持入口、选择器和 details 选项一致；可更换代理
.\.venv\Scripts\python.exe -m notice_crawler.crawler --proxy-mode http --max-pages 20 --details --resume --output crawler_output/full --checkpoint crawler_output/full-state.json
.\.venv\Scripts\python.exe -m pytest notice_crawler/tests -q
```

代理模式 direct/http/https/socks5/socks5h。非 direct 默认地址 127.0.0.1:7897，也可 --proxy 自定义完整URL。HTTPS代理指连接代理本身使用TLS，不等于HTTP代理可以访问HTTPS网站。socks5在本地解析DNS，socks5h交由代理解析。已安装PySocks。证书校验开启；SSL错误不自动重试，连接/超时和部分5xx/429有限退避。请求至少间隔1秒。

robots 成功响应缓存6小时，记录UTC epoch时间、HTTP状态和解析规则。404/410表示规则资源不存在；401/403视为禁止。200 HTML错误页不当作规则；过期缓存、未知HTTP状态或网络失败停止访问。跳转每一跳检查robots，限制5次且禁止HTTPS降级。缓存是本地受信文件，不能手动改写以绕过规则。

真实UTF-8详情验证：content.jsp wbnewsid=2007 和 /info/1442/1991.htm 均HTTP 200，无重定向。正文 #wenzhang .v_news_content（已验证vsb_content及编号后缀变体）；站内附件 a[href*="/system/_content/download.jsp"]；另一篇附件是正文纯文本百度网盘链接。仅提取链接，不下载附件、不访问网盘。_jsq_ 页面脚本实际提供owner/news ID，组合域名+owner+news作为验证身份。仅凭 /info/ 数字不赋予ID，未验证身份以规范化URL去重，不按相似标题合并。

数据包含notice_id/title/category/source/publish_date/detail_url/canonical_url/content/attachments/deadline/fetched_at/content_hash/crawl_status。保留V1 body/body_hash字段兼容旧使用者。deadline为null，时间原文单独保留，不把活动时间猜为截止日期。canonical_url是最终URL的语法规范化结果，不代表页面声明了canonical标签。

分页跟随.p_next a。按已完成页面保存原子checkpoint，中断后重放尚未完成的页面；max-pages为累计上限。重复URL、重复列表内容和空页停止。errors/failed_pages是累计历史，恢复成功后仍保留；remaining_url和detail_failures用于判断当前完成情况。详情失败保留列表数据，不生成正文。失败详情可用 --retry-failed 指定既有 notices.json，只重试失败记录。例如：python -m notice_crawler.crawler --proxy-mode socks5h --retry-failed crawler_output/full/notices.json --output crawler_output/repaired。

测试完全离线：V1真实列表来自crawler_evidence/socks5.html；V2两类详情来自crawler_evidence/v2/jsp.html和info.html；代理、故障、别名和分页恢复使用模拟传输，不冒充在线成功率。真实网络证据见crawler_evidence/v2/matrix.json、fetch_results.json及运行日志。

部署建议：Windows任务计划程序禁止重叠运行；不同任务使用不同输出及checkpoint。数据库以verified_identity或来源+canonical_url做唯一键并UPSERT；内容哈希检测更新，保留历史版本；对连续失败、最近成功时间及公告数量异常告警。代理仍间歇失败，不建议无监控直接长期部署。

本轮结果：全站7页133条，首轮127条正文成功；6条失败经两次有界补抓全部恢复，最终133条正文、213个附件链接。独立两页任务两次在首页TLS失败，但7页运行已连续覆盖前两页。代理未达到稳定状态。最终数据 crawler_output/v2/final；累计原始失败见 full/run.json，补抓见 repaired/run.json 和 final/run.json。

## 校园数据平台同步入口

现有历史导出可通过 `python -m notice_crawler.import_client --input crawler_output/v2/final/notices.json` 导入 Java 公告服务。增量任务使用 `python -m notice_crawler.pipeline --max-pages 2`。失败后追加 `--resume <run_id>`，保持原页数预算，重用同一个列表断点并补抓失败详情。代码通过 Java 的内部服务接口提交，运行前需注入 `AUST_NOTICE_IMPORT_TOKEN`。完整启动、查询和运维命令见 [校园数据平台 V1](../backend-java/backend-java/docs/campus-data-v1.md)。

## 多来源与自动同步

V1.1 通过 Java 私有注册表读取每个来源的栏目、选择器和调度配置。使用 `python -m notice_crawler.scheduler` 执行一次到期检查，或使用 `--source aust_jsj --mode recent` 强制同步指定来源。Windows 运行、来源配置和重试说明见 [校园数据平台 V1.1](../backend-java/backend-java/docs/campus-data-v1.1.md)。
