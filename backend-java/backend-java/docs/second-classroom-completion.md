# 第二课堂扩展交付与验收（2026-11-18）

本报告对应用户本次完整任务，接续已有只读模块；旧交付报告中的“10 个接口”“不支持报名”属于上一阶段。本轮使用用户粘贴的抓包契约和仓库已有脱敏测试，未访问真实学校账号，未进行真实报名或取消。本文明确区分代码实现、离线验证和仍缺少学校证据的能力。

## 仓库检查与实施

实际工程 D:/AustAI/backend-java/backend-java；外层 pom.xml 和 mvnw.cmd 是空文件。Spring Boot 4.1.2、Java 21、Spring MVC/Security、JdbcTemplate/JPA、PostgreSQL、Flyway、JUnit 5、Mockito、Testcontainers。仓库存在大量此前未提交改动，保持原状，未提交 Git。

链路：手机浏览器 /academic → 应用 Bearer → SecurityContext 当前用户 → 第二课堂 Controller → Auth / Read / Member / Activity Service → 独立 Session 与 AES-GCM → 共用 SchoolHttpTransport 的平台 Client → 固定学校路径 → 严格解析/白名单投影 → 页面。

先复用已有认证/HTTP/错误体系，补协议和只读查询，再加写操作、数据库防重、页面确认，最后完整 Maven、浏览器和原教务工具回归。没有引入 Python 服务，也没有新建原生手机工程。

## 外部接口覆盖与应用 API

所有应用 API 前缀 `/api/v1/second-classroom`，均要求应用认证，个人学校查询再要求当前用户绑定。表中的 GET/POST 表示上游请求；应用写操作也使用 POST。

| 上游 | 应用入口 | 实现情况 |
|---|---|---|
| POST /token | POST /auth/login | 绑定/重新认证，按本次要求改用 form body；不再把登录参数放 URL |
| GET /student/user/my-info | GET /me、GET /integrity、报名预检 | 身份核对、最小个人信息、credit 原值 |
| 无上游调用 | GET /auth/status、DELETE /auth/session | 本地绑定状态 / 删除本地凭证，不声明学校注销 |
| GET /decimal | GET /config | 配置缓存 5 分钟，按用户+凭证版本隔离，最多 1000 项 |
| GET /dict/school/system-para/list | GET /config、GET /integrity | 复用已存在 score_unit 查询；新增已证实 blackList 参数 |
| GET /is/module | GET /modules | 保留原始开关 |
| GET /flow-template/list | GET /flow-templates | 空对象 params；空数组已支持，不推断动态表单 |
| GET /page/activity/list | GET /activities | 分页、关键词及原有过滤参数 |
| GET /organization/department | GET /organizations | 保留组织 ID 和原始 nature |
| GET /activity/detail/non-member | GET /activities/{id} | 扩展保留 enrollMaterial、organizationList、honestLimit、signLimit、isLeave |
| GET /activity/detail/participant | GET /activities/{id}/participant | 独立参与状态，不用普通详情代替 |
| GET /activity/my-list | GET /my-activities | 分类和分页；cancelled 只发送 pageNum/pageSize/applyStatus |
| POST /activity/enroll/person | POST /activities/{id}/enroll | 仅材料要求明确为空数组的活动；确认、防重、校验及状态回查 |
| POST /activity/enroll/cancel/person | POST /activities/{id}/cancel | 原因、确认、null 成功 data、状态回查；不推断取消审核完成 |
| GET /student/user/transcript | GET /transcript | 数字/字符串学时兼容，原值与 BigDecimal；缺少页码使用本次请求页码 |
| GET /student/achievement/rank | GET /rankings | 仅已证实 level=9/10，分页、同学学号脱敏 |
| GET /student/achievement/self/rank | GET /rankings/self | 当前用户排名 |
| GET /dict/school/system-para/credit/list | GET /integrity | 动态规则，不通过违规次数计算 credit |
| GET /credit/user/appeal-list | GET /appeals | 已证实空页结构；非空行 schema 未确认时明确报错，避免静默丢失记录 |
| GET /message/notice/list | GET /notices | 分页、页内按数值毫秒 ctime 降序、保留 extras.jumpInfo |
| GET /message/notice/un-read-count | GET /notices/unread | 严格验证未读数 |
| 不新增上游请求 | GET /activity-categories | 集中状态映射 |
| 普通详情+个人信息 | GET /activities/{id}/preflight | 显示报名条件与资格未知项 |

`/student/get/userId` 不单独请求：已有登录 my-info.id 并存储 externalUserId，避免重复调用。通知全局排序依赖学校分页顺序，不把页内排序宣称为全局排序。

GET `/my-activities` 参数：pageNum（默认1）、pageSize（默认10，最大100）、category（all/pending/enrolling/upcoming/ongoing/ended/cancelled）。category 与学校 status 映射只在 Java 中维护。其他已有参数详见旧 API 文档。

## 报名和取消的行为契约

报名请求：`{"requestId":"本次操作UUID","confirmed":true,"personMaterial":[]}`。
取消请求：`{"requestId":"本次操作UUID","confirmed":true,"applyInfo":"取消原因"}`。

后端不接受 ownerId/userId 来选择操作对象。confirmed=false 拒绝；前端先显示确认窗口。报名重新获取详情，检查已知毫秒时间窗、明确布尔允许标记、明确布尔满员标记、正数人数上限；检查材料明确为 []；重新核对当前学生身份。数字型资格标记、限制列表关联模式、honestLimit 与 credit 的比较方式没有充分证据，不能臆造枚举及规则，页面显示这些原值，最终资格由学校服务器裁定。**当前不能宣称已完成所有年级/学院/校区/性别/诚信/黑名单的本地资格判断。**

学校 code 非0拒绝报名时返回经过凭证遮蔽、控制字符过滤和长度限制的学校原因。只在报名/取消页面用纯文本显示；不记入日志。HTTP 200 不等于成功，取消 data=null 是合法捕获结构。

提交响应中的 submission：
- ACKNOWLEDGED：学校 code=0；acknowledgement 是学校回执，不代表审核完成。participant 为单独查询的真实参与状态。
- UNKNOWN：网络/超时/结构错误等导致无法确认学校是否执行；不能当作失败重试。
- refreshError：学校已受理但状态回查失败。页面仍展示已受理，提示查询状态，不重新提交。

cancelStatus=1、2 及未知值原样展示，不翻译成“已取消”。报名与取消均无自动重试。页面在提交后刷新我的活动；刷新失败不会覆盖已受理结果。预检和确认之间存在竞态，所以提交时再次检查详情，学校仍为最终裁决方。

## 数据库与安全

保留 V4 的第二课堂加密会话。新增 V5 `second_classroom_operations`：user_id、request_id、activity_id、operation、outcome、created_at；不存报名原因、材料、密码、个人响应。

(user_id,request_id) 主键防止同一请求重复；部分唯一索引在 PENDING/UNKNOWN 时限制同一用户同一活动的并发写请求，跨进程生效。插入防重记录先于学校 POST，未对学校请求开启可自动重试事务。ACKNOWLEDGED/REJECTED 释放活动锁，但相同 requestId 永久拒绝。

崩溃后的 PENDING 和未知结果 UNKNOWN 均保守保留。管理员必须先核对学校参与状态/操作证据，再受控修正对应记录为 ACKNOWLEDGED 或 REJECTED；**没有实现自动对账任务或管理页面，也不能直接通过换 requestId 绕过待核实记录**。正式部署需配置审计记录保留周期及受控对账流程。

Token 沿用 AES-256-GCM、随机 nonce、用户/学校 AAD、环境变量私密密钥；第二课堂与教务 Token 完全隔离。密码仅临时登录，JWT 不回传 App、不写日志；学校401按凭证 generation失效，回查401也失效对应版本。没有编造 Refresh Token。缓存只含学校配置，读取前仍检查当前绑定，重新认证后凭证版本改变会失效缓存。

Flyway 自动运行 V5；Hibernate 保持 validate，不自动改生产表。V5 是增量表/索引，无已有课表、成绩或用户数据重写。不要修改已应用 V1–V4；发布前正常备份数据库。

## 手机浏览器页面

复用 `/academic` 已有移动布局、应用认证和组件：活动列表/搜索/分类ID/组织名称/日期、详情、我的活动分类、成绩、排名、诚信规则、申诉记录、消息和未读数；新增报名预检、确认报名、带原因取消及回查。

时间统一上海时区；富文本和学校原因用 textContent，不能执行学校 HTML。附件数组保留，已支持字符串 URL 的 http/https 安全打开（包括 PDF）。**附件对象字段结构未提供，当前仅展示原结构，不猜测 URL 字段。** 消息 jumpInfo 保留，但业务类型与跳转规则未确认，不把它直接当活动 ID。未读数量为手动查询展示，尚未做自动刷新角标。组织名称与分类 ID 仍为输入式筛选，并非完整组织选择器。现有仓库无原生 App，因此交付为已有响应式本地测试页扩展。

## 尚需补齐的证据/功能

1. 非空 enrollMaterial 项和实际提交材料格式、上传接口；当前安全拒绝这类报名。
2. 年级/学院/校区/性别/诚信/黑名单限制的完整字段、关联方式及枚举；现在只做有明确证据的预检，学校最终校验。
3. 非空申诉行 schema、附件对象 URL/名称字段、非空流程模板结构、通知 jumpInfo 业务类型与跳转规则。
4. 黑名单成员状态及解除/审核接口、取消审核状态完整枚举。
5. 签到、签退、作业提交、附件上传、申诉提交、黑名单解除、消息已读接口，全校/院系 level，均未编造。
6. 校方业务 Token 过期码尚未确认，仅显式 HTTP401 自动失效；不猜测 code10000 等通用码。
7. 本次登录改用用户最新指定的 POST Form，应由本人在授权环境再次验证；本轮不声称真实联调通过。
8. 企业部署仍需分布式外呼限流、指标告警、凭证轮换和 UNKNOWN 对账运维；当前外呼预算是单进程限流。

## 本地运行/部署

Java 21，PostgreSQL（现有 Docker compose/启动器）；私密设置 `AUST_SECOND_CLASSROOM_TOKEN_KEY`（32随机字节Base64）和 `AUST_SECOND_CLASSROOM_ENABLED=true`，数据库参数沿用项目配置。不要把密钥写入 Git；本机启动器会复用现有 Windows 保护的配置。

从 D:/AustAI/backend-java/backend-java 执行 `./mvnw.cmd -B verify`，然后运行根目录 `D:/AustAI/Start-SecondClassroom.cmd`，访问 `http://127.0.0.1:8080/academic#second-section`。先登录应用，再独立登录第二课堂；学校真实写操作只应由本人明确确认。生产使用 HTTPS、环境密钥和正式数据库配置，保持既有身份校验；服务默认不启用学校外呼。

## 本轮文件清单

修改已有文件：
- secondclassroom/client/SecondClassroomOperation.java：新增有证据的固定路径。
- secondclassroom/client/SecondClassroomParamsCodec.java：统一 GET 与 POST 表单编码。
- secondclassroom/client/SecondClassroomHttpClient.java：表单、取消 null、写操作错误原因。
- secondclassroom/client/SecondClassroomReadClient.java：拒绝写操作走读入口。
- secondclassroom/adapter/SecondClassroomAdapter.java：详情字段与学时类型兼容。
- secondclassroom/exception/SecondClassroomFailure.java：写操作错误及安全原因。
- secondclassroom/service/SecondClassroomReadService.java：配置缓存、成绩单分页兼容。
- secondclassroom/service/SecondClassroomSessionService.java：绑定状态、按版本失效。
- secondclassroom/controller/SecondClassroomAuthController.java：认证状态 API。
- common/exception/ApiExceptionHandler.java：复用统一格式返回安全原因。
- src/main/resources/academic-ui/{app.js,login.html}：页面扩展。
- src/test/java/dev/austai/backend/{SecondClassroomHttpTest,SecondClassroomAdapterTest,SecondClassroomIT}.java：协议/兼容/数据库集成测试。
- scripts/academic-ui.test.mjs：确认窗口、零误提交和刷新回归。
- docs/second-classroom-{delivery,api,api-catalog,architecture}.md：指向本阶段报告。
- AI_CHANGELOG.md：追加本轮记录。

新增文件：
- secondclassroom/service/SecondClassroomMemberService.java：我的活动、诚信、通知及开关查询。
- secondclassroom/service/SecondClassroomActivityService.java：预检、确认写操作及状态回查。
- secondclassroom/repository/SecondClassroomOperationRepository.java：PostgreSQL 原子防重。
- secondclassroom/controller/SecondClassroomMemberController.java：新增业务路由。
- src/main/resources/db/migration/V5__second_classroom_operations.sql：防重记录迁移。
- src/test/java/dev/austai/backend/SecondClassroomWorkflowTest.java：时间、容量、未知枚举边界。
- docs/second-classroom-completion.md：本报告。

上述 Java 业务相对路径均位于 src/main/java/dev/austai/backend。测试数据为用户抓包结构的脱敏/合成边界值，不包含真实学校凭证或个人身份，不能当作真实联调证据。

## 验证记录

最终 `mvnw.cmd -B verify`：BUILD SUCCESS，207 项通过（134 单元 + 73 集成），0 失败/错误/跳过；PostgreSQL Testcontainers 验证新建库及历史库升级至 V5，已有教务/课表/培养方案/空教室回归通过。浏览器 13 项通过，原离线工具 15 项通过，JS 语法、Java 格式检查及 git diff --check 通过。所有学校请求均为本机 Mock，未进行真实学校联调。日志：target/second-full-verify.log、target/second-full-ui.log、target/second-full-tools.log。初轮测试发现旧的“数字学时必须拒绝”断言，与本次兼容要求冲突，已更新为精度和原值正向测试。一次完整构建被运行中的旧 JAR 锁住，使用已有停止器释放后重跑；没有降低业务校验或跳过测试。

本轮结束时已通过原启动器恢复本地8080服务，health=UP，HTTP200页面包含报名和我的活动入口；仅检查本机健康与静态页面，没有触发学校业务调用。
