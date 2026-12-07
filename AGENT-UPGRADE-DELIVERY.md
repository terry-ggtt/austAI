# AUST AI 校园 Agent 升级交付

日期：2026-11-26。用户要求不做真机测试。本次只修改 D:\AustAI 中的既有工程，保留 Java + Python 双后端和 Expo Android；未部署到原运行环境、未操作真实学生报名、未覆盖原用户库。工程审查见 AGENT-UPGRADE-AUDIT.md，逐学院来源见 COLLEGE-SOURCE-INVENTORY.md。

## 实现与文件范围

|阶段|本次实现|主要文件|
|---|---|---|
|1 审计|核实已有报名服务、只读限制、Flyway V1–V14、193条历史公告、进程内上下文；保留既有工作树|AGENT-UPGRADE-AUDIT.md|
|2 二课|复用真实报名协议，放行认证后的报名；预检核对本人活动记录，重复请求及换UUID重报拒绝，跨实例预约锁，未知结果禁止重试；Android明确确认后提交并回查|SecondClassroomActivityService.java、SecondClassroomOperationRepository.java、SecondClassroomFailure.java、SecurityConfiguration.java、SecondClassroomIT.java；ActivitiesScreen.tsx、api.ts、contracts.ts、enrollment.ts、enrollment.test.ts|
|3 公告|新增19个已验证学院来源，共覆盖目录内22/23单位；保留创新创业来源；碳中和公告从详情取完整发布日期；未绕过拒绝访问页面|V15/V17迁移、notice_crawler/{source_audit,verify_sources,crawler}.py、test_source_audit.py、crawler_evidence/agent-upgrade、COLLEGE-SOURCE-INVENTORY.md|
|4 意图|独立Pydantic IntentResult、18类意图、最多4子任务、置信度与工具白名单校验、一次结构纠正重试；保留既有并发执行与部分失败；活动工具别名、推荐预检及范围筛选|ai-service/app/agent/{intent,deepseek}.py；test_intent.py、test_recommendations.py、现有模型契约测试|
|5 记忆|PostgreSQL显式偏好持久化，认证身份隔离、更新、删除、清空、过期和敏感信息拒绝；Redis短期历史与实体引用、15分钟TTL及LangGraph检查点；配置中剥离Runtime和凭据|V16迁移、Java memory/{MemoryService,MemoryController}.java、MemoryIT.java；Python agent/{memory,checkpoint,conversation}.py、main.py、config.py、pyproject.toml及对应测试|
|6 客户端与验证|活动报名确认、真实状态显示、可选平台人数；我的记忆管理；隔离数据库端到端、真实DeepSeek、APK构建验签|MemoryPanel.tsx、AccountScreen.tsx；deployment/{verify_agent_upgrade.py,compose.yaml,nginx.conf}；notice_delivery/agent-upgrade|

Java文件根目录为 backend-java/backend-java/src；Android源文件位于 android-app/src。AcademicLoginIT.java另修复了测试自身的异步竞态：认证失效断言前等待登录触发的课表同步结束，没有修改教务业务。

## 请求如何流转

```mermaid
flowchart TD
  A[Android / 用户问题] --> B[隔离会话上下文 / 登录复核]
  B --> C[独立 Intent Recognizer]
  C --> D[记忆读取或明确授权的记忆管理]
  D --> E[工具规划 / 参数校验]
  E --> F[固定业务工具 / 独立任务并发]
  F --> G[Java认证 / 真实平台或PostgreSQL]
  G --> H[可验证结果 / 卡片 / 失败信息]
  H --> I[自然语言整理]
  I --> J[有界短期上下文]
  A --> K[活动详情 / 预检 / 用户点击确认]
  K --> L[Java幂等与并发控制]
  L --> M[学校报名接口 / 结果回查]
```

报名不注册为模型可直接执行的写工具。推荐先读取真实活动，再对有限候选做Java预检，只保留明确可报名标记与有效报名时间；未知资格不冒充已符合。当前明确条件优先于偏好。预检失败产生部分覆盖提示。

## 新增和变更接口

- `GET /api/v1/second-classroom/activities/{id}/preflight`：返回 `requestId`、activity、student、qualification、notice。requestId供本次确认提交使用。
- `POST /api/v1/second-classroom/activities/{id}/enroll`：`{requestId, confirmed:true, personMaterial:[]}`。APP Bearer认证；第三方Token仅留Java。
- 报名返回 `submission=ACKNOWLEDGED|UNKNOWN`、acknowledgement、participant、refreshError。ACKNOWLEDGED仅代表学校已受理；未知审核枚举不显示“报名成功”。同请求及历史已受理的同活动重报返回409；PENDING/UNKNOWN跨请求保持阻断。取消报名仍禁止。
- `GET /api/v1/memories`：仅当前用户未过期记忆。
- `POST /api/v1/memories`：`{memoryType,memoryKey,memoryValue:[字符串],expiresAt:null或时间,confirmed:true}`；相同用户/类型/key更新同一ID，返回memoryId。
- `DELETE /api/v1/memories/{memoryId}`：body `{confirmed:true}`；返回 `{deleted:boolean}`，另一用户的ID只返回false。
- `DELETE /api/v1/memories`：body `{confirmed:true}`；仅清空当前用户，返回删除数量。

支持类型：interest、activity_preference、reply_preference、explicit_note。每用户最多100条，每条最多10个300字符值；不保存自动推断偏好或凭据。自然语言保存要求明确授权且值为用户原话子串；自然语言删除当前支持明确活动偏好类别和清空所有。其他精确编辑、删除通过“我的记忆”完成。

## 部署配置

- Flyway新增V15、V16、V17，未修改已应用V1–V14；来源INSERT遇同code不覆盖已有配置。
- Compose新增独立内部Redis，不发布6379、不复用本机其他项目Redis。`AUST_AGENT_REDIS_URL`配置后启用共享短期记忆及检查点；`AUST_AGENT_CONVERSATION_TTL=900`。没有Redis配置时保留开发用进程内上下文。Redis不可用时不假装共享记忆正常。
- 检查点按当前身份摘要、会话及请求隔离，保存任务状态；不自动重放校园写操作，也没有新增面向用户的恢复任务入口。
- 独立意图调用增加模型预算消耗；新环境示例将输出上限设为1024。既有`.env`未被改写，仍需运维在发布时核对模型输出限额、总请求时限和Redis配置。
- Nginx新增报名预检/提交、本人记忆路由，取消报名仍不开放。

## 验证与证据

- Python离线及独立真实Redis：110通过；14个在线可选用例未包含在该命令内。证据：ai-service/logs/agent-upgrade-offline.xml。
- 真实DeepSeek：对话、课程、多意图、加课草稿4项通过；新增长期记忆保存/查询/删除3项通过，学校及用户数据均使用合成Fixture。早期曾遇结构输出拒绝，增加受限纠正后复测通过，不能理解为对模型输出的永久保证。
- 采集器：62通过，包括实际网页样本、去重、增量和恢复回归。证据：notice_delivery/agent-upgrade/crawler-tests.xml。
- Android：22通过、1个可选在线契约跳过，TypeScript通过；release构建成功，v2签名校验通过。未进行真机安装或测试。
- 隔离端到端：真实Java + PostgreSQL + Redis + Agent，模型Mock。跨会话偏好读取、用户隔离、活动偏好精确删除通过；20份官方样本真实入库，重复导入20条均unchanged，共23个来源。证据：notice_delivery/agent-upgrade/acceptance.json。
- Java完整回归：239通过，0失败、0错误、0跳过；包含真实隔离PostgreSQL、报名重复/并发/未知结果、记忆权限及迁移测试。证据：backend-java/backend-java/target/agent-upgrade-verify.log 与 target/{surefire,failsafe}-reports。

安装包：android-app/artifacts/AUST-AI-Agent-Upgrade-test.apk。它使用既有开发签名，构建采用production网络配置（仅HTTPS）；不是正式上架签名包。SHA256：`2FC75B2403701EC3EED7ADA48DDC18C948884E8F591E300A22FB3DDB87A9DD02`。

## 尚未满足的外部验收与边界

1. 未对真实学生执行报名；学校审核状态的数值枚举、部分参与限制仍缺可靠证据。名额由学校原子裁决，本地预检不能锁定名额；目前只能如实显示已受理、待核实或已知拒绝。
2. 体育部尚未确认稳定独立通知列表入口，未编造来源。新来源验证了列表与详情样本及隔离导入，不等于全站历史扫描或持续调度已经上线。原测试库仍未升级或批量导入。
3. Redis检查点支持状态保存与读取，尚无用户恢复未完成任务入口；混合“记忆写入+其他业务”的请求会要求拆开确认。普通多查询已有实际模型验证。
4. 无可靠审核枚举时推荐会保守排除候选，可能降低推荐覆盖。历史已受理活动保持本地重报阻断，取消后重新报名的受控对账流程尚未开放。
5. 按用户要求不做真机测试；本次没有宣称六个真实校园场景全部线上验收完成。
