## 2026-11-19 — Independent notice collector (partial)
- Request: Diagnose networking and implement tested public notice collection.
- Clarifications: None required.
- Scope: Added notice_crawler and crawler_evidence; existing Java and test.py unchanged.
- Change chain: CLI -> robots -> rate-limited Session -> configurable HTML parser -> deduplication -> JSON/JSONL.
- Files: notice_crawler/__init__.py package; crawler.py client/parser/orchestrator/export/CLI; selectors.json real list selectors; requirements.txt dependencies; tests/test_crawler.py local tests; README.md deployment and limitations; crawler_evidence/diagnose.py and logs/captured HTML diagnostics; crawler_output/live and replay artifacts.
- Decisions: TLS verification on; robots failure stops collection; unknown detail selectors not guessed; tests explicitly distinguish real list and synthetic detail.
- Verification: 10 tests passed; real list GET succeeded intermittently, 20 records replay exported; final live run blocked by robots TLS EOF; detail and two-page live traversal unsuccessful.
- Follow-ups: Restore stable route, verify robots and detail structure, capture real detail fixture, improve canonical deduplication and redirect support before production.

## 2026-11-19 — Notice collector V2
- Request: Proxy protocols, conservative robots caching, real detail parsing, pagination recovery and offline tests.
- Clarifications: None required.
- Scope: Iterated notice_crawler; no Java changes.
- Change chain: CLI proxy -> verified TLS Session -> cached robots/per-hop checks -> real list/detail parsing -> verified identity deduplication -> atomic page checkpoint -> failed-detail repair -> JSON/JSONL.
- Files: crawler.py transport/cache/redirect/model/recovery/repair; selectors.json verified detail variants; requirements.txt SOCKS dependency; tests/test_crawler.py repeated-page expectation; tests/test_v2.py transport/cache/real detail/identity/recovery tests; README.md commands and limits. crawler_evidence/v2 holds probes, execution helper scripts, response captures and logs. crawler_output/v2 holds checkpoints, run reports, final exports and summary.json.
- Decisions: HTTP/HTTPS/SOCKS5/SOCKS5H explicit modes; six-hour robots cache; fail closed on expired/unknown rules; no TLS verification bypass. Derive verified identity from observed page _jsq_ metadata, never infer path numeric equivalence. deadline remains null. Repair failed detail records only, preserving original errors in earlier artifacts.
- Verification: 29 tests passed. Proxy robots probes 3 per mode: HTTP 1/3, HTTPS 0/3, SOCKS5 0/3, SOCKS5H 1/3 HTTP responses; successes were robots 404. Live seven-page list captured 133 notices; full run 127 successful details and six selector failures; verified alternate templates and repaired all six in two bounded passes. Final 133 complete records, 213 attachment links, JSON/JSONL equality verified. Independent two-page retry failed at homepage TLS; successful seven-page run includes continuous first two pages. Attachments not downloaded.
- Follow-ups: Network remains intermittent; production monitoring required. Checkpoints are page-granular and may replay current page after interruption. Avoid overlapping runs sharing state/output. Deadline extraction and database integration remain out of scope.

## 2026-11-19 — Notice persistence and incremental pipeline V1
- Request: Import historical notices through Java into PostgreSQL, idempotent updates and incremental execution.
- Clarifications: None required.
- Scope: Added notice_crawler/import_client.py, pipeline.py and tests/test_import.py; existing crawler retained. Java files and migration listed in backend-java/backend-java/docs/notices-v1.md and its AI_CHANGELOG.md.
- Change chain: Crawler snapshot -> Python validation/batched retry -> authenticated Java import -> transactional PostgreSQL -> public query API.
- Decisions: Failures preserve saved content/attachments; complete snapshots synchronize attachments; uncertain commits retried by identity; per-run checkpoint/log and exclusive lock; no scheduled task enabled.
- Verification: Python44 passed; Java137 unit+83 PostgreSQL integration passed. Real historical import133 inserted, repeat133 unchanged; DB133 notices/213 attachments/0 versions, exact title/body comparison. Actual incremental failed three bounded network attempts before API import. API200/400/401/404 verified on8081.
- Follow-ups: Network recovery needed for live incremental acceptance; see Java delivery document for commands, security and identity limits.

## 2026-11-20 — 校园数据平台 V1 同步

- Request: 补齐学院目录与公告查询，现有采集结果支持可恢复增量写入。
- Clarifications: 无需确认。继续通过 Java 服务写入 PostgreSQL。
- Scope: crawler.py 的分页和安全边界、import_client.py 的日期与扫描回报、pipeline.py 的任务恢复。
- Change chain: Python 官网采集 → 原子页面断点 → DTO 与分批请求 → Java 事务及扫描水位 → 公开查询。
- Files: notice_crawler 下 crawler.py、import_client.py、pipeline.py、README.md、tests/test_import.py、tests/test_v2.py。Java 文件及运行方法见 backend-java/backend-java/docs/campus-data-v1.md。
- Decisions: 固定官方 HTTPS 主机并保留代理及 robots。已知公告不触发提前停止。近期扫描和完整扫描分别推进水位。
- Verification: Python 52 项通过。实际直连两页 40 条，26 更新、14 未变化、0 失败。同批重放 40 条均未变化。
- Follow-ups: 尚未执行真实完整历史扫描及定时任务。

## 2026-11-20 — 公告多来源调度 V1.1

- Request: 自动同步多个学院官网，独立失败恢复和覆盖状态。
- Clarifications: 无需确认。配置以 Java 提供的 PostgreSQL 注册表为准。
- Scope: crawler.py、import_client.py、pipeline.py；新增 scheduler.py、source_lock.py、test_multisource.py 与真实站点最小样本。运行文档见 backend-java/backend-java/docs/campus-data-v1.1.md。
- Change chain: 到期检查 → 按来源互斥 → robots、列表、详情、页断点 → Java 导入和结果回报。
- Decisions: 每种模式独立节奏与退避，同一主机的持久目录完成恢复。公开 PDF/图片链接只提取元数据。保留历史 V1 手动入口。
- Verification: 60 项 Python 测试通过。联网完整采集三个学院共 244 条，计算机学院四个旧阅览器页面已恢复。重放 244 条且重复近期联网采集 60 条均未变化。Windows 计划任务已运行并验证了创新创业学院整站任务。
- Follow-ups: 其余学院待登记，电气站点跨主机置顶引用在范围之外。

## 2026-11-20 — 校园公告 Agent V1.2

- Request: 通过自然语言读取 Java 公告、学院目录和覆盖状态，输出有官方来源的结构化答案。
- Clarifications: 无需确认。默认最近 30 天，Asia/Shanghai，V1.2 会话标识只回传。
- Scope: 新增独立 ai-service、FastAPI、LangGraph、业务工具、模型编排和测试。沿用原 Java 服务和爬虫。
- Change chain: 问题 → 日期与学院解析 → 来源覆盖 → Java 分页和可选详情 → 校验与模型编排 → 有引用的 JSON 响应。
- Files: ai-service 下的 README.md、pyproject.toml、.env.example、.gitignore、app/main.py、config.py、schemas.py、clients/java.py、clients/model.py、tools/campus.py、agent/query.py、state.py、graph.py、answer.py、包初始化文件及 tests/conftest.py、test_agent.py、test_live.py。
- Decisions: Java 查询按标题匹配，模型仅接收 ID、日期与证据计数。模型输出限版式及候选 ID。默认连接池复用、固定只读路由和分请求工具预算，学院无来源与无匹配独立。
- Verification: 40 模拟/离线、5 真实 Java、229 原 Java、60 原爬虫测试通过。8001 手工 HTTP 验证了三学院、材料学院、已接入栏目、竞赛日期筛选和带附件详情。DashScope 与 OpenAI 的现有凭据返回 401。配置在线模型的联调保持真实 Java 引用并以模板降级。
- Follow-ups: 使用可用的模型服务凭据跑 live_llm。当前本机服务使用模板模式；会话持久化及 SSE 留到后续阶段。

## 2026-11-20 — AUST AI Android MVP

- Request: 用 Expo、React Native、TypeScript 交付可安装的校园公告移动端，从自然语言问答进入原生详情和官网原文。
- Clarifications: 无需确认。会话历史保留在本次应用进程内。
- Scope: `android-app` 包含首页、AI 对话、公告筛选和分页、公告详情、原生浏览器交接以及 Android 本地与生产连接配置。
- Change chain: Android 页面 → Agent 问答或 Java 公告查询 → 验证引用与详情 → 原生列表、详情与浏览器。
- Files: `android-app/README.md` 列出入口、四个页面、API 契约与类型、原生网络插件、资源、依赖及测试脚本。
- Decisions: Java 开发连接走 ADB reverse 以满足既有回环 Host 检查。模拟器的 Agent 使用宿主机映射，真机的 Agent 使用 USB 转发。正式配置强制 HTTPS 并使用独立包名。
- Verification: 类型检查、移动端 11 项（含真实 HTTP）、Java 229 项、FastAPI 45 项、原采集器 60 项通过。已安装并验证双架构独立 APK。Android 15 模拟器查到真实计算机学院公告，读取第 183 条附件详情及第 176 条正文，向 Chrome 发送第 183 条官网链接。材料学院列表及问答均返回 NO_SOURCE。学院与关键词联合查询 14 条并成功加载第 2 页。
- Follow-ups: 实际 USB 真机和正式 HTTPS 部署需要对应设备及地址。本轮沿用 FastAPI 模板模式。

## 2026-11-20 — AUST AI V1.3 模型发布候选与部署基线

- Request: 接入真实模型，验收 Android 兼容与生命周期，交付可验证的 HTTPS 部署配置。
- Clarifications: 采用单机试用部署和管理员发放的个人试用账号。已测两个供应商的本机凭据均被官方端点拒绝，未连接 USB 真机。
- Scope: FastAPI 模型适配器与显式生产响应、Android 试用登录和交互、Docker Compose 与 HTTPS 网关。复用现有 Java 公告业务、LangGraph 确定性选路、数据库迁移及采集结果。
- Change chain: Android → HTTPS 与试用鉴权 → Nginx 白名单和限流 → Java 或 FastAPI → 可信数据与有限模型编排 → 校验、引用和明确降级。
- Files: `ai-service/.env.example`、`.dockerignore`、`README.md`、`pyproject.toml`、`app/config.py`、`app/main.py`、`app/schemas.py`、`app/agent/{answer,graph,state}.py`、`app/clients/model.py`、`tests/{test_agent,test_model,test_live}.py`；`android-app/{App.tsx,app.config.ts,package.json,package-lock.json,README.md}`、`src/{api.ts,network.ts,ui.tsx,ChatScreen.tsx,GatewaySignIn.tsx}`、`tests/mobile.test.ts`、`tests/android/lifecycle.py`；`deployment/{.env.example,.gitignore,agent.Dockerfile,compose.yaml,nginx.conf,proxy-headers.conf,postgres-init.sh,README.md,smoke.py,java/Dockerfile}`。
- Decisions: 供应商只接收有限的数字、日期等派生字段。生产模型失败使用 `DATA_ONLY` 保留经核验的结果。一个模型调用包含总时限、并发、每日请求上限、输出 Token 上限及安全用量日志。Android 试用凭据保留在当前进程内，只发往同源 HTTPS。只有 Nginx 的 TLS 端口对外，PostgreSQL 使用内部网络并为 Java 提供非超级用户。
- Verification: Java 229、FastAPI 56（含 5 真实 Java）、采集器 60、Android 12 和 TypeScript 检查通过。DashScope 与 OpenAI 真实模型各两例均因 401 失败，Java 公告和引用仍核验通过。隔离 Compose 验证健康检查、TLS、401、429、白名单、非超级用户和拒绝明文。Android 15 独立 APK 验证公告流程，小屏长输入、取消、后台、模拟超时与恢复、冷启动均通过。生产原生网络配置仅允许加密流量。
- Follow-ups: 提供可用供应商密钥后重跑 `live_llm`，接入 USB 真机进行验收，提供生产域名、可信 TLS、试用账号和发布签名。多实例需要共享预算和账户限额监控。

## 2026-11-20 — AUST AI V2.0 私人课表、二课与原生界面

- Request: 复用已验证教务和二课平台，只读集成个人课表与活动，扩展 LangGraph 并以提供的设计图为视觉参考重做 Android。
- Clarifications: 采用文字要求中的固定五栏布局。课程周视图使用日历日期。实际二课平台 Web 入口待核验，空教室入口提示即将开放。
- Scope: Java V11 和本人课表读服务，沿用学校适配与签名。FastAPI 私人服务图及 Android 五栏和二级页面。Nginx 放行只读二课范围和必要认证。
- Change chain: Android 应用会话 → Java 当前用户或经过 FastAPI 的同一身份 → 教务课表快照及独立二课授权接口 → 手机和 Agent 的可核验数据。
- Files: Java `academic/controller/CampusIntegrationsController.java`、`academic/service/{AcademicLoginSyncService,AcademicSessionService}.java`、`schedule/{entity/CourseSessionEntity,repository/CourseSessionRepository,service/AcademicTimetableService}.java`、`secondclassroom/service/SecondClassroomSessionService.java`、`V11__academic_schedule_coverage.sql`、`AppAuthenticationIT.java`。FastAPI `app/agent/services.py`、`app/main.py`、`app/schemas.py`、`pyproject.toml`、`tests/test_services.py`。Android `App.tsx`、`app.config.ts`、`package*.json`、`README.md`、`src/{AccountScreen,ActivitiesScreen,campusUi,HomeScreen,TimetableScreen,ChatScreen,ui}.tsx`、`src/{api,contracts,network,useRemote}.ts`、`tests/mobile.test.ts`、`tests/android/{smoke,private_fixture}.py`。部署 `compose.yaml`、`campus-integrations.yaml`、`nginx.conf`、`proxy-headers.conf`、`smoke.py` 和项目 `V2-DELIVERY.md`。
- Decisions: 按用户和学期记录日期覆盖，使用版本标记展示最近快照，保留历史行。私人 Agent 不向模型传透应用或学校凭据，使用学校原始时间核对冲突。Android 应用会话在进程内保存，清理时淘汰私人界面。V2 生产网关继续提供试用 Basic Auth 并转换独立应用会话头。
- Verification: Java 230（92 PostgreSQL）、FastAPI 63（含 5 真实 Java）、采集器 60、Android 14 及类型检查通过。Android 15 已安装签名 APK，真实公告和游客流程通过，授权页面另用带标记的 Fixture 验证主要课表和二课读链路。隔离 HTTPS Compose 通过，使用相同已验证的缓存依赖运行 V2 Agent 源码。真实 OpenAI 两项返回 401。
- Follow-ups: 在学生本人授权后验收学校实时课表、二课绑定和记录。确认学校校历边界、官方二课 Web 入口及实体机操作环境，补齐生产构建依赖网络。

## 2026-11-20 — AUST AI V2.0 DeepSeek、当前学期同步与手动加课

- Request: 在原工程中交付真实 DeepSeek 路由、本人当前学期课表与首次异步同步、App 和 AI 加课确认及二课只读。
- Clarifications: 学期 ID 由已验证教务字段决定；日期边界取学校校历。只有显式同步或首次授权需要时请求远程。二课未验证的能力不启用。
- Scope: Spring Boot、PostgreSQL、FastAPI/LangGraph、Expo 以及部署网关；不替换工作数据库或现有开发进程，不修改公告采集器。
- Change chain: Android → DeepSeek 工具计划 → LangGraph 参数及意图校验 → Java App 身份 → 当前学期快照、二课已授权只读、公告查询或手动草稿 → 用户确认才保存。
- Files: `V2-CURRENT-DELIVERY.md` 有完整文件、数据库、API、工具与 APK 证据清单。主要新增 V12/V13、`CurrentScheduleSync`、`ManualCourseService`、`SecondClassroomSnapshots`、`agent/deepseek.py`、`ManualCourse.tsx`。
- Decisions: 同步作业和学校调用分离，数据库围栏防重复；官方快照与手动课次独立；写入只允许本人确认；二课授权及最近读取状态独立；生产 DeepSeek 故障不以模板代替。
- Verification: Java 233、Python 79 非模型 + 4 真实 DeepSeek、采集器 60、Android 14 及类型检查通过。模拟器验证隔离私有流程、真实公告及超时恢复；APK 已验证签名并安装。未授权二课名单读返回 HTTP 200/业务 10001；未用真实学生会话重新验收。
- Follow-ups: 轮换早期诊断暴露的 DeepSeek Key；本人在 App 内完成两平台授权验收。提供核验过的二课入口、生产域名及签名后再发布。

## 2026-11-22 — 真机周课表与二课授权指引

- Request: 修复真机上课表、二课不可用；将课表调整为参考图的七日节次表，沿用 AUST AI 配色。
- Clarifications: 参考图仅用作布局；日期、周次、课程及节次来自现有项目设置和教务数据，不照抄图片内容。
- Scope: 更正整学期课表同步的请求跨度，改造 Android 周表和二课授权入口。不修改数据库结构、学校认证协议和原工作库。
- Change chain: 真机教务授权 → 显式刷新 → Java 逐周请求及日期边界校验 → 完整结果事务发布 → Android 七日固定节次表；二课错误页可直达本人授权表单并显示分类后的错误。
- Files: Java `CurrentScheduleSync.java`、`AcademicLoginIT.java`；Android `App.tsx`、`src/{TimetableScreen,AccountScreen}.tsx`、`src/{api,timetableGrid}.ts`、`tests/mobile.test.ts`、`tests/android/private_fixture.py`；真机测试 APK `android-app/artifacts/AUST-AI-V2.0-phone-grid.apk`。
- Decisions: 旧真机测试在教务登录成功后只收到第一教学周的实际课次，不能用这次长区间响应断言整学期无课。改为逐周读取，任一周失败保留上一次快照，不从周规律推测缺失课程。七列同屏，保留手动课程、冲突、点开详情和切周不重拉学校数据。
- Verification: Java 233 项、Android 15 项和 TypeScript 通过，真实 Agent 可选契约未启用。Android 模拟器通过网格、周切换、手动和 AI 确认、二课隔离数据全流程。APK 验签并安装到真机；新版 Java 在原隔离测试库上启动。
- Follow-ups: 已提醒用户重新授权后触发一次课表同步，以替换旧版仅第一周快照，并用独立二课密码重试。两平台新版真实个人数据仍以该次复测为准。

## 2026-11-22 — 旧课表补同步、滑动换周和授权状态

- Request: 核查真实账号课表误显示无课、左右滑切周、二课连接与 AI 类模板回复。
- Clarifications: 用户确认此前未单独授权二课，随后在真机完成授权。
- Scope: Java 以 V14 区分旧覆盖标记与真实逐周快照；Android 支持横向切周、二课授权引导和模型状态；测试 Agent 显示规则模式。原数据库与凭据不迁移。
- Change chain: 教务授权 → 旧成功记录触发后台逐周同步 → 事务提交已核验快照 → 手机读取七天课表；横向手势只切换本地日期范围。二课页先读应用绑定状态，无绑定时进入独立授权表单。
- Files: Java `CurrentScheduleSync.java`、`CampusIntegrationsController.java`、`SecondClassroomAuthController.java`、V14、`AcademicLoginIT.java`、`AppAuthenticationIT.java`；Android `src/{TimetableScreen,ActivitiesScreen,ChatScreen}.tsx`、`src/timetableGrid.ts`、`tests/mobile.test.ts`、`tests/android/private_fixture.py`；Python `app/main.py`、`tests/test_services.py`。
- Decisions: 不删除旧课次；旧覆盖不能证明没课。逐周结果完整提交后再标记已核验，避免重复同步。模型关闭时在 UI 明示，不使用未确认轮换的旧密钥；二课诊断只记录安全结果码。
- Verification: Java 234 项、Python 74 项离线、Android 16 项与 TypeScript 通过；模拟器实测左滑、右滑、课程详情和二课独立授权。已安装并启动真机版；真实教务补同步写入多周课次，原误报为空的日期范围有数据；真实二课状态为 ACTIVE。
- Follow-ups: 替换服务端 DeepSeek Key 并单独实测模型；正式上架与工作数据库升级不在本轮操作范围。

## 2026-11-22 — 真机切换 DeepSeek 正常模式

- Request: 启用已配置的模型 Key，连通真机测试所需的教务、二课、公告及智能加课。
- Clarifications: 使用已授权的本地真机测试环境，不进行真实报名、签到或未确认的课程写入。
- Scope: 切换测试 Agent 到 DeepSeek 生产模式；从已采集官方记录补齐隔离公告库；稳定明确加课请求的工具路由。
- Change chain: Android USB → FastAPI DeepSeek → 固定 Java 工具 → 已授权教务/二课或公告库；明确给出日期和时段的加课请求 → 仅允许提取草稿 → 安全校验 → 手机确认。
- Files: `ai-service/app/agent/deepseek.py` 新增草稿路由约束；`ai-service/tests/test_deepseek.py` 校验工具选择。
- Decisions: 明确加课请求的模型工具限于草稿，普通聊天和组合查询保持自动路由；不发布已有凭据、校园私有数据或原始模型日志。
- Verification: Python 83 条通过、旧供应商可选测试 2 条跳过；真实 DeepSeek 普通聊天、工具路由、多工具和加课结构化参数通过；公告来源引用、未授权拒绝验证。用户在真机确认看到课表与二课报名结果。隔离公告库增至 193 条。
- Follow-ups: 在手机上预览或确认一条用户自选测试课程以完成实际写入验收；二课保持只读。

## 2026-11-22 — 校园业务、DeepSeek 工具编排与移动入口

- Request: 盘点真实校园接口，整合教务、二课、公告和校园服务，支持自然语言查询与追问。
- Clarifications: 使用用户提供的本地 DeepSeek 配置。仍由本人授权教务和二课。
- Scope: Java 业务读取、FastAPI 工具与模型回答、Android 详情和服务导航、网关、验收证据。公告库未重新导入。
- Change chain: Android 聊天或专页 → DeepSeek 选工具 → LangGraph 校验、并行和有依赖的读 → Java 当前会话与校园数据 → DeepSeek 整理及 Android 可核验卡片。
- Files: CAMPUS-API-INVENTORY.md、CAMPUS-UPGRADE-DELIVERY.md 列出 Java、Agent、Android、网关及测试文件。
- Decisions: 条件查询先核验课表。教室最多检查四栋。上下文按应用会话隔离，内存保留 15 分钟。二课报名和取消入口返回 403。加课只生成草稿，确认一直由 App 发起。
- Verification: Java 230、Python 89（含真实 DeepSeek）、Android 17（含真实 Java 与 Agent）、采集器 60 项通过。测试库升级读取 193 条。真实多轮公告详情验证同一 ID 和正文，模拟器验证官方服务和公告详情。真机传输成功后 USB 多次断线，未收到安装成功确认。
- Follow-ups: 恢复 USB 并在真机由本人授权后验证私有流程。其余未知学校接口及覆盖边界见交付报告。

## 2026-11-22 — 补齐按钟点、名称和报名截止日的查询

- Request: 先完成功能，暂停真机测试。
- Clarifications: 真机安装和验收暂停。截止日仅使用带年份、无歧义的官方正文。
- Scope: 指定钟点查课、按节次核对课表后再找教室、按名称查活动与培养方案要求、二课本人记录分页、公告正文截止日筛选与移动端日期展示。
- Change chain: DeepSeek 业务意图 → 带约束的查询参数 → Java 本人数据和学校节次、公告正文 → 筛选或追问 → 模型整理、Android 引用和结果。
- Files: CampusController.java、nginx.conf、ai-service/app/agent/{campus_domains,deepseek,query,services}.py、app/schemas.py、tests/test_campus_upgrade.py、android-app/src/{ChatScreen,NoticesScreen}.tsx、src/contracts.ts。
- Decisions: 对课表使用半开区间重叠。近期二课使用平台分页，拒绝把独立课表的日期套在活动上。公告仅在读取的正文中核实未来 14 天截止日，保留覆盖状态。
- Verification: Java 230、Python 98（含真实 Java 与 DeepSeek，两个其他供应商可选测试跳过）、Android 17 和类型检查通过。新版 APK 验签通过，真实公告库仍 193 条。按用户要求未执行后续真机操作。
- Follow-ups: 真机与本人授权端到端验收、缺证据的学校接口见交付报告。

## 2026-11-23 — 校园助手回答与教室排课体验 V1

- Request: 修复“当前明德楼一楼的空教室”时间与楼层过滤，改善结果组织和 Android 消息显示。
- Clarifications: 用户选择先完成开发和自动化测试，真机操作推迟。
- Scope: Python Agent、Android 对话与教室页、结果契约和自动化。Java 路由、数据库和授权沿用。
- Change chain: Android 问题 → DeepSeek 工具选择 → 已配置学校节次和教室占用 → Python 确定性时段/楼层筛选 → 可核验的摘要和原生网格。其他业务继续使用 DeepSeek 整理证据。
- Files: AUST-AI-回答与空教室体验-V1.md 列出每个修改文件和原因。
- Decisions: 统一北京时间。当前查询要求两分钟内的读取时间，跨节和空白时段保守处理。相邻节次可分组，课间开放仍未知。Markdown 链接仅由已核验来源提供。
- Verification: Python 110 项通过（2 项可选跳过），Android 20 项与类型检查通过，APK 已验签。实际 Java 和 DeepSeek 公告引用、追问及匿名拒绝通过。模拟器使用 Fixture 验证校园目录、网格、键盘发送、Markdown 和房间详情。
- Follow-ups: 本人授权后的实时教室数据与实体手机验收待用户恢复。

## 2026-11-26 — 校园 Agent 升级（自动化验收）

- Request: 在现有工程依次完成审计、二课报名、学院公告、独立意图识别、短期/长期记忆及 Android 交互，实际实现并测试。
- Clarifications: 用户明确不需要真机测试；真实报名和用户数据覆盖使用隔离环境或 Mock 验证。未安装到设备、未执行真实学生报名、未部署到原运行环境。
- Scope: 增加认证后的确认报名与防重复、19个学院公告来源、独立意图节点、显式偏好管理、Redis上下文与检查点、Android报名及记忆入口；保留原双后端和既有工作树。
- Change chain: Android问题 → 身份隔离上下文 → Intent Recognizer → 本人偏好 → 固定工具 → Java认证和校园数据 → 可核验回答；Android活动预检 → 用户确认 → Java参与记录校验/事务锁/幂等 → 学校提交与回查；公开学院列表 → 详情解析 → 隔离公告入库与重放去重。
- Files: Java SecondClassroomActivityService.java、SecondClassroomOperationRepository.java、SecondClassroomFailure.java、SecurityConfiguration.java、memory/{MemoryService,MemoryController}.java、V15/V16/V17迁移，负责报名与长期记忆；SecondClassroomIT.java、MemoryIT.java、NoticeIT.java、AcademicLoginIT.java负责回归及消除测试异步竞态。Python app/agent/{intent,memory,checkpoint,conversation,deepseek}.py、app/{main,config}.py、pyproject.toml、.env.example及 tests/{conftest,test_intent,test_memory,test_checkpoint,test_recommendations,test_deepseek,test_campus_upgrade,test_live}.py负责识别、记忆、编排与验证。采集 notice_crawler/{source_audit,verify_sources,crawler}.py、tests/test_source_audit.py、crawler_evidence/agent-upgrade负责公开来源证据与日期解析。Android src/{ActivitiesScreen,MemoryPanel,AccountScreen}.tsx、src/{api,contracts,enrollment}.ts、tests/enrollment.test.ts负责确认流程和真实状态。deployment/{verify_agent_upgrade.py,compose.yaml,nginx.conf}负责隔离验收、Redis配置和路由。逐阶段职责、接口和证据索引见 AGENT-UPGRADE-DELIVERY.md；审计见 AGENT-UPGRADE-AUDIT.md；逐学院覆盖见 COLLEGE-SOURCE-INVENTORY.md；相关README及二课API文档同步更新。
- Decisions: 模型不执行报名写操作；ACKNOWLEDGED不冒充审核通过；未知结果阻止自动重试；相同活动历史受理和当前参与记录均阻断重报。只保存用户明确授权且可从原话定位的偏好；长期记忆归属由Java认证决定。检查点不序列化Runtime与凭据；带身份历史使用前重核登录。公告保留拒绝访问证据，不编造入口。新增来源遇现有code不覆盖。
- Verification: Java完整verify 239通过，0失败/错误/跳过；Python离线及独立Redis 110通过（14个可选在线用例未纳入），真实DeepSeek对话/课表/多意图/加课草稿4项及记忆保存/读取/删除3项通过；采集器62通过；Android22通过、1个可选在线契约跳过，类型检查通过。隔离Java/PostgreSQL/Redis/Agent验证跨会话、用户隔离和精确删除，20份官方样本导入后重放均unchanged，23个来源。APK release构建与v2验签通过；产物 android-app/artifacts/AUST-AI-Agent-Upgrade-test.apk，采用开发签名与HTTPS网络配置。早期Docker未运行、Gradle下载和Java测试异步竞态导致检查失败，恢复环境/使用本机缓存/修正测试等待后最终复测通过。未进行真机测试或真实校园写入。
- Follow-ups: 体育部通知列表未确认；学校审核状态数值枚举和部分参与限制仍待可靠证据；真实报名验收未做。新来源仅完成样本验证与隔离导入，未全站历史采集或发布持续调度。检查点尚无用户恢复任务入口；记忆写入与其他业务混合请求需拆开确认；取消报名及取消后的重新报名仍未开放。完整边界和证据见交付文档，不将自动化结果表述为线上全场景验收。

## 2026-11-26 — 项目上下文工程 V1

- Request: 建立持久化、分层、按需加载、跨会话可恢复的项目知识体系，减少无目的重复探索。
- Clarifications: 仅文档与上下文规则；不开发或重构业务、不改数据库/接口、不提交推送Git；延续无需真机测试。
- Scope: 新增根与5个核心模块AGENTS，5份核心知识文档、5份模块说明及1份验收报告；4份既有README增加导航，历史专项报告保留。完整文档职责与尺寸见 docs/CONTEXT_VALIDATION.md。
- Change chain: 根AGENTS选范围 → CURRENT_STATE恢复点或PROJECT_MAP关键词行 → 子模块AGENTS/说明 → 指定源码符号及调用者 → 对应测试/配置 → 只维护变化事实。
- Files: AGENTS.md；backend-java/backend-java/AGENTS.md、ai-service/AGENTS.md、android-app/AGENTS.md、notice_crawler/AGENTS.md、deployment/AGENTS.md；docs/{PROJECT_MAP,ARCHITECTURE,CURRENT_STATE,DECISIONS,API_CONTRACTS,CONTEXT_VALIDATION}.md；docs/modules/{JAVA,AGENT,ANDROID,NOTICES,OPERATIONS}.md；ai-service/README.md、android-app/README.md、notice_crawler/README.md、deployment/README.md；本记录。
- Decisions: 真实Java/Git根为内层backend-java；用文件+符号定位代替易过期行号；索引按关键词取行，不默认加载全部知识页。测试结果区分原报告实测记录、本次证据复核与未验证；现有专项手册只链接不重写；允许必要时逐级扩查。
- Verification: 文档本地路径与46个索引符号核验；用二课重复报名进行7个源码/测试文件的定向定位演练；对257个源文件/配置指纹检查仅文档变化；敏感值模式检查。已读取旧Java/Python/采集器XML汇总，不把读取证据声称为本次运行测试。最终统计与尺寸见 [上下文验收](docs/CONTEXT_VALIDATION.md)。
- Follow-ups: 当前部署、真实数据库/校园状态未探测；根/Agent/Android未发现Git根，远端同步策略尚未确定。本轮不初始化仓库；实际业务限制继续在CURRENT_STATE和既有交付文档维护。

## 2026-11-26 — 一键启动与停止 Android 真机联调

- Request: 提供可双击的一键真机测试启动工具。
- Clarifications: 以当前工程为基础准备工具；本轮验证构建和本机服务，不向实体手机安装、不执行真实登录或报名。用户运行启动入口后会安装并打开USB本地测试版。
- Scope: 新增Start-Phone-Test.cmd、Stop-Phone-Test.cmd、deployment/phone_test.py、deployment/test_phone_test.py、deployment/phone-test-verification.json；重写AUST-AI-启动与真机测试.md为一键说明。更新根/Android AGENTS、PROJECT_MAP、CURRENT_STATE、OPERATIONS及历史验收快照说明；android-app/.gitignore增加.phone-build。未提交或推送Git，未变更业务接口或迁移脚本。
- Change chain: 双击 → 检查唯一已授权实体手机 → 源码/产物哈希构建缓存 → 独立Docker PostgreSQL/Redis → Windows DPAPI解密本机配置 → Java迁移/健康与Agent启动 → 公开样本去重导入 → USB映射 → install -r → Activity启动确认。停止仅处理标记匹配的进程及所有权标签匹配的容器。
- Decisions: 不复用或升级旧工作/测试库；首次需在独立环境登录。只用公开已捕获样本初始化公告。学校与模型调用在默认用户启动时启用，但脚本不提交个人操作；烟测显式关闭二者。保留数据库卷和DPAPI配置，重复启动复用健康服务。安装失败不自动卸载或清除App数据。原生构建使用同磁盘独立.phone-build目录，避免工作区文件锁及跨磁盘Gradle路径限制，现有命名APK保留。
- Verification: 9项无设备测试通过；包含授权/多设备/模拟器、映射失败、安装失败不重试/不卸载、启动确认、容器/进程所有权及数据库就绪。实际构建USB APK并校验本地包名和签名；实际Java/PostgreSQL/Redis/Agent烟测通过，迁移到V17，20条公开公告导入，停止后重启仍20条；重复启动复用健康服务。实际验证Windows进程身份匹配与终止、DPAPI创建/读回和现有模型配置读取，未发送模型请求。最终停止本轮服务并保留独立测试数据。证据见deployment/phone-test-verification.json。
- Follow-ups: 未进行实体手机安装或业务验收，安装提示仍需用户在手机允许。首次构建遇PowerShell安全模块冲突，已改用Windows ProtectedData；原生目录文件占用与跨磁盘构建失败，改为同磁盘隔离目录后构建通过；排错期间原工作区生成的原生目录已恢复production配置。20条公告仅样本，不代表最新全量；真实校园授权/模型可达性需用户在App验证。构建缓存和日志位于.phone-build及当前用户LOCALAPPDATA/AustAI/phone-launcher，不含明文保存的凭据。

## 2026-11-26 — 竞赛路由与二课报名资格及学时

- 请求。修复竞赛错走二课工具、二课推荐混入无法报名活动、Android 卡片缺学时。增加自动化与真实只读验证。
- 澄清。本轮采用实际工程 D:/AustAI。学校只调用读接口和预检。Android 实体设备验收时未连接，界面由模拟器验证。
- 范围。增加明确意图的服务端工具分流、官方竞赛证据提取、Java 推荐查询及报名复核、Android 学时卡片。沿用现有 Java 认证、公告库、Agent 和报名防重。
- 数据流。Android 提问 → Agent 固定竞赛或二课读工具 → 官方公告证据检索或 Java 当前身份与平台资格判断 → 结构化统计、来源与卡片。Android 预检 → 用户确认 → Java 重新读取详情、本人记录和个性化列表 → 防重与提交。
- 文件。Java SecondClassroomModels、SecondClassroomAdapter、SecondClassroomReadController、SecondClassroomReadService、SecondClassroomRecommendations、SecondClassroomEligibility、SecondClassroomActivityService、SecondClassroomFailure 及 SecondClassroomIT、SecondClassroomWorkflowTest。Python activity_intents、intent、deepseek、competition、query、graph、state、services、activity_results、schemas、main 及 tests/{conftest,test_deepseek,test_services,test_recommendations}.py。Android App、ActivitiesScreen、ChatScreen、activityPresentation、api、contracts 及 activityPresentation.test.ts。同步 API_CONTRACTS、PROJECT_MAP、CURRENT_STATE。
- 决策。列表与详情均实测提供 classifyName 和 hours，现有样本的学时类别 ID 留空。definedHours 与 hours 分别保留。列表前两页、最多八次详情、四路并发，详情轮次四秒预算。资格、名额、参报记录和报名时间使用新鲜数据。排除活动计数互斥，原因计数可重叠。官方截止日期仅使用正文明确证据，纯获奖公示被排除。
- 验证。Java 135 单元和 103 集成全部通过。Python 124 通过，1 跳过，14 个可选在线用例未纳入。Android 25 通过、1 个可选用例跳过，类型检查、APK 构建和 v2 验签通过。隔离环境真实名单 324 项，评估前 80 项得到 8 可报名、71 排除、1 未确认，Agent 只发 8 张卡片，Android 契约读取八条真实学时。最新官方栏目 20 条中导入 7 条实测样本，其中 6 条取得正文。真实竞赛查询 3 条、计算机比赛 1 条、混合查询 3 条公告加 8 张二课卡片，无命中竞赛不走二课。真实只读预检通过，报名操作记录为零。模拟器用演示数据验证双类别显示、默认隐藏及排除项无报名按钮。产物见 android-app/artifacts/AUST-AI-Activity-Routing-test.apk 和 activity-routing-card-emulator.png。原运行 JAR 被占用时改在隔离目录完成构建与回归，既有服务保留。
- 后续。实体手机、线上部署和真实报名提交待验证。上游专业限制细分、类别 ID、多学时结构和学时发放条件尚无完整真实样本。当前聊天入口返回完整 JSON。

## 2026-11-26 — 修复真机启动器的 Java 打包文件占用

- 请求。按启动失败日志修复 Start-Phone-Test.cmd 对应的联调流程。
- 澄清。复用原启动入口和授权设备。原 8080 服务继续运行。
- 范围。deployment/phone_test.py 在启动器临时目录打包 Java，保存独立的缓存 JAR。deployment/test_phone_test.py 增加隔离构建回归。更新真机启动说明。
- 数据流。启动器复制 Maven 配置、包装器和主源码 → 在独立目录完成打包 → 验证和缓存 USB APK → 启动独立联调服务 → 通过 USB 安装并打开本地测试版。
- 决策。正式工程的 target 和原运行进程不参与联调打包。构建缓存指纹覆盖 Maven 包装器与配置。
- 验证。10 项启动器测试通过。在原 JAR 被占用期间从实际启动路径成功打包 Java、构建并验签 APK。独立 Java 和 Agent 均 UP，公开样本导入 20 条，原 8080 健康。复跑确认复用已签名 APK 和现有联调服务。
- 后续。手机在安装阶段断开 USB 调试，重连后仍未获得稳定的授权连接，最新版 APK 安装及打开尚未确认。联调服务保留待复连。

## 2026-11-26 — Android 首页布局与悬浮助手

- 请求。移除校园欢迎 Banner，首页直接展示当天课程和纵向活动卡片，保留六个快捷入口和现有导航。
- 范围。仅修改 Android 展示和测试。HomeScreen.tsx 负责布局与数据读取，App.tsx 接入应用登录状态，HomeAiAssistant.tsx 放置悬浮图像，homePresentation.ts 按现有模型映射课程和活动。assets/home-ai-robot.png 是随包发布的透明图像。更新 homePresentation.test.ts、既有模拟器测试的首页断言及 Android 说明。
- 数据流。应用身份 → 既有课表、二课列表及公告 GET → 首页呈现。快捷入口、课程行、活动卡片和机器人分别打开原页面。首页复用原同步策略和活动报名预检。
- 决策。课表区分加载、空、未同步和读取失败。二课列表保留活动广场浏览语义，卡片显示课程地点和活动字段的已发布值。活动地址提供明确线上平台或实体场地时显示对应形式，其余留为待确认。窄屏初检发现机器人覆盖活动入口，改为在导航上方保留独立悬浮区。
- 机器人由内置图像生成功能生成。提示词为“One original cute blue and white 3D campus AI assistant robot, app UI floating button mascot PNG cutout. Full body clearly visible from antenna to both feet, front three-quarter view, big rounded glossy navy blue screen with two luminous cyan eyes and a small cheerful smile, polished porcelain white shell, cobalt blue ear caps and joints, compact rounded feet, one small friendly raised hand. High-end soft 3D product render with cool soft highlights, clean bold silhouette readable at 64 pixels. Centered square composition with very small edge margins. Transparent background with no panel or floor, no words or letters, no logo, no separate props, no cast shadow beyond the silhouette.”
- 验证。类型检查通过，30 项测试通过，1 项可选在线用例跳过。Android 本地 release APK 构建和 v2 验签通过。使用明确标注的演示数据在 1080×2400 与 880×1950 模拟器检查 0、1、多节课、课表未同步和读取错误、活动长名称、多状态字段、六个入口和五个底栏。最终安装包复验滚动区、机器人和导航边界，两个屏宽均无覆盖。正常动画设置下测得 11 像素上下位移。APK 和三张截图位于 android-app/artifacts。
- 后续。真实校园账号的首页界面以实际登录后的平台数据为准。本轮用模拟器验证界面。课表仅有 classroom 地点文本，当前二课列表未提供可靠的独立活动形式或在线平台字段。

## 2026-11-27 — 意图路由、学业成绩中心与图文批量加课

- 请求。修复错误工具路由、多轮加课失败和分散的成绩卡片，完成成绩中心、图文批量加课及验证。
- 澄清。按 D:/AustAI 的实际多模块工作区实施。使用合成账号、隔离 PostgreSQL 和 Android 模拟器；当前没有实体 USB 设备及用户手写原图。
- 范围。Python 意图白名单、会话草稿、官方成绩汇总与独立视觉 Provider。Java 批量预检、原子确认、防重、来源标记与成绩查询接口。Android 成绩中心、附件和草稿交互、确认后回读及定位。
- 链路。图文 → FastAPI → 已验证会话与结构化意图 → Java 预检 → Android 确认 → PostgreSQL → Android 回读所有日期窗口。教务 kind=all → Java 汇总和明细 → Android 成绩中心／Agent 导航卡片。
- 文件。主文件及职责见 [学业专项交付](docs/ACADEMIC_SPRINT.md)。更新 API_CONTRACTS、PROJECT_MAP、CURRENT_STATE、三端模块说明和 Java AGENTS；V18 管理批量草稿回执及 AI 来源。联调启动器在缺少缓存依赖时拉取构建依赖。
- 决策。保留现有应用认证、会话缓存、课表同步和教育平台边界。时间段不明确时等待用户补足。官方 GPA 字段直接读取；缺官方依据的学年 GPA、入学年份、课程性质保留未知。官方 DeepSeek 视觉模型在 auto 模式下复用已有配置，图片在请求内去元数据、校验后发送，不持久化原图。
- 验证。Java 135 单元及 106 集成通过，含 Agent 经实际 Java HTTP、事务失败回滚和数据库回查。Python 129 离线通过，1 跳过；真实 DeepSeek 5 通过，合成图片识别四组 17 次。Android 31 通过，1 可选用例跳过，类型检查、APK 构建和 v2 验签通过。模拟器核验成绩详情、文本加课、原生相册上传、确认及课表回查。启动器 10 项测试通过。
- 待验收。用户原始手写图、实体手机和真实教务账号；本轮未部署或写入真实账号／生产库。

## 2026-11-27 — V1.3 课程生命周期、二课及双平台登录

- 请求。完成图文草稿的显式语句确认、取消、撤销与持久化，重构二课浏览及双平台登录，改善悬浮助手。
- 澄清。实际目录为 D:/AustAI。参考图尚未附带，按描述实现收边和恢复。学校私有数据验收使用合成样本。
- 范围。新增 V19 的草稿作废及 AI 课程来源/批次/撤销审计。独立教务和二课表单、设备会话恢复、Agent 授权入口及原查询恢复。活动分页和分类组合筛选、首页原生侧位移。
- 调用链。Android/Agent 明确操作 → Java 验证所有者与原草稿/来源 → PostgreSQL 提交/撤销 → 回读课表。Android ⇄ 活动分页和资格校验 ⇄ 已有学校接口。授权失败 → 专用表单 → 用户原只读问题。
- 文件与决策。见 [V1.3 交付](docs/V13_LIFECYCLE.md)。保留双后端及报名接口。分类标签取自实际活动行，日期按当前上游页筛选，线上线下缺证据时保持未知。
- 验证。Java 135 单元和 108 集成通过，跨服务覆盖确认、同步和撤销。Python 离线 132 通过、1 跳过。Android 33 通过、1 可选跳过，类型检查、构建和 APK v2 验签通过。两个模拟器尺寸验证登录恢复、原查询续跑、机器人动效，窄屏再验组合筛选及平台分别过期。
- 待验收。实体 Android、学校真实账号场景、线上新增筛选和长时性能；未部署生产。

## 2026-11-27 — 真机启动器的 USB 识别和诊断

- 请求。排查 Start-Phone-Test.cmd 一直识别不到荣耀手机的问题。
- 改动。Start-Phone-Test.cmd 转发命令行参数。deployment/phone_test.py 默认在选设备及安装前分别等待最多 25 秒，允许断线恢复、手机授权及短暂探测失败，安装前重新检查同一台实体设备。`--check-device` 只检查 USB，`--wait-seconds` 可调整等待。测试和一键手册同步更新。
- 验证。13 项启动器测试通过。实际运行 CMD 检查入口，并重新构建和验签本地 USB APK，复跑可复用缓存。Windows 在同一 USB 口曾先识别手机，随后报设备描述符请求失败。获得用户授权后重启该手机的 USB 调试接口，Windows 再次报告设备正常，但驱动没有注册可用的调试设备接口，ADB 两种 USB 后端均未枚举出设备。
- 真机复验。经用户同意，安装了已验签的荣耀手机助理。其驱动未匹配手机当前的 USB 硬件 ID。再经用户同意，仅为这台 ADY-AL00 的 WinUSB 调试接口补上标准 ADB 接口 GUID，重启后 Windows 和 ADB 都能枚举设备。排除手机助理 `hwtransport` 占用调试端口后，原 CMD 成功安装和启动。手机安装包 SHA-256 与本地构建一致，主页面在前台，两条 USB 转发及 Java/Agent 健康均已复查。
- 待验收。这里只验证了真机安装、启动和本地连接。真实校园账号及成绩、加课等业务未执行；USB 曾反复断线，长时间连接稳定性尚未验证。

## 2026-11-27 — 腾讯云初始化与部署准备 V0.1

- 请求。完成 Windows 自动 SSH、腾讯云主机检查、Swap、Compose、出站与安全诊断，并准备可重复执行的生产发布工程。
- 澄清。沿用 `deployment/` 的现有基础栈和受控试用网关。V0.1 的业务、迁移、外网入口在后续授权范围。
- 范围。核对现有 SSH Agent、2 GiB Swap、Moby 和 Compose。创建 `/opt/aust-ai` 目录并上传 14 个非秘密配置和脚本。临时运行官方 hello-world 验证容器。
- 链路。Windows SSH Agent → CVM → 主机与出站检查 → 官方内网镜像烟测 → 合并 Compose 生产覆盖并预检查。后续 Android HTTPS → Nginx → Java/Agent → 内部 PostgreSQL/Redis。
- 文件。生产覆盖、可选视觉密钥覆盖与生产样例位于 `deployment/`。`deployment/scripts/` 包含引导、网络检查、生产发布、备份、应用回滚和共享 Compose 帮助。更新部署 README、局部 AGENTS、架构、当前状态、项目索引并新增部署状态、运行手册及项目状态。
- 决策。Docker Hub 直连失败后使用腾讯云官方镜像和经核验的 ECR Public 固定摘要。保持单机回环网关，业务镜像在工作站或 CI 构建，PostgreSQL 17 数据在独立持久目录，Redis 7 只存短期上下文。当前依赖无需 Qdrant。
- 验证。无交互 SSH、RPM 完整性、Swap 启动单元和重复引导、云端 DNS/TLS/HTTP、Docker 镜像拉取及 hello-world 容器实际运行、外网端口、生产配置与发布保护均已核验。工作站固定镜像通过 `nginx -t`，云端无数据库时备份入口退出且清理临时文件。生产容器及数据库卷数量为零。证据见 [部署状态](docs/DEPLOYMENT_STATUS.md)。
- 后续。安全组规则需要控制台或授权只读 API。SELinux 初检禁用，主机防火墙默认放行，需要在公网发布前复核。真实业务、备份恢复、回滚执行和负载尚待验收。

## 2026-11-27 — AUST AI V1.0 云内发布

- 请求。将 AUST AI 完整部署到腾讯云，验证应用、存储、模型和运维，并推进公网 Android 验收。
- 澄清。用户授权在确认无表的新库执行 V1–V19。公网开放条件和获授权的测试账号尚待提供。
- 范围。工作站构建双后端，按不可变摘要发布至 CVM。部署五个服务，启用本地备份和 Redis AOF。导入 8 条公开公告元数据。
- 链路。内部 TLS Nginx → Java/Agent → PostgreSQL/Redis。Agent 访问 DeepSeek 和 Java 公告工具。备份归档 → 独立恢复库。
- 文件。更新 `deployment/compose.production.yaml`、生产样例、双后端 Dockerfile 和镜像检查帮助。新增监控、独立恢复及 systemd 备份服务和计时器。更新架构、项目状态、部署状态和运行手册。
- 决策。修正 PostgreSQL 初始化权限与认证健康检查。Redis 使用密码、独立卷及临时配置 tmpfs。双后端以镜像摘要启动，Nginx 对宿主回环启用内部 TLS。
- 验证。五个容器健康，数据库 V19 和持久性正确。独立恢复库对照 18 张表、49 个索引、19 项迁移、8 条公告。同制品回滚后公告和 DeepSeek 再验成功。证据见 [部署状态](docs/DEPLOYMENT_STATUS.md)。
- 后续。公网域名、备案、证书、入站规则和 Android 真机。认证业务需测试账号。SSE 需单独开发，跨版本回滚和异地恢复待验证。

## 2026-11-28 — 校园助理会话联网

- 请求。继续完善 D:/AustAI 的会话，让用户能查询实时公开信息并调用校园服务。
- 澄清。采用淮南和合肥的城市级天气，默认淮南。学校网站和天气默认开启，全网公众检索通过可选的 Tavily 密钥启用。
- 范围。学校主站查询、图书馆时间、地图、天气与同会话日期和校区追问。公开访问与校内数据查询可以合并在一轮，Android 展示可打开的联网来源。
- 调用链。Android 聊天 → FastAPI 识别公开与校园分句 → 固定公开端点或校园图经 Java → 合并结果及失败状态 → Android 来源卡片。公开搜索摘要使用已返回的有限片段。
- 文件。`ai-service/app/tools/public_info.py` 实现公开工具与限定输入，`main.py` 管理调用和并行结果，`schemas.py` 定义来源和天气上下文，`agent/conversation.py` 保存短追问，`agent/deepseek.py` 显示能力。`config.py`、Agent 与部署环境样例及 Compose 配置开关。Android 的 `ChatScreen.tsx`、`contracts.ts`、`api.ts` 展示并校验来源。更新模块规则、项目索引、接口和状态说明。
- 决策。独立公用 HTTP 客户端只连接固定端点。公开检索输入不带登录令牌和聊天历史。短期天气引用存放在现有会话缓存。失败、拒绝访问和无结果分别返回。
- 验证。Python 离线回归 141 项通过，最终联网与 V1.3 组合回归 16 项通过。Android 类型检查和 34 项测试通过，1 项可选用例跳过。真实官网、图书馆、地图、两地天气、日期追问及 DeepSeek 摘要通过。Compose 配置解析通过。Android 本地 APK 通过 v2 验签，模拟器中两类来源可见，点击图书馆来源后 Chrome 显示该官网地址。证据在 android-app/artifacts。
- 待验收。全网搜索缺少真实 Tavily 密钥，当前证据为模拟服务。未发布腾讯云或使用真实校园个人账号。学校主站索引的返回范围由其上游决定。

## 2026-11-28 — 迁移到上海轻量应用服务器

- 请求。把现有 AUST AI 云上发布迁到新购的上海轻量实例。
- 澄清。用户通过腾讯云终端授权已有 SSH 公钥，并提供了新机主机指纹。目标实际系统为 Ubuntu 26.04 x86_64。
- 范围。迁移 V1.0 五个容器、生产配置、内部 TLS、PostgreSQL 逻辑备份和备份定时器。
- 调用链。旧 CVM 生成并核验数据库归档 → 加密传输到新机 → 空库事务恢复 → Java 校验 Flyway → Agent 经 Nginx 提供受控 HTTPS → 工作站经 SSH 转发验收。
- 文件。更新 DEPLOYMENT_STATUS、DEPLOYMENT_RUNBOOK 和 CURRENT_STATE。新机应用目录 /opt/aust-ai。
- 决策。保留源 CVM 和原不可变镜像。旧 Redis 零项，新机从空卷启动。迁移只使用 HTTPS 回环入口。
- 验证。两个应用归档和数据库归档校验通过，逐表数据摘要一致。五个容器健康，内网 TLS、游客拒绝、23 个学院、8 条公告、DeepSeek CHAT/MODEL、工作站 SSH 转发、定时器和手动备份均通过。新机实际访问学校官网和天气接口成功。
- 待办。APP 备案通过后再处理公网切换与正式 APK。会话联网新版、真实校园账号和手机流量端到端验收属于后续发布。

## 2026-11-28 — 多轮校园助手、通用看图与 V20 部门公告

- 请求。增强短期和长期记忆，完善个人偏好、聊天和校园工具，提供二课原网页入口，接入体育部、研究生院和其他部门的公告。
- 澄清。按 D:/AustAI 工作区交付本地版本。选择学工处、校团委和总务部作为另外三个公告部门。
- 范围。最近 8 轮聊天与可见实体追问，跨会话回复偏好，通用图片问答，课表同步状态、平台连接、助手加课历史、手动课程删除确认入口，二课活动定位和官网跳转，五个部门八个公告栏目。
- 调用链。Android 文字或图片 → Python 判断意图并读取上下文 → Java 核验身份与数据，或由视觉模型读取图片 → 回复、来源链接或操作确认卡片。部门官网 → 现有采集器 → Java 导入 → PostgreSQL → 聊天列表与正文。
- 文件。Agent 的 `main.py`、`schemas.py` 同步路由与响应契约。`memory.py`、`conversation.py`、`checkpoint.py` 处理偏好与短期上下文。`intent.py`、`deepseek.py`、`campus_domains.py`、`services.py`、`course_workflow.py` 处理工具权限和 Java 响应。`vision.py` 解读图片。`notice_departments.py`、`graph.py`、`state.py`、`answer.py`、`query.py` 管理部门来源、日期和查询。`crawler.py` 解析正式列表标题和官方公告视频。`V20__department_notice_sources.sql` 注册来源。Android 的 `ChatScreen.tsx`、`ActivitiesScreen.tsx`、`contracts.ts` 展示图片与二课链接。新增助手验收测试与 Redis 并发测试，更新 Agent、公告、接口、状态及项目索引。
- 决策。对明确的校园请求使用固定工具。第几条公告或活动从本会话已展示的结果解析。持久偏好由用户明确表达，图片数据由视觉模型在请求中处理。报名和手动课删除由既有页面确认，二课缺少办理接口的操作交接至运营方入口。
- 验证。Agent 离线 149 项通过，2 项可选 Redis 测试在隔离 Redis 中单独通过。Java 135 单元和 20 项公告、记忆集成通过。采集器 62 项通过，Android 类型检查和 34 项测试通过、1 项可选跳过，最新 USB APK 构建及 v2 验签通过。已配置的在线视觉模型准确转写合成图片。V20 在隔离库注册 8 个来源、实际采集并导入 16 条公告，重放 16 条均为已有记录。五个部门的聊天查询及同会话正文追问通过。
- 待验收。云端 V20 迁移与定时同步、实体 Android 和真实校园账号场景。

## 2026-11-29 — Agent 运行时、工具契约与故障观测

- 请求。将 AUST AI 的 AI 模块工程化，参考 AI Agent Book 的设计。
- 澄清。按本地开发交付，采用现有单 Agent、LangGraph 和 Java 校园业务边界。
- 范围。拆分 HTTP 装配和请求编排，集中工具契约，增加整批验证、单轮模型预算、写入结果核实提示和结构化事件。短期存储故障由 AgentRuntime 降级处理。
- 调用链。FastAPI 输入 → AgentRuntime → 规则、公开工具、视觉或校园图 → 工具校验 → Java/模型 → 结构化回复 → 短期会话保存。请求 ID 关联模型、工具和 Java HTTP。
- 文件。`main.py` 装配依赖和 HTTP 响应。`runtime.py` 调度图、权限和可选记忆。`tool_registry.py` 管理工具定义和计划校验。`deepseek.py` 接入注册表及工具事件。`telemetry.py` 管理请求预算和结构化事件。`clients/model.py` 按实际模型尝试记账。`checkpoint.py`、`conversation.py` 管理 Redis 降级及统一 TTL。`vision.py` 声明看图契约。`config.py`、Agent 环境样例和 Compose 提供单轮配置。`test_engineered_runtime.py` 验证预算、写边界、别名及缓存故障。同步更新运行说明、API 契约、工程决策、索引和当前状态。
- 决策。单轮默认 8 次模型尝试，包含已发出的重试。文本日额度按 worker 计数。计划内写操作单独执行，写已发出而回执不明时通过结构化聊天回复提示到相关页面核实。Redis 在启动时验证连接，运行中单次交互最多等待 500 毫秒，失败后当前轮保留已取得的业务回执。
- 验证。Agent 最终离线回归 156 项通过，2 项可选 Redis 测试在独立 Redis 7 中通过。Android 类型检查及 34 项测试通过，1 项可选跳过。Compose 新配置通过解析。覆盖混合写计划拒绝、单次写回执丢失、整轮超时时的核实提示、Redis 故障后的业务回执和无敏感正文的日志记录。
- 待验收。生产环境发布、真实校园账号及生产流量下的多实例额度。

## 2026-11-30 — Android UI 视觉与灵动交互

- Request: 升级 D:/AustAI 项目 UI 交互，增加灵动感。
- Clarifications: None required；按现有 Expo/React Native 应用实施，保留首页课程优先及六入口结构。
- Scope: 统一按钮、公告和首页卡片的弹簧反馈；五 Tab 保留实例的轻移淡入；首页分色入口、课程时间线和卡片层次；圆角悬浮底栏；助手轻浮及既有滚动收边；聊天欢迎卡、消息样式及输入聚焦反馈。Java、Python 业务、认证、报名及课程确认接口未变。
- Change chain: 原生触摸 → MotionPressable 原生驱动弹簧 → 原页面回调/导航 → MotionSurface 激活动效；系统动态偏好/前后台 → useMotionDisabled → 动画停止或即时呈现。首页与聊天继续调用既有 CampusApi。
- Files: android-app/src/motion.tsx 提供动效及生命周期管理；src/ui.tsx 接入共享控件；src/HomeScreen.tsx 更新首页；src/HomeAiAssistant.tsx 控制浮动、收边及暂停；src/ChatScreen.tsx 更新聚焦和聊天样式；App.tsx 更新五 Tab 容器和底栏；tests/android/ui_motion.py 提供合成数据模拟器验收；docs/modules/ANDROID.md、PROJECT_MAP.md、CURRENT_STATE.md 更新导航、行为和状态。
- Decisions: 不新增动效依赖；采用 React Native Animated 原生驱动，动效不延迟业务回调、不重挂载页面。首次未知系统偏好时静态呈现，减少动态效果/后台时停止动画。卡片增加层次而保留既有信息语义。APK 在独立 .phone-build/ui-motion-20261130 生成，不重生成工作区原生目录。
- Verification: npm run typecheck 通过；npm test 34 通过、1 可选跳过。双架构本地 release 构建成功，APK v2 验签通过并安装到 emulator-5562。模拟器合成数据验证五 Tab、聊天草稿保留、键盘聚焦、助手不重叠、减少动态效果和 880x1950 窄屏导航边界；1080x2400 与窄屏截图已目视检查。两张动态截图机器人区域有 11088 像素变化。证据为 android-app/artifacts/ui-motion/result.json 和 01–09 截图，安装包 AUST-AI-UI-Motion-local.apk。初轮设备验收受旧模拟器代理及持续动画阻塞 UIAutomator 空闲检测影响；使用本机直连，交互检查关闭系统过渡动画，动画检查直接采样。最终断言通过，模拟器代理和正常动画设置已恢复，测试 App 已停止。根 Python 环境缺 tzdata，验收使用现有 ai-service 虚拟环境。
- Follow-ups: 实体手机、真实校园账号与长时间性能待验收；未发布生产。本地测试包采用现有开发签名。持续浮动时自动化须关闭系统过渡动画，或直接抓取帧，不能依赖 UIAutomator 的界面空闲等待。

## 2026-11-30 — 同热点安装包与本机网关

- Request: 提供同一热点下可连接使用的安装包，保留 UI 升级。
- Clarifications: None required；按当前 WLAN 私网地址构建专用本地包，不改变生产连接策略。
- Scope: 明确构建期 LAN 主机允许项、原生网络策略、8787 热点网关及固定 APK 下载；一键启动和单独的防火墙放行入口。复用现有独立测试库和 Java/Agent 认证与业务。
- Change chain: 手机热点 APK → 电脑 WLAN 8787 → 现有 Nginx 路径/方法允许列表 → 回环 Java 或 Agent → 原业务响应。下载入口只提供固定 APK；Agent 仍经 Java 处理学校凭据和持久化。
- Files: android-app/src/network.ts 验证明确的 RFC1918 主机；App.tsx 读取构建期 LAN 配置；app.config.ts 与 plugins/withAustNetwork.cjs 同步原生允许项；tests/hotspot.test.ts 覆盖私网范围和生产边界。deployment/hotspot_test.py 提供允许列表转发、后端复用与下载，test_hotspot_test.py 覆盖转发与不重试；Start-Hotspot-Test.cmd 启动服务，Enable-Hotspot-Access.cmd 提供受限防火墙规则；Android README、OPERATIONS、PROJECT_MAP、CURRENT_STATE 更新步骤及状态。
- Decisions: 同一包名/开发签名便于覆盖本地版，生产仍要求 HTTPS；只为本次指定私网主机开放 Android 明文，不放开任意局域网地址。网关绑定实际热点 IP，只转发必要认证/内容头，丢弃客户端伪造转发头；保留原上游状态、禁止内部接口、写请求只转发一次。数据库和加密配置沿用原启动器独立资源，不操作其他容器数据。服务已启动，重跑启动入口复用健康网关。
- Verification: Android 类型检查通过，36 项测试通过、1 项可选跳过；两个 Python 网关测试通过。双架构本地 release 构建、APK v2 验签及模拟器安装通过；生成原生网络策略核验指定主机。经实际 WLAN 地址的健康、学院和公告均 200，内部导入 404，未认证记忆 401；手机下载内容哈希与本地 APK 相同。模拟器安装热点包后无 USB 转发读取真实公开公告，并保存 hotspot-ui/hotspot-home.png。服务和下载验证见 android-app/artifacts/hotspot-verification.json。启动复用验证通过。首次类型检查发现构建环境声明导致隐式 any，已补显式类型并复验。
- Follow-ups: 当前非管理员进程执行 netsh 被 Windows 拒绝，尚未新增防火墙规则；用户需右键管理员运行 Enable-Hotspot-Access.cmd 后做实体手机热点验收。APK 固定当前 WLAN IP，热点/IP 变化需重构建。20 条公告为既有公开样本，不代表最新全量；真实校园账号和手机端长时运行未验证。下载与 API 网关及其独立双后端保留运行，生产未发布。

## 2026-11-30 — 少女助手、紧凑二课与官方网页会话衔接

- Request: 根据三张手机截图移除助手遮挡区、改善侧收触摸范围，改为萌系二次元少女；二课仅保留学时种类检索；修复打开官方网页需重新登录。
- Clarifications: None required；保留推荐/全部/我的报名，移除多条件筛选；原网页采用应用内官方 WebView 承接当前二课身份。真实已过期授权仍需重新连接。
- Scope: 首页滚动区填满可用高度，取消 84dp 整条占位，仅内容尾部留悬浮滚动余量；助手 80×92dp 按钮只侧收 12dp。透明少女素材随包发布。二课只留单行横向学时类别，网页入口收至标题栏。列表/详情/聊天统一官方网页入口。新增本人身份验证后的 WebSession 特例、禁止缓存、精确 HTTPS 主机限制及原生关闭/启动 WebStorage 清理。生产部署未改，热点本地服务及下载更新，数据保留。
- Change chain: 用户点击网页 → Android 本人应用 Bearer POST confirmed=true → Java 取本人绑定、实时 profile 与学校/学号核验 → 允许字段与临时网页材料 → 固定官方 origin bootstrap → 官方主页。材料不进 Agent、不进 URL、不由 App 持久缓存；关闭/新进程删除该官方 origin 存储。登录失效沿原流程提示重新连接。筛选事件只带分类并重置页码；原报名预检、确认和防重保持不变。
- Files: Android HomeScreen、HomeAiAssistant、ActivitiesScreen、ChatScreen、App 更新布局及入口；新 src/SecondClassPortal.tsx 和 src/secondPortal.ts 实现浏览器；api.ts/contracts.ts 接入敏感交接契约；package.json/lock 引入 Expo 本机版本表匹配的 react-native-webview 13.16.1；app.config.ts、plugins/withAustPortalPrivacy.cjs、plugins/android/AustPortalPrivacyPackage.kt 生成固定 origin 清理模块。assets/home-ai-girl.png 为生成素材，home-ai-girl.prompt.txt 为完整提示词。Java SecondClassroomAuthController/AuthService/Models 新增显式交接并脱敏诊断。nginx.conf 增加 POST 允许项。新增 secondPortal.test.ts、girl_portal_experience.py 和 SecondClassroomIT 用例，扩展网关测试；更新 API_CONTRACTS、Android/Java 说明、PROJECT_MAP、CURRENT_STATE。
- Decisions: 外部浏览器与 App 原本不共享登录态，改用应用内官方网页。仅显式点击后允许向当前用户的官方 WebView 提供学校网页 Token，不回传学校密码，不注册 Agent 工具；普通登录/资料响应继续不含学校令牌。身份、学校或实时授权无法核实时不交接。bootstrap 使用标准 loadDataWithBaseURL，先写官方站需要的存储再载入远程代码，避免依赖 Android 非确定性的页面加载前注入；字符转义防止本人姓名等字段逃逸 script。原生删除 origin 避免无痕选项在 Android 不清理 localStorage 的不足。
- Verification: Android typecheck 与 39 项测试通过、1 可选跳过；Java 62 相关单元和 40 二课集成通过；2 网关测试通过。覆盖未认证、未绑定、未确认、跨 owner 参数无效、profile 身份不匹配、401 绑定失效、不缓存、最少字段、不泄露未允许字段及诊断脱敏。VM 实际执行 bootstrap 验证旧账号清理、脚本转义与无凭据 URL。ARM64/x86_64 release 构建成功、APK v2 验签通过并安装模拟器。合成数据原生验收侧收可点、滤区高度 186 像素、无旧过滤字段、单次网页交接和关闭恢复通过；截图已目视检查。验证结果 girl-portal-ui/result.json 明确标注 liveOfficialAuthentication=NOT_TESTED，官方 HTTPS 在该原生测试中主动阻断。真实热点服务健康 200，新会话接口未认证 401，内部导入 404，下载哈希与新包一致。日志 girl-portal-build-ready.log 与 girl-portal-verification.json。初轮 bootstrap 转义测试捕获转义不足，修正后全部通过。首次离线构建缺 WebView 依赖；对齐 React Native 的 Android 插件 8.12.0 并补 Maven Central 后联网获取 WebKit，最终构建通过；复现初始化脚本为 artifacts/align-webview.gradle。构建期间模拟器断开，重启后安装及验收通过。
- Asset generation: 内置 image_gen，transparent_background=true；生成后原文件保留，项目最终素材 android-app/assets/home-ai-girl.png，完整实际提示词 android-app/assets/home-ai-girl.prompt.txt。未使用 CLI 回退。提示词为原创蓝白配色、蓝眼短发、招手、端庄校园服饰的可爱二次元大学生 chibi 角色，透明背景、无文字/面板/地面/额外物体，具体全文以上述提示词文件为准。
- Follow-ups: 真实二课账号免重复登录和实体手机体验仍需实际验证，当前没有冒称成功；学校令牌已过期时应重新授权。热点包仍绑定当前电脑私网 IP。新包 AUST-AI-Girl-Compact-Hotspot.apk；既有 download.apk 已指向新版，旧包另存 AUST-AI-UI-Motion-Hotspot-before-girl.apk。云端生产未发布，本地热点服务保留运行。

## 2026-11-30 — 清爽极简轻办公 UI 全方位重构与 2D/SVG 动态学伴「小安」
- Request: 对 D:/AustAI 前端进行全方位升级改造，调整所有布局、界面展示、AI 人物模型及 UI 位置，采用清爽极简轻办公风与高精致可交互 2D/SVG 动态 AI 虚拟助手形象。
- Clarifications: 确认目标目录为 `D:/AustAI`，AI 形象采用可交互 2D/SVG 动态虚拟助手，整体视觉采用高留白、精致纸感与微阴影的极简轻办公风。
- Scope: 重构 `android-app` 全部主页面、二级页面、登录页、底部悬浮导航栏与设计 Token；新增 `react-native-svg` 与 `src/AiCharacter.tsx` 原创动态矢量学伴；不改动 Java、Python 业务接口、认证协议及写入确认边界。
- Change chain: 暖白纸感设计系统（`ui.tsx`/`campusUi.tsx`）→ 胶囊底栏与保留实例切页（`App.tsx`）→ 首页时间轴课表/紧凑服务台/胶囊学伴浮窗（`HomeScreen.tsx`/`HomeAiAssistant.tsx`）→ 聊天顶栏与引导台实时状态联动（`ChatScreen.tsx`/`AiCharacter.tsx`）→ 二课分段切换与单层卡片（`ActivitiesScreen.tsx`）→ 课表、个人工作台及二级阅读/成绩/空教室/登录页统一升级。
- Files: 新增 `android-app/src/AiCharacter.tsx`、`android-app/artifacts/align-native.gradle`；更新 `android-app/package.json`、`package-lock.json`、`App.tsx` 及 `src/{ui,campusUi,HomeAiAssistant,HomeScreen,ChatScreen,ActivitiesScreen,TimetableScreen,AccountScreen,PlatformLogin,GatewaySignIn,DetailScreen,NoticesScreen,GradeCenter,ClassroomGrid,CampusBrowse}.tsx`；更新 `docs/{PROJECT_MAP,CURRENT_STATE}.md`、`docs/modules/ANDROID.md`。
- Decisions: 使用 `react-native-svg` 原生矢量渲染「小安」（眨眼、呼吸浮动、`idle/happy/thinking/speaking/alert` 状态切换、轻触互动切换提示），淘汰与界面割裂的静态贴图，并遵守 `useMotionDisabled` 减少动态效果与后台静止；修复 Android 大圆角 `borderRadius: 999` 动态切换时的矩形裁剪问题，统一使用精确半高胶囊圆角；短路径 `.phone-build/u1` 规避 Windows CMake `MAX_PATH` 限制。
- Verification: `npm run typecheck` 通过；`npm test` 39 项通过、1 项可选跳过；ARM64/x86_64 release APK 构建及 `apksigner` v2 验签通过；`emulator-5562` 通过 `ui_motion.py` 全项断言（五栏导航、聊天草稿保留、浮窗避让、减少动态效果、880×1950 窄屏边界）并完成首页、滚动收拢、聊天、课表、二课、个人工作台、登录页截图目视验收（`android-app/artifacts/editorial-ui-v2/`）。
- Follow-ups: 实体手机与真实校园账号联调待验收；同热点包若需更新请按当前 WLAN IP 重新构建。

## 2026-11-30 — 6 款高精度 AI 学伴形象矩阵与全局换装展厅
- Request: 升级 AI 形象美术精度并提供多款可选风格（萌萌的、卡通的、高级感的、女性向的、男性向的）供用户自由挑选。
- Scope: 生成并精修抠图 5 款全新高清半身/吉祥物立绘加上潮玩机器人共 6 款角色（`assets/personas/*.png`）；新增 `personaCatalog.ts`、`personas.tsx`、`PersonaPickerModal.tsx` 与 `personas.test.ts`；升级 `AiCharacter.tsx`、`HomeAiAssistant.tsx`、`ChatScreen.tsx`、`AccountScreen.tsx` 与 `App.tsx`。
- Decisions: 以高精度插画立绘取代手写几何 SVG 人脸，外层保留 SVG 动态主题光环、情绪徽章与原生呼吸浮动动画；通过 `SecureStore` 持久化所选形象，切换后首页浮窗称呼、聊天顶栏、专属人设问候语、输入框占位符及个人页装扮卡即时同步。
- Verification: `npm run typecheck` 与 `npm test`（40 项通过、1 项可选跳过）通过；双架构 release APK 构建并安装至 `emulator-5562`，完成展厅弹窗及全部风格切换截图核验（`android-app/artifacts/persona-gallery-ui/`）。

## 2026-11-30 — 加课草稿分行显示与会话记忆分层

- Request: 改进图片加课草稿的阅读体验，修复下一轮补充课程名时的上下文断点，并补齐短期、长期、任务记忆和压缩。
- Clarifications: 依据截图中的同一聊天和同批未命名课次实现。未指定组号时，全部组缺名可填同一课程名，只有一组缺名则填该组，混合多组缺名时要求明确组号或指定全部。
- Scope: Android 最新草稿分组标注、缺项提醒和同会话恢复。Agent 接入课程任务的独立保留期限、固定窗口摘录、明确授权的长期备注。确认继续使用 Java 本人预检和课表回读。
- Change chain: Android 图片与文本共用会话 ID → Agent 按应用会话和聊天 ID 加载上下文并重验身份 → 规则补全结构化课程字段 → Java 预检 → Android 分字段展示 → 用户确认。明确保存长期备注的请求由 Agent 转给 Java 记忆接口并等待回执。
- Files: `android-app/App.tsx` 恢复会话 ID，`src/ChatScreen.tsx` 提供任务恢复入口与最新任务卡，`src/CourseBatchCard.tsx` 展示分行字段、冲突和预览状态。Agent 的 `course_workflow.py` 解析补充和恢复，`runtime.py` 调度私有上下文，`conversation.py` 和 `checkpoint.py` 实现独立保留及版本校验，`memory.py`、`deepseek.py` 和 `intent.py` 接入明确备注和窗口摘录，`telemetry.py` 记录存储退化及过期任务版本。`app/main.py`、`app/config.py` 与 `.env.example` 装配和配置 TTL。更新 Agent 和 Android 模块说明、API_CONTRACTS、PROJECT_MAP、DECISIONS 和 CURRENT_STATE。回归在 `test_academic_sprint.py`、`test_memory.py`、`test_checkpoint.py`、`test_engineered_runtime.py`。
- Decisions: 短期上下文默认 15 分钟，最近 8 轮加最多 8 轮定长摘录，压缩无额外模型调用。未完成加课任务默认 24 小时并检查草稿版本。长期备注保存明确提交的原话，由 Java 决定归属。恢复同一个有效应用会话所用的聊天 ID，用户开启新对话时生成新 ID。
- Verification: Agent 全量离线及真实隔离 Redis 163 项通过，最终专项 23 项通过，覆盖同批补名、单组补名、草稿过期、确认后再恢复、角色顺序、长期备注跨会话及过期版本拒绝。Android 类型检查、40 项测试和 Expo Android bundle 导出通过，1 项在线契约跳过。
- Follow-ups: 本轮变更在工作区，未更新现有安装包或运行中的服务，未做真机验收。任务恢复覆盖加课流程。当前 Compose 的 Redis 本身重启会清空缓存。

## 2026-11-30 — 加课与记忆热点真机测试包

- Request: 通过手机热点连接电脑本地服务并安装最新版，在实体手机测试加课与记忆。
- Clarifications: 沿用电脑当前 WLAN 地址 `192.168.43.130`、现有 8787 网关、开发签名和应用包名。此前已定位的长期备注键校验问题一并修复。
- Scope: 构建 ARM64/x86_64 测试包，刷新原下载入口，启动电脑上的独立联调 Java、Agent 和网关。保留已有历史安装包。
- Change chain: 手机热点浏览器下载签名 APK → Android 经 WLAN 网关访问 Agent → 明确备注命令生成去重键 → Java 核验本人及记录键 → PostgreSQL 持久化。
- Files: `ai-service/app/agent/memory.py` 生成与 Java 校验兼容的确定性备注键。`ai-service/tests/test_memory.py` 和 `backend-java/backend-java/src/test/java/dev/austai/backend/MemoryIT.java` 核验键形状、重复保存和既有敏感校验。`android-app/artifacts/AUST-AI-Memory-Hotspot.apk` 为独立测试包，`AUST-AI-UI-Motion-Hotspot.apk` 为现有下载映射。同步更新 Android README 和 CURRENT_STATE。
- Decisions: 备注键使用固定前缀与 104 位 SHA-256 摘要，适配 Java 已有键校验。保持上一版开发签名便于覆盖安装。沿用仅对本机热点地址和本地子网开放的防火墙规则。
- Verification: APK v2 验签、签名一致性、两种 ABI、包内热点地址、恢复草稿入口及下载哈希通过。网关健康、公开公告与真实模型文字回复通过，未登录记忆返回 401、内部导入路由返回 404。Python 相关离线回归和 2 个网关测试通过，Java MemoryIT 3 项通过。原组合桥接测试超时，独立 Java 与一次性 PostgreSQL 的端到端验收通过备注保存、去重、跨会话读取、所有者隔离和删除，验收资源已清理。
- Follow-ups: 网关和独立联调双后端保持运行。实体手机安装、图片对话与真实校园账号交互由本轮真机验收核实。

## 2026-11-30 — 统一加课草稿续写与图片周次证据

- Request: 修复「周次都是单周」被当成通用问题的情况，并覆盖相同类型的草稿补充和纠正。
- Clarifications: 根据截图，只有「结束周」属于部分证据。单周、双周约束仅筛选已知周次。范围指定或唯一缺项时应用相应组，范围含糊时请求用户明确。
- Scope: 文本入口、业务图、草稿编辑、图片周次解释及热点本地 Agent。课表写入继续经现有 Java 确认。
- Change chain: Android 同会话输入 → Agent 加载本人活跃草稿 → 统一解析编辑范围和字段 → 原子校验整条编辑 → Java 批量预检 → 返回最新草稿。图片由视觉模型逐行提供周次证据，Agent 计算可用周次。
- Files: `course_workflow.py` 实现草稿续写和周次校验，`runtime.py` 与 `deepseek.py` 接入同一识别规则，`vision.py` 校验证据。`tests/test_academic_sprint.py` 验证图文正反场景。更新 AGENT 模块说明和 CURRENT_STATE。
- Decisions: 支持单组、整批和唯一缺项范围，保留普通问题的路由。仅起始周、仅结束周和缺证据的周次标为待补。旧缓存中已标为不确定的周次候选在进入草稿流程时清除。沿用现有响应契约和 Android 热点包。
- Verification: Agent 离线全套 163 项通过，最终 HTTP 专项 16 项通过。完整周次和只有结束周的两张合成图经真实视觉模型验证。仅重载本地热点 Agent，保持 Java、Redis 及监听端口，健康检查和新版文本路由通过。
- Follow-ups: 实体手机可继续使用当前热点安装包，在原聊天恢复草稿或重新上传图片复验。

## 2026-12-01 — 主动澄清选项与自定义补充

- Request: 当用户表达存在歧义时主动给可选猜测，并把自行补充放在最后。
- Clarifications: 截图中的「前两组」属于已知目标。「6–9 点」只需澄清上午或晚上。草稿里的下午与晚上提示只改变候选顺序。
- Scope: 加课多组时间编辑、目标组歧义、常见缺字段和低置信度校园意图使用结构化选项。Android 输入框上方展示并区分直接回复和编辑。更新热点 APK 与本地 Agent。
- Change chain: 当前话语与活跃草稿 → 识别目标组和时间歧义 → 返回澄清候选 → 选择后发送明确编辑或进入输入框 → 更新草稿并按原流程预检、确认。
- Files: Agent `schemas.py` 定义选项，`course_workflow.py` 生成候选和多组范围，`deepseek.py` 和 `runtime.py` 组装响应。Android `contracts.ts` 校验，`ChatScreen.tsx` 展示和处理；对应 HTTP 与 Android 契约回归。同步更新 API_CONTRACTS、Agent/Android 模块说明、CURRENT_STATE 与 Android README。发布 `AUST-AI-Clarification-Hotspot.apk` 并刷新下载别名。
- Decisions: 有结构歧义的编辑保持原草稿并提供候选，点选快捷回复发送完整用户消息，编辑选项只预填或聚焦。保留 Java 预检和写入确认。选项位于输入框上方，避免被长草稿推到屏幕之外。
- Verification: Agent 离线 164 项通过。Android 类型检查、41 项测试、ARM64/x86_64 签名构建和 APK 签名一致性通过。模拟器用合成响应验证选择区位于输入框上方、快捷回复只发送一次、自填预填并聚焦。热点 Agent 已重载，健康检查、澄清契约与下载哈希通过。
- Follow-ups: 实体手机覆盖安装与最新界面验收待进行。

## 2026-12-01 — 澄清选项支持自然回复

- Request: 提高 AI 的应变能力与对话连续性，让用户能自然接着补充或选择。
- Clarifications: 复用当前认证会话的最近一组选项。仅有钟点的补充可沿用选项里的加课组号，新的独立问题使用正常路由。
- Scope: 短期选项快照、自然选项解析和低阈值调用预算内的候选匹配。保持现有 Android 和 Java 接口。
- Change chain: 用户回复 → 读取认证会话选项 → 对草稿版本和当前身份做校验 → 精确规则或模型编号匹配 → 用已有选项消息或明确钟点接续流程 → 生成新回答与会话状态。
- Files: `clarification.py` 定义短期候选模型和解析，`conversation.py` 持久化并随会话淘汰，`runtime.py` 接续话语与授权，`deepseek.py` 调整承接式回复提示。更新 HTTP 和 Redis 回归、项目入口与运行说明。
- Decisions: 模型仅收到候选标签和本轮短句，最多一次调用并限时 2.5 秒，输出已有选项编号或空值。草稿候选绑定版本并随短期窗口过期。选择自填返回对应范围和提示。
- Verification: Agent 离线及隔离 Redis 168 项通过，最终两项 HTTP 和 Redis 专项通过。真实模型识别合成短句「我选下班之后那档」。本地热点 Agent 重载后健康检查及澄清响应通过，保留 Java 与 Redis。
- Follow-ups: 实体手机可沿用当前 APK，重新让 Agent 给出一组选项再口头选择或补充。


## 2026-12-01 — 结构化加课下拉预设、跨节次课表覆盖与 AI 弹出式选项面板

- Request: 参考示例图升级手动加课交互；修复 AI 加课晚上 6–9 点只展示部分节次的问题；将 AI 文字追问改为可弹出的选项交互。
- Scope: Android 手动加课页、七日课表跨段映射、AI 聊天底部弹出选项与分组快捷补全器；Python Agent 下午/晚上钟点澄清与半天/全天节次简称解析。不改动 Java 数据库结构与确认边界。
- Change chain: 手动加课或 AI 澄清底部弹窗 → 选择节次预设（如第1-2节、一上午、一下午、一中午、一晚上、一整天）或一键确认候选时段 → Agent 解析组范围与节次/钟点并调用 Java 预检 → 确认写入 → `timetableRows` 将跨时段课程投射到所有重叠节次行。
- Files: 新增 `android-app/src/{coursePresets.ts,CourseClarifyModal.tsx}`；更新 `android-app/src/{timetableGrid.ts,TimetableScreen.tsx,ManualCourse.tsx,CourseBatchCard.tsx,ChatScreen.tsx}`、`android-app/tests/mobile.test.ts`；更新 `ai-service/app/agent/{course_workflow.py,clarification.py}`、`ai-service/tests/test_academic_sprint.py`；同步 `docs/{PROJECT_MAP,CURRENT_STATE}.md` 与 `docs/modules/{ANDROID,AGENT}.md`。
- Decisions: 七日课表对无节次的钟点区间与跨段节次均按全部重叠行投放，首格保留原 `course-{id}` 测试标识；1–5 点无前缀钟点默认将下午置于首位且不再误标为晚上；`SHORTHAND_SECTION` 排除「周一晚上」等星期连写歧义；AI 收到 `CLARIFY` 或草稿缺项时自动弹出底部选项面板，同时保留「先看草稿」与再次唤起入口。
- Verification: Android `npm run typecheck` 与 `npm test` 42 项通过（1 项可选跳过）；Python Agent 离线全量 165 项通过（3 项跳过）。
- Follow-ups: 如需在实体手机同热点或 USB 上验收最新界面，重新运行热点/USB 打包并重载本地 Agent 进程即可。

## 2026-12-01 — AI 对话自然度、跳出预设弹性与口语加课升级

- Request: 继续优化 AI，解决用户跳出预设句式后 AI 呆板、无法正常回答的问题。
- Clarifications: 无需额外询问；严格保持 Java 权威校验、写操作人工确认与隐私凭据边界不变。
- Scope: Python Agent 意图分类提示、无工具回答放行与写宣称守卫、概念绩点与个人成绩分流、待选澄清自然跳出、口语中文数字及乱序加课/按课名改草稿与有界模型兜底提取，以及对话输出 Token 下限与超时配置。无需更改 HTTP/Android 契约，已有 APK 直接受益。
- Change chain: 用户自由提问或口语指令 → 意图识别准确区分开放聊天与具体业务查询 → 开放问答/建议按 1024 输出上限与 15s 超时直接返回自然回答；口语加课与改草稿先经中文数字/乱序/课名规则归一化，规则未覆盖时走有界模型结构化提取并剥离未给时间猜测 → Java 批量预检与人工确认。
- Files: 更新 `ai-service/app/agent/{intent.py,deepseek.py,grades.py,clarification.py,runtime.py,course_workflow.py}`、`ai-service/app/{config.py,clients/model.py}`、`ai-service/.env.example`；新增 `ai-service/tests/test_flexible_conversation.py`；同步 `docs/CURRENT_STATE.md` 与 `docs/modules/AGENT.md`。
- Decisions: 仅对缺失指代的具体校园业务动作触发 `clarification_required`；保留私有事实和未核实写成功拦截，同时释放业务意图下的合理咨询回答；纯文本回复容忍 `finish_reason=length` 并为对话节点保底 1024 tokens，消除旧环境 320 tokens 导致的 `MODEL_OUTPUT_REJECTED` 报错；加课模型兜底强制以原始文本是否出现明确时间边界为准，不替用户猜钟点。
- Verification: Agent 离线全量测试 171 项通过（含新增 `test_flexible_conversation.py` 6 项）、0 失败；真实 DeepSeek 模型验证寒暄、情绪/复习倾诉、概念绩点咨询、蓝桥杯备赛长问答及自由语序口语加课全部自然响应通过；热点本地 Agent 重载并通过健康检查。
- Follow-ups: 手机在同热点下可直接打开现有安装包对话体验最新效果。

## 2026-12-02 — AI 撤销加课选项弹窗、选项卡片交互重做、二课前后端一致性与官方网页白屏修复及淮南/合肥双校区提醒

- Request: 1）修复「撤销所有加课」弹出无关选项、「撤销计算机网络加课」遇到同名两门不弹选项、选项右侧对勾图标误导用户及自定义输入无法直接填写的问题；2）修复二课主界面无推荐活动而 AI 能查到的不一致、二课原网页白屏进不去，并在 AI 与二课报名全链路识别及提示淮南校区/合肥校区异地限制。
- Clarifications: 无需额外确认；安徽理工大学分为淮南、合肥两个异地校区，二课系统允许跨区报名但异地无法到场签到。
- Scope: Python Agent 批量/同名撤销选项生成与双校区识别提醒；Java 二课 `browse` 扫描范围对齐与 `preflight` 跨校区提醒；Android 选项弹窗样式与内联输入、二课官方网页 WebView 基地址修复，以及二课列表/详情/AI 卡片的双校区徽章与筛选。
- Change chain: 撤销全部或同名课程 → 返回精确区分日期/地点的弹出选项并按 `#id`/批次/同名回读核验撤销；二课「推荐可报名」与 AI 统一按 `2×40` 扫描并补齐 `campusList/organizationName` → 前后端统一判定淮南/合肥/线上并醒目警告异地风险；官方网页改用同源独立路径 `/__aust_bootstrap__` 发起真实跨路径导航进入 `/#/home`。
- Files: 更新 `ai-service/app/agent/{course_workflow.py,activity_results.py,deepseek.py}`、`ai-service/tests/test_flexible_conversation.py`；更新 `backend-java/.../service/{SecondClassroomRecommendations,SecondClassroomActivityService}.java` 与 `SecondClassroomIT.java`；更新 `android-app/src/{CourseClarifyModal.tsx,SecondClassPortal.tsx,secondPortal.ts,activityPresentation.ts,ActivitiesScreen.tsx,contracts.ts}` 及 `tests/{activityPresentation,secondPortal}.test.ts`；同步 `docs/{CURRENT_STATE.md,modules/ANDROID.md,modules/AGENT.md}` 并重打 `backend.jar` 与同热点 APK。
- Decisions: 移除未选选项上的绿色对勾，改为「选择 ›」胶囊并在弹窗内直接提供内联输入框与「发送」按钮，节次与钟点快捷项改为先选中/填入再点确认；二课官方 WebView 使用 `https://win.9xueqi.com/__aust_bootstrap__` 解决 `loadDataWithBaseURL` 下 `#/home` 被当作页内锚点跳转导致白屏的缺陷；对合肥校区及跨校区线下活动在列表、AI 回答、详情页与确认弹窗四处同步提示。
- Verification: Python Agent 离线全量 172 项通过；Java 二课编译与单元回归通过并更新 `backend.jar`；Android 类型检查与 43 项单元契约通过，同热点 APK 完成构建与 v2 验签。
- Follow-ups: 手机覆盖安装新版同热点 APK 并连接电脑热点即可完整验收上述全部改进。

## 2026-12-02 — 开放二课取消报名申请接口与全链路确认交互

- Request: 补上第二课堂请求取消报名接口与前端/AI 入口。
- Clarifications: 无需额外确认；严格遵守「不可把取消申请等同取消完成，不可对未知提交做自动重试」。
- Scope: Java `SecurityConfiguration` 放行认证访问、`SecondClassroomActivityService/OperationRepository` 校验本人身份与参与状态及 `CANCEL` 防重锁；Nginx 与热点网关放行 `POST /api/v1/second-classroom/activities/{id}/cancel`；Android `api.cancelActivity`、`ActivityDetail` 原因填写与二次确认弹窗及「取消记录」筛选；Python Agent 引导展示本人二课卡片进入详情申请取消。
- Change chain: 用户在二课详情页（或经 AI「取消二课报名」卡片进入）填写取消原因并二次确认 → `POST /activities/{id}/cancel` → Java 重验本人学号、参与列表与 `PARTICIPANT`，预留 `CANCEL` 幂等锁后向二课平台提交申请并回读 `cancelStatus/cancelAuditRemark` → App 展示「已受理取消报名申请（不代表已取消完成）」。
- Files: 更新 `backend-java/.../{SecurityConfiguration,SecondClassroomFailure,SecondClassroomOperationRepository,SecondClassroomActivityService}.java` 与 `SecondClassroomIT.java`；更新 `deployment/nginx.conf`；更新 `android-app/src/{enrollment.ts,api.ts,ActivitiesScreen.tsx}` 与 `tests/enrollment.test.ts`；更新 `ai-service/app/agent/{runtime.py,activity_intents.py,deepseek.py}` 与 `tests/test_flexible_conversation.py`；同步 `docs/{API_CONTRACTS,CURRENT_STATE,modules/ANDROID}.md`。
- Decisions: 强制要求非空 `applyInfo`（1–500 字）与 `confirmed=true`；未参与活动返回 `409 SECOND_CLASSROOM_NOT_PARTICIPATING`，已受理过取消申请返回 `409 SECOND_CLASSROOM_DUPLICATE_OPERATION`；AI 聊天只定位本人报名卡片引导至详情页确认，不直接代发取消写请求。
- Verification: Android 类型检查与 44 项测试通过；Python 专项 12 项与热点网关路由匹配核验通过；Java 后端重打 `backend.jar` 并同步重打验签同热点 APK。
- Follow-ups: 重启热点启动器并覆盖安装最新 APK 后即可在「二课 → 我的报名 / 活动详情」直接使用「申请取消报名」。

## 2026-12-02 — 全局意图与课程业务执行重构

- Request: 审查三端调用链，统一意图契约与执行，修复课程操作、空教室地点解析，增加回归与观测。
- Clarifications: 无需额外确认。显式「全部 AI 加课」覆盖账号所有学期的有效 AI 课程。指定额外范围时先澄清。自然语言正式课调整先覆盖星期和节次。
- Scope: Agent 分类、课程与教室执行、工具观测，Java 课表业务和 V21，Android 确认面板、API 契约与网关。验证使用隔离账号和合成数据。
- Change chain: FastAPI → 意图契约 → LangGraph 课程节点或注册工具 → Java 预览 → Android 显式确认 → PostgreSQL 用户写锁、修订号与快照 → 回执驱动课表刷新。教室路径在读占用前由教务目录解析标准楼栋 ID。
- Files: Python schemas.py 和 agent 下的 intent、deepseek、runtime、course_workflow、course_operations、classroom_search、building_directory、tool_registry、services、conversation、telemetry、intent_metrics，分别实现契约、分流、执行和观测。Java ManualCourseController、ManualCourseService、V21 迁移和局部 AGENTS 记录执行契约、事务与版本。Android CourseOperationCard、ChatScreen、CourseClarifyModal、api、contracts 负责操作展示和回执。deployment/nginx.conf 放行确认接口。回归涉及 test_intent_regression、test_global_intent_corpus、intent_golden.txt、test_classroom_experience、test_flexible_conversation、test_v13_lifecycle、academic_java_bridge、AcademicLoginIT、AppAuthenticationIT、mobile.test.ts、test_hotspot_test.py。联合入口 Verify-Intent-Regression.ps1，架构、契约、索引和恢复点见 docs。
- Decisions: 操作清单 ID 同时作为确认幂等键。Java 以事务内提交顺序定位最新删除，使用修订号拒绝过期快照。教室查询中的天宫南别名仅在目录存在对应标准名时生效。日志保留安全事件字段，原话与参数值仅参与请求处理和有界会话。
- Verification: 初始 HTTP 复现 3 条失败。最终 Agent 离线 248 通过，隔离 Redis 3 通过。Java 135 单元、110 集成均通过，含迁移、部分写入回滚、旧清单拒绝、重复回执、恢复和 FastAPI 桥接。Android 类型检查、45 项测试和 bundle 导出通过，1 项在线契约跳过。网关 2 项通过。
- Follow-ups: ADB 无实体设备，真机验收待接入。全量真实模型语料评估和真实教务目录核验待运行。V21 已在隔离 PostgreSQL 验证，部署与包发布待另行执行。旧版无快照的删除记录暂无法恢复。

## 2026-12-02 — 指定课程恢复、对话确认与 Java 范围校验

- Request：审计青途意图识别至数据库和移动端的链路，修复课程查询、命名和批量恢复、多轮打断及确认。
- Clarifications：采用已有 V21 快照与课程组 ID。查询返回含状态的本人历史，“全部删除”紧接课程清单时只预览该清单当前有效的组。真实模型校准使用合成表达。
- Scope：修改 Agent、Java 课程接口与操作、Android 操作卡、网关和专项回归。无数据库迁移。
- Change chain：FastAPI → 会话与意图 → LangGraph 课程节点或白名单工具 → Java 本人课程与快照 → 文本或卡片按操作 ID 确认/取消 → PostgreSQL 事务 → 课表刷新。
- Files：逐文件清单与各自职责见 [专项报告](docs/INTENT_EXECUTION.md#修改文件)。
- Decisions：课程更新与恢复的 ID 来自业务记录。Java 对本人已提交删除快照逐组校验修订号。无匹配直接返回；取消清单与确认使用同一把锁。旧指标标签保留，业务路由使用 domain、verb 与已验证目标。
- Verification：Agent 隔离 Redis 离线套件 280 通过；真实模型正例 118/138；Java 135 单元、110 集成通过；Android 类型检查和 45 项通过，1 项在线测试跳过；网关 2 项通过。Python compileall 与三个核心模块 Pyright 通过，9 个运行模块合查仍有 229 个诊断。
- Follow-ups：业务部署和真机交互待执行；模型同义表达仍有误分。V21 之前缺失删除快照的历史无法可靠恢复。

## 2026-12-03 — 保留原画的 2.5D 学伴动作

- Request：让角色更生动，可偶尔按人设互动。
- Clarifications：最终选择保留原画的 2.5D；林知夏、陆星河不做建模。本轮中途制作的三维模型和查看器已撤下。
- Scope：星奈歪头撒娇、芝士柴摇尾招呼、AURA 光环轻旋、NOVA 挥手；应用内形象展厅与聊天欢迎区支持点按和拖动视差。
- Change chain：当前形象及页面可见性 → CompanionStage → 本地原画纹理网格 → 点按回应、视差或间歇性动作。聊天点按同时更新原有提示。
- Files：Android 的 companion/portrait.vert 和 portrait.js 定义动作与渲染，build.mjs 和 package.json 构建 src/companionViewer.json。src/CompanionStage.tsx 对接原生生命周期，App.tsx、src/ChatScreen.tsx 和 PersonaPickerModal.tsx 接入入口。docs/PROJECT_MAP.md、CURRENT_STATE.md 和 modules/ANDROID.md 更新导航与状态，artifacts/companion-portraits/greetings.gif 为实渲动作预览。
- Decisions：用原图坐标上的连续网格驱动局部形变，动作之间回到原姿势；原 PNG 字节嵌入离线查看器，兼容 Android release 资源名称。GPU 不可用时显示已有立绘，减少动态效果时静止。
- Verification：四款纹理逐字节核对通过；Chromium WebGL 实测就绪、点按、拖动及静止复位；类型检查通过，Android 单测 45 通过、1 跳过，Expo Android bundle 导出成功。
- Follow-ups：本次未连接 Android 设备，真机 WebView 的触感与性能待验收。

## 2026-12-03 — 六位学伴专属招呼与新版芝士柴

- Request：为每位角色区分动作，替换为更可爱的小狗。
- Clarifications：沿用 2.5D；两位学长学姐以现有立绘做轻量动作。
- Scope：替换芝士柴全局透明立绘；六位学伴在展厅和聊天欢迎页使用各自的动作及节奏。
- Change chain：角色选择 → 载入角色纹理与动作 → 轻触或定时触发 → 回到待机。
- Files：assets/personas/cartoon.png 为新原画，companion/build.mjs、portrait.js、portrait.vert 分别负责资源打包、动作节奏和局部形变。src/CompanionStage.tsx、companionViewer.json 同步角色映射和查看器。更新模块说明、当前状态及 artifacts/companion-portraits/greetings.gif 实渲预览。
- Decisions：柴犬采用圆眼镜、蓝领巾和卷尾的手绘幼犬造型。星奈歪头、柴犬雀跃、AURA 回旋、NOVA 敬礼、陆星河点头、林知夏举板。
- Verification：六款浏览器实际绘制、纹理字节、点按、拖动和复位检查通过；类型检查通过，测试 45 项通过、1 项跳过，Android bundle 导出成功。
- Follow-ups：尚未做 Android 真机视觉与触控验收。

## 2026-12-04 · 课程确认、查询约束与热点 APK

修复指定楼栋与卡片归属、二课无引号主题、竞赛官网路由和跨轮条件。Android 更新今日课程、删除选组及加课草稿时间交互。Java 在原快照事务中校验实际选集。按用户要求交付热点构建，真实目录与资格单独记证。文件、边界和验证结果见[体验回归](docs/EXPERIENCE_REGRESSION.md)。

## 2026-12-04 — 青途封闭 Beta 发布准备

- Request：复用双后端交付独立安装、受邀访问的 Beta。
- Clarifications：包名与备案公证书核对一致；取消 WireGuard，公网 IP 方案仅本地准备，等待受邀测试许可。
- Scope：Android 环境、签名和内测展示；Nginx 限流；ACME 与交付说明。已有校园业务接口沿用。
- Change chain：Beta 构建加载 HTTPS 入口 → Nginx 校验试用凭据 → Java 按会话执行业务 → Agent 按会话调用工具。
- Files：Android app.config.ts、App.tsx、build.gradle、strings.xml、GatewaySignIn.tsx、AccountScreen.tsx、hotspot.test.ts、Build-Beta.ps1；部署 nginx.conf、compose.beta-ip.yaml、beta 下的挑战配置、签发与重载脚本和两个 systemd 单元；docs/BETA_RELEASE.md 与 CURRENT_STATE.md。
- Decisions：从 2.0.0（3）递增为 2.1.0-beta.1（4）；只信任系统认可的公网证书；保留回环监听。
- Verification：Android 46 项通过、1 跳过；Java 135 项单测及 110 项集成测试通过、1 跳过；Agent 307 项通过、4 跳过、17 未选。Compose、Nginx 语法和本机 ACME 路由通过。备案证书公钥和 MD5 相符。
- Follow-ups：具体手机和账号、签名 APK、获准公网测试、真实续期及云端升级以发布记录为准。服务器仅保留前一方案未激活的准备文件和备份。

## 2026-12-05 — 修复 Beta 原生构建并核对内置环境

- Request：继续交付备案签名 Android Beta。Clarifications：复用本机原 P12。
- Scope / Files：两个 local Kotlin 入口移入 android-app/android/app/src/local；build.gradle、Build-Beta.ps1 分离 Release 编译与签名并禁用本机 dotenv 注入；发布与状态文档记录验证结果。
- Change chain：原生编译 → Expo 打包 → APK 对齐 → 原密钥签名 → 验证证书摘要。
- Decisions：允许对已核对 SHA-256 的待签包单独签署，口令仅在签名阶段输入。
- Verification：Kotlin 和 Gradle assembleRelease 通过；最终 JS 不含之前观察到的三个开发服务 URL。检查 Release 包名、版本、API 24、四种 ABI 和系统 CA 策略。本地模拟网关验证两个账号准入及单个撤销。
- Follow-ups：签名与模拟器安装结果、设备和真实账号验收以 docs/BETA_RELEASE.md 为准。

## 2026-12-05 — 云端备份、隔离升级与封闭 Beta 联调

- Request / Clarifications：公网审核等待期间完成 12 项发布准备；仅在线备份和只读核查触及云端，保持公网规则和现有服务。
- Scope / Files：deployment/nginx.conf、beta/gateway.Dockerfile 及其上下文规则、public.compose.yaml、switch-access.sh、pilot-account.sh、deployment/.gitignore；Java UserMigrationIT、AcademicLoginIT 与 ai-service/tests/academic_java_bridge.py；发布记录、状态和项目索引。
- Change chain：移动端 HTTPS → 试用准入及分类限流 → 当前用户会话 → Java/FastAPI → PostgreSQL/Redis；发布脚本核对不可变镜像和证书后切换并可恢复回环。
- Decisions：复用已签名且 JS 一致的 APK；云端保留 V19；在独立数据库以合成数据验证 V21；本地导出三镜像。
- Verification：云端在线备份及配置归档校验通过；V1–19 校验值一致；V19–21 迁移及二次零迁移通过。Java 135 单测、112 集成（含单独补跑）；Agent 311 项本地用例含 4 个 Redis 用例；Android 类型检查及 46 项测试，1 项 live 跳过；采集与部署测试 77 项。真实本地镜像跑通双账号隔离、撤销、业务客户端契约与 AI 突发限流。Windows 跨服务夹具增加有界等待和子进程回收，确认卡行为以数据库为准。
- Follow-ups：公网许可、证书真实签发续期和目标环境切换、真实校园账号和独立真机验收。明细与镜像/APK SHA-256 见 docs/BETA_RELEASE.md。

## 2026-12-05 青途内测云端切换
云端完成部署前备份、V21 迁移与三镜像切换。回环验收通过后启用网卡 HTTPS，真实 IP 证书续期演练通过。机内受邀与未授权请求分别返回 200 和 401，撤销验证通过。外部工作站连接 443 超时，同期服务器网卡抓包为零。测试人员通知暂缓，恢复点见 docs/BETA_RELEASE.md。

2026-12-05 公网 Beta 入口按用户确认取消试用账号校验。仅替换 Nginx 配置，保留校园会话与来源 IP 限流。外网学院 200、成绩与记忆 401；模拟器旧版签名包使用未登记的 visitor 进入教务页。Android Beta 版本提升到 2.1.0-beta.2（5），跳过旧试用表单。

## 2026-12-06 — 青途 V2 Android 界面与校园体验

- 实施范围为粘贴的 V2 任务。Word 的首图作为 Launcher 和登录品牌资源，其余截图用于核对界面需求。
- Android 统一登录、六入口导航、学习工作台、成绩趋势、二课及公告样式。新增按帐号隔离保存的手动考试，保存回执更新考试列表与课表。课表使用相邻周预读，考试保留独立时间行。
- 空教室从 Java 教学楼目录解析到 Agent 卡片。新增重叠楼名与跨校区夹具，Android 默认呈现前三条。比赛发现合并校内公告和官方主办方目录，结合已核实专业与获准保留的兴趣做主题排序。
- TypeScript 通过，Android 48 项通过、1 项联网契约跳过。Agent 314 项通过、4 项跳过、17 项真实服务用例未选择。Java 47 项单元及 75 项隔离 PostgreSQL 集成通过。Debug 和本地 Release 构建、签名核验及 API 35 模拟器夹具通过。
- [改动清单、选型、APK 与接口缺口](docs/ANDROID_V2.md)。教务自动同步考试、记忆自动保存开关、二课五类映射、学校认可赛事数据、真实校园账号及实体设备验收仍待接入或复验。

## 2026-12-06 — Beta 应用内检查和安装更新

- 试用网关验证通过后自动读取受保护的版本清单，个人页支持手动检查。更新按钮将请求交给固定 HTTPS 源的 Android 下载器，校验内容和签名后打开系统安装流程。
- Beta 版本统一配置为 2.1.0-beta.3（6），签名脚本生成摘要命名的安装包和清单。Nginx 两个只读路径沿用试用网关鉴权。
- 51 项 Android 单测、8 项隔离网关检查、Expo 干净预生成、Beta Release 和发布 Lint 通过。待签名 APK 已核对版本、ABI、安装提供器及内置升级逻辑。正式签名、云端发布与真机覆盖待完成。
