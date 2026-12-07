> 本阶段扩展与最新边界请看 [第二课堂扩展交付与验收](second-classroom-completion.md)。下文保留上一阶段记录。

# 第二课堂交付报告（2026-11-18）

## 交付状态

实现了独立第二课堂Java业务模块，集成10个上游操作和10个应用API。源码、测试、迁移、文档均已落地；没有新增Python/移动端，没有Git提交/推送。
**学校真实联调未执行**；“完成”指基于用户提供契约的实现与离线/本机验证，不代表所有待确认上游协议已获线上证实。

## 架构与认证

现有应用Bearer认证 → Controller → Auth/Read Service → 当前用户Session Service → 加密Repository → 平台Client → Adapter → DTO。
登录先核对应用学号，然后/token → my-info → 学校10361+学生code+必要身份字段校验 → AES-256-GCM → PostgreSQL。密钥来自环境变量，无生产默认值；随机nonce和用户/学校AAD防止密文调换。
复用原HTTP连接与有界响应读取基础设施、统一错误、数据库、迁移、应用身份及登录限流。教务的Token/Secret、签名和响应协议保持独立。
密码仅用于本次请求，JWT不返回客户端；HTTP401清理对应会话版本，旧失败不能失效新登录。

## 验证结果

最终执行 `mvnw.cmd -B verify`：**BUILD SUCCESS，183项，失败0、错误0、跳过0**。
- 单元测试：123项，其中第二课堂52项（HTTP29 + Adapter/加密23）。
- 集成测试：60项，其中第二课堂19项（真实临时PostgreSQL、Spring安全链、Mock学校）。
- 原有112项回归全部通过；新增71项第二课堂测试全部通过。
- 另有一次完整 `clean verify` 通过；之后增加日志和双用户测试，以上183项来自最后一次全量verify。
- 共享HTTP抽取后，原教务登录、签名、课表、培养方案、成绩、空教室/教学楼、认证及持久化回归通过。
- Java格式检查、git diff --check通过。原有页面换行提示不属于错误。
- 所有学校调用仅限Mock/127.0.0.1；没有真实学校请求。

可审查结果：`target/second-classroom-final-verify.log`、`target/surefire-reports`、`target/failsafe-reports`。
初次verify因已有运行JAR被Windows占用，在打包阶段失败；使用已有停止器释放文件后重跑通过，未跳过测试。开发中一次临时生成脚本按GBK读UTF-8失败，指定UTF-8后修复，未改变业务校验。

## 数据库与当前应用

V4新增second_classroom_sessions表，保留用户表/课表。Flyway已在临时测试库验证，也已随恢复应用迁移本地库V3→V4。
迁移前后均为**2个用户、16条课表记录**；不展示个人记录内容。当前8080应用已恢复，健康检查UP。
旧应用由项目启动器停止/恢复；真实第二课堂外呼默认关闭，需本人准备私密密钥与独立第二课堂账号后主动启用。

## 使用与边界

- [API文档](second-classroom-api.md)：全部10个对外API逐一调用示例、参数、DTO与错误码。
- [架构/IDEA启动](second-classroom-architecture.md)：系统位置、数据流、加密、环境变量、迁移、运行方法及工程取舍。
- [接口证据目录](second-classroom-api-catalog.md)：10项上游集成、未知字段和未集成清单。

未集成：微信签名、identity/modules/banners/noPage/un-read-count/count及三类list；报名/取消/签到/作业/审核/改成绩等写操作。
风险：活动三接口认证、activityTime页面规则、特殊字符密码的真实客户端编码、JWT有效期/业务失效码、部分枚举与复杂字段仍待抓包；多副本集中限流、独立监控指标、缓存及密钥轮换工具尚未建设。
当前不缓存个人数据；无自动重试；每进程120次上游调用/分钟、15秒总超时、2MiB响应上限。学校配置未参与未经确认的换算。

## 本次文件清单

这是本次任务的增改范围，不把项目中原先未提交的教务工作算作本次实现，也未覆盖或提交这些既有改动。

### 修改既有文件（6）

- `.env.example`：添加第二课堂开关及密钥说明
- `src/main/resources/application.properties`：模块开关、密钥占位、限流及HTTP日志设置
- `src/main/java/dev/austai/backend/academic/client/AcademicHttpClient.java`：复用提取后的共享HTTP基础组件，保留教务协议
- `src/main/java/dev/austai/backend/common/exception/ApiExceptionHandler.java`：第二课堂安全错误映射
- `src/main/java/dev/austai/backend/security/filter/TransportAndLoginLimitFilter.java`：将第二课堂登录纳入已有IP限流（该文件此前已经存在但未跟踪）
- `AI_CHANGELOG.md`：追加本次开发记录

### 新增文件（27）

- `src/main/java/dev/austai/backend/secondclassroom/adapter/SecondClassroomAdapter.java`
- `src/main/java/dev/austai/backend/secondclassroom/client/SecondClassroomAuthClient.java`
- `src/main/java/dev/austai/backend/secondclassroom/client/SecondClassroomHttpClient.java`
- `src/main/java/dev/austai/backend/secondclassroom/client/SecondClassroomOperation.java`
- `src/main/java/dev/austai/backend/secondclassroom/client/SecondClassroomParamsCodec.java`
- `src/main/java/dev/austai/backend/secondclassroom/client/SecondClassroomReadClient.java`
- `src/main/java/dev/austai/backend/secondclassroom/config/SecondClassroomConfiguration.java`
- `src/main/java/dev/austai/backend/secondclassroom/controller/SecondClassroomAuthController.java`
- `src/main/java/dev/austai/backend/secondclassroom/controller/SecondClassroomReadController.java`
- `src/main/java/dev/austai/backend/secondclassroom/dto/SecondClassroomModels.java`
- `src/main/java/dev/austai/backend/secondclassroom/exception/SecondClassroomFailure.java`
- `src/main/java/dev/austai/backend/secondclassroom/model/RankingScope.java`
- `src/main/java/dev/austai/backend/secondclassroom/model/SecondClassroomSession.java`
- `src/main/java/dev/austai/backend/secondclassroom/repository/SecondClassroomSessionRepository.java`
- `src/main/java/dev/austai/backend/secondclassroom/service/SecondClassroomAuthService.java`
- `src/main/java/dev/austai/backend/secondclassroom/service/SecondClassroomReadService.java`
- `src/main/java/dev/austai/backend/secondclassroom/service/SecondClassroomSessionService.java`
- `src/main/java/dev/austai/backend/secondclassroom/service/SecondClassroomTokenCipher.java`
- `src/main/java/dev/austai/backend/common/http/SchoolHttpTransport.java`
- `src/main/resources/db/migration/V4__second_classroom_sessions.sql`
- `src/test/java/dev/austai/backend/SecondClassroomAdapterTest.java`
- `src/test/java/dev/austai/backend/SecondClassroomHttpTest.java`
- `src/test/java/dev/austai/backend/SecondClassroomIT.java`
- `docs/second-classroom-api.md`
- `docs/second-classroom-architecture.md`
- `docs/second-classroom-api-catalog.md`
- `docs/second-classroom-delivery.md`
