# 校园 Agent 升级：工程审计与实施记录

审计日期：2026-11-25（Asia/Shanghai）。实际工程位于 D:\AustAI；Java 的有效 Maven 工程是 backend-java/backend-java，外层 pom.xml 为空。工作树已有大量未提交开发成果，不能 reset、覆盖或按旧 Git HEAD 重建。

## 已核实的运行链路

```mermaid
flowchart LR
  UI[Android / Expo React Native] --> API[Java Spring Boot 4.1.2 / Java 21]
  UI --> Agent[FastAPI / LangGraph]
  Agent --> Model[DeepSeek 结构化工具调用与回答]
  Agent --> API
  API --> Auth[应用会话 / 独立教务与二课授权]
  API --> DB[(PostgreSQL / Flyway V1–V14)]
  API --> School[真实教务与第二课堂接口]
  Crawler[crawler / pipeline / scheduler] --> Official[官方学院网站 / robots 检查]
  Crawler --> Import[Java 内部公告导入 API]
  Import --> DB
```

审计时 Java/Agent 常用端口未监听。存在 aust-ai-phone-test-db 容器（15433），本次仅执行只读 SQL；未启动带真实学校配置的服务、未运行报名或修改既有用户数据。6379 属于 hmdp-redis，不能将其他项目的 Redis 当作本工程已有设施。

## 工程现状与缺口

| 范围 | 证据与已有能力 | 缺口 / 实施约束 |
|---|---|---|
| Java | Spring Security 应用 Bearer 身份；学校凭据服务端加密；Flyway V1–V14 | 保持现有认证、DTO 与服务分层 |
| 二课 | SecondClassroomMemberController 已有详情、participant、preflight、enroll、cancel、my-activities；ActivityService 已有明确确认、时间/容量检查、身份核对、操作记录 | SecurityConfiguration 对 enroll/cancel denyAll；Nginx 不转发；Android 只读 |
| 报名协议 | POST activities/{id}/enroll，requestId UUID、confirmed、personMaterial=[]；真实上游 ENROLL 使用 id 与 personMaterial | 不能把 HTTP 200 或 ACKNOWLEDGED 当作审核完成。未知数值枚举必须保留未知 |
| 报名并发 | V5 主键(user_id,request_id)，PENDING/UNKNOWN 的(user_id,activity_id)唯一索引；学校请求不自动重试 | 已受理后换 UUID 仍可再次提交；提交前缺少本人 participant 检查。名额最终由学校原子裁决，本地不能锁住外部平台 |
| 公告 | crawler.py、selectors.json、pipeline.py、scheduler.py 已支持多来源、robots、详情清洗、附件、去重、哈希版本、增量、断点、失败重试、状态回报 | 仅三个学院加创新创业来源；不能为其他学院猜列表地址或通用选择器 |
| 公告数据库 | college、notice_source、campus_notice、attachment、version；来源+identity_key 唯一；公开检索支持学院、日期、类别、关键词及正文 | 补全来源使用增量迁移，不重建实体、不覆盖既有数据 |
| Agent | deepseek.py 的 TOOLS 为 Pydantic 参数注册表；route→tools→compose；最多四个调用；并发执行、部分失败、取消与时限已有处理 | 意图与工具规划仍在 route；缺独立 IntentResult 与识别节点 |
| 上下文 | Conversations 保存可引用实体，应用凭据摘要+session_id 隔离；15 分钟、500 会话上限 | 非完整会话历史；无 Redis；graph.compile() 没有 Checkpointer；重启丢失 |
| 长期记忆 | 未发现用户记忆表或管理 API | Java 持久化并从认证上下文取 user_id，Python 不接受模型指定用户；明确授权才写入 |
| Android | Expo/React Native；活动列表/详情、公告详情、原生卡片、私有会话、取消和错误展示已有 | 接报名预检与确认；确认中/未知结果禁重复提交；记忆管理入口 |
| DeepSeek | config.py 与 CompatibleComposer；有超时、并发、每日请求预算、结构校验、安全用量日志 | 本次不输出或复制本地 .env；新增意图调用要纳入总时限与预算 |

## 当前公告覆盖（本次直接读取测试库）

Flyway 14 条迁移均 success=true。campus_notice 共 193 条：计算机 30、人工智能 23、电气 7、创新创业 133。三个学院来源的 last_success_at 与 last_error 均 NULL：有历史导入数据不能证明最近采集成功。旧交付文件中的采集成功时间不作为当前数据库事实。

| 来源 | 官方入口 | 条数 | 状态 |
|---|---|---:|---|
| 计算机科学与工程学院 | https://jsj.aust.edu.cn/index/tzgg.htm | 30 | 已配置、有数据；最近采集时间未知 |
| 人工智能学院 | https://ai.aust.edu.cn/tzgg.htm | 23 | 已配置、有数据；最近采集时间未知 |
| 电气与信息工程学院 | https://dq.aust.edu.cn/index/tzgg.htm | 7 | 已配置、有数据；最近采集时间未知 |
| 创新创业学院 | https://cxcy.aust.edu.cn/jstz.htm | 133 | 已配置、有数据；未关联23学院目录 |

目录内其余20个单位无来源记录：地球与环境、安全科学与工程、矿业工程、土木建筑、机电工程、材料科学与工程、化工与爆破、力学与光电物理、数学与大数据、外国语、医学院、经济与管理、空间信息与测绘工程、人文社会科学、马克思主义、体育部、公共安全与应急管理、新能源与智能网联汽车、公共卫生、碳中和科学与工程。官网在 V8 与 college 表中已有记录；公告入口和访问情况仍需逐站核验，当前状态统一为待核验，不等于没有官方公告。

## 实施顺序与文件范围

1. 审计：本文件；各模块现有测试作为回归基线。
2. 二课闭环：secondclassroom/service/SecondClassroomActivityService.java、repository/SecondClassroomOperationRepository.java、security/config/SecurityConfiguration.java、新增迁移、SecondClassroomWorkflowTest/IT；android-app/src/ActivitiesScreen.tsx、api.ts、contracts.ts；deployment/nginx.conf。复用原上游适配，默认不向运行中的真实服务发布。
3. 公告：复用 notice_crawler；逐站保存官方链接及解析证据，新增来源迁移；公开来源审计记录；验证去重、增量及失败恢复。
4. 独立意图：新增 ai-service/app/agent/intent.py 与测试，在 deepseek.py 中新增识别节点；模型结构化结果经置信度、参数与工具白名单校验后才执行，保留既有多工具路径。
5. 记忆：Java memory 模块、Flyway 用户记忆迁移；Python memory 工具与独立提取节点；专用 Redis 配置和会话存储。不得将 Runtime 中的授权凭据序列化进 Checkpoint；权限来自当前请求重新验证。
6. Android 与端到端：复用卡片与详情、增加记忆管理；Mock 第三方与隔离 PostgreSQL 验证跨用户拒绝、重复提交、未知结果、低置信度、多意图部分失败；类型检查与构建；真实学生操作留待本人执行。

## 验证记录

- 修改前 Python：101 passed，11 个在线测试 deselected。
- 修改前 Android：19 passed，1 个在线契约 skipped；类型检查通过。
- 修改前 Java：230通过；采集器：60通过。
- 本文保留修改前的审计快照。2026-11-26最终结果：Java239、Python离线110、真实DeepSeek7、采集器62、Android22通过（1个可选在线契约跳过），Android类型检查、构建及验签通过。
- 实际实现、证据路径、接口与未满足的外部验收见 [AGENT-UPGRADE-DELIVERY.md](AGENT-UPGRADE-DELIVERY.md)。未进行真机测试或真实报名，历史真机结论不作为本次验证。
