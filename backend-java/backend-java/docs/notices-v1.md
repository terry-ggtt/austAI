# 公告入库与增量更新 V1 交付

当前部署、学院目录和 V1 查询接口见 [校园数据平台 V1](campus-data-v1.md)。本文保留 2026-11-19 的初次公告入库记录。

## 当前状态与验收证据

实际 PostgreSQL `aust-ai-postgres` / `aust_ai` 中：133 条公告、213 条附件、0 个历史版本。第一次导入 INSERT 133，第二次 UNCHANGED 133，最终构建再次导入仍 UNCHANGED 133。正文和标题逐条与源文件比较全部一致。附件去重后仍为213，原文件没有导致计数减少的公告内重复URL。

Java 服务已在 127.0.0.1:8081 启动；原8080服务未停止。真实GET列表/详情200，非法分页400，不存在404，无凭据导入401。已修复实际404转发到受保护/error后成为401的问题，公告Controller直接返回统一code/message。

本轮真实增量三次有界尝试均为 crawl_failed：SOCKS5H连接重置、HTTP robots TLS EOF、复用有效robots缓存后的SOCKS5H首页TLS EOF。每次0页0条，未调用导入API，因此INSERT/UPDATE均0；这不是导入API或PostgreSQL故障，不能宣称本轮实时增量成功。

证据在 D:/AustAI/notice_delivery：import-first.json、import-second.json、import-final-build.json、sql-evidence.txt、database-evidence.json、api-evidence.json、final-verify.log。真实任务记录在 D:/AustAI/crawler_output/incremental/<run_id>/run.json；三次ID分别为 dfc266f9-9d2a-4811-b689-1c4a8d228a27、dd32ea4c-66f3-464f-adbb-19a49b9b5124、64068919-808b-40ae-a587-a2a83ae3e6eb。

## 工程与数据设计

保留Spring Boot4.1.2/Java21、现有JPA/JdbcTemplate、Flyway、Spring Security。新增notice包，不重组教务或第二课堂。学校 -> 原Python Crawler -> 标准化DTO -> 内部导入API -> 事务Service/JDBC -> PostgreSQL -> 查询DTO。

迁移：src/main/resources/db/migration/V6__campus_notices.sql。Flyway在实际库成功执行V6，不改已有迁移和数据。

- campus_notice：BIGINT自增主键；source_code + identity_key联合唯一；external_notice_id保存已验证的域名/owner/news标识；DATE发布日期，TEXT正文，CHAR(64)业务哈希；首次发现、最近观察、内容变更、创建/更新时间均TIMESTAMPTZ。
- campus_notice_attachment：BIGINT主键，notice_id外键，同公告内(notice_id,file_url)唯一，独立名称/链接/顺序/时间。不同公告相同URL互不合并。
- campus_notice_version：BIGINT主键，notice_id外键，JSONB旧快照（含正文和附件）、旧哈希、替换时间。
- 索引：发布日期+ID、分类+发布日期+ID、created_at、updated_at、版本notice_id；联合唯一键与附件外键索引由唯一约束覆盖其前缀。

UPSERT采用事务中获取PostgreSQL advisory transaction lock，再SELECT/INSERT或UPDATE，唯一约束是最终保护。不依赖应用进程锁。V1按来源串行化身份解析，批次按来源/身份排序避免多来源锁顺序相反；牺牲同来源写吞吐，换取URL身份升级与并发正确性。未来高吞吐再细化锁和别名表。

可信身份使用crawler verified_identity，不采用URL路径数字猜测；缺少身份用规范化URL的SHA256。URL规则：域名小写、去fragment、query排序；不删除未知参数。相同URL下由不可信身份升级至可信ID会合并；有可信ID的不同URL直接去重。无可信ID且URL不同的公告不会按相似标题合并；V1不维护完整别名历史。

Java重算业务SHA256，不盲信输入content_hash。字段为标准化title/category/sourceName/publishDate/content及按URL排序去重的附件名称/URL；Unicode空白折叠，JSON键固定排序。fetched_at、抓取状态、URL别名和数据库时间不参与业务版本判断。正文原样保存以免丢失排版。只改变最近观察不更新content_updated_at、不增加版本。旧观察早于last_seen_at时忽略业务覆盖。

只有completeSnapshot=true、crawlStatus=complete且非空正文才更新正文并同步完整附件集合。失败/部分详情保留旧正文和附件。附件不访问、不下载；content按纯文本JSON交付，移动端必须使用文本控件，禁止直接作为HTML渲染。

事务以单批为边界：一条失败整批回滚；返回非2xx，客户端记该批失败，不假报部分提交。此前成功批次保留；网络中断可能已提交，按同身份重试返回UNCHANGED。成功响应attachments表示处理的去重附件总数，不是新增附件计数。

## 修改文件清单

Java新增notice/NoticeDtos.java（验证与查询DTO）、NoticeRepository.java（JDBC/锁）、NoticeService.java（幂等事务/版本/查询）、NoticeController.java（API与404）、NoticeSecurity.java（独立内部安全链）；V6迁移。修改security/config/SecurityConfiguration.java允许公开公告GET，其他用户接口认证不变；application.properties增加环境变量密钥；pom.xml增加可配置artifact-name以规避正在运行的默认JAR占用。

新增测试NoticeIT.java、notice/NoticeNormalizationTest.java和src/test/resources/notices/history.json（真实公开历史样本）。新增scripts/notices-local.ps1和本文。Python新增notice_crawler/import_client.py、pipeline.py、tests/test_import.py；原crawler实现未重写。根目录和Java目录AI_CHANGELOG.md追加记录。notice_delivery内其余脚本、JSON和日志为本轮实现/验收证据。

## 接口

POST /internal/v1/notices/import：Authorization: Bearer <环境注入服务密钥>，JSON {"notices":[DTO...]}; 每批1..100条，最多8MiB实际读取体积（包括chunked请求）。鉴权在读正文前，内部服务密钥至少32字符；应用用户登录token不能导入。缺省密钥关闭导入，远程连接必须HTTPS。

DTO字段：sourceCode、verifiedIdentity（可空）、title、category、sourceName、publishDate（ISO日期或null）、detailUrl、canonicalUrl、content、crawlStatus、fetchedAt（带时区ISO时间）、completeSnapshot、attachments:[{name,url}]。Java Jakarta Validation限制必填、长度、批量数量；Service校验URL/身份/未来时间。不得将敏感头写入日志。

GET /api/notices?page=0&size=20&category=竞赛通知&q=程序：公开只读，size1..100，page0..100000，发布时间倒序/null最后，ID倒序保证稳定分页；q为字面子串，不解释SQL LIKE通配符。

GET /api/notices/{id}：数据库ID，不是学校ID，返回title/category/sourceName/publishDate/detailUrl/content/attachments；无内部凭据、版本及采集错误。不存在返回404 {"code":"NOTICE_NOT_FOUND","message":"Notice not found"}。数据库错误复用全局503 STORAGE_UNAVAILABLE。

## 本机可执行命令

PowerShell，从Java项目构建。已有PostgreSQL容器可以安全启动，不新建/删除数据库：

```powershell
Set-Location D:\AustAI\backend-java\backend-java
docker start aust-ai-postgres
$env:JAVA_HOME = "$env:USERPROFILE\.jdks\openjdk-21.0.2"
# 若8081已由本脚本启动，升级前先执行；首次启动无需Stop
# .\scripts\notices-local.ps1 -Action Stop
.\mvnw.cmd -o '-Daust.artifact-name=backend-java-notices-v1' verify
.\scripts\notices-local.ps1 -Action Start
# 启动时Flyway初始化V6；此脚本复用现有本机DB凭据，不改变密码
Invoke-RestMethod http://127.0.0.1:8081/actuator/health
.\scripts\notices-local.ps1 -Action Import -Report D:\AustAI\notice_delivery\manual-import.json
.\scripts\notices-local.ps1 -Action Incremental -Proxy 'socks5h://127.0.0.1:7897'
Invoke-RestMethod 'http://127.0.0.1:8081/api/notices?page=0&size=2'
Invoke-RestMethod 'http://127.0.0.1:8081/api/notices/7'
```

如果8081已UP，不重复启动。Start使用独立backend-java-notices-v1.jar；Stop核对记录PID和命令行，只停止本脚本服务，不停止8080。

首次构建依赖未缓存时去掉-o；本机应使用项目mvnw.cmd，系统mvn3.9.4镜像ID不匹配曾导致依赖解析失败。敏感配置采用AUST_DB_URL/AUST_DB_USER/AUST_DB_PASSWORD/AUST_NOTICE_IMPORT_TOKEN。脚本在LOCALAPPDATA/AustAI/notice-import/token.dpapi保存Windows当前用户加密服务密钥，未写入Git或日志。换机器/Windows用户时使用部署环境注入相同密钥。

Python独立工具：

```powershell
Set-Location D:\AustAI
.\.venv\Scripts\python.exe -m notice_crawler.import_client --input crawler_output/v2/final/notices.json --dry-run --report notice_delivery/dry-run.json
# 环境已有AUST_NOTICE_IMPORT_TOKEN后可直接调用；也可用上方脚本安全加载
.\.venv\Scripts\python.exe -m notice_crawler.import_client --input crawler_output/v2/final/notices.jsonl --base-url http://127.0.0.1:8081 --batch-size 50 --timeout 20 --report notice_delivery/manual.json
.\.venv\Scripts\python.exe -m notice_crawler.pipeline --base-url http://127.0.0.1:8081 --proxy http://127.0.0.1:7897 --max-pages 2 --output crawler_output/incremental
.\.venv\Scripts\python.exe -m pytest notice_crawler/tests -q
```

pipeline支持--robots-cache指向已有真实缓存，仍由crawler检查6小时有效期，不能人为延长或伪造规则。默认每次UUID目录独立checkpoint与run.json，output根目录独占lock防止重叠。异常退出遗留lock需核实PID已退出后人工移除。高频扫描2页；低频全量--max-pages 20（依实际next链接结束，不硬编码7页）；恢复/失败补抓继续使用原crawler --resume/--retry-failed，修复后再调用import_client。不会因为某公告本轮缺失而删除数据库数据。

Windows任务计划程序示例（尚未创建或启用）：程序powershell.exe，参数 -NoProfile -File D:\AustAI\backend-java\backend-java\scripts\notices-local.ps1 -Action Incremental；起始目录D:\AustAI；选择已有任务运行时不启动新实例。同一Windows用户运行以读取DPAPI。示例每小时浅扫、每周全量；本轮只手动执行，先解决网络稳定性并接入失败告警再启用。

## 测试与限制

最终Java verify：137单元测试+83实际PostgreSQL集成测试=220，0失败/错误/跳过。新增3个标准化单测、10个NoticeIT场景；Testcontainers postgres:17-alpine与本机正式库隔离。覆盖133首次/重复、版本、正文/标题/附件增删、失败保留、别名/来源隔离、并发、批次回滚、旧观察保护、身份升级、分页、认证/请求大小等。

Python44项全部通过，包含原29项和新增15项：JSON/JSONL、非法输入、400/401/409/500/503、未知提交重试、数据库故障分类、增量重复/独占锁/采集失败。网络Mock不作为实时采集成功证据。

真实导入与查询成功；真实增量本轮未成功。网络稳定性仍是阻塞项。迁移已实际执行但生产上线仍应备份并审核；时间持久化UTC/TIMESTAMPTZ，客户端按Asia/Shanghai展示。暂无复杂别名库、自动截止日期推断、数据库级任务报表或无人值守调度；任务记录采用本地JSON，应纳入备份与告警。此轮不开发AI/RAG/推荐。
