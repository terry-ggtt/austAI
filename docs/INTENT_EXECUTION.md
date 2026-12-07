# AUST AI 意图识别与课程操作

核验日期 2026-12-02。本文记录重构前的真实调用链、实现和隔离验证范围。

## 重构前的调用链

```mermaid
flowchart LR
    UI["Android ChatScreen / CourseBatchCard"] --> API["FastAPI 文本与图片入口"]
    API --> RT["AgentRuntime"]
    RT --> CONTEXT["按应用会话和聊天 ID 加载上下文"]
    CONTEXT <--> REDIS["Redis 或进程内状态"]
    CONTEXT --> DISPATCH{"请求分流"}
    DISPATCH --> INTENT["DeepSeek 图 intent 节点"]
    DISPATCH --> RULE["规则服务图或公告图"]
    INTENT --> DRAFT["课程判断、解析及执行"]
    INTENT --> CLASSIFY["模型结构化意图"]
    CLASSIFY --> ROUTE["记忆节点与模型工具计划"]
    ROUTE --> REG["Tool Registry 校验"]
    REG --> TOOL["固定 Java HTTP 路径"]
    DRAFT --> TOOL
    RULE --> TOOL
    TOOL --> JAVA["Java 应用会话、授权和校园协议"]
    JAVA <--> SCHOOL["教务与二课平台"]
    JAVA <--> DB["PostgreSQL"]
    DB --> RESULT["结构化响应与证据"]
    SCHOOL --> RESULT
    RESULT --> COMPOSE["确定性回复或 LLM 组织证据"]
    COMPOSE --> UI
```

| 现象 | 根本原因 | 关联风险 |
|---|---|---|
| 取消语句进入添加面板 | course_workflow.handles 同时接受加课、撤销和续写。原取消规则只覆盖少量整句表达，通用解析会把漏掉的操作语句当课程名 | 旧草稿和新操作争用入口，命令进入名称或地点 |
| 全部撤销后状态不一致 | 批量确认采用自由文本，确认时重新读取有效记录，再逐条调用单课撤销 | 用户审核对象漂移，中途失败可能部分写入，撤销标记缺少课次快照 |
| 同一句楼名时成时败 | Python 最终以 ID 查 Java，但模型生成候选楼名，查询只尝试精确或包含匹配 | 错字和简称被不同轮次改写或忽略 |
| 确认状态与面板错位 | 删除候选复用草稿选择，不同操作共用会话中最近的课程任务 | 「确认」有机会落到旧草稿；成功状态缺少单独回执契约 |
| 难以定位同类问题 | 工具白名单和模型预算已存在，课程意图与执行在同一节点 | 意图分类、参数标准化和执行难以独立回归 |

源码入口见 [FastAPI](../ai-service/app/main.py)、[AgentRuntime](../ai-service/app/agent/runtime.py)、[LangGraph](../ai-service/app/agent/deepseek.py)、[Java 课程服务](../backend-java/backend-java/src/main/java/dev/austai/backend/schedule/service/ManualCourseService.java) 和 [Android 聊天](../android-app/src/ChatScreen.tsx)。

## 当前设计与数据流

```mermaid
flowchart LR
    A["文本、图片和已验证上下文"] --> B["Pydantic IntentResult"]
    B --> C{"业务意图"}
    C -->|课程操作| D["独立课程节点"]
    C -->|单独空教室查询| E["规范化查询条件"]
    C -->|其他校园业务| F["意图白名单与工具计划"]
    C -->|缺项或低置信度| G["澄清"]
    D --> I["Java 校验、保存预览"]
    I --> J["Android 清单与用户确认"]
    J --> K["Java 事务、修订号与回执"]
    K --> L["课表刷新"]
    E --> M["Java 教务目录和楼栋 ID"]
    M --> N["Java 已核实的占用记录"]
    F --> O["工具输入输出校验与限时调用"]
    N --> P["结构化结果"]
    O --> P
    P --> Q["事实卡片和证据回复"]
```

- [意图契约](../ai-service/app/agent/intent.py) 保留内部枚举并派生领域与统一动作。模型输出校验置信度、目标、实体、过滤器、缺槽、确认和澄清标志及多任务数量。关键课程操作结合动作、目标、范围和草稿状态进行确定性分类。其他读请求复用现有确定性路由、模型分类和工具白名单。
- [课程操作](../ai-service/app/agent/course_operations.py) 在 Java 预览前匹配本人课程。同名需要选择，批量范围不清先澄清。已保存课程支持教室、星期和节次调整，沿用 Java 学期、节次和冲突规则。课程创建沿用文本、图片和批次草稿。
- [楼栋解析](../ai-service/app/agent/building_directory.py) 依次匹配完整名称、别名、规范化名称与有界编辑距离。目录中存在标准名时才启用天宫南别名。多候选返回带校区的楼名，待用户确认。楼层支持中文数字、全角数字、F 后缀和地下楼层。
- [空教室结果](../ai-service/app/agent/classroom_search.py) 包含标准楼栋、查询日期、楼层、节次、时间和容量条件。结果卡含教室编号、已核实的空闲节次数量和节次及教务来源。区分占用、未知、无记录、过期与失败。保留 10 张卡展示上限和未指定楼栋时 4 栋并发查询的范围限制。
- [工具注册表](../ai-service/app/agent/tool_registry.py) 定义输入、结果、超时及写入标记。整组计划先校验、去重和隔离副作用调用。Java GET 在连接、协议错误或 503 时最多重试一次。写请求不自动重发。确定性业务回执直接展示。
- [观测](../ai-service/app/agent/telemetry.py) 以 request_id 和脱敏聊天标识关联意图、工作流、工具和 Java 事件，记录动作、实体及筛选个数、重试次数、结果和耗时。原话及参数值用于本轮与受限会话。日志采用固定字段以避免记录课程名、个人账号和凭据。

## 课程状态机

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Draft: 补齐或修改
    Draft --> AddReview: Java 校验
    Draft --> Cancelled: 用户取消
    AddReview --> Cancelled: 作废预览
    AddReview --> Active: 加课确认
    Active --> OperationReview: 冻结目标和修订号
    OperationReview --> Active: 调整确认、过期或关闭
    OperationReview --> Removed: 删除或撤销加课确认
    Removed --> RestoreReview: 查找最近一次删除
    RestoreReview --> Active: 按原定义和日期恢复
    RestoreReview --> Removed: 过期或关闭
```

V21 沿用 manual_courses 的来源、归属、创建时间和软删除字段，新增修订号及 assistant_course_operations。Java 清单保存操作前定义、实际课次日期、目标 ID 与修订号，15 分钟有效。确认以清单 ID 为幂等键，与课表同步共用逐用户写锁。更新检查学期和时间冲突。恢复重建原日期的课次，投影生成新课次 ID。历史删除没有对应原始课次快照，无法补建准确的恢复记录。

官方同步只更新官方课次覆盖代次。官方与自定义来源由 manual_course_id 隔离。AI 操作还校验当前应用账号与 AI_TEXT、AI_IMAGE 来源。显式「全部 AI 加课」覆盖该账号所有学期的有效 AI 课程。附带额外学期或课程限制的表达先澄清。

## 验证入口

- [课程与地点专项](../ai-service/tests/test_intent_regression.py) 和 [空教室回归](../ai-service/tests/test_classroom_experience.py) 检验意图、HTTP 参数、同名、错字和多轮工作流。
- [全局语料](../ai-service/tests/fixtures/intent_golden.txt) 每个动作包含八类表达。离线验证语料结构。显式启用 AUST_LIVE_INTENT_GOLDEN=1 可运行合成语料分类评估并输出准确率、易混淆负例误路由率、一致性和耗时。
- [隔离 PostgreSQL 集成](../backend-java/backend-java/src/test/java/dev/austai/backend/AcademicLoginIT.java) 验证归属、回滚、重放、恢复与官方同步。设置 AUST_SPRINT_AGENT_PYTHON 可运行同一隔离库的 FastAPI → Java 桥接。
- [Android 契约测试](../android-app/tests/mobile.test.ts) 核验确认仅提交对应清单 ID、回执匹配、明确失败不自动重试。正式课操作使用独立确认面板，成功触发课表刷新。

三端联检入口见 [Verify-Intent-Regression.ps1](../Verify-Intent-Regression.ps1)。采集环境允许的安全日志时，可在 Agent 环境执行 python -m app.agent.intent_metrics，并通过标准输入传入日志，得到工具成功率、响应时间和显式纠正信号比例。纠正信号来源是用户明确说「不对」或「我更正」等文本模式，模型误判率由带标注的语料评估。


## 2026-12-02 验证结果

| 验证范围 | 结果 |
|---|---|
| Agent 离线全量 | 248 通过，3 项需要隔离 Redis 的用例跳过，16 项在线用例未选中 |
| 隔离 Redis | 单独运行上述 3 项全部通过 |
| Java 与 PostgreSQL | 135 项单元、110 项集成通过。V21 在 Testcontainers 内完成空库迁移和已有历史迁移，含 FastAPI → Java 桥接 |
| Android | TypeScript、45 项单元/契约和 Expo Android bundle 导出通过，1 项在线契约跳过 |
| 网关 | 2 项通过，验证预览及确认路由只接受 POST |
| Android 真机 | ADB 设备列表为空，待实体手机连接后验收 |

待补的验证包括真实学校目录、全量在线意图准确率和实体手机交互。已添加全量语料与评估入口。参数和工具路由的精确值在关键链路专项中核验，所有业务的准确率尚未汇总。已保存课程自然语言调整当前支持星期与节次。已部署服务和发布包等待后续环境切换。

## 2026-12-02 指定课程恢复与会话打断专项

### 审计结论

原 FastAPI 入口将含“加课”的句子送入课程工作流。课名筛选发生在部分删除分支，恢复被表示为撤销最近删除，Java 仅支持 LATEST_REMOVAL。因此扩展 Prompt 无法让 Java 缩小恢复范围。Android 原先寻找最近带草稿或操作的消息，一轮普通查询之后仍可显示上轮操作面板。

### 从一句话到数据库

1. AgentRuntime 加载绑定应用会话与聊天 ID 的短期上下文。LangGraph 先识别明确命令、正在补充的参数和结构化模型分类。模型使用既有提供商，输出的记录 ID 不授权课程变更。
2. IntentResult 的 domain、verb、target、scope、missing_slots 和 context_mode 用于表示决策。内部 action 保留历史指标标签。低置信或不完整的写请求进入澄清。同名课程按 Java 定义 ID 区分，一组可以包含多次上课日期。
3. 查询走 Java 本人历史读接口，显示状态、地点、时间和周次或日期。只读草稿查询读取该对话保留的任务。冲突检查复用 Java 对课次日期与时间区间的比较并排除自身。
4. “恢复操作系统”仅匹配本人已撤销的同名 AI 课程；“恢复所有 AI 加课”选择本人有匹配删除快照的全部已撤销课程；“撤销上次删除”仍使用最近删除批次。创建、正式课调整、删除和恢复分别生成对应预览。
5. Java 使用原有事务锁，按所有者、AI 来源、选定 ID、修订号、软删除状态应用快照。文本确认与 Android 卡片确认共用一个 Java 回执。取消预览在同一把锁下使其过期，保留已提交回执。
6. PENDING_COURSE 保留缺失的课程名槽位，或保存待确认的 Java 操作 ID 与动作。AI_COURSE_LIST 保存刚展示的定义 ID 和名称，用于解析“操作系统呢”“全部删除”。两者跟随短期会话 TTL。Redis 保存时检查任务修订号；每轮 LangGraph 的 checkpoint 继续按请求独立。另起任务后，旧草稿需恢复或重新编辑方可确认。
7. Android 仅在当前消息显示可执行操作卡，聊天确认通过 course_changed_on 刷新课表。结构化日志以 request_id 关联意图、上下文、业务范围、工具、错误码与耗时，认证会话内用带密钥的名称摘要关联目标，避免输出原话和课程名。

### 发布边界

本次复用 V21，无新增 Flyway 迁移。上线涉及 Java、Agent、Nginx 路由和 Android 客户端。历史读接口保留每次 150 组上限。缺少删除快照的旧记录可以查询，无法据此推断并重建原始课次。普通比赛沿用已有竞赛来源，二课活动走二课平台资格筛选，认证指导和报名继续使用各自入口。

### 验收记录

| 检查 | 本轮结果 |
|---|---|
| FastAPI、LangGraph 与会话存储 | pytest 离线选择在隔离 Redis 上运行，280 项通过，17 项在线标记未纳入该命令。新增 HTTP 专项包含命名恢复、查询、同会话确认、打断、陈旧卡片、精确对象及模型误报 ALL。 |
| Java 和 PostgreSQL | Maven verify 通过，135 项单元、110 项集成。FastAPI 桥接覆盖删除、按名恢复、冲突读取、作废后拒绝确认及再次指定删除；JUnit 核验最终课次数、身份隔离、重复确认和回滚。 |
| Android 和网关 | TypeScript 检查通过，45 项客户端测试通过，1 项在线契约按配置跳过。2 项网关策略与转发测试通过。 |
| 实际模型分类 | 项目配置的 DeepSeek 在 23 组、184 条合成语料上运行意图节点。138 条正例命中 118 条，23 条易混负例中 1 条触发误路由指标，14 组的六种正向表达产生一致标签。此项评价采用既有路由标签，不涉及真实校园写入。 |
| 置信度 | 另取 42 条口语和错字样本直接调用分类器。阈值 0.65 与 0.80 均接受 41 条，其中 5 条标签错误；0.90 接受 33 条，其中 3 条错误。本轮保留 0.65 的澄清阈值。写操作单独校验目标与确认凭据。 |
| Python 静态检查 | compileall 通过。Pyright 单查 intent、course_operations、conversation 为 0 个错误。对本次涉及的 9 个 Python 运行模块合查仍有 229 个诊断，涉及图状态可选键、工具参数类型收窄等。运行回归与静态检查分别记录。 |

### 修改文件

| 模块 | 文件 | 职责 |
|---|---|---|
| Agent 契约与路由 | app/agent/intent.py、deepseek.py、runtime.py、app/schemas.py | 意图校验、图路由、绑定会话的确认/取消、返回课表刷新日期 |
| Agent 执行与状态 | app/agent/course_operations.py、course_workflow.py、conversation.py、services.py、telemetry.py | 精确目标、组与周次展示、短期状态及修订号、认证 HTTP 调用、事件字段 |
| Agent 验证 | tests/test_course_routing.py、test_checkpoint.py、test_global_intent_corpus.py、academic_java_bridge.py、fixtures/intent_golden.txt | HTTP、跨 worker 恢复、模型评测、真实 Java 桥接、独立标注语料 |
| Java | ManualCourseController.java、ManualCourseService.java、AcademicLoginIT.java | 状态与名称筛选、课程操作事务及 PostgreSQL 断言 |
| Android | src/ChatScreen.tsx、CourseOperationCard.tsx、contracts.ts | 仅对当前卡片执行操作、按 ID 取消、刷新及响应校验 |
| 网关 | deployment/nginx.conf、deployment/test_hotspot_test.py | 新的清单取消路径与方法验证 |
| 项目记录 | docs/API_CONTRACTS.md、INTENT_EXECUTION.md、DECISIONS.md、PROJECT_MAP.md、CURRENT_STATE.md、根 AI_CHANGELOG.md | 接口、验收与恢复信息 |
