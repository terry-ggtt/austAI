# AUST AI 项目协作入口

适用根目录：`D:/AustAI`。本文件只放全局规则；核验日期与可恢复进度见 [CURRENT_STATE](docs/CURRENT_STATE.md)。

## 架构与工作边界

- Android（Expo/React Native）负责交互；Python负责意图、工具编排、回答；Java负责认证、校园协议、业务校验和持久化。不得绕过Java直接让模型访问学校凭据或数据库。
- 真正Java工程/Git根为 `backend-java/backend-java`，外层同名目录不是构建入口。不要假设整个工作区是一个Git仓库。
- 尊重已有未提交工作。未明确授权不提交、推送、部署、覆盖数据或执行真实报名。设备操作按当前任务授权执行；编写启动脚本不等于已做真机验收。
- 保留双后端边界。数据库变更用新Flyway迁移；修改接口需同步消费者和相应测试。失败、未知和无结果必须区分。

## 按需加载

1. 先确定本次范围；接续任务只读 [CURRENT_STATE](docs/CURRENT_STATE.md) 的恢复区和相关状态。
2. 用 `rg -n '功能词' docs/PROJECT_MAP.md` 查 [PROJECT_MAP](docs/PROJECT_MAP.md)；只读命中行、对应模块AGENTS与一份模块说明，再精确搜索目标符号。
3. 架构问题读 [ARCHITECTURE](docs/ARCHITECTURE.md)；接口变化读 [API_CONTRACTS](docs/API_CONTRACTS.md) 对应段；设计取舍读 [DECISIONS](docs/DECISIONS.md) 对应条。**不默认加载全部文档**。
4. 不在每次开始时无目的全仓扫描；不默认读取依赖、构建产物、历史日志、原始采集数据、私有样本及本地环境文件。限定搜索目录、文件类型、上下文行数与输出量。
5. 索引缺失或调用链矛盾时允许逐步扩大到相关调用者/测试/配置；先核验实现，再修正文档，不能为节省上下文牺牲正确性。
6. 历史交付报告是带日期的证据，不是当前实现规范。事实优先级：当前源码/配置 → 与该版本匹配的测试证据 → 当前知识文档 → 历史报告。

## 安全与沟通

- 文档、日志、提交中禁止真实学号、密码、Token、DynamicSecret、API Key和私有响应；只记录配置名称、合成样本与安全结果码。
- 写操作由当前认证身份和明确确认决定；不重试结果不明的校园写入。不把受理当审核通过，不把采集样本当完整覆盖。
- 技术讲解采用“系统位置 → 工业问题 → 旧方案不足 → 当前设计/代价 → 实现与验证”，按需下钻；重要概念可补工程式面试表达。

## 维护与导航

完成任务只更新变化的事实：入口/依赖→PROJECT_MAP；状态/恢复点→CURRENT_STATE；设计→DECISIONS；接口→API_CONTRACTS；模块规则→对应说明。不重生成全套文档。任务中断时只留必要恢复点、未完成验证及下一步；删去过期恢复点，历史留在 [AI_CHANGELOG](AI_CHANGELOG.md)。

模块：[Java](backend-java/backend-java/AGENTS.md) · [Agent](ai-service/AGENTS.md) · [Android](android-app/AGENTS.md) · [采集器](notice_crawler/AGENTS.md) · [部署](deployment/AGENTS.md)。从子目录启动时，若父级规则未载入，先读本文件；不要假设Git会跟踪根级文档。

空教室按目录 ID 和房间归属核对，二课按主题先筛再核验资格。加课时间补项须携带当前草稿修订号和稳定组 ID，确认卡提交明确动作和预览 ID。常规测试见 [README](README.md)，变更上述链路时运行[体验专项回归](docs/EXPERIENCE_REGRESSION.md)。

获授权发布 Agent 与 Android 时优先使用 [Release-Beta.ps1](Release-Beta.ps1) 和[断点续跑说明](docs/RELEASE_WORKFLOW.md)。每批完成后统一发布，先检查清单和提交，复用当前阶段的验证结果。不要再生成按版本命名的临时发布脚本。
