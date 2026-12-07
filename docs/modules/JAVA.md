# Java业务边界

按需入口：[索引](../PROJECT_MAP.md) / [Java规则](../../backend-java/backend-java/AGENTS.md)。实际工作目录 `backend-java/backend-java`，包根 `src/main/java/dev/austai/backend`。下述相对路径在该包根内；完整可点击路径见索引。

## 分层与核心链路

|功能|运行链路与状态|
|---|---|
|认证|user/controller/AuthController → user/service/LoginService；security/filter/AppTokenFilter → security/service/AppSessionService。应用用户与会话归属来自服务端，不来自请求中的学号替换参数|
|课表|academic/controller/CampusIntegrationsController.syncCurrent → schedule/service/CurrentScheduleSync.submit → 教务逐周读取/转换 → CourseSessionRepository与覆盖/同步表 → AcademicTimetableService.currentWindow → Android。同步失败保留旧快照，weekly_snapshot_verified区分旧数据|
|手动课|ManualCourseController → ManualCourseService.draft/confirm/update/delete → ScheduleWriteLock及手动课/草稿/课次表。模型只生成草稿，不能替用户确认|
|AI 批量课|ManualCourseController.previewBatch/confirmBatch → ManualCourseService → 本人学期、已核实节次、课程重复及冲突检查 → V18 预检和幂等回执 → 单事务写 manual_courses/course_sessions。教务同步保留手动及 AI 来源|
|成绩中心|AcademicReadController.gradeOverview/gradeSemester/gradeCourse → AcademicReadService.grades → 上游 kind=all → AcademicGradeAdapter → GradeCenter。教务绩点保持 BigDecimal 及原始文本，学年 GPA 按已归属课程学分加权，课程绩点缺失时按百分制换算。缺少可计算数据时返回 null|
|空教室|ClassroomController → ClassroomService.dailyOccupancy → AcademicClassroomClient → Adapter/Decoder → ClassroomAvailabilityService.calculateUnits → 有证据的可用状态；时间区间/分页不完整不能推定空闲|
|教务扩展读|AcademicReadController → AcademicReadService.plan/courseDetail → AcademicReadClient → AcademicTrainingPlanAdapter等；学校协议目录按需打开|
|二课|SecondClassroomReadController → SecondClassroomSnapshots/ReadService → SessionService → HttpClient → Adapter；MemberController → ActivityService负责写入确认与状态回查|
|公告/偏好|NoticeController → NoticeService → NoticeRepository；MemoryController → MemoryService（直接JdbcTemplate）。不要虚构MemoryRepository/MemoryEntity层|

## 报名定位样例

从 [PROJECT_MAP](../PROJECT_MAP.md) 搜索“二课/报名/预检/防重”，沿以下符号核对：

1. Android `ActivityDetail` → `api.enrollmentPreflight` → `api.enrollActivity`，只有确认回调提交。
2. `SecondClassroomMemberController.enroll` → `SecondClassroomActivityService.submit`；预检为 `preflight`，本人参与记录完整性校验为 `verifyNotParticipating`。
3. `SecondClassroomOperationRepository.reserve` 做事务锁与防重；`finish`记录结果；HttpClient固定操作送学校。
4. `SecondClassroomIT.enrollmentAcknowledgementAndDeduplication`、`uncertainEnrollmentCannotBeRetried`、`concurrentEnrollmentReservations`验证关键结果。移动端还有enrollment.test.ts。
5. 若只修防重，先读上述Service/Repository/测试；仅在发现上游字段不一致时扩大到Adapter/Client，UI问题则向前追调用。

## DTO与持久化

课次有model/CourseSession与entity/CourseSessionEntity；教务跨域DTO见academic/dto/AcademicReadModels；二课DTO单独目录；NoticeDtos集中公告records；MemoryService内嵌Input/Memory。现有JPA与JdbcTemplate并存。表结构以 [迁移](../../backend-java/backend-java/src/main/resources/db/migration) 为准，禁止依据类名猜表名。

## 配置与验证

Java版本、插件见 [pom](../../backend-java/backend-java/pom.xml)；配置键见 [application.properties](../../backend-java/backend-java/src/main/resources/application.properties)。教务与二课enable开关独立，运行参数不能从.example推断实际值。

相关测试先通过PROJECT_MAP定位；完整回归在Java目录运行 `.\mvnw.cmd verify`，IT使用隔离PostgreSQL，需要Docker。学校使用Mock。专项旧文档只按需读：[课表/教务目录](../../backend-java/backend-java/docs/academic-api-catalog.md)、[教室](../../backend-java/backend-java/docs/classroom-availability.md)、[二课架构](../../backend-java/backend-java/docs/second-classroom-architecture.md)。日期较早的禁用/验收描述以当前安全配置和新状态页为准。


V1.3 的课程生命周期、二课筛选、授权交互和验证见 [交付与调用链](../V13_LIFECYCLE.md)。

## 二课官方网页交接

`SecondClassroomAuthController.webSession` → `SecondClassroomAuthService.webSession` → `SecondClassroomSessionService.require/execute` → 实时 profile 和学校/学号核验 → 允许字段的临时 WebSession。此接口是普通资料 DTO 不回传学校 Token 规则的显式浏览器例外，只由当前用户打开官方网页触发，不注册为 Agent 工具。响应不可缓存、诊断脱敏、不新增持久化。`SecondClassroomIT.officialBrowserSessionIsExplicitVerifiedAndNotCached` 覆盖认证、显式动作、身份、过期和敏感字段最小化。
