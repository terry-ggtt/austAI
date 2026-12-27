# Agent运行链路

按需入口：[索引](../PROJECT_MAP.md) / [局部规则](../../ai-service/AGENTS.md)。工作目录ai-service；以下文件相对此目录。

## 入口、图与响应

最初由 HTTP 处理函数决定调用哪条图，同时处理权限、上下文和组合响应。业务路径增多后，图片转课表、混合查询和失败回执需要共享同一个预算和请求标识。现在 FastAPI 装配连接和图并映射响应，`app/agent/runtime.py:AgentRuntime` 负责请求生命周期，LangGraph 节点负责意图、记忆、规划、执行和回答。

```mermaid
flowchart LR
    A["Android / HTTP"] --> B["FastAPI 输入和响应"]
    B --> C["AgentRuntime 请求预算、会话与调度"]
    C --> D["LangGraph 意图、记忆、规划、执行、回答"]
    C --> E["公开查询或视觉模型"]
    D --> F["工具注册表与 Java 校园接口"]
    F --> G["校园数据、权威回执"]
```

业务图 `deepseek.py:build_deepseek_graph` 使用 `recognize_intent → memory_context → route → tools → compose`。`graph.py:build_graph` 提供公告检索及引用，`services.py:build_service_graph` 提供规则分支。文本和图片转课表共用请求 ID，图状态保存本次输入与计算结果。Java 客户端和身份凭据由运行时持有。输出由 ChatResponse 统一承载。

## 会话联网

`runtime.py:AgentRuntime` 在进入业务图前调用 `tools/public_info.py:plan_public`。明确的公开查询直接走只读工具。独立分句可以并行查询公开来源和原校园图，返回各自的结果或失败。学校主站索引与缓存中的学院公告是两种不同覆盖范围，学校官网结果保留原文和可提取的片段。天气用上海日期和城市级预报，请求城市默认淮南，明确的合肥校区会切换到合肥。可在同一会话里追问「那合肥呢」或「那明天呢」。

官网和校区天气默认开启。`AUST_AGENT_PUBLIC_TOOLS_ENABLED=false` 可关闭。`AUST_AGENT_WEB_SEARCH_API_KEY` 有值时支持「全网搜索 + 公开关键词」，服务端使用 Tavily 的固定搜索地址。启用时可通过服务端环境或 Agent 秘密挂载配置。公开客户端使用运行主机的网络设置。仅传公开检索词或校区坐标，Java 请求的登录信息和历史不会进入公开检索。模型有余量时可根据有限的已返回片段整理搜索答复，片段不参与工具规划。客户端展示后端返回的链接。公开天气服务商的商用条件以其服务条款为准。

## 工具如何执行

- `intent.py:recognize`生成 IntentResult。问候寒暄、情绪闲聊、通用学习编程与无需查本人后台的校园经验咨询直接归入 `general_chat`，仅对无指代的具体校园查询请求澄清；课程安排、官方成绩（排除「绩点怎么算」等概念问答）、明确二课请求、部门公告、同步进度和平台连接状态可走固定路由。对于「第一条的正文」「第二个在哪」等追问，`deepseek.py:direct_read` 先从本会话可见结果取编号。模型处理其余结构化分类，真实工具 schema 及回传调用都受 `intent.py:ALLOWED` 约束；非 `general_chat` 意图下模型未发起工具调用但给出安全建议或追问时保留模型自然回答，同时继续拦截未核实的私有事实和写成功宣称。
- `course_workflow.py` 负责文本和图片的课次提取、补全、恢复、Java 批量预检及已添加 AI 课程撤销。支持中文数字周次/节次/钟点（如「第一到十二周」「五六节」「晚六点到九点」）、自由语序课名、自然实验室/老师表述、按课程名称定位修改活跃草稿，并在规则未能覆盖自由句式时提供有界模型结构化兜底提取（未给具体钟点/节次时强制剥离模型猜测时间）。撤销流程对「撤销所有 AI 加课」及同名多门课程（如两门「计算机网络」）返回带具体日期/地点区分的弹出式澄清选项，支持单门 `#id` 精确撤销、同名整批撤销与全量确认撤销，并在写入后回读课表/助手记录核验。确认仍经 Java 本人校验和课表回读。
- `activity_results.py` 与 `deepseek.py` 对二课活动自动识别「淮南校区 / 合肥校区 / 线上 / 校区未注明」，支持对话内按校区筛选，并在存在合肥校区或异地线下活动时主动追加跨校区提醒与 `CROSS_CAMPUS_HEFEI` 警告。
- 加课缺项由草稿字段体现，歧义时间提示填写明确的 24 小时时分或节次。文字仍支持组号、范围和原有节次简称。请假草稿只抽取用户已给的信息，并保留明确指向的本人课表时段。请假和加课草稿均省略快捷推荐。
- 查询类澄清仍由 `clarification.py` 处理。可选项随当前认证会话保存，话题切换或会话过期时失效。
- `grades.py`只把 Java 的官方汇总变成回复和导航卡片。成绩数值不进入模型润色或短期聊天历史。
- `tool_registry.py:REGISTRY` 注册工具名、Pydantic 参数、描述和读写属性。意图许可决定模型能看到的工具。规划结果归一化别名、合并等价调用，校验整批后再执行，至多四项且写工具独立执行。Java 对写操作给出业务回执，课表同步回执丢失时返回 `WRITE_UNCONFIRMED`。
- `services.py:PrivateCampus.read`携当前应用会话调用固定Java路径；公共公告经 `tools/campus.py:CampusTools` 与 `clients/java.py:JavaClient`。前者仅允许限定POST草稿/同步；记忆写另走memory.mutate，不因此开放报名。
- `classroom_search.py:resolve_intent/search_classrooms`核验“当前”时间、楼层与节次，再组织有证据的结果；有依赖查询不能当纯并发。
- compose只能整理已核验结果；工具失败不当空结果。模型预算与调用控制在 `clients/model.py:CompatibleComposer`。

## 上下文与记忆

`conversation.py:Conversations.key/get/save` 按应用凭据和 session_id 的联合摘要隔离。最近 8 轮各保留至多 800 字符的用户和助手文本，仍按原角色进入模型。移出窗口的内容缩成每条 160 字符的摘录，至多保留更早的 8 轮。摘录降低上下文开销，也会丢失长消息尾部细节。课程草稿、长期记忆操作和成绩答复不写入对话历史。匿名会话只保留公开引用。会话历史及实体引用默认保留 900 秒，由 `AUST_AGENT_CONVERSATION_TTL` 配置。

未完成的加课任务保存精确的周次、地点、节次、缺项和 Java 预检引用，默认保留 86400 秒，由 `AUST_AGENT_COURSE_TASK_TTL` 配置。Redis 使用独立的会话键和任务键。会话写入合并历史，草稿更新校验读取时的版本，避免旧请求覆盖新版。Python 加载本人历史、个人实体或任务时向 Java 重验当前身份。「继续加课草稿」复用已有会话 ID 恢复任务，并检查已有预检是否出现在本人 AI 加课记录。Java 预检自身的有效期和确认条件独立生效。内存版最多保留 500 个会话，随 Agent 进程重启清除。Redis 模式可跨 Agent worker 恢复，当前 Compose 中的 Redis 本身为无盘模式。

`checkpoint.py:RedisCheckpoints` 保存单轮图快照及待写状态。每次请求使用独立 thread_id，跨请求的追问由会话存储处理。配置 Redis 后，启动阶段要求连接成功。运行中 Redis I/O 最多等待 500 毫秒，发生故障后该轮跳过后续短期存储，保留本次已得到的 Java 回执，并以 `CONVERSATION_STORAGE_DEGRADED` 提示短期会话退化。长期记忆和业务写入仍以 Java 和 PostgreSQL 为准。

`memory.py:extract_explicit/read_memories/mutate` 通过 Java 和 PostgreSQL 保存本人明确要求记住的内容。「保存长期备注：…」「查看长期备注」「查看长期记忆」由规则路由，可在新会话使用。活动推荐读取兴趣与活动偏好，一般聊天及看图读取回复语言、长度、称呼等偏好，当前请求优先。个人记忆可在 App 管理页查看和删除，也可以在聊天中删除回复偏好。读取失败时继续一般对话，写入确认以 Java 回执为准。

## 测试与配置定位

每轮默认最多 2 次模型请求，由 `AUST_AGENT_LLM_TURN_CALLS` 配置。结构纠正、文本请求和图片共用额度。今天、明天及整周课表可直接调用 Java。闲聊可在结构化规划中直接回答，复杂只读计划可在同一轮返回工具参数，旧响应仍支持受同一预算约束的工具选择。规划、闲聊和证据整理分别限制输出，且均受 `AUST_AGENT_LLM_MAX_OUTPUT_TOKENS` 上限约束。输入最多默认 24,000 字符，以 JSON 序列化长度限制，意图提示使用最近两轮摘录。配置 Redis 时文本和图片共享 UTC 日额度，计数器不可用时暂停模型调用，确定性业务仍可执行。未配置 Redis 的本地环境使用进程内额度。

按响应的 `X-Request-ID` 或 `request_id` 查询 Agent 日志。该 ID 也传入 Java 请求。JSON 事件 `agent.turn` 记录最终路由、耗时、结果和写请求尝试数，`agent.workflow` 记录意图和图阶段，`agent.tool` 记录工具与读写分类，`agent.model`、`agent.model_budget` 和 `agent.storage` 记录模型尝试、预算拒绝及缓存退化。现有 `llm_usage` 提供供应商报告的 Token 用量。事件字段只含生成的请求 ID、固定结果码、名称与数值。设计参考书中关于分层、预算和按阶段观测的做法。[AI Agent Book](https://waylandz.com/ai-agent-book/) · [可观测性章节](https://waylandz.com/ai-agent-book/%E7%AC%AC22%E7%AB%A0-%E5%8F%AF%E8%A7%82%E6%B5%8B%E6%80%A7/)

专门的运行时回归在 `tests/test_engineered_runtime.py`，从 HTTP 入口验证计划写隔离、写入未知、预算计数及 Redis 故障后的回执语义。

离线：从ai-service运行 `.venv/Scripts/python.exe -m pytest -m "not live_java and not live_llm"`。测试索引涵盖test_intent、test_memory、test_checkpoint、test_recommendations、test_deepseek、test_campus_upgrade、test_classroom_experience；实时模型/Java测试由marker和环境显式开启。

配置源为 [config.py](../../ai-service/app/config.py)，主要键：AUST_AGENT_JAVA_BASE_URL、AUST_AGENT_LLM_PROVIDER、AUST_AGENT_CHAT_TIMEOUT、AUST_AGENT_LLM_TIMEOUT、AUST_AGENT_LLM_CONCURRENCY、AUST_AGENT_LLM_DAILY_CALLS、AUST_AGENT_REDIS_URL、AUST_AGENT_CONVERSATION_TTL。不读取实际密钥；健康接口不证明模型或学校可用。


图片入口由 AgentRuntime 校验应用身份和限制请求体，vision.py 验证文件内容、重新编码并去除元数据。普通看图支持描述、转写、翻译和围绕图像提问。加课时视觉模型先逐行记录周次证据，服务器再根据明确周次列表或完整起止周计算课次。仅出现结束周、仅出现开始周或证据缺失时，草稿标记周次待补，等待用户给出完整范围。CompatibleVision 使用独立限流客户端与标准 image_url 内容块。AUST_AGENT_VISION_PROVIDER 默认 auto，官方 DeepSeek 地址使用同一密钥调用支持视觉的 deepseek-flash。compatible 可独立设置 AUST_AGENT_VISION_BASE_URL、AUST_AGENT_VISION_MODEL、AUST_AGENT_VISION_API_KEY。请求体读取有独立时限，模型识别由 AUST_AGENT_VISION_TIMEOUT 控制。原始图片仅在该次请求处理，后续聊天可参考有限的图片问答文本。

专项测试见 tests/test_academic_sprint.py，跨服务隔离验证由 Java AcademicLoginIT.assistantCrossServiceBridge 启动。测试只用合成样本配合显式选择的在线模型。

V1.3 的课程生命周期、二课筛选、授权交互和验证见 [交付与调用链](../V13_LIFECYCLE.md)。

### 学生口语、多轮指代与操作边界

- [app_guidance.py](../../ai-service/app/agent/app_guidance.py) 在普通文字请求进入业务流程前处理明确的操作教程、隐私限制和他人记录请求。询问「怎么加课」「请假需要什么材料」时直接说明 App 路径，不创建草稿。已有草稿仍由原任务流程显式取消。
- [academic_dates.py](../../ai-service/app/agent/academic_dates.py) 统一解析按上海日历表达的日期、星期和周末。考试查询先分离日期和课名，矛盾日期要求澄清。无效日期不能当成空结果。
- [fast_routes.py](../../ai-service/app/agent/fast_routes.py) 区分「明天第一节在哪」和「第二个在哪」。前者重查明天，优先使用教务节次，缺少节次时明确标注按开课时间排序。后者只引用本会话已展示的顺序。倒序也只对已展示课次生效。早八按 08:00 至 09:00 的交集筛选。
- 「周一到周三我都上啥课」按起止日查询，先统计完整课次，再展示前 8 张卡片并提示是否截断。同一会话下的「只看下午」复用最近一次核验成功的课表日期范围，再读取对应时段。内部字段 `course_window` 不随 HTTP 响应输出。查询失败、过期结果和跨会话数据不能建立新的日期范围。
- 在 `ai-service` 运行 `.venv/Scripts/python.exe -m pytest -q tests/test_student_dialogues.py` 复查。用例经真实 FastAPI 路由运行，固定上海日期并为每天分配不同的合成教室。确定性路径如果额外调用模型或出现非预期校园请求，测试会失败。在线模型探索与这些离线断言分开记录。

最近一次有效课表的可见课次保存在当前会话的 DISPLAYED_COURSES，按展示顺序供请假或同一时段找空教室使用。Java 按本人课次 ID 回读后再比对卡片，时间变动或核验失败时不沿用。多课请假可按序号补选，仍需在正式表单核对确认。空教室追问复用未修改的筛选条件，「没课才找」在换日期后重新检查课表。


## 2026-12-27: bounded session context and verified timetable availability

Session hints are unverified user text, scoped to the authenticated chat and existing TTL; model views are disposable and bounded. Verified entity references and write confirmation remain separate. The new availability path ranks only computed gaps from a verified READY timetable; missing or stale data cannot justify a free-time claim. Model suggestions are constrained to candidate indices and fall back to the verified result without another campus read. See [memory](../QINGTU_MEMORY_AB.md), [phrase recall](../QINGTU_PHRASE_AB.md), [routing](../QINGTU_ROUTING_AB.md), and [historical live paired measurements](../Qingtu-live-20261227-163428-223248.md). All historical measurements were performed before integrating onto Beta 26; not a deployment claim.
