# 项目定位索引

先按业务关键词命中一行，再读对应模块的 `AGENTS.md`。源码目录和构建入口见 [根 README](../README.md)。Java 符号位于 `backend-java/backend-java/src/main/java/dev/austai/backend`，可用 `rg --files` 按类名定位。跨端请求字段见 [API 契约](API_CONTRACTS.md)。

| 业务关键词 | 实现与调用方向 | 验证入口 |
| --- | --- | --- |
| 应用登录、身份、权限 | Android [api.ts](../android-app/src/api.ts) → Java `AuthController` / `LoginService` → `AppTokenFilter` / `SecurityConfiguration` | `AppAuthenticationIT`、`AuthBoundaryTest` |
| 教务授权、登录失效、内置页面 | `AcademicController` → `AcademicSessionService` → `AcademicSessionStore`（V24）。`AcademicPageController` 提供校园登录页及本地调试 | `AcademicLoginIT`、`AppAuthenticationIT`、`LocalProfileBoundaryIT` |
| 断网、联网恢复、三平台授权状态 | [App.tsx](../android-app/App.tsx)、[sessionRecovery](../android-app/src/sessionRecovery.ts)、[connectivity](../android-app/src/connectivity.ts) → [AccountScreen](../android-app/src/AccountScreen.tsx) | `sessionRecovery.test.ts`、`retainedRead.test.ts` |
| 教务和今日校园自动登录 | [PlatformLogin](../android-app/src/PlatformLogin.tsx) → [campusReauth](../android-app/src/campusReauth.ts) / [api](../android-app/src/api.ts) → Java `LoginService` / `CpdailyService` | `campusReauth.test.ts`、`AcademicRenewalTest`、`CpdailyServiceTest` |
| Beta 更新、APK 后台下载 | [BetaUpdatePrompt](../android-app/src/BetaUpdatePrompt.tsx) → [AustUpdateService](../android-app/plugins/android/updater/AustUpdaterPackage.kt)，由 [Expo 插件](../android-app/plugins/withAustUpdater.cjs) 注册 | `betaUpdates.test.ts`、Release Kotlin 编译与合并清单 |
| 课表、当前学期、同步、课程详情 | [TimetableScreen](../android-app/src/TimetableScreen.tsx) → `CampusIntegrationsController` → `AcademicTimetableService` / `CurrentScheduleSync`；Agent `direct_read` | `AcademicScheduleSyncIT`、`test_engineered_runtime.py` |
| 图文批量加课、草稿、补项、冲突与确认 | [CourseBatchCard](../android-app/src/CourseBatchCard.tsx) / [CourseClarifyModal](../android-app/src/CourseClarifyModal.tsx) → [course_workflow](../ai-service/app/agent/course_workflow.py) → `ManualCourseController` / `ManualCourseService` | `test_academic_sprint.py`、`AcademicLoginIT` |
| AI 正式课删除、撤销、恢复和调整 | [course_operations](../ai-service/app/agent/course_operations.py) → `ManualCourseService.previewOperation/confirmOperation/cancelOperation` → [CourseOperationCard](../android-app/src/CourseOperationCard.tsx) | `test_intent_regression.py`、`AcademicLoginIT` |
| 成绩、学年绩点、考试、学期、培养方案 | `AcademicReadController` / `AcademicCourseExamController` → `GradeCenter` / `AcademicExamService` / `AcademicReadService`；Agent [academic_reads](../ai-service/app/agent/academic_reads.py) | `AcademicPlanTest`、`test_academic_exams.py`、`exams.test.ts` |
| 空教室、校区、楼栋别名、楼层、节次 | [classroom_search](../ai-service/app/agent/classroom_search.py) / [building_directory](../ai-service/app/agent/building_directory.py) → `ClassroomController` → `ClassroomService` / `ClassroomAvailabilityService` | `DailyClassroomTest`、`test_experience_generalization.py`、[逐栋巡检](EXPERIENCE_REGRESSION.md) |
| 二课活动名、资格、学时、本人记录 | [ActivitiesScreen](../android-app/src/ActivitiesScreen.tsx) 或 [activity_intents](../ai-service/app/agent/activity_intents.py) → `SecondClassroomReadController` → `SecondClassroomRecommendations` / `SecondClassroomEligibility` | `SecondClassroomIT`、`test_recommendations.py`、`activityPresentation.test.ts` |
| 二课授权、官方网页、报名、取消和防重 | `SecondClassroomAuthController` / `SecondClassroomMemberController` → `SecondClassroomActivityService`；[SecondClassPortal](../android-app/src/SecondClassPortal.tsx) 及 [enrollment](../android-app/src/enrollment.ts) | `SecondClassroomWorkflowTest`、`secondPortal.test.ts`、`enrollment.test.ts` |
| 公告、竞赛、报名日期、来源 | [graph.py](../ai-service/app/agent/graph.py) / [competition_directory](../ai-service/app/tools/competition_directory.py) → `NoticeController` / `NoticeService` | `NoticeIT`、`test_campus_upgrade.py` |
| 今日校园授权、请假、销假、查寝和定位 | [PlatformLogin](../android-app/src/PlatformLogin.tsx) / [cpdailyQr](../android-app/src/cpdailyQr.ts) / [CpdailyScreen](../android-app/src/CpdailyScreen.tsx) / [LeaveChatCards](../android-app/src/LeaveChatCards.tsx) → [leave.py](../ai-service/app/agent/leave.py) 或 `CpdailyController` → `CpdailyService` / `CpdailyClient` | `CpdailyServiceTest`、`test_leave_assistant.py`、`leave.test.ts`、`cpdailyQr.test.ts` |
| Agent 请求、意图、工具、图片、预算 | [main.create_app](../ai-service/app/main.py) → [AgentRuntime](../ai-service/app/agent/runtime.py) → [intent](../ai-service/app/agent/intent.py) / [deepseek](../ai-service/app/agent/deepseek.py) / [vision](../ai-service/app/agent/vision.py) → [validate_plan](../ai-service/app/agent/tool_registry.py) / [ModelBudget](../ai-service/app/clients/model.py) | `test_engineered_runtime.py`、`test_deepseek.py` |
| 追问、短期会话、草稿状态、长期记忆 | [conversation](../ai-service/app/agent/conversation.py) / [checkpoint](../ai-service/app/agent/checkpoint.py)；主动保存 [memory.py](../ai-service/app/agent/memory.py) → `MemoryController` / `MemoryService` | `test_flexible_conversation.py`、`test_checkpoint.py`、`MemoryIT` |
| 学校官网、校区天气、联网检索 | [public_info](../ai-service/app/tools/public_info.py) `plan_public` / `PublicInfo.lookup` | `test_public_info.py` |
| Android 导航、首页、会话及缓存 | [App.tsx](../android-app/App.tsx) → [ChatScreen](../android-app/src/ChatScreen.tsx)、[HomeScreen](../android-app/src/HomeScreen.tsx)、[useRetainedRead](../android-app/src/useRetainedRead.ts)、[academicCache](../android-app/src/academicCache.ts) | `academicCache.test.ts`、`mobile.test.ts`、`retainedRead.test.ts` |
| Android 学伴、浮窗、原生动效 | [AiCharacter](../android-app/src/AiCharacter.tsx)、[PersonaPickerModal](../android-app/src/PersonaPickerModal.tsx)、[HomeAiAssistant](../android-app/src/HomeAiAssistant.tsx) | `personas.test.ts` |
| 公告采集、调度、去重、来源证据 | [crawler.collect](../notice_crawler/crawler.py) → [scheduler](../notice_crawler/scheduler.py) / [import_client](../notice_crawler/import_client.py)，[verify_sources](../notice_crawler/verify_sources.py) 核验规则 | `notice_crawler/tests` |
| 本地、USB、热点、部署、Beta 发布 | [启动说明](../AUST-AI-启动与真机测试.md) · [网关与 Compose](../deployment) · [生产部署](DEPLOYMENT_RUNBOOK.md) · [Beta 记录](BETA_RELEASE.md) | `test_phone_test.py`、`test_hotspot_test.py` |

## 发布与专项验证

- [青途下载页](https://www.austai.top/) · [页面源码](../deployment/beta/landing/) · [静态资源打包](../deployment/beta/prepare-landing.ps1) · [站点路由](../deployment/beta/landing.conf) · [域名证书](../deployment/beta/issue-www.sh)
- [常规 Beta 发布](RELEASE_WORKFLOW.md) · [PowerShell 入口](../Release-Beta.ps1) · [发布控制脚本](../deployment/release_beta.py) · [服务器切换](../deployment/scripts/release-beta.sh)
- [Agent 性能实战](AGENT_LATENCY_CASE_STUDY.md) · [学生对话回归](../ai-service/tests/test_student_dialogues.py) · [Android 体验实战](ANDROID_UX_CASE_STUDY.md)
