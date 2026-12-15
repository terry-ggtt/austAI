# 架构与数据流

核验：2026-11-26，描述当前源码结构，不代表线上部署状态。入口路径见 [PROJECT_MAP](PROJECT_MAP.md)，接口细节见 [API_CONTRACTS](API_CONTRACTS.md)。

## 系统全景

```mermaid
flowchart LR
  UI[Expo Android] --> GW[Nginx 网关]
  GW --> AI[FastAPI / Agent]
  GW --> JAVA[Spring Boot / 认证与业务]
  AI --> JAVA
  AI --> LLM[配置的模型服务]
  AI --> REDIS[可选 Redis]
  JAVA --> DB[PostgreSQL / Flyway]
  JAVA --> SCHOOL[教务与二课平台]
  CRAWLER[公告采集器] --> WEB[公开官方网页]
  CRAWLER -->|内部导入接口| JAVA
```

源码依据：[App](../android-app/App.tsx)、[Agent入口](../ai-service/app/main.py)、[网关](../deployment/nginx.conf)、[Compose](../deployment/compose.yaml)、[采集调度](../notice_crawler/scheduler.py)。本地直连模式可不经过网关；内部导入不走公开网关。

## 腾讯云生产拓扑

```mermaid
flowchart LR
  APP[Android 公网 HTTPS 待接入] -.-> NG[Nginx 宿主回环 443]
  NG --> JAVA[Java 回环 8081]
  NG --> AGENT[Agent 回环 8001]
  AGENT --> JAVA
  AGENT --> DS[DeepSeek HTTPS]
  JAVA --> PG[(PostgreSQL 内网 5432)]
  AGENT --> REDIS[(Redis 内网 6379)]
```

V1.0 实测 Nginx、Java 和 Agent 共享网络命名空间。PostgreSQL 持久化到 `/opt/aust-ai/data/postgresql`。Redis 以认证、AOF everysec 和内部命名卷保留 Agent 短期状态，PostgreSQL 承担业务状态与长期记忆。当前检索经 Java 公告接口和 PostgreSQL 索引完成。已部署的链路无需 Qdrant。[生产 Compose 覆盖](../deployment/compose.production.yaml) · [部署状态](DEPLOYMENT_STATUS.md)

## 责任分配与工程取舍

校园API有身份、协议和失败语义，统一放在Java适配；模型只在Python组织任务，移动端负责最终交互确认。这避免各端独立维护学校协议，但增加跨服务调用与契约同步成本。

- Java：应用用户/会话；独立教务/二课授权；业务校验、事务与并发锁；校园Client/Adapter；公告及长期记忆持久化。
- Agent：结构化意图 → 明确记忆处理 → 受约束工具计划 → 工具结果 → 回答。固定Java接口是事实来源；模型不可直接报名或指定数据归属。
- Android：导航、授权、卡片/详情、用户确认；响应经Zod校验。报名未知/失败不冒充成功。
- 采集器：解析公开网页 → 去重/增量/恢复 → Java导入；查询读取数据库而非临时抓网页。来源状态独立于搜索是否有命中。

## 请求、状态与失败

DeepSeek分支在 [deepseek.py](../ai-service/app/agent/deepseek.py) 注册 `intent → memory → route → tools → compose`，可在澄清或记忆结果时提前结束。独立任务有并发，有依赖的业务仍先核验上一步。旧公告图和规则私有服务图也存在，具体分流由main.py决定，不是所有provider都走DeepSeek图。

短期实体引用与最近历史由Conversations管理；有Redis配置时启用RedisConversations与RedisCheckpoints。认证历史按应用凭据摘要+session_id隔离，使用前复核登录；无Redis时为进程内缓存。长期偏好经MemoryController按认证user_id读写PostgreSQL。检查点只是有TTL的状态保存，不是已交付的用户任务恢复产品。

Java课表先完整核验逐周同步结果，再事务发布快照；旧覆盖或失败不能证明无课。报名在本地记录操作、阻止重复，再提交学校并回查；本地无法锁定学校名额。UNKNOWN必须保留不确定性，不能自动重试。具体约束见 [决策D03/D04](DECISIONS.md)。

## 存储边界

[迁移目录](../backend-java/backend-java/src/main/resources/db/migration)是表结构依据：

|数据域|主要表|引入/演化|
|---|---|---|
|身份、按设备加密的教务授权|users、auth_sessions|V3/V22/V24|
|今日校园授权|cpdaily_authorizations|V23|
|课程|course_sessions、academic_schedule_day、current_schedule_sync|V1/V2/V11/V12/V14|
|自定义课程|manual_courses、manual_course_drafts、manual_course_batch_drafts、assistant_course_operations|V12/V18/V19/V21|
|二课|second_classroom_sessions、second_classroom_operations、second_classroom_read_snapshots|V4/V5/V13|
|公告|campus_notice、campus_notice_attachment、campus_notice_version、college、notice_source|V6–V10/V15/V17|
|长期记忆|user_memory|V16|

基础 Compose 为本地和早期试用提供易失 Redis。V1.0 云端覆盖启用认证、TTL、AOF 和持久卷。业务状态和长期记忆由 PostgreSQL 保存，云端已核验至 V19。

## 扩展时先检查

新增能力按“UI/Agent入口 → 契约 → Java认证与业务 → 存储/上游 → 失败表现 → 测试”检查；不要只增加一个模型工具名。规模/性能未做生产压测，不能从架构图推断吞吐、稳定性或学校API并发承诺。


## 课程操作与地点解析

意图分离、课程快照事务和楼栋实体解析见 [意图与执行重构](INTENT_EXECUTION.md)。

## 领域约束的执行边界

Agent 在已有 IntentResult、领域参数模型和 LangGraph 工具白名单之间解析楼栋、活动主题与竞赛操作。Java 负责可信目录、活动资格及写事务。摘要和卡片读取同一组经过校验的结果。会话保存可继承的教室条件和分页位置，界面提交草稿修订及稳定组 ID。请求诊断沿用 X-Request-ID，记录候选数、过滤及展示数量。示例与证据见[体验专项报告](EXPERIENCE_REGRESSION.md)。
