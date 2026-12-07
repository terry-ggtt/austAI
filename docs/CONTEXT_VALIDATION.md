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

