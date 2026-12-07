# AUST AI V2.0：当前学期课表、手动加课与 DeepSeek

验收日期：2026-11-20（Asia/Shanghai）。本轮在原 Java、FastAPI/LangGraph、Expo 和采集服务上迭代；旧版报告 `V2-DELIVERY.md` 保留，仅作为历史记录。

## 请求如何流转

Android → FastAPI → DeepSeek 生成工具计划 → LangGraph 校验与执行 → Java 校验 AUST AI 应用会话 → PostgreSQL 或已验证的上游 → 原生课表、活动、公告或确认卡片。DeepSeek 只接收问题、工具描述及运行时日期，不接收验证凭据或学校接口响应。普通聊天不调用校园 API；公告复用现有覆盖、详情、附件与来源引用。模型不可用时明确报错，不返回伪装成模型回答的模板。

- 教务工具：`get_current_semester_schedule`（当前学期本周视图）、`get_today_courses`、`get_courses_by_date`、`get_next_course`（向前搜索最多 21 个自然日）、`sync_current_semester_schedule`、`create_manual_course_draft`。
- 二课工具：`search_second_class_activities`、`get_second_class_activity_detail`、`get_my_second_class_enrollments`、`get_my_second_class_records`、`suggest_activities_in_free_time`。已结束活动并不等于本人已参加或取得积分；成功读到的平台字段才可显示。
- 公告入口 `search_notices` 委托现有 `get_colleges`、`get_notice_coverage`、`search_notices` 与 `get_notice_detail`。无来源、同步失败与无匹配分开返回。
- 独立工具并行执行；空闲活动建议先读本人课表，再读取二课活动并比较明确的完整活动时间。课表过期或未覆盖时不以“无课”作推荐，只搜索上游返回的有界候选范围。缺少日期、时间或地点等必要项时先提问；加课确认不向模型注册，App 用草稿 ID 直接调用 Java。

## 模型与凭据

- 本地配置位于 `ai-service/.env`，通过 `pydantic-settings` 和 `python-dotenv` 按绝对路径读取。启用 `AUST_AGENT_LLM_PROVIDER=deepseek`。支持 `DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL`，兼容现有 `AUST_AGENT_LLM_*`；默认模型 `deepseek-flash`，Base URL `https://api.deepseek.com`。容器配置沿用 Docker Secret `AUST_AGENT_LLM_API_KEY`。Android 不接触密钥。
- 实测 DeepSeek 真实 API 普通聊天、单教务工具、独立教务＋二课多工具、结构化加课四例成功。私有 Java 响应用隔离测试数据，不能证明学校实时可用。最后一轮四个真实模型请求分别记录 2,086、2,078、2,107、2,187 个 Token。模拟故障覆盖超时、拒绝与瞬时错误有限重试；真实超时不强行重试，避免重复用量和长等待。并发与每日请求预算是进程级，不是跨实例共享。
- `ai-service/.gitignore` 已忽略 `.env`；该目录当前无 Git 元数据。检查到的 Java 仓库跟踪记录与可访问 refs 中未发现真实 `.env` 曾被 Git 跟踪。**一次早期本机测试失败诊断暴露了原 DeepSeek Key。须立即在供应商侧作废并轮换，再替换本机和 Docker Secret；测试已隔离工作区配置。**

## 教务同步与数据库

首次教务授权返回应用会话后排队，显式按钮和明确 AI 同步指令也能排队。沿用 `AcademicLoginSyncService`、`AcademicAuthClient` 与 `AcademicScheduleClient` 的已验证 Token、DynamicSecret、签名和 `/app-ws/ws/app-service/student/course/schedule/get-course-tables`。Java 只在同步任务中调用上游；首页、课表切周、详情和普通 Agent 查询读 PostgreSQL。

- 当前学期 ID 取教务当前学期字段；学校校历用于教学周和学期边界（2026-08-31 至 2027-01-17，校历含考试周）。下学期前更新部署的 `AUST_ACADEMIC_TERM_NAME/START/END`；只有取得学校验证值时才配置可选的 `AUST_ACADEMIC_TERM_ID`。没有可信当前学期时，不把旧学期认作当前。Java 对日期范围与课次 ID 应用相同限制。
- Flyway V12：`current_schedule_sync` 用每个用户一行和任务 UUID 互斥正在执行的同步；记录等待、运行、成功、失败和最近成功时间，自动任务不会重复成功学期。锁、任务校验、官方快照切换和成功状态在事务内完成；失败保留旧快照。任务凭据仅存在内存，进程中断的任务到期标记失败；用户可重新授权或手动重试。这不是可跨进程自动恢复凭据的永久队列。
- V12：`manual_courses` 保存用户、学期、创建人和课程定义；`manual_course_drafts` 保存有效期内的待确认草稿；`course_sessions.manual_course_id` 区分手动和官方。单次课只需实际日期，周期课展开为实际日期并支持单双周。草稿及提交都检查冲突；确认时若新增了未经确认的冲突会拒绝，不覆盖原课；同一草稿重复确认不新增课程。修改和删除只允许当前学期本人定义。

| 操作 | 已实现 API |
|---|---|
| 查当天或本周 | `GET /api/v1/academic/timetable?start=YYYY-MM-DD&end=YYYY-MM-DD` |
| 查本人课次 | `GET /api/v1/academic/timetable/{id}` |
| 同步及读取状态 | `POST /api/v1/academic/schedule/current/sync`（202）、`GET /api/v1/academic/schedule/sync-status` |
| 草稿与确认 | `POST /api/v1/academic/schedule/manual-courses/drafts`、`POST /api/v1/academic/schedule/manual-courses/drafts/{id}/confirm` |
| 改、删本人手动课 | `PUT`、`DELETE /api/v1/academic/schedule/manual-courses/{id}` |

## 第二课堂真实接口的边界

复查了 2026-11-18 的真实授权只读证据 `backend-java/backend-java/docs/second-classroom-read-auth-fix.md`：已授权的列表带抓包确认的参数组合，读取 10 条、详情 1 条、组织 166 条。2026-11-20 对真实活动列表重新发送一次未授权 GET：HTTP 200，业务码 `10001`，不是有效活动数据。`/api/app/client/v1/activity/enroll/person` 属于报名写操作，未将其用作“我的报名”查询，也未发送报名、取消、签到请求。本轮 Java 集成测试覆盖活动、详情、本人记录、授权过期、上游不可用与身份隔离；**没有以本轮有效学生授权重新访问学校验证个人报名、确切积分字段或报名平台 Web 入口**。

V13 以独立二课授权代次隔离 PostgreSQL 读取快照，`GET /api/v1/second-classroom/sync-status` 返回最近尝试、成功时间和错误码；失败不抹掉最后成功结果，不静默把旧结果作为当前结果返回。已有会话过期仍须本人重新授权。`EXPO_PUBLIC_SECOND_CLASS_PORTAL` 只在拿到核验过的官方入口后配置。

## 修改文件清单

- Java `src/main/java/dev/austai/backend/`：`academic/controller/CampusIntegrationsController.java`；`schedule/controller/{ScheduleController,ManualCourseController}.java`；`schedule/entity/CourseSessionEntity.java`、`schedule/repository/CourseSessionRepository.java`、`schedule/service/{AcademicTimetableService,CurrentScheduleSync,ManualCourseService}.java`；`user/controller/AuthController.java`、`user/service/LoginService.java`；`secondclassroom/controller/{SecondClassroomReadController,SecondClassroomMemberController}.java`、`secondclassroom/service/SecondClassroomSnapshots.java`。
- Java 配置与测试：`src/main/resources/application.properties`、`src/main/resources/db/migration/V12__current_schedule_and_manual_courses.sql`、`V13__second_classroom_read_snapshots.sql`，`src/test/java/dev/austai/backend/{AcademicLoginIT,AppAuthenticationIT,SecondClassroomIT}.java`。
- Python：`ai-service/.env.example`、`README.md`、`app/{config,main,schemas}.py`、`app/clients/model.py`、`app/agent/{deepseek,services}.py`、`tests/{test_agent,test_model,test_deepseek}.py`。本地 `.env` 仅调整供应商和输出额度，不作为交付文件。
- Android：`android-app/README.md`、`src/{api,contracts}.ts`、`src/{AccountScreen,ChatScreen,ManualCourse,TimetableScreen}.tsx`、`tests/android/{private_fixture,lifecycle}.py`；原生 APK 与截图在 `android-app/artifacts/`。
- 部署与交付：`deployment/{.env.example,compose.yaml,nginx.conf,README.md}`，`V2-CURRENT-DELIVERY.md`、`AI_CHANGELOG.md`。

## 测试与交付物

| 范围 | 实际结果 |
|---|---|
| Java | Maven `verify`：138 单元测试、95 实际 PostgreSQL 集成测试全部通过。教务和二课学生上游使用隔离样本。 |
| Python | 79 条非模型测试通过（包含 5 条真实 Java 公告契约），另有 4 条真实 DeepSeek 模型联调通过。旧 OpenAI/DashScope 的 2 条可选用例未启用。 |
| 采集器 | 60 项通过；未修改采集逻辑。 |
| Android | TypeScript 检查、14 条契约测试（含真实 Java、真实 DeepSeek）、APK v2 签名校验和 Android 15 模拟器安装通过。 |
| 模拟器私有流程 | 校园上游为 `[Fixture]` 隔离数据：本人今日课程、课表切周、只有按钮触发同步、课程详情、表单和 AI 确认后才写入、二课活动详情及本人状态。见 `android-app/artifacts/android-v2-current-fixture/result.json`。 |
| 模拟器真实公共流程 | 真实 DeepSeek 路由到真实 Java 公告数据：列表、详情、无覆盖提示、关键词分页和官方浏览器跳转。见 `android-app/artifacts/android-v2-current-live/result.json`。 |
| 模拟器弱网与生命周期 | 小屏键盘、220 字符输入、主动取消、切后台取消、超时重试成功、冷启动均通过。见 `android-app/artifacts/android-v2-current-lifecycle/result.json`。 |
| 部署 | `docker compose config --quiet` 校验通过；尚未替换现有 8081/8001 进程或迁移本机工作数据库。 |

- 可安装 APK：`android-app/artifacts/AUST-AI-Android-V2.0-current-local.apk`（Android Debug 证书，x86_64 与 arm64-v8a）。SHA-256：`18B6F12C10A5A59C58E6EC862C0ED1E366D23E4F3F0854D8B40A4F880CBEF289`。本地版要求宿主机新版 Java 8081 和新版 Agent 8001，模拟器与 USB 设备均各自 `adb reverse tcp:8081 tcp:8081`、`adb reverse tcp:8001 tcp:8001`。
- Java 包：`backend-java/backend-java/target/aust-v2-current.jar`。按原部署方式启动，升级前先备份 PostgreSQL。FastAPI 运行 `python -m uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8001`；从 `ai-service` 的虚拟环境运行。不要把现有旧服务当作新版 APK 的完整后端。
- 私有界面截图：`android-app/artifacts/android-v2-current-fixture/`（首页、当前学期周课表、课程详情、手动预览、AI 确认、二课详情均为模拟器，课程/二课数据明确标注 Fixture）。真实公告界面：`android-app/artifacts/android-v2-current-live/`。

## 发布边界

这是本地安装和受控验收版本，不是上架包。线上仍需独立环境迁移前备份、正式签名、可信 HTTPS 网关，以及学生在 App 内本人授权的教务和二课真机验收。无需在聊天发送密码、Token 或 Key。当前 AI 补问不持久化多轮字段；补充时可在同一条请求重述已知信息，或直接用表单。保存后的手动课程可从 App 删除，修改由已鉴权的 `PUT` API 提供。
