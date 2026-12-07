# AUST AI 校园数据平台 V1

当前多来源配置和运行方式见 [V1.1 交付文档](campus-data-v1.1.md)。本文保留 V1 原始交付记录。

## 数据流

```text
安徽理工大学公告网页
  → Python 公告爬虫（robots、限速、重试、断点）
  → Python 字段标准化及分批提交
  → Java 内部导入接口（服务令牌）
  → PostgreSQL（每批事务保存公告、附件与版本）
  → Java 公开查询接口
  → App / 后续 FastAPI + LangGraph
```

V6 已经上线。V7 和 V8 通过 Java 启动时的 Flyway 迁移增量升级数据库。Python 不需要数据库账号，迁移与事务提交由 Java 管理。

| 对象 | 职责与约束 |
| --- | --- |
| `college` | 数字 ID 和稳定的唯一 code，名称唯一。保存简称、别名、官网、核验来源和时间、启停与行时间戳。种子重放保留已有 ID、改名和停用状态。 |
| `notice_source` | 用既有 `source_code` 作主键，可选外键关联学院。分别记录最近扫描和完整扫描的成功时间。历史导入允许注册未启用来源，以保留旧导入协议。 |
| `campus_notice` | 沿用现有公告 ID、正文、发布日期、原始链接、内容哈希和观察时间。每来源规范化 URL 唯一，V6 的来源与可信身份联合唯一约束继续生效。 |
| `campus_notice_attachment` | 公告外键与公告内 URL 唯一约束。只有完整的详情快照会替换附件集合。内容和附件随批次一起提交。 |
| `campus_notice_version` | 内容变化时保存带旧附件的 JSONB 快照，按公告 ID 索引。 |
| `checkpoint.json` | 每次运行的唯一恢复状态，原子保存已完成页面、下一页与公告结果。PostgreSQL 只保存成功扫描水位。 |

公告查询使用来源关联和发布时间索引，排序为发布日期倒序、空日期最后、再按 ID 倒序。正文和附件采用同一数据库快照读取。关键词是标题的字面子串，大小写不敏感。日期筛选包含两端，并排除没有发布日期的记录。中文标题子串在 V1 使用普通扫描，数据规模增大后应以查询计划和延迟决定是否加专用索引。

学院初始目录及 URL 取自 [安徽理工大学教学单位](https://www.aust.edu.cn/jgsz/jxdw.htm)。核验时间记录的是校方目录中的链接。现有公告来源是创新创业学院，与 23 个教学单位之间没有已验证的关联，所以 `college_id` 为空。学院筛选因此暂时查不到这批公告，不带学院筛选可正常查询。

后续学院新增由后续迁移按独立 code 插入。改名按 code 或 ID 更新 `name`，可把原名补进 `aliases`。停用设置 `enabled=false`，并更新 `updated_at`。停用项从学院列表与详情隐藏，公告历史仍可查询。

## 本机运行

使用 PowerShell。已有数据库容器可直接启动。新环境先通过部署环境配置 `AUST_DB_PASSWORD`，再执行 `docker compose up -d postgres`。本机脚本在缺省情况下读取当前容器已有的数据库设置。

```powershell
Set-Location D:\AustAI\backend-java\backend-java
docker start aust-ai-postgres
$env:JAVA_HOME = "$env:USERPROFILE\.jdks\openjdk-21.0.2"
.\mvnw.cmd '-Daust.artifact-name=backend-java-campus-v1' verify

# 如果已有本脚本启动的 8081 服务，先用 Stop 更新该服务。
# .\scripts\notices-local.ps1 -Action Stop
.\scripts\notices-local.ps1 -Action Start
Invoke-RestMethod 'http://127.0.0.1:8081/actuator/health'

# Java 启动时自动初始化或升级数据库。随后导入现存 JSON 或 JSONL。
.\scripts\notices-local.ps1 -Action Import -Report D:\AustAI\notice_delivery\campus-v1-import.json
.\scripts\notices-local.ps1 -Action Incremental -Proxy '' -MaxPages 2

$api = 'http://127.0.0.1:8081/api/v1'
$units = Invoke-RestMethod "$api/colleges"
Invoke-RestMethod "$api/colleges/$($units[0].id)"
$page = Invoke-RestMethod "$api/notices?size=2&startDate=2026-01-01"
Invoke-RestMethod "$api/notices/$($page.items[0].id)"
Invoke-RestMethod "$api/notices/sources"
```

直连失败才使用已配置代理。例如以代理恢复同一任务时，使用日志中的 `run_id` 并保留原页数上限。

```powershell
.\scripts\notices-local.ps1 -Action Incremental -Proxy 'socks5h://127.0.0.1:7897' -MaxPages 2 -Resume '<run_id>'
.\scripts\notices-local.ps1 -Action Incremental -Proxy '' -MaxPages 20

Set-Location D:\AustAI
.\.venv\Scripts\python.exe -m notice_crawler.import_client --input crawler_output/v2/final/notices.jsonl --dry-run
.\.venv\Scripts\python.exe -m pytest notice_crawler/tests -q
```

`AUST_NOTICE_IMPORT_TOKEN` 用于 Java 与 Python 间的内部请求。脚本复用面向当前 Windows 用户的 DPAPI 文件，也可用环境变量注入。带凭据的代理地址通过环境变量 `AUST_NOTICE_PROXY` 注入，避免进入命令历史。远程导入要求 HTTPS。服务启动后若其他已有 Java 进程也连接同一个数据库，下次重启这些进程时使用带 V7、V8 的构建，以通过 Flyway 校验。

## 增量扫描策略

- 默认回扫最新 2 页并重新获取其中的详情。日期排序与旧公告更新时间无法可靠等同，所以即使置顶或整页链接已知，仍在页数预算内沿有效的下一页地址继续。
- 低频使用更大的页数预算遍历旧页。仅成功到达可解析的末页、详情齐全、所有批次提交并收到 Java 确认时，才推进完整扫描水位。有页数上限且仍有下一页时，仅推进近期水位。
- 网络、解析、分页异常或导入失败保留已提交的数据。用同一 `run_id` 重试时，恢复列表断点并补抓失败详情。提交结果不确定时，重放同一批次由唯一约束和内容哈希收敛。
- `crawler_output/incremental/<run_id>` 保存 `run.json`、`crawl.json`、`checkpoint.json` 及导出文件。进程异常退出时，先核实 `pipeline.lock` 中的 PID 已结束，再处理残留锁。初始公告导出在 `crawler_output/v2/final`。

## API 与 Agent 契约

| Agent 能力 | 业务接口 |
| --- | --- |
| `get_colleges()` | `GET /api/v1/colleges` |
| `get_college(college_id)` | `GET /api/v1/colleges/{id}` |
| `search_notices(college_id, keyword, start_date, end_date, page, size)` | `GET /api/v1/notices`，参数 `collegeId`、`keyword`、`startDate`、`endDate`、`page`、`size` |
| `get_notice_detail(notice_id)` | `GET /api/v1/notices/{id}` |
| `get_notice_source_coverage(college_id)` | `GET /api/v1/notices/sources?collegeId=...` |

公告列表返回 `items`、`total`、`page`、`size`。页码从 0 开始并限制在 100000 内，单页最多 100 条。详情含正文、附件和 `sourceUrl`。文档正文是普通文本。参数错误为 400，详情缺失为 404，合法但无匹配的列表为 200 且 `items=[]`。历史 `/api/notices` 路由和 `publishDate`、`detailUrl` 字段兼容现有调用。

- `publishedAt` 是官网发布日期，只有日期精度。缺失或无效时为 null。`fetchedAt` 是成功抓到当前详情的时间，详情失败时保留上次成功时间。V6 的已完成记录以此前的最近观察时间回填。
- 每个启用来源返回 `recentScan` 和 `fullScan`，均可为 `NEVER_SYNCED`、`STALE` 或 `FRESH`。时效分别由 `AUST_NOTICE_RECENT_MAX_AGE` 和 `AUST_NOTICE_FULL_MAX_AGE` 配置，默认 `PT3H`、`P8D`。学院目录以 `sourceVerifiedAt` 衡量，后续 Agent 可采用独立的目录复核周期，例如 30 天。
- FastAPI 后续可用共享 HTTP 客户端调 Java 并设超时，将 400、404、503 分别映射为参数错误、缺失、存储暂不可用。LangGraph 保存本次过滤条件、匹配结果和覆盖状态，以便生成时引用官方链接和时间。
- 返回为空时先检查目标学院是否配置了来源，再判断查询需要近期还是完整历史覆盖。覆盖充分且时效有效时可直接报告未匹配。覆盖不足且用户确实需要更新信息时，才在下一阶段进入官方站点搜索。核实官网域名、页面正文和发布日期后再引用。需持久化时沿用受控导入服务及其来源记录。

## 新来源与调度

新公告源先人工核对官网入口、robots 和列表及详情样本，为其建立稳定 source code 并关联已知学院。按站点登记选择器和官方主机白名单，复用采集核心，由对应的任务向 Java 上报完成水位。每个来源独立使用缓存和运行目录，避免恢复状态冲突。

Windows 任务计划程序可使用脚本 `-Action Incremental`。初始可按小时扫 2 页，按周以较大预算完整核对一次。调度器设置禁止重叠，执行身份需能读取同一个 DPAPI 令牌。以非零退出、连续失败和来源新鲜度做告警。本次验证通过手动执行完成，未启用计划任务。

## 实际验收

- Maven `verify` 通过 225 项，包括 137 项单元测试和 88 项 PostgreSQL 集成测试。Python `pytest notice_crawler/tests -q` 通过 52 项。两个套件均为零失败。
- 本机已有库成功应用 V7、V8。升级后读到 23 个学院、133 条公告、213 条附件。重导最初 133 条全部为 unchanged。测试库另验证了首次插入和重复导入。
- 实际 HTTP 验证学院目录、详情、按日期及关键词查询、学院筛选空结果、公告详情、400、404 和来源覆盖。8081 健康检查为 UP。
- 真实直连任务 `01c971be-d321-44e9-92a2-8182501740c1` 成功扫描两页、40 条详情。0 新增、26 更新、14 未变化、0 失败。其中 19 条仅空白差异，发布日期和附件数量未变。重放该任务快照后 40 条均未变化，版本数量仍为 26。
- 两页任务推进了近期扫描水位。真实完整扫描及定时调度尚未执行。其他 23 个教学单位的公告源有待逐一接入。

## 文件

| 文件 | 改动 |
| --- | --- |
| `src/main/resources/db/migration/V7__campus_data_platform.sql` | 学院与来源表、公告来源及 URL 约束、详情抓取时间和索引。 |
| `src/main/resources/db/migration/V8__seed_teaching_units.sql` | 23 个教学单位的已核验目录。 |
| `src/main/java/dev/austai/backend/college/CollegeController.java`、`CollegeRepository.java`、`CollegeResponse.java` | 学院公开查询、持久化读取和 DTO。 |
| `src/main/java/dev/austai/backend/notice/NoticeController.java`、`NoticeDtos.java`、`NoticeRepository.java`、`NoticeService.java` | 版本化查询、来源状态、时间字段、入库与事务。 |
| `src/main/java/dev/austai/backend/security/config/SecurityConfiguration.java`、`src/main/resources/application.properties` | 新读接口放行和覆盖有效期。 |
| `src/test/java/dev/austai/backend/NoticeIT.java` | 真实 PostgreSQL 与 MVC 回归。 |
| `scripts/notices-local.ps1` | 8081 本机部署、页数和任务恢复参数。 |
| `D:/AustAI/notice_crawler/crawler.py`、`import_client.py`、`pipeline.py` | 保留现有采集与导入入口，补齐分页恢复、正式来源限制、日期标准化、成功状态回报。 |
| `D:/AustAI/notice_crawler/tests/test_import.py`、`tests/test_v2.py` | 可控网络、置顶、重复页、断点与日期验证。 |
| `docs/notices-v1.md`、`docs/campus-data-v1.md`、`D:/AustAI/notice_crawler/README.md`、两个 `AI_CHANGELOG.md` | 运行、接口、验收和变更记录。 |
