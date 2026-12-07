# AUST AI 校园能力升级交付

2026-11-22。校方请求参数、认证、响应证据和接入差距见 [接口盘点](CAMPUS-API-INVENTORY.md)。

## 实现与文件

| 层 | 主要文件 | 行为 |
|---|---|---|
| Java 课表 | `academic/controller/CampusIntegrationsController.java`、`schedule/service/AcademicTimetableService.java` | 新增 `GET /api/v1/academic/timetable/current-semester`，在数据库快照读取本学期校方和自定义课次，沿用快照新鲜度与本人隔离 |
| Java 教室节次 | `classroom/controller/CampusController.java` | 提供已核验的节次与钟点映射，供 Agent 对照指定节次的课表 |
| Java 公告 | `notice/NoticeController.java`、`NoticeService.java`、`NoticeRepository.java` | 同一查询支持学院、来源代码、类别、发布日期、标题及正文，旧标题搜索调用保留，原文及附件沿用详情 |
| Java 校园服务 | `campus/CampusServicesController.java`、`src/main/resources/campus-services.json` | 从配置返回学校官方链接及说明，启动时校验 HTTPS 和官网域名 |
| Java 鉴权 | `security/config/SecurityConfiguration.java`、`SecondClassroomIT.java` | 公共目录可匿名读取；旧二课报名/取消对已登录调用者也拒绝，测试确认没有访问上游 |
| Java 既有业务 | `AcademicReadService`、`ClassroomService`、`SecondClassroomReadService`、`SecondClassroomMemberService` | Agent 复用已存在的教室、培养方案、成绩、二课列表/本人记录/参与/成绩单/未读 |
| Python 工具 | `app/agent/campus_domains.py`、`deepseek.py`、`services.py`、`clients/java.py`、`schemas.py` | 类型化工具参数、固定 Java 路径、限时并行查询及去重、有限读重试、条件依赖、结构化卡片 |
| Python 多轮和表达 | `app/agent/conversation.py`、`app/main.py`、`app/agent/{deepseek,graph,state}.py` | 按应用会话和聊天标识关联引用，保留 15 分钟；HTTP 断连取消查询；DeepSeek 路由后再按证据组织自然语言 |
| Android | `App.tsx`、`src/{CampusBrowse,HomeScreen,ChatScreen,DetailScreen,NoticesScreen}.tsx`、`src/{api,contracts}.ts` | 聊天卡片和详情，空教室和培养方案页面，官方服务与链接，公告进一步筛选，加载/空数据/失败提示 |
| 网关 | `deployment/nginx.conf` | 明确放行新 GET 路由，沿用既有应用会话转换；二课写操作继续关闭 |

代码路径分别从 `backend-java/backend-java/src/main/java/dev/austai/backend`、`ai-service` 和 `android-app` 计算。公告仍通过既有采集器与 Java 事务链保存。验证期间新旧 Java 查询同一测试库均为 193 条；此次无公告导入和数据库迁移。

## 工具与参数

日期用 YYYY-MM-DD，时段用 morning / afternoon / evening。可选项以下用 `?` 表示。工具参数由 Python 校验，学校身份由 Java 从当前应用会话取得。

| 领域 | 工具及参数 |
|---|---|
| 课表 | `get_today_courses`、`get_current_semester_schedule`、`get_next_course`；`get_courses_by_date(start, end?, period?, from_time?, to_time?)`；`get_course_detail(course_id)`；`sync_current_semester_schedule`（需明确同步意图） |
| 加课 | `create_manual_course_draft(name, location, time_text, date_text?, recurrence?, teacher?, note?)`；复发规则使用星期、起止教学周和单双周。Agent 和 DeepSeek 均无确认写入工具 |
| 空教室 | `list_classroom_buildings(campus?)`；`find_available_classrooms`、`find_classrooms_if_no_courses`，两者均接收 `date, period?, campus?, building?, min_capacity?, start_unit?, end_unit?, from_time?, to_time?` |
| 培养方案 | `get_academic_plan(keyword?)`；`get_plan_course_detail(plan_course_id)`；`find_plan_course_requirements(keyword)`，Java 复核课程归属 |
| 教务个人信息 | `get_my_academic_information`；`get_academic_grades(keyword?)` |
| 第二课堂 | `search_second_class_activities(keyword?, date?, period?, category_id?, ongoing_only?)`；`get_second_class_activity_detail(activity_id)`；`find_second_class_activity_detail(keyword)`；`get_my_second_class_enrollments(page?, category?)`；`get_my_second_class_records(page?, category?)`；`get_second_class_participant(activity_id)`；`get_second_class_credits(page?)`；`get_second_class_unread_count`；`suggest_activities_in_free_time(date, period?, keyword?, category_id?, ongoing_only?)` |
| 公告 | `search_notices(question, filters?)`，过滤项支持 `source_code, category, keyword, include_body`；`get_notice_detail(notice_id)` |
| 校园服务 | `get_campus_services(service?)`，可选 `wifi/academic/services/library` |

## 提示词与工作流

原 DeepSeek 主要负责选工具，多个返回值通常直接拼接。新版工作流先验证选出的工具及参数，按请求内的关系执行，再把有界的业务证据交给 DeepSeek。回复按中国大学生日常中文组织，简短回答简单问题，组合问题自然衔接。Java 返回的卡片、正文、附件和官方 URL 独立保留，模型无法改写这些字段。成绩和本人二课数值仅进入卡片。模型整理失败时显示明确状态和已经核验的结果。

同时查公告和二课时可并行，先确认无课再查教室时先读取并核验课表。房间查询最多检查四栋匹配楼，结果说明已核验楼栋数和物理开放未知。单个查询失败不取消其他查询。会话引用只保存近期可追问的条目，Java 每次重新校验个人详情归属。进程内上下文在服务重启、超过 15 分钟或切换账号后不继承。

## 测试与分项验收

| 项目 | 结果 |
|---|---|
| Spring Boot 与 PostgreSQL | 138 项单元测试、92 项集成测试通过。升级 Java 的真实公告 API 验证 193 条、原文链接、附件、来源和日期过滤，以及正文独有关键词的命中。四条新私有读路径匿名调用均为 401 |
| FastAPI / LangGraph | 98 项通过，2 项其他供应商可选测试跳过。包含实际 Java 和真实 DeepSeek 路由，以及课表条件依赖、叠加占用、培养方案、二课分页、公告截止日期和跨账号引用隔离回归 |
| Android 契约 | TypeScript 检查通过，17 项测试通过，包括新版 Java、DeepSeek 与官方引用一致性 |
| 采集器 | 60 项通过 |
| Android APK | 本地测试包构建和签名通过。Android 15 模拟器打开官方服务列表，实际连接新版 DeepSeek 查询计算机学院公告，进入公告详情并验证官方原文入口 |
| Android 真机 | 已识别华为 Android 12。用户要求暂缓真机测试。此前 USB 在传输后断开，未确认成功安装；按要求已停止真机操作 |

| 场景 | 验证情况 |
|---|---|
| A 明日课表 | 真模型选路与匿名拒绝通过；日期窗口已有自动化验证。新版学生授权后实际课次待复测 |
| B 明日下午空教室 | 真模型选路与匿名拒绝通过；节次/容量计算有测试；真实教务占用响应待复测 |
| C 培养方案中的应修课程 | 真模型选路与匿名拒绝通过；真实文件解析回归和递归查询通过。学分修读状态没有接口证据，仍需本人授权复测 |
| D 活动及我的报名 | 真模型同时发出读查询并分别返回授权要求；本人真实数据待在新版真机复测 |
| E 学校通知 | 真实 DeepSeek + PostgreSQL 通过。引用真实公告，提示当前扫描覆盖及正文读取边界 |
| F 无课再查空教室 | 真实 DeepSeek 进入查询授权边界。自动化验证时段有课、快照过旧均不访问教室，无课才继续 |
| G 第一条公告详情 | 真实 DeepSeek 接续上一轮，读取同一个 Java 公告 ID 并提供原文。附件型公告如实提示正文未取得；人工智能学院追问读取同一公告 ID 185 的 776 字符正文和官方来源 |
| H 加实验课 | 笼统请求明确询问时间。完整输入的真实模型草稿提取及应用层确认边界已验证，未提交真实课程 |
| I 校园网 | 真实模型和 Java 官方指南可用，附学校无线网说明及办事入口 |
| J 闲聊 | 真 DeepSeek 直接回复，没有校园业务卡片或查询 |

本机验证版 Java 与 Agent 分别运行在 `127.0.0.1:8281`、`127.0.0.1:8201`。该 APK 使用手机回环配置，经 USB 端口映射访问这两个版本。原本运行中的 Java 和 Agent 未停止。

## 已知范围及待办

- 空教室完整楼栋实时样本和考试/临时预约覆盖尚未确认。精确钟点查询只推荐可由一个学校节次证明的区间，显式跨节范围需要使用学校节次。
- 培养方案替代数组的非空关系仍缺有效样本。没有足以判定还欠学分、学籍状态和毕业资格的接口。
- 二课 `identity`、`choice-sort`、`banners` 缺完整成功请求和有效样本。原 Java 的校历假期、二课模块配置、排名、诚信和申诉读接口保留。非空语义或真实授权未复验的能力未新增为面向学生的工具。
- 近期报名截止先检索公告标题与正文，再从实际读取的正文筛选未来 14 天可核实的报名截止日。要求日期明示年份且没有冲突。当前检索在有限的公告及正文范围内执行，附件内容及没有年份的日期不能用于判断。
- 独立校园网络诊断 API 尚无学校契约。校园服务使用官方指南和办理入口。
- 真机验收按用户要求暂缓。本人教务数据、二课和加课确认的新版真机链路留待后续验收。可选供应商、生产域名和正式签名未纳入本机验证。

本地签名测试包位于 `android-app/artifacts/AUST-AI-Campus-Upgrade-local.apk`。模拟器证据位于 `android-app/artifacts/campus-upgrade-evidence/emulator`。SHA-256 为 `6618575B6723EE4C6A7BDD6253D088171B4478672F697FF4C3E6092008127CF8`。
