# 已确认的工程决策

核验：2026-11-26。以下是从当前实现和既有交付记录提取的决策，不补写虚构的历史讨论。仅在决策变化时追加/标记替代；旧结论不得静默当成新设计。

|ID|问题 → 当前选择|收益与代价|依据|
|---|---|---|---|
|D01|学校协议与身份复杂 → Java统一校园业务，Python编排，Android确认交互|集中权限与协议；代价是三端契约同步|[架构](ARCHITECTURE.md)、[接口](API_CONTRACTS.md)|
|D02|模型计划可能含未知工具/低置信度 → 独立IntentResult校验、最多4子任务、低于0.65澄清、一次结构纠正|控制误调用；增加模型调用成本且不保证永远成功|[intent.py](../ai-service/app/agent/intent.py)、[deepseek.py](../ai-service/app/agent/deepseek.py)、[测试](../ai-service/tests/test_intent.py)|
|D03|重复报名/提交超时结果不明 → 明确确认、本地操作记录与事务锁、已受理和UNKNOWN阻断重报|减少重复写；保守阻断可能降低可用性，取消后重新报名对账尚未开放；本地预检不锁学校名额|[活动服务](../backend-java/backend-java/src/main/java/dev/austai/backend/secondclassroom/service/SecondClassroomActivityService.java)、[操作库](../backend-java/backend-java/src/main/java/dev/austai/backend/secondclassroom/repository/SecondClassroomOperationRepository.java)、[测试](../backend-java/backend-java/src/test/java/dev/austai/backend/SecondClassroomIT.java)|
|D04|旧课表覆盖不代表整学期完整 → 逐周核验后事务发布，失败保留快照，显式SYNC_STALE|避免误报无课；成本是同步上游请求增多|[CurrentScheduleSync](../backend-java/backend-java/src/main/java/dev/austai/backend/schedule/service/CurrentScheduleSync.java)、[V14](../backend-java/backend-java/src/main/resources/db/migration/V14__verified_weekly_schedule_snapshot.sql)|
|D05|自动提取可能记错或跨用户泄露 → 只存明确授权原话，Java从身份取owner，支持精确删除|可控、可撤销；不自动积累推断偏好，混合记忆写+业务请求需拆开|[memory.py](../ai-service/app/agent/memory.py)、[MemoryService](../backend-java/backend-java/src/main/java/dev/austai/backend/memory/MemoryService.java)、[MemoryIT](../backend-java/backend-java/src/test/java/dev/austai/backend/MemoryIT.java)|
|D06|进程内上下文重启丢失，单一 TTL 让任务随闲聊过期 → Redis 分键保存近期对话、加课任务与单轮检查点，长期偏好和明确备注由 Java 持久化|短期历史用限长摘录省模型调用，长消息尾部可能丢失。任务字段与版本独立保留。当前 Compose 的无盘 Redis 支持跨 Agent 进程，Redis 重启会清空缓存|[conversation.py](../ai-service/app/agent/conversation.py)、[checkpoint.py](../ai-service/app/agent/checkpoint.py)、[测试](../ai-service/tests/test_checkpoint.py)|
|D07|无命中不等于无公告 → 来源配置/采集新鲜度与搜索结果分离，增量导入和版本留存|回答可说明覆盖不足；多维护一条采集状态链，样本不等于全站扫描|[NoticeService](../backend-java/backend-java/src/main/java/dev/austai/backend/notice/NoticeService.java)、[scheduler](../notice_crawler/scheduler.py)、[来源清单](../COLLEGE-SOURCE-INVENTORY.md)|
|D08|网页/学校字段不完整 → 未知保留未知，时间/审核枚举不凭经验补齐|更可核验；推荐与空教室结果可能保守少报|[空教室](../ai-service/app/agent/classroom_search.py)、[报名显示](../android-app/src/enrollment.ts)、[源码定位](PROJECT_MAP.md)|
|D09|新会话反复扫描、文档逐渐膨胀 → 小根规则+可搜索索引+按模块加载+状态与历史分离|减少无关上下文；需要变更时增量维护且允许必要扩查|[根规则](../AGENTS.md)、[维护规则](modules/OPERATIONS.md)|
|D10|一轮请求跨多条图，重试计数和现场排查分散 → AgentRuntime 统一请求生命周期，按请求 ID 记录预算、耗时及结果|能定位模型、工具和缓存故障，单进程日额度可随实例数增长|[运行时](../ai-service/app/agent/runtime.py)、[事件](../ai-service/app/agent/telemetry.py)、[回归](../ai-service/tests/test_engineered_runtime.py)|
|D11|学校写入可能已受理而回执丢失，短期缓存也可能在回执后故障 → 整批校验工具计划，写工具单独执行，Redis 故障降级|减少部分执行和误重试，故障期间可能丢失本轮追问上下文|[工具注册表](../ai-service/app/agent/tool_registry.py)、[检查点](../ai-service/app/agent/checkpoint.py)、[回归](../ai-service/tests/test_engineered_runtime.py)|
|D12|采用。指定课程恢复与最近删除曾共享同一范围。命名恢复先查询本人软删除定义，再以选中 ID 和删除修订号冻结清单，确认或取消均绑定该清单。|跨批次部分恢复可复用 V21 已提交快照，旧版本缺失原始课次的删除记录无法重建。|[课程操作](../ai-service/app/agent/course_operations.py)、[Java 执行](../backend-java/backend-java/src/main/java/dev/austai/backend/schedule/service/ManualCourseService.java)、[跨服务回归](../ai-service/tests/academic_java_bridge.py)|
|D13|采用。教务 Token 和今日校园 Cookie 失效时，Android 按平台征得用户同意，在本机保存密码并通过原 Java 接口按需重新登录。|同一平台并发请求共用一次登录，自动重试限只读查询。依赖有效的青途会话和本机安全存储。验证码或密码被拒时需用户操作，服务端和 Agent 不留存密码。|[自动登录](../android-app/src/campusReauth.ts)、[回归测试](../android-app/tests/campusReauth.test.ts)|

新条目保留：问题、方案、代价、代码/测试依据、状态（采用/替代/待验证）。未落地提案不得混写为当前事实。

