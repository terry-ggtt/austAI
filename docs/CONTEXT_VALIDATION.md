# 上下文工程V1验收

本报告为上下文工程V1完成时的历史快照；后续启动器开发已更新部分导航，下面尺寸与统计不自动重算。

核验日期：2026-11-26。范围仅项目知识与上下文规则；未改业务代码、接口或数据库结构，未执行Git提交/推送、部署、学校请求或真机测试。

## 文档清单与大小

共17份新增、5份修改；原专项文档/交付报告保留，以链接整合，没有重新生成历史手册。下表尺寸为UTF-8文件总字节数，README/CHANGELOG为含旧内容的总大小。Token数与模型分词有关，本轮未安装分词库，不虚报精确Token或节省比例。根规则1551字符，采用短文档并按2000 Token目标设计。

<!-- inventory:start -->
|文档|操作|职责|字节|
|---|---|---|---:|
|[AGENTS.md](../AGENTS.md)|新增|全局边界、加载与维护规则|3179|
|[backend-java/backend-java/AGENTS.md](../backend-java/backend-java/AGENTS.md)|新增|Java专属规范及真实构建入口|1025|
|[ai-service/AGENTS.md](../ai-service/AGENTS.md)|新增|Agent图、工具、记忆与测试规范|1013|
|[android-app/AGENTS.md](../android-app/AGENTS.md)|新增|移动端契约、确认及验证规范|789|
|[notice_crawler/AGENTS.md](../notice_crawler/AGENTS.md)|新增|公开采集、增量与隔离导入规范|814|
|[deployment/AGENTS.md](../deployment/AGENTS.md)|新增|部署/秘密/资源操作边界|736|
|[docs/PROJECT_MAP.md](PROJECT_MAP.md)|新增|文件、符号、调用方向与测试索引|15555|
|[docs/ARCHITECTURE.md](ARCHITECTURE.md)|新增|系统全景、状态与存储边界|3938|
|[docs/DECISIONS.md](DECISIONS.md)|新增|九条有依据的工程决策及代价|3851|
|[docs/CURRENT_STATE.md](CURRENT_STATE.md)|新增|已实现/已测试/未验证/待开发与恢复点|5002|
|[docs/API_CONTRACTS.md](API_CONTRACTS.md)|新增|跨端路由、身份、关键字段与权威定义|7854|
|[docs/modules/JAVA.md](modules/JAVA.md)|新增|Java核心业务链路及报名定位样例|3979|
|[docs/modules/AGENT.md](modules/AGENT.md)|新增|图、工具执行、上下文与响应链路|3462|
|[docs/modules/ANDROID.md](modules/ANDROID.md)|新增|页面入口、API/契约与验证边界|2377|
|[docs/modules/NOTICES.md](modules/NOTICES.md)|新增|来源发现、采集、入库、查询与覆盖|2453|
|[docs/modules/OPERATIONS.md](modules/OPERATIONS.md)|新增|配置归属、验证及增量维护方法|3802|
|[ai-service/README.md](../ai-service/README.md)|修改|新增知识入口，保留历史内容|10465|
|[android-app/README.md](../android-app/README.md)|修改|新增知识入口，保留历史内容|11551|
|[notice_crawler/README.md](../notice_crawler/README.md)|修改|新增知识入口，保留原采集说明|5451|
|[deployment/README.md](../deployment/README.md)|修改|新增知识入口，保留原运行手册|5780|
|[AI_CHANGELOG.md](../AI_CHANGELOG.md)|修改|追加本轮文档建设与验收记录|32005|
|[docs/CONTEXT_VALIDATION.md](CONTEXT_VALIDATION.md)|新增|本轮验收、尺寸与定位演练|7672|
<!-- inventory:end -->

## 加载策略与新会话用法

1. 根AGENTS提供全局约束；涉及哪个子模块，就读取该模块AGENTS。子目录启动且根规则未载入时，明确补读根文件；Markdown链接不会自动把所有文档加载进上下文。
2. 接续任务才读CURRENT_STATE恢复区；按关键词在PROJECT_MAP定位一行，读取相关模块说明及目标源码。无需完整读15KB索引。
3. 涉及契约或设计变更才展开API_CONTRACTS或DECISIONS相应部分。证据/日志按需读取，依赖/构建目录不纳入默认上下文。
4. 每层信息不够时逐步扩大，先调用者/消费者、再相关测试/配置；找不到符号时修复索引，不坚持错误路径。

例：新会话收到“修复二课重复报名”，先搜索PROJECT_MAP的“二课/报名”，再按Java模块样例追踪submit/reserve及两端测试。不会先读取所有README、历史交付、HTML样本或学校原始响应。

## 模拟定位验证：二课重复报名

本轮实际按新索引做定向读取，没有再次进行仓库级搜索：

- 文档入口：根规则 → PROJECT_MAP两行（预检/防重、事务锁）→ Java局部规则及JAVA.md的“报名定位样例”。涉及客户端再遵循Android局部规则。
- 目标源码/测试共7个：ActivitiesScreen.tsx、api.ts、SecondClassroomMemberController.java、SecondClassroomActivityService.java、SecondClassroomOperationRepository.java、SecondClassroomIT.java、enrollment.test.ts。均由索引或样例明确定位，使用限定符号与片段读取。
- 确认链路：ActivityDetail预检/Alert确认 → enrollActivity → Controller.enroll → ActivityService.submit → verifyNotParticipating/reserve → 上游ENROLL及finish。
- 具体断言：enrollmentAcknowledgementAndDeduplication对相同/新requestId均断言409且学校调用一次；uncertainEnrollmentCannotBeRetried断言UNKNOWN后新请求受阻；移动测试断言写请求不重试且不显示未知结果为报名成功。
- 结论：能够找到处理入口、防重持久化及对应回归测试；本轮只核对代码与测试断言，没有执行报名或重跑这些测试。索引精确符号不依赖易过期行号。

## 一致性检查

<!-- checks:start -->
- 本地链接：325处已核验，失效路径0；覆盖22份文档（含既有README/CHANGELOG）。
- 定位符号：46/46在指定文件存在；报名调用链及关键断言已逐段核对。
- 业务/配置指纹：257/257与本轮文档编辑前一致。
- 敏感值检查：私钥块、常见API密钥/JWT、凭据赋值模式命中0；仅扫本轮文档，未读取秘密文件。
- 证据状态：复核历史报告，与本轮业务重测明确分离；真实部署与学校状态保持未验证。
<!-- checks:end -->

检查范围：22份新增/修改Markdown的本地链接、PROJECT_MAP的46个指定文件符号、报名链路源码/测试断言、主要API的Controller/schema/网关依据，以及本轮文档中的敏感值模式。代码侧以257个源文件/测试/配置指纹比对确认未改变；不扫描.env、secrets或原始私有数据。

历史证据复核：24份Java TEST XML汇总239通过，Python离线XML110、模型记忆XML3、采集器XML62均无失败；acceptance.json证实隔离导入与记忆结果。Android测试/类型检查及模型基础路由4项仍按上轮交付记录标注，不伪装本轮执行。没有为文档验收启动Docker、模型调用或设备。

## 未确认信息

- 当前部署版本、真实数据库迁移/数据量、调度存活和学期配置：未探测运行环境；源码/Compose不能证明服务状态。
- 真实学校报名审核枚举、资格细节、实际报名成功：缺上游证据且本任务禁止业务操作。
- 体育部稳定公告入口与全站历史覆盖：本轮未追加网络采集，仅保留既有明确缺口。
- 根级文档的版本同步方式：当前只有Java内层Git仓库可确认；本轮未擅自建仓、移动文件或提交。跨会话本机可读不等于远端已备份。
- 文档与模型Token成本的定量关系：记录了字节/字符与实际定位范围，没有新会话对照实验或精确分词计数。

## 后续维护

按 [OPERATIONS](modules/OPERATIONS.md) 的事实变化表增量维护。每次只更新受影响条目，重要设计写DECISIONS；新增入口写PROJECT_MAP；状态/恢复点写CURRENT_STATE；接口改动写API_CONTRACTS。最后检查链接和符号，临时日志不进入知识库；凭据和私有数据永不进入文档。证据文件清理后须把状态降级为历史记录或补充新证据。



## AUST AI 全仓审计与重构

基准为 `e450f743536152b09a76f1a7405b2081d03ceaf1`。主工作区包含独立 Java Git 状态和本地数据，使用同一基准的独立 worktree 验证。以下文件统计来自 Git 文件清单，计入新增根 CI 和忽略规则。代码行按项目源文件的物理行统计，排除依赖、构建输出和 fixture 目录。测试行按 test/tests 目录及测试文件名统计。

| 模块 | 文件数前 → 后 | 生产代码行前 → 后 | 测试代码行前 → 后 |
| --- | ---: | ---: | ---: |
| Agent | 74 → 74 | 9,781 → 10,003 | 4,206 → 4,355 |
| Android | 98 → 93 | 11,701 → 11,493 | 1,154 → 1,196 |
| Java | 254 → 253 | 15,603 → 15,613 | 7,847 → 7,866 |
| 部署 | 42 → 42 | 1,489 → 1,489 | 238 → 238 |
| 公告采集 | 38 → 25 | 1,074 → 1,074 | 538 → 563 |
| 根代码与文档 | 41 → 43 | 38 → 38 | 0 → 0 |
| 合计 | 547 → 530 | 39,686 → 39,710 | 13,983 → 14,218 |

70 份文档保留。根规则、项目索引和当前状态合计从 54,384 降至 11,551 字节，减少约 79%。两份长变更日志以基准提交归档。学伴图片及生成查看器共 3,593,945 → 960,282 字节，减少约 73%。文档字节和模型请求字符只衡量相应载荷体积。当前未达到生产和测试行数降幅目标。

### 入口和依赖证据

- Java 在主源码中有 21 个控制器注解位点、28 个服务注解位点、136 个请求映射和 6 个定时任务位点。用 `rg -n '@(RestController|Controller|Service|Scheduled)|@(Get|Post|Put|Delete|Patch|Request)Mapping' backend-java/backend-java/src/main/java` 列出全部位置。
- Agent 的 FastAPI 入口是 `main.create_app`（健康、文字、图片三个路由）。`runtime.AgentRuntime` 调度 `deepseek.py` 六个节点，公告图和服务图各一个节点。工具全集及写权限在 `tool_registry.REGISTRY`，对应关系在 `intent.ALLOWED`。
- Android 入口是 `index.ts` → `App.tsx` → 业务页面。请求经过 `src/api.ts` 和 `src/contracts.ts`，Expo 插件及原生桥接从 `app.config.ts` 及相关原生配置定位。部署通过 Compose、Nginx、Windows 启动器或 systemd 进入。公告入口从 `notice_crawler` 各 CLI 直接调度。完整业务定位见 [PROJECT_MAP](PROJECT_MAP.md)。
- 通过 Git 清单、路径名和常见密钥格式扫描公开基准的两次提交。规则未命中疑似凭据，公开基准中五个环境文件均为示例。仓库历史后的其他远端引用、秘密有效性和非典型格式未验收。

### 决策与回滚边界

| 文件或符号 | 证据与依赖方 | 决定、风险及验证 |
| --- | --- | --- |
| `notice_crawler/**/__pycache__` | Git 跟踪 13 个 CPython 缓存。导入由 Python 源码完成 | 删除并根级忽略。采集、恢复和导入改用合成夹具，原始样本验收留作可选 |
| `Start-Phone-Test.cmd`、`Stop-Phone-Test.cmd` | 原启动和停止脚本重复环境及退出码处理。使用者依赖双击入口 | 停止委托同一入口，仍委托 `deployment/phone_test.py` 执行；保留 USB、热点和防火墙模式边界 |
| `recognize`、`route`、`compose`、`ModelBudget` | 旧流程在同一轮多次理解消息。工具执行仍依赖注册表、Java 和显式确认 | 合并常见只读计划，保留受预算约束的旧模型输出回退。日期快速路径、预算和越权参数走 HTTP 回归 |
| `DraftAction`、`AgentRuntime._course_draft_action`、`CourseBatchCard` | 旧卡确认直接调用 Java，草稿取消走自由文本。Java 已以预览 ID 和事务防重 | 当前客户端按会话、修订和预览 ID 确认或取消。保留 Java 对旧客户端的合同。回滚 Android 卡片时一并回滚 Agent 对应协议，可保留数据库与旧接口 |
| `CompanionStage.tsx`、`companionViewer.json`、`companion/{build.mjs,portrait.js,portrait.vert}` | 查验调用方只有聊天欢迎区、形象选择页和专用构建脚本。形象 ID 存在独立的 `PersonaProvider` | 删除 WebView Canvas 查看器和生成输入，保留原生立绘、选择及门户 WebView。通过类型、测试和 Android bundle 验证 |
| `useRetainedRead`、`RetainedReadCache`、`browseActivities` | 首页原始活动列表和活动广场各查一次同类数据。资格口径来自 Java | 首页改用同一资格接口、查询键与账号缓存。同查询并发合并，账号切换和授权变化切换缓存。合成消费者测试验证一次请求 |
| `ManualCourseService.previewGroups/conflicts` | 同组课次窗口以相同 owner、semester、日期读取两次 | 同一结果用于冲突和重复判定，事务及持久化入口沿用。跑隔离 PostgreSQL 和 Java–Agent 桥接 |
| `notices/history.json` | 只有 `NoticeIT.historyAndIdempotence` 使用，关键断言为跨批次、重复导入、版本及附件数 | 以 51 条合成记录跨过 50 条批界，删除历史大样本。复验重复导入与附件计数 |
| `AcademicPageController`、认证、Flyway、校园写入、Expo 原生桥接、定时任务 | 存在 Spring 注册、外部接口、构建或真实数据依赖 | 高风险保留，不能按静态引用推断可删除。Cpdaily 深度重整、停用有消费者的天气/搜索/记忆及更多接口删除待决策。全部改动均可从基准重新检出作对照 |

基准最大的 30 个源文件，数字为物理行。Java 类名在 main/test 源码目录定位。其余路径按模块查找。

| 排名 | 文件与行数 | 排名 | 文件与行数 |
| ---: | --- | ---: | --- |
| 1 | AcademicLoginIT.java 1370 | 16 | api.ts 612 |
| 2 | deepseek.py 1338 | 17 | schemas.py 585 |
| 3 | CpdailyScreen.tsx 1018 | 18 | NoticeIT.java 554 |
| 4 | course_workflow.py 944 | 19 | LeaveChatCards.tsx 552 |
| 5 | CpdailyService.java 923 | 20 | AppAuthenticationIT.java 484 |
| 6 | SecondClassroomIT.java 902 | 21 | NoticeService.java 461 |
| 7 | CourseClarifyModal.tsx 778 | 22 | test_academic_sprint.py 454 |
| 8 | leave.py 761 | 23 | contracts.ts 450 |
| 9 | ActivitiesScreen.tsx 710 | 24 | academic-ui.test.mjs 437 |
| 10 | academic-ui/app.js 704 | 25 | public_info.py 424 |
| 11 | runtime.py 677 | 26 | mobile.test.ts 422 |
| 12 | ManualCourse.tsx 638 | 27 | AcademicClientTest.java 410 |
| 13 | ChatScreen.tsx 629 | 28 | App.tsx 407 |
| 14 | ManualCourseService.java 628 | 29 | services.py 406 |
| 15 | phone_test.py 620 | 30 | crawler.py 399 |

### 同条件测量

对审计提交及重构 worktree 分别进行五轮本地 HTTP 请求。每轮使用相同模拟上海时间、固定模型响应和 Java 课表夹具。表中字符为序列化 messages 和工具定义的字符数，耗时为端到端本地中位数。课表均返回已同步窗口没有匹配课程，闲聊均正常回答。

| 用例 | 模型次数前 → 后 | 输入字符前 → 后 | 中位耗时毫秒前 → 后 |
| --- | ---: | ---: | ---: |
| 今天有什么课 | 3 → 0 | 10,820 → 0 | 15.8 → 6.0 |
| 帮我看看明天的课表 | 3 → 0 | 10,829 → 0 | 12.1 → 5.5 |
| 下周课表 | 3 → 0 | 10,814 → 0 | 12.1 → 7.0 |
| 今天心情不错 | 2 → 1 | 7,813 → 6,492 | 10.1 → 7.7 |

复杂组合专项验证一次规划与一次总结，模型提交伪造记录 ID 时整批在 I/O 前拒绝。结构化课程确认与取消共用零模型路径。真实模型 Token、线上响应时长、真机请求次数和真实资格命中率未测。测试夹具的字符和本机耗时不能代表线上 Token 和延迟。

### 测试分层

- 基准 Agent 321 通过、4 跳过、17 排除，212.76 秒。重构后全套携带隔离 Redis 为 333 通过、17 个在线用例排除，254.59 秒；随后新增的两个组合规划断言单独通过。
- 基准 Java 149 个单元用例有 19 个错误，主要是公开检出缺少本地样本。隔离 PostgreSQL 上 `mvn verify` 后单元 148 通过、1 原始样本跳过，集成 116 通过、1 桥接条件跳过。随后在同类型隔离库中显式执行 Java–Agent 桥接通过，覆盖图文加课、新旧卡及同步、撤销和恢复。
- Android 基准 67 通过、1 个联网契约跳过。当前为 69 通过、1 跳过，类型检查及离线 Android bundle 导出通过。ADB 无连接设备，真机为 NOT_TESTED。
- 公告采集及部署基准有两个集合导入错误。现为 73 通过、1 个原始证据跳过，另有 5 个子用例通过。
- 快速回归用各模块单元测试。完整离线加隔离 Redis、Testcontainers、跨端桥接和 Android bundle。真实环境层单独记录设备、学校会话、写入授权和模型预算，GitHub Actions 只配置离线路径，本轮未触发远端运行。
