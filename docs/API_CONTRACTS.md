# API契约导航

核验：2026-11-26。这里只存高频跨端边界与权威定义，不复制完整OpenAPI/学校接口目录。完整路由从对应Controller注解核验；存在Controller不代表网关公开。

## 传输与身份

- Java 直连私有接口使用应用 Bearer，用户归属由认证上下文决定。应用会话长期有效，退出、撤销或禁用账号后不能继续使用。登录响应保留兼容旧版的 expiresAt 字段。配置 `AUST_SECOND_CLASSROOM_TOKEN_KEY` 后，Java 按用户、应用会话和授权版本加密保存配对的教务 Token、动态密钥与项目范围，重启后可恢复。未配置时仅在内存保存。退出应用或断开教务会清除本设备的教务凭据。重新授权复用本人应用会话。二课授权独立。
- 当前试用网关使用Basic认证，App通过 `X-Aust-Session` 发送应用会话；[Nginx](../deployment/nginx.conf)映射为上游Authorization，[proxy-headers](../deployment/proxy-headers.conf)负责转发。不要混用两层凭据。
- 公告/学院/校园服务在Java中可公开读，网关仍有试用入口认证；内部导入使用独立服务Bearer，仅允许回环或HTTPS，见 [NoticeSecurity](../backend-java/backend-java/src/main/java/dev/austai/backend/notice/NoticeSecurity.java)。
- 修改任何契约同步检查Java DTO/Controller、[Python schemas](../ai-service/app/schemas.py)、[移动端contracts](../android-app/src/contracts.ts)、[api.ts](../android-app/src/api.ts)与网关HTTP方法允许列表。

## Agent

`POST /api/v1/agent/chat`，定义：[main.create_app](../ai-service/app/main.py)、[ChatRequest/ChatResponse](../ai-service/app/schemas.py)。

文字和图片聊天可用 `Accept: text/event-stream, application/json` 协商事件流。服务返回 `status`（实际执行阶段）、`delta`（已核验答复段落）、`card`（已校验校园卡片）或 `error`，最后用 `done` 携带原有 ChatResponse 及逻辑状态码。普通 JSON 仍使用原 HTTP 状态码。旧服务返回 JSON 时消费同一请求的响应，流断开或缺少 `done` 时不自动补发。取消等待后涉及写操作应回查对应业务结果。

输入 `question`：去首尾空白后1–1000字符；可选 `session_id`：1–128位字母数字或 `._-`。额外字段禁止；不接受用户自报身份。输出核心为 `answer/outcome/request_id/coverage`，并可带notices、citations、warnings、campus_cards、course_draft、classroom_query、tool_status；字段精确定义以schema为准。错误也返回结构化响应；HTTP 200本身不证明工具操作成功，要读outcome/状态。独立意图结构是内部契约，不是额外公开API。

当前聊天端点返回完整 JSON。二课推荐通过 `activity_queries[]` 返回核验统计并通过 `campus_cards[]` 返回允许展示的活动。官方竞赛仍使用 `notices[]` 和 `citations[]`，其中 `deadline` 和 `registration_status` 记录正文证据和截止状态。

文本、图片及由图片生成的课表草稿使用同一轮的 `X-Request-ID` 与 `request_id`。课表同步回执不明，或该轮发送 Java 写请求后超时时，返回 HTTP 200、`outcome=ERROR`、`error_code=WRITE_UNCONFIRMED`，使 App 展示核对状态提示。Redis 短期存储降级时，经 Java 确认的成功结果可带 `CONVERSATION_STORAGE_DEGRADED` 警告。模型尝试超限沿用 `MODEL_BUDGET_EXHAUSTED`。

联网结果使用 `public_sources[]`。每项有 `kind`（`OFFICIAL_WEB`、`WEATHER`、`WEB`）、标题、URL、可选片段和发布日期。学校官网卡片绑定学校 HTTPS 域名。仅存在联网卡片时同样可以返回 `MATCHES`。`weather_context` 保存本轮核实的城市和日期，用于同一会话的短追问。联网无结果返回 `LIMITED_NO_MATCH`，上游超时、拒绝访问、限流及失败各有独立错误码。混合查询允许 `MATCHES` 与某一子请求的失败信息共存。

二课网页入口使用可选 `second_class_portal`，值固定为 `https://win.9xueqi.com/`。它可与授权提醒或失败状态同时出现，App 通过本人验证的应用内官方 WebView 交接，不再直接打开外部浏览器。部门公告为空时，`public_sources` 可提供对应官网栏目，入库公告仍通过 `notices` 和 `citations` 表示。

`POST /api/v1/agent/chat/image` 使用本人应用会话，输入同文本接口并附加 base64 `image`。普通看图返回聊天回复，明确提取或添加课表时返回既有 `course_task`。

## Java高频路由

以下均省略公共前缀 `/api/v1`。

|方法/路径|关键输入与语义|定义|
|---|---|---|
|POST /auth/login、GET /auth/me、POST /auth/logout|应用登录、本人身份、撤销当前会话。携带有效应用会话重新登录时，先核对本人学号，再向教务验密。重新绑定保留原应用令牌。重新登录过程中断开教务时，迟到的登录结果不再绑定|[AuthController](../backend-java/backend-java/src/main/java/dev/austai/backend/user/controller/AuthController.java)|
|GET /integrations/status|教务、二课、今日校园本地授权状态，教务 CONNECTED 仅代表本设备有凭据|[CampusIntegrationsController](../backend-java/backend-java/src/main/java/dev/austai/backend/academic/controller/CampusIntegrationsController.java)|
|GET /academic/session|使用当前用户本设备的教务会话实时调用 check-token，有效时返回 `{"connected":true}`，禁止缓存。凭据缺失或确认失效返回 409 SCHOOL_REAUTHENTICATION_REQUIRED。超时或无法判定时保留凭据|AcademicContextController|
|DELETE /academic/session|明确断开本设备教务授权，保留青途应用会话|CampusIntegrationsController|
|GET /academic/timetable|start/end为日期，semesterId可选；当前学期窗口、覆盖状态及课次，NO_DATA 表示已同步范围内没有课，SYNC_STALE 不等于无课|同上|
|GET /academic/timetable/current-semester；GET /academic/timetable/{id}|整学期或本人单个课次；不能指定owner|同上|
|GET /academic/schedule/sync-status；POST /academic/schedule/current/sync|读取状态或显式触发，POST返回202状态|同上|
|POST /academic/schedule/manual-courses/drafts；POST /drafts/{id}/confirm（同基础路径）|先草稿/冲突，再确认；allowConflict与输入见Service records|[ManualCourseController](../backend-java/backend-java/src/main/java/dev/austai/backend/schedule/controller/ManualCourseController.java)、[ManualCourseService](../backend-java/backend-java/src/main/java/dev/austai/backend/schedule/service/ManualCourseService.java)|
|POST /academic/schedule/manual-courses/batch-drafts|本人当前学期批量预检。输入 semesterId、groups（1–20 条 course 与 source）。recurrence.weeks 可为明确的升序周次；返回 id、semesterId、groups 中的已解析日期、冲突和 expiresAt|ManualCourseController / ManualCourseService|
|POST /academic/schedule/manual-courses/batch-drafts/{id}/confirm|输入 allowConflict。Java 在本人事务锁内复查并整批提交，返回相同确认 ID、学期和顺序对应的课程 UUID。资料更改、冲突变化、重复课程与存储失败用独立错误码|ManualCourseService.confirmBatch|
|PUT/DELETE /academic/schedule/manual-courses/{id}|更新或删除本人手动课|同上|
|GET /classrooms/periods、/campuses、/buildings|节次和校园/楼宇；非无条件公共接口|[CampusController](../backend-java/backend-java/src/main/java/dev/austai/backend/classroom/controller/CampusController.java)|
|GET /classrooms/availability|buildingId/date、可选startUnit/endUnit/floor/minCapacity/roomType；判定基于学校数据|[ClassroomController](../backend-java/backend-java/src/main/java/dev/austai/backend/classroom/controller/ClassroomController.java)|
|GET /academic/projects；GET /academic/semesters|项目目录使用 get-biz-types，返回当前学校会话已授权的项目 ID。学期支持可选 bizTypeId，并返回 currentSemesterId、semesterIds 及学期标签 terms。有完整且无歧义的开学日期时返回 previousSemesterId、nextSemesterId|AcademicContextController|
|GET /academic/exams/me|可选 bizTypeId、semesterId、refresh，仅返回当前学期。提交其他学期返回 EXAMS_CURRENT_TERM_ONLY。返回 semesterId 和 tasks，考试完成状态来自 finished，空 tasks 代表成功且无数据。学校业务拒绝时用 check-token 核验，确认授权失效后返回 409。私有响应使用 no-store|AcademicCourseExamController|
|GET /academic/schedule/max-unit；GET /academic/schedule/semester-lessons|可选 bizTypeId。最大节数为 maxUnit。学期课程另支持 semesterId，返回 arrangeLessons 和 unarrangeLessons，保留学校课程对象|AcademicCourseExamController|
|GET /academic/grades/me/overview|支持可选 bizTypeId，返回教务累计 GPA、学分、响应记录数和读取时间。years 含归属可核实的学期与学期 GPA。学年 gp 按课程学分加权，优先使用教务课程绩点，缺少绩点时按学校公式换算百分制成绩，结果保留两位小数。学年无法归属、无法核实参与计算的课程数据或没有正学分时为 null。2025202602 显示为 2025-2026 学年第 2 学期，成绩详情仍用原学期 ID|AcademicReadController / GradeCenter|
|GET /academic/grades/me/semesters/{semesterId}；GET /academic/grades/me/semesters/{semesterId}/courses/{ordinal}|本人学期列表，支持 keyword 搜索；课程详情按本学期零基 ordinal 索引。opaque 学期 ID 必须取自本人的总览|AcademicReadController / GradeCenter|
|GET /academic/plan/me；GET /academic/plan/courses/{planCourseId}/detail；GET /academic/grades/me|本人培养方案/课程要求/成绩|[AcademicReadController](../backend-java/backend-java/src/main/java/dev/austai/backend/academic/controller/AcademicReadController.java)|
|GET /notices|page默认0，size默认20；collegeId/keyword/category/sourceCode/includeBody/startDate/endDate|[NoticeController](../backend-java/backend-java/src/main/java/dev/austai/backend/notice/NoticeController.java)、[NoticeDtos](../backend-java/backend-java/src/main/java/dev/austai/backend/notice/NoticeDtos.java)|
|GET /notices/{id}、/notices/sources、/notices/coverage|详情、来源新鲜度、来源覆盖，后两者不可用搜索空列表替代|同上|
|GET /colleges、/colleges/{id}；GET /campus/services|教学单位和校园服务目录|[CollegeController](../backend-java/backend-java/src/main/java/dev/austai/backend/college/CollegeController.java)、[CampusServicesController](../backend-java/backend-java/src/main/java/dev/austai/backend/campus/CampusServicesController.java)|

Agent 的考试、学期目录及学期课程查询有匹配结果时，在 JSON 和 SSE 最终响应中返回 `ACADEMIC_INFO` 结果卡与文本，沿用 Android 对 `MATCHES` 响应的校验。

旧 `/api/v1/schedule` 与本地教务调试路由仍存在；新移动端主链路用上表academic路径。需要兼容维护时读 [Java专项目录](../backend-java/backend-java/docs)，不要仅凭旧文档判断网关可访问性。

教务公开前端的学期对象读取 id、name、year 和 start_date，项目对象读取 id 和 name。请求使用同一会话中的 Token 与 DynamicSecret，Token 随签名表单发送并复制到 token 请求头。[教务主脚本](https://jwglyd.aust.edu.cn/app-web/main.26d579a83d81d72a3288.js)

公开前端以当前动态密钥签名调用 check-token，从响应的 valid 判断会话。项目、学期、成绩或考试等读取遇到业务拒绝时，Java 额外核验一次。校方 HTTP 401、403 或明确的 valid=false 只清除发起该请求的授权版本。dynamic/secret 的独立调用与返回值仍待确认。[教务公共脚本](https://jwglyd.aust.edu.cn/app-web/common.c1fed3240ff0be453439.js)

## 二课写入（风险边界）

基础路径 `/api/v1/second-classroom`。列表/详情定义于 [ReadController](../backend-java/backend-java/src/main/java/dev/austai/backend/secondclassroom/controller/SecondClassroomReadController.java)，参与/写入定义于 [MemberController](../backend-java/backend-java/src/main/java/dev/austai/backend/secondclassroom/controller/SecondClassroomMemberController.java)。

- GET /activities、/activities/{id}、/my-activities、/activities/{id}/participant 提供活动与本人记录。活动列表和详情的 `credits[]` 包含 `categoryId`、`category`、`hours`，`creditStatus` 区分 AVAILABLE、NOT_PUBLISHED、UNAVAILABLE。活动阶段走 `fields.activityPhase`。本人参与响应先核实 `membership`，再提供 `applyState`、`cancelState`、中文标签、参与阶段和是否可发起取消申请。
- GET /activities?section=choices 读取平台活动分类和排序。GET /activities/{id}?section=notices 或 materials 按需读取补充信息，返回 `section`、`total`、`items`。既有详情入口响应保持兼容。
- GET /activities/recommendations 供 Agent 经 Java 直连读取。请求可传 `search`、`category`、上海日期 `start/end/deadline`、`competitionOnly` 和 `mode`。默认 ELIGIBLE，ALL 查看核验范围内的所有候选，EXCLUDED 仅查看确定排除项。本人记录走 /my-activities。
- 推荐返回本次候选 `totalCount = eligibleCount + excludedCount + unknownCount`、平台原始 `sourceTotal`、`exclusionSummary`、`queryStatus`、`evaluatedAt` 和 `issues`。原因计数可重叠，活动计数互斥。ELIGIBLE 模式的 `otherActivities` 为空。各卡片同时携带资格、报名时段和 `canEnroll`。
- 报名预检返回 `activity`、`student`、`qualification`、`notice`、`requestId`。确认提交时重新读详情、当前账号、参与记录及个性化列表，再进入既有防重与提交。
- POST /activities/{id}/enroll：`requestId` UUID、`confirmed:true`、`personMaterial:[]`；Command还定义applyInfo，但当前不支持需要材料的报名。精确校验见 [ActivityService](../backend-java/backend-java/src/main/java/dev/austai/backend/secondclassroom/service/SecondClassroomActivityService.java)。
- Result含submission、acknowledgement、participant、refreshError。ACKNOWLEDGED仅表示受理；UNKNOWN不允许自动重试。重复、已有参与或核验不完整会拒绝，不能换UUID绕过。
- POST /activities/{id}/cancel：已由应用 Bearer 与网关开放。输入 `requestId` UUID、`confirmed:true`、非空 `applyInfo`（1–500 字符取消原因）；服务端校验本人二课账号归属及有效参与记录（未参与返回 `409 SECOND_CLASSROOM_NOT_PARTICIPATING`），写入 `second_classroom_operations(operation='CANCEL')` 防重锁后提交取消申请并回读 `participant`（含 `cancelStatus`、`cancelAuditRemark`）。`ACKNOWLEDGED` 仅表示取消申请已受理，不代表主办方已审核通过或取消完成；`UNKNOWN` 不自动重试。详情、认证与错误清单补充见 [既有二课API](../backend-java/backend-java/docs/second-classroom-api.md)。

## 长期记忆

[MemoryController](../backend-java/backend-java/src/main/java/dev/austai/backend/memory/MemoryController.java) / [MemoryService](../backend-java/backend-java/src/main/java/dev/austai/backend/memory/MemoryService.java)，基础路径 `/api/v1/memories`，所有请求需应用认证。

|方法|请求|响应|
|---|---|---|
|GET|无owner参数|本人未过期Memory数组|
|POST|memoryType、memoryKey、memoryValue字符串数组、可选expiresAt、confirmed=true|memoryId；同用户/type/key更新原ID|
|DELETE /{id}|JSON confirmed=true|deleted布尔；他人的ID返回false|
|DELETE 基础路径|JSON confirmed=true|deleted数量，仅当前用户|

类型interest/activity_preference/reply_preference/explicit_note；每用户最多100条、每条最多10个300字符值。删除body不可被中间层丢弃。不得以模型提供的user_id决定归属。

## 内部公告导入

`/internal/v1/notices` 下POST /import、/run-result、/scan-completion与GET /sources，定义在NoticeController/NoticeDtos。服务鉴权见NoticeSecurity；公网Nginx未开放。导入重放应保持去重/版本语义。具体请求和调度见 [采集器README](../notice_crawler/README.md)，不在本页复制大批量JSON。


### 加课聊天和图片上传

- POST /api/v1/agent/chat 保留 question、session_id。课程任务包含 revision、groups、active、Java batch 和可选错误码。Android 草稿卡通过 `draft_action` 发送 `action`（CONFIRM 或 CANCEL）、`draft_id`、`revision` 和确认时的 `allow_conflict`。尚未生成 Java 预览的草稿可使用空 draft_id 取消。Agent 按登录会话和修订号核验后调用 Java，确认只在回读课程记录匹配后返回 committed 和 changed_on。过期卡返回 STALE_COURSE_CARD，未核实回执返回 DRAFT_STATUS_UNCONFIRMED。现有 Java 路径保留供旧客户端使用。
- ChatResponse 的 `clarification_options` 默认空数组，最多 4 项。每项有 `kind`、`label`、`message`。REPLY 由用户点击后在同一会话发送完整消息，EDIT 仅打开输入框，可预填字段前缀，最后一项通常为「自己补充」。旧响应可省略该字段。
- 「课程名叫 …」「第 N 组课程名叫 …」「继续加课草稿」通过同一应用会话与 session_id 寻址。任务默认保留 24 小时，Java 预检有效期单独计算。存储退化通过已有 warnings 或 error_code 返回 CONVERSATION_STORAGE_DEGRADED。
- POST /api/v1/agent/chat/image 使用同一应用身份。JSON 为 question、session_id、image，image 是单张 JPEG、PNG 或 WebP 的 Base64。最大 3 MiB 原图（Base64 4 MiB）、1200 万像素、单边 6500 像素，请求体上限 4120 KiB。服务有界读取请求流并返回单个 JSON ChatResponse。上传超时、识别超时、格式错误和大小超限各有独立错误码。视觉服务未配置时返回 VISION_DISABLED。
- Java 学期课表的 source 包含 ACADEMIC、MANUAL、AI_TEXT、AI_IMAGE；AI/手动课都有 manualCourseId。

### V1.3 课程生命周期、二课浏览与授权恢复

- POST /academic/schedule/manual-courses/batch-drafts/{id}/cancel 按本人草稿 ID 作废，已提交的草稿返回 DRAFT_NOT_CANCELLABLE。已取消草稿确认返回 DRAFT_CANCELLED。
- GET /academic/schedule/manual-courses/assistant 支持 includeRevoked；可选 courseName 精确匹配、revokedOnly 只读已撤销记录、checkConflict 按指定课程名检查有效课次冲突。新增响应字段 recurrence、scheduledDate、conflicts；未请求检查或没有可核实课次时 conflicts 为 null。单次查询上限 150 组。POST /academic/schedule/manual-courses/assistant/{id}/revoke 只接受本人有 AI 来源的课程，返回幂等撤销时间。
- GET /second-classroom/activities/browse 使用一页上游活动、已核实日期及资格筛选。空 items 配合 hasNext 为 true 时可以继续分页。
- POST /agent/chat 返回 authorization_required（ACADEMIC 或 SECOND_CLASSROOM）及 course_task.committed／changed_on。无学校凭据进入 Agent。细节见 [V1.3 交付](V13_LIFECYCLE.md)。

## 二课官方网页会话（2026-11-30）

`POST /api/v1/second-classroom/auth/web-session`，应用身份必需，请求 `{ "confirmed": true }` 仅由用户点击打开官方网页时发送。Java 从认证上下文选择本人绑定，使用既有二课令牌实时读取并验证学校和学号，失败不交接；401 按原规则使该代绑定失效。返回 `url` 固定为 `https://win.9xueqi.com/#/home`，`storage` 包含学校网页所需的本人允许字段及临时 Token；属于敏感浏览器交接材料，禁止日志、Agent、URL 参数或 App 持久缓存。响应为 `Cache-Control: no-store` 与 `Pragma: no-cache`。普通登录和资料接口仍不返回学校令牌。

Android `SecondClassPortal` 使用官方 HTTPS origin 的 HTML bootstrap，在远程网页执行前清理旧账号、设置官方网页所需 localStorage 并导航主页。只允许此精确 HTTPS 主机进行顶层导航；不带 App Bearer 给官方域名，不共享外部浏览器会话。原生 `AustPortalPrivacy` 在网页关闭及 App 进程启动时删除该唯一 origin 的 WebStorage。实际二课令牌过期时仍需原授权表单，不伪装免登录成功。网关仅增加此 POST 到原二课认证允许列表；Python Agent 不消费本接口。

## AI 课程操作预览与确认

- POST /api/v1/academic/schedule/manual-courses/assistant/operations 创建本人操作清单。kind 为 REMOVE、RESTORE 或 UPDATE。scope 为 SELECTED、ALL、LATEST_ADDITION 或 LATEST_REMOVAL。SELECTED 必须传非空 ids，其余范围省略 ids。RESTORE 接受 SELECTED、ALL、LATEST_REMOVAL，逐组匹配本人的软删除行与已提交删除快照版本。调整使用 move.dayOfWeek、startUnit、endUnit 或 location。响应包含目标课程、日期、操作 ID 和过期时间。
- POST /api/v1/academic/schedule/manual-courses/assistant/operations/{id}/confirm 使用应用会话及预览 ID 执行。返回 id、kind、appliedAt、changedOn。重复确认同一 ID 返回已保存回执。范围、修订号或有效期变化时返回确定性错误，整批回滚。
- POST /api/v1/academic/schedule/manual-courses/assistant/operations/{id}/cancel 使用本人身份作废尚未提交的清单，返回 id。取消后的确认返回 409 COURSE_OPERATION_EXPIRED。已提交清单的取消返回 409 COURSE_OPERATION_CHANGED。
- Agent 自然语言确认后可返回 course_changed_on，供客户端刷新课表。course_action 增加 RESTORE。
- Agent 响应的 course_operation 是 Java 预览，course_action 区分正式课操作面板，待保存草稿仍通过 course_task 交互。
- classroom_query 包含标准楼栋 ID、楼层、数据来源、日期、时间和容量。教室卡片的可用节次和数量来自 Java 证据。

## 课程选择确认、草稿补项与主题分页（2026-12-04）

- POST /api/v1/academic/schedule/manual-courses/assistant/operations/{id}/confirm-selection 接受 {"ids":["<选中的课程 UUID>"]}。身份、快照、课程修订和有效期由 Java 验证。相同选集重放返回已提交结果，冲突选集拒绝。课程写入仍以服务端回执为准。
- 聊天请求可带 draft_time，其中 revision 与 ids 来自当前草稿。start_time、end_time 为有序的 HH:mm，或传 start_section、end_section。服务端只处理一种完整表示。补项返回新草稿，不触发确认写入。
- 二课 recommendations 可传 search、firstPage 及既有资格与日期参数；返回活动查询增加 scannedCount、nextPage。sourceTotal 是上游报告值。客户端兼容旧版缺少新增字段的响应。
- classroom_query 可携带已核实楼栋 ID 和本次筛选条件。摘要计数来自生成卡片的同一结果集，超过展示上限时说明覆盖范围。静态主办方目录通过 public_sources 返回，不代表当期报名资格或赛程。

## 今日校园请假与查寝

Java 路由前缀 `/api/v1/cpdaily`，全部使用本人青途应用会话。今日校园 IAP 与教务、二课分别独立授权。密码登录和官方扫码都核验学校及当前青途学号。配置 `AUST_SECOND_CLASSROOM_TOKEN_KEY` 后，Java 用独立的加密上下文按用户持久化校园 Cookie，未配置时使用两小时内存会话。Java 不保存密码，Cookie 与密码均不返回 App。Android 经用户单独开启后可在本机安全存储中保留该平台密码。

`GET /api/v1/integrations/status` 的 `cpdaily.status` 在本机刚恢复授权或核验超过两分钟时返回 `UNKNOWN`。App 独立请求 `GET /api/v1/cpdaily/session` 核对本人身份，业务入口也执行同一检查。学校要求重新登录时，Java 尝试使用已有的同校单点登录会话，成功后按原授权版本有条件地保存更新后的 Cookie。仅允许重试一次只读请求。网络故障保留凭据，明确失效且无法恢复时重新授权。提交、撤回、上传、签到等写入均不自动重放。

|方法|后缀|行为|
|---|---|---|
|GET / POST / DELETE|`/session`|读取授权状态、密码授权或清除当前用户的今日校园授权。POST 可传 `verifyPassword: true` 核验新输入的密码。只有校方确实验密成功时才返回 `passwordVerified: true`，单纯复用旧 Cookie 不允许保存新密码|
|POST|`/session/qrcode`、`/session/qrcode/{qrId}`|Java 在发码后独立监听今日校园扫码结果，最长 2 分钟，校方可提前判定失效。客户端回到前台沿用原 qrId 查询。仅在本人学号核验通过且原青途会话查询当前码时绑定，换码后旧码失效|
|GET|`/leaves?page=1`|每页 20 条假条，继续分页以学校总数为准|
|GET|`/leaves/unreported`|按页核实本人假条及校方销假权限，每页先核对逾期项。最多查 5 页、10 个候选，3 秒后不再发起新查询。`partial: true` 表示未查完整，不能按空列表推断无待销假记录|
|GET|`/leaves/{id}`|假条状态、是否离校、目的地、抄送人、是否可撤回、销假提示和校方围栏。`leave.status` 的 2 表示审批通过，3 表示驳回。`leave.actStatus` 表示实际进度，7 为销假逾期。`canReport` 由校方操作权限和流程状态共同决定。`reportScope` 为 REQUIRED（离校、非离校均需销假）、OUT_ONLY 或 UNKNOWN，`reportRule` 表示办理方式。实际完成前不显示 `actualPeriod`。仅当校方状态为已批准或已完成且校方返回有效 `needApproval` 时生成官方转发页 `shareUrl`。|
|POST|`/leaves/{id}/withdraw`|撤回并删除本人尚在审批中的假条（需显式 `confirmed: true`）。成功须收到匹配假条 ID 的学校回执，结果未知时不自动重试|
|POST|`/leaves/{id}/report`|用户确认后采集手机 WGS84 坐标，重新核验假条归属、校方销假权限及 BD-09 围栏后提交销假|
|GET|`/leave-types`|学校开启的假种、是否必离校、事由最少字数和附件上限|
|GET|`/leave-form-rules?type=14`|所选假种的 `maxAttachments`、`attachmentRequired`、`chooseAttendance`、`locationRequired`、`officialReason`。学校 H5 将 `enableAttach=1` 用作附件必填标记|
|POST|`/approve-flow`|按假种与北京时间动态读取可选审批人（标记辅导员角色，唯一候选可自动填入）与审批节点|
|GET|`/cc-candidates?role=teacher\|student&keyword=`|读取上次抄送与历史记录，或按姓名/学工号搜索师生抄录人|
|POST|`/attachments`|校验 ≤3 MiB JPEG/PNG 实际编码及尺寸，传至今日校园 OBS 后通过校方预览接口取得 HTTPS URL。请假仅接收当前绑定上传的附件|
|POST|`/leave-preview`|按北京时间校验假种、事由、离校目的地、抄录人及附件，返回五分钟有效的一次性预览 ID、学校免责声明、候选审批人、默认项与审批节点。校方要求定位或用户选择提供定位时，`position` 携带手机实测 WGS84、采集时间和精度。Java 核验后转换为学校使用的坐标，预览阶段不提交申请。离校且校方要求时需传 `attendance`（学校枚举 `"1"` / `"0"`）|
|POST|`/leave-confirm`|提交明确确认的预览与审批人，学校有声明时同时传 `disclaimerAccepted: true`。回执含假条 `id` 和 `verification`（`VERIFIED` 带已核验的 `detail`，`PENDING` 需重新读取详情）|
|GET|`/checkins`|辅导员签到、专用查寝、宿管查寝的今日任务，各通道单独标明是否成功读取|
|GET|`/checkins/{source}/history?month=YYYY-MM`|指定通道月度历史明细|
|GET|`/checkins/{source}/summary?month=YYYY-MM`|指定通道可查月份列表、月度出勤汇总统计（应签/已签/未签/请假）与任务列表|
|GET|`/checkins/{source}/{id}/{instance}`|任务详情、发布人、校方围栏名称、拍照要求和附加题提示|
|POST|`/checkins/{source}/{id}/{instance}/submit`|确认后采集手机 WGS84 坐标并重查任务，已签实例不重复写。范围外必须填写 `abnormalReason`（最多 240 字），范围内不发送原因内容。回执必须匹配 `instanceId` 和 `SIGNED`，最终状态再读详情|

查寝在围栏外缺少原因时返回 `CPDAILY_CHECKIN_REASON_REQUIRED`，此时尚未发起校方写入。校方通用错误码 `2210010000` 在提交签到时映射为 `CPDAILY_CHECKIN_REJECTED`，仅凭这个码无法判定校方的拒绝原因。结果不明时返回 `CPDAILY_WRITE_UNKNOWN`，只回查状态，不自动补发。

请假申请、撤回、审批流、抄录人检索及 OBS 附件使用原有业务 Cookie JSON 流程。销假和查寝定位写入必须携带当前手机坐标、`coordSystem: "WGS84"`、`accuracyMeters` 和 ISO 8601 `capturedAt`。Android 只在用户确认办理时请求前台精确 GPS，拒绝系统标记的模拟位置。Java 拒绝精度超过 50 米、过期或格式无效的坐标，并将样本转换为 BD-09 后与校方围栏比较。校园接口拒绝定位时，青途提示用户在今日校园 App 核对办理。

Agent 的 `POST /api/v1/agent/chat` 支持多轮与单轮 `leave_action` 编排（响应采用 `no-store`，查询需本人授权时返回 `authorization_required: "CPDAILY"`）：
- `DRAFT`：抽取假种、起止时间、原因、离校与目的地，按明确课表指代预填，支持会话内续写和取消草稿。Agent 将简短原因补足至至少 10 个字符，具体事由沿用用户提供的信息。正式表单提供同类随机措辞和「补全理由」，按至少 10 字及学校配置要求校验，用户可编辑后预览并明确确认。草稿响应不生成快捷选项，也不查询审批人。旧草稿字段 `reason_completed`、`phone`、`approver_id`、`approvers` 和 `cc_people` 已移除。
- `REPORT` 读取本人待销假假条和校方围栏名称，传递 `partial` 和每条假单的 `act_status`。用户在对话卡片确认后，由 Android 读取手机实时位置并提交。Agent 不生成定位值。
- `RECORDS` / `CHECKIN`：查询本人最近假条审批进度或今日查寝待签任务汇总，并提供页面直达入口。
