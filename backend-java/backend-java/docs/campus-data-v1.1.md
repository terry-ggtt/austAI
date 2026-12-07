# AUST AI 校园数据平台 V1.1

## 运行链路

Windows 任务计划程序或 Cron 触发一次调度检查。Python 通过服务鉴权读取 Java 的来源配置，为每个来源选择到期的任务并持有该来源的进程锁。沿用 V1 爬虫采集并分批写入原导入接口。批次提交后，Python 独立回报扫描结果，Java 原子保存来源同步状态与覆盖水位。App 和未来的 Agent 通过公开查询读取公告及覆盖。

PostgreSQL 的 `notice_source` 是来源配置和可查询同步状态的唯一数据源，继续复用来源主键、学院外键、启用状态及两个成功水位。每次任务的分页位置、部分结果和重试时间保存为本地文件，供采集进程恢复。V1 公告查询、历史导入、内网导入和单来源 CLI 保留。

## 来源配置与真实接入

V9 增量添加栏目 URL、JSONB 选择器、近期和深度周期、两种页数预算、请求间隔及最近运行结果。V10 按学院稳定 code 登记三所学院。学院改名后仍使用同一个外键。Flyway 启动时执行。已有库 V1–V10 校验成功。

| 来源 code | 学院与官网栏目 | 历史页数 | 首次入库 | 附件 |
| --- | --- | ---: | ---: | ---: |
| `aust_jsj` | [计算机科学与工程学院通知公告](https://jsj.aust.edu.cn/index/tzgg.htm) | 15 | 214 | 168 |
| `aust_ai` | [人工智能学院通知公告](https://ai.aust.edu.cn/tzgg.htm) | 2 | 23 | 15 |
| `aust_dq` | [电气与信息工程学院通知公告](https://dq.aust.edu.cn/index/tzgg.htm) | 1 | 7 | 9 |
| `aust_cxcy` | [创新创业学院竞赛通知](https://cxcy.aust.edu.cn/jstz.htm) | 7 | 沿用已有 133 条 | 213 |

学院官网来自[安徽理工大学教学单位](https://www.aust.edu.cn/jgsz/jxdw.htm)。三所新学院均由本机实际抓取。电气学院列表还包含 1 条指向校内另一个部门站点的置顶链接，依照来源同主机策略跳过。计算机学院初次遍历有 4 条旧 PDF 阅读器页面解析失败，支持该页面结构后全部恢复。全文仅有公开 PDF 或图片时，接口返回空正文及文件链接，保留官方公告页，采集过程只提取链接。测试样例来自真实官网 HTML 的最小结构片段。

登记新来源时，通过后续 Flyway 迁移向 `notice_source` 写入 `code`、`name`、`college_id`、`base_url`、`list_url`、`selectors` 和 `enabled`。栏目和详情使用来源的同一个官网 HTTPS 主机。选择器包括 `row`、`link`、`title`、`date`、`date_pattern`、`next`、`body`、`attachments`，以及按站点验证后启用的 `body_media`、`table_cells`。日期正则命名分组为 `year`、`month`、`day`。以真实 HTML 测试栏目、分页和详情后再启用。

`crawl_interval_seconds`、`full_interval_seconds`、`max_pages`、`full_max_pages`、`request_interval_seconds` 默认分别为 3600、604800、2、30、1。调度器读取启用状态及时间，robots 所要求的更长访问间隔仍生效。例如将一个来源的近期检查调整为两小时可以按来源 code 执行以下变更。新的间隔在下一次运行计算到期时间时生效。

```sql
UPDATE notice_source
SET crawl_interval_seconds = 7200, updated_at = CURRENT_TIMESTAMP
WHERE code = 'aust_jsj';
```

## 启动、手动同步与计划任务

已有 PostgreSQL 容器可直接启动。新环境应先注入 `AUST_DB_PASSWORD`，再运行 `docker compose up -d postgres`。本机 Java 服务启动时自动迁移。

```powershell
Set-Location D:\AustAI\backend-java\backend-java
docker start aust-ai-postgres
$env:JAVA_HOME = "$env:USERPROFILE\.jdks\openjdk-21.0.2"

# 8081 正在运行时，先通过 notices-local.ps1 -Action Stop 停止该实例。
.\mvnw.cmd '-Daust.artifact-name=backend-java-campus-v11' verify
.\scripts\notices-local.ps1 -Action Start
Invoke-RestMethod 'http://127.0.0.1:8081/actuator/health'

# 按需强制跑近期或深度扫描。省略 Source 会检查所有配置的来源。
.\scripts\notices-local.ps1 -Action Sync -Mode recent -Source aust_jsj,aust_ai,aust_dq
.\scripts\notices-local.ps1 -Action Sync -Mode full -Source aust_jsj

# 导入已有的真实历史快照，不需要重新访问网站。
.\scripts\notices-local.ps1 -Action Import -InputFile D:\AustAI\crawler_output\v1.1-history\aust_jsj\notices.json

# Install 只在首次执行。已安装机器可直接查询状态。
.\scripts\notice-schedule.ps1 -Action Install -TickMinutes 5
.\scripts\notice-schedule.ps1 -Action Start
.\scripts\notice-schedule.ps1 -Action Status
```

Windows 任务 `AustAI-NoticeSync-V11` 已在本机注册并完成首次运行。它每 5 分钟以当前登录用户检查到期来源，使用 Windows 用户保护的服务令牌。任务重复触发时跳过重叠实例。用户重新登录、Java 8081 和 PostgreSQL 可用后，调度会继续恢复本地的未完成任务。不开启交互式 Windows 用户会话的部署可由常驻 Linux/Cron 用户运行采集。可在已有环境注入 `AUST_NOTICE_PROXY`，或给单次命令传无凭据的 `-Proxy` 地址。

```text
*/5 * * * * cd /opt/aust && /opt/aust/.venv/bin/python -m notice_crawler.scheduler --output /var/lib/aust-notices
```

Linux/Docker 需要注入服务令牌，配置可达的 Java 地址，跨主机导入经 HTTPS，并把运行目录挂载为持久卷。当前工作方式为一台执行主机、多来源。自动与手动任务使用同一个本地状态根目录，由操作系统的来源锁保证互斥。进程被终止时锁随句柄释放。若未来要在多台机器同时执行，需先引入跨主机租约。

- `crawler_output/incremental/<source_id>/schedule.json` 保存近期和深度各自的到期时间、退避及待恢复的任务 ID。
- `crawler_output/incremental/<source_id>/<run_id>/` 保存断点、采集结果与任务报告。失败初始退避 5 分钟，加倍到最多 60 分钟。深度任务退避期间仍可执行到期的近期任务。成功提交但回报未确认时重发原报告。
- 只有真实到达末页、详情齐全、导入完成时才更新深度水位。仍有下一页时近期任务只能更新近期水位。源站暂时失败时保留已提交的数据。
- 本机最近一次任务摘要在 `notice_delivery/campus-v11-scheduler-latest.log`。数据库或 Java 暂不可达时，相关回报保存在本地，待服务恢复后提交。

## 公共 API 与 Agent 契约

`GET /api/v1/notices/coverage?collegeId=<id>` 包含学院信息、`configurationStatus` 及各来源。未登记启用来源返回 `NO_SOURCE`，已启用时为 `CONFIGURED`。未知学院 ID 返回 404。省略学院参数返回全校已启用来源，包括未归属学院的创新创业学院站点。V1 `GET /api/v1/notices/sources` 继续返回原有数组，来源字段新增栏目 URL、最近尝试时间、`lastRunStatus`、最近写入计数及固定枚举错误码，选择器和鉴权信息由内部端点提供。

近期和完整覆盖分别返回 `NEVER_SYNCED`、`FRESH` 或 `STALE`。最近失败为 `FAILED` 或 `PARTIAL`，之前成功获取的新鲜数据仍能查询。具有覆盖且 `GET /api/v1/notices` 的 `total=0` 时，才按请求时间范围和覆盖范围解释为未匹配。后续 Agent 可依次查询学院与覆盖、再查公告，看是否需要官方搜索兜底。对于空正文且有文件链接的记录，回复引用官方公告和附件，文件内容需要下一阶段单独获取和验证。

## 正文变更检测

通过 Java 生成比较哈希。比较时统一换行、收敛多余空白及常见中英文标点排版，保留英文词边界、小数及表格行列的语义。存库正文保留提取出的原文和换行。原 V1 哈希在比较时按当前规则重算，没有业务变化时更新比较摘要，保留已有正文和版本。真正的改动及附件增删仍生成版本，历史快照保持可追溯。对于可能改变词、数值或标识符的空白仍保守视为差异。

## 本机验收

- 最终 Java Maven `verify` 通过 229 项（138 单元测试、91 PostgreSQL 集成测试）。Python `python -m pytest notice_crawler/tests -q` 通过 60 项。两个套件均为零失败。

- 三个新来源首次历史导入 **244** 条。分别重导后 **214 / 23 / 7** 条全部未变化，未新增公告。库内共 **377 公告、405 附件**。
- 第一轮真实近期增量为计算机 30 条、人工智能 23 条、电气 7 条，均零新增、零失败。计算机 1 条、人工智能 5 条的正文受表格行列提取调整影响。使用相同采集版本再次访问官网，60 条全部未变化。
- Windows 自动调度首次退出码 0，创新创业学院完成 7 页、133 条完整扫描，0 新增、21 更新、112 未变化。该次执行使用最初的 V1.1 正文规范化。随后加强常见标点与编号周围的排版归一，初次扫描已经保存的版本继续保留。
- 最终构建运行后，手动和定时到期检查各自取得来源锁。同源并发调用跳过已被占用的来源，四个来源合计扫描 100 条，全部未变化。任务最近退出码 0，8081 健康状态 UP。
- 公共 HTTP 已验证四个来源、23 个学院、学院没有来源与有来源无匹配的区分，以及 V1 路由 377 条可用。三所学院均已接入。其他学院尚未登记。

## 文件变更

| 文件 | 改动 |
| --- | --- |
| `src/main/resources/db/migration/V9__notice_source_scheduling.sql` | 在原来源表上增加调度配置及同步状态。 |
| `src/main/resources/db/migration/V10__first_college_notice_sources.sql` | 注册三所学院的已核实站点和独立解析配置。 |
| `src/main/java/dev/austai/backend/notice/NoticeController.java`、`NoticeDtos.java`、`NoticeRepository.java`、`NoticeService.java` | 保留 V1 接口、扩展覆盖/运行状态、内部配置和正文比较。 |
| `src/test/java/dev/austai/backend/NoticeIT.java`、`notice/NoticeNormalizationTest.java` | PostgreSQL/MVC 状态回归及正文、附件测试。 |
| `scripts/notices-local.ps1`、`scripts/notice-schedule.ps1` | 8081 启动、来源同步及 Windows 定时任务。 |
| `notice_crawler/crawler.py`、`import_client.py`、`pipeline.py` | 来源解析、多模板 PDF、表格、采集与同步复用。 |
| `notice_crawler/scheduler.py`、`source_lock.py` | 到期策略、失败退避、断点续跑及同一来源锁。 |
| `notice_crawler/tests/test_multisource.py`、`tests/fixtures/v11/` | 真实 HTML 回放、来源隔离、锁、重启及重试测试。 |
| `docs/campus-data-v1.1.md`、`docs/campus-data-v1.md`、`notice_crawler/README.md`、两个 `AI_CHANGELOG.md` | 交付文档、运行说明与项目记录。 |
