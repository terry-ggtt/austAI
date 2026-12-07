# AUST AI V1.3 课程、二课、身份认证与首页交互

2026-11-27 · 实际工程位于 D:/AustAI。沿用 Android、Java、Python 和 PostgreSQL 的既有分工。

## 从原实现到本次改动

|功能|原实现的缺口|本次实现|
|---|---|---|
|AI 加课|能生成批量草稿并由手机按钮写入，文字确认只能再次提示，取消只清聊天状态|Agent 识别明确确认后提交 Java 草稿 ID，确认和取消由 Java 串行裁决，Android 按回读结果刷新|
|AI 撤销|既有手动删除没有区分 AI 撤销历史|Java 保留 AI 来源、批次和撤销时间，只移除匹配的 AI 课次。Agent 必须从本人历史核对到唯一候选|
|二课|活动广场使用分类编号和单日期，资格判定主要供 Agent 使用|Android 独立显示推荐、全部活动和我的报名。Java 复用上游分页和已有资格算法，返回平台分类、报名状态及未核实项|
|身份认证|Android 通过我的页面内嵌表单登录，重启会丢本机会话|启动先向 Java 核验本地恢复凭据。教务和二课使用两个独立全屏表单，Agent 用后台错误类型提供登录动作|
|悬浮机器人|原机器人固定在首页右下，沿用静态占位和浮动效果|首页滚动触发原生位移动画，静止 2.5 秒展开，离开首页或键盘出现时隐藏|

## AI 加课与撤销

- 图文输入 → Python course_workflow 解析 → Java 根据本人学期、星期、校历和节次展开实际日期 → Android 显示草稿和冲突。缺数据的草稿只显示待补信息。
- 卡片确认直接 POST Java 草稿 ID。用户说“确认”“确定添加”“帮我添加到课表”时，Agent 只确认当前会话已有的 Java 草稿 ID。文字确认遇冲突会要求到卡片上核对后明确选择。两种入口都读取课表并核实课次。
- 修改、删除草稿项和取消使用 Java 取消原草稿，使旧 ID 不能再被确认。批量确认由同一个用户写锁及事务保护，数据库故障随事务回滚，重复确认同一个 ID 得到同一回执。
- Java 持久化官方课程和私人课程的来源。已有教务同步只更新官方覆盖快照，手动及 AI 课次关联到 manual_courses，通过外键保留。预检检查重复和冲突；当学校随后同步出重叠安排，仍呈现两边数据及冲突状态。
- Agent 撤销流程先查本人 AI 候选，再按原话的课程名、最近批次或明确时地消歧，只有一个候选时才调用 Java。Java 按 user_id 和 assistant_source 更新审计时间并删除课次。 Android 从 AI 加课记录也可明确撤销。教务和手动课程无法通过这条接口删除。

## 二课浏览与分页

- Java 保留原始 /api/v1/second-classroom/activities 和独立报名预检／提交接口。新增 /activities/browse 复用已捕获并验证名称的上游 search、organizationName、pageNum 和 pageSize。
- 平台活动行的 classifyName 形成页面可选分类。现有 /activity-categories 提供“我的活动”状态映射，/config 提供积分单位。两者均不作为活动分类 ID。活动类别按已经浏览的页面逐步补齐。
- 活动日期和类别由 Java 按当前上游页过滤，不推断 activityTime 的日期范围语义。分页继续依据平台总记录数，当前页空结果仍允许继续。一个页面评估八条已读取活动。
- 推荐仅呈现核实可报名项。全部活动可按报名、截止与资格组合筛选，卡片按真实发布字段显示学时、时间、主办方、地点与原因。当前捕获契约没有可靠的独立活动形式，不提供线上／线下筛选。
- 全部活动指学校活动广场的已验证默认业务范围，历史报名另从「我的报名」查询。上游分页变动或部分详情不可用时，结果只反映已核实范围。

## 双平台授权与界面

- 设备 SecureStore 保存应用访问令牌和有效期，并按后端地址隔离。重启时同时向 /auth/me 和 /integrations/status 核验。没有有效教务连接时打开专用表单，用户仍可选择访问公开内容。
- Java 继续按应用会话保存有期限的教务 Token 与 DynamicSecret，按用户独立加密保存二课授权。手机和模型均收不到学校平台凭据。若 Java 重启后原教务会话已清空，设备要求重新授权。
- Android 进入二课时先检查独立绑定，登录后回到活动页。Agent 根据 Java 未绑定、平台过期和应用会话失效的结果提供对应入口。通过用户点击入口发起登录时，原始只读问题暂存至同一账号恢复。涉及课程写入的请求需要本人重新明确操作。
- 机器人保持现有形象，在首页安全区域和底栏上方绝对定位。ScrollView 拖动或惯性滚动唤醒 DOCKED，最后一条滚动事件后 2.5 秒转 EXPANDED。页面切换、全屏视图与键盘触发 HIDDEN。位移动画运行在原生侧，并遵循减少动态效果偏好。

## API 和数据迁移

- V19 在 manual_courses 上新增 assistant_source、assistant_batch_id、revoked_at，根据 V18 已保存的课次来源及仍存在的批次回执回填。V12/V18 已有数据和迁移保持兼容。
- manual_course_batch_drafts 新增 cancelled_at。写、改、撤销沿用 ScheduleWriteLock 与事务。加课记录保留定义和审计时间，撤销后活动课次为零。
- POST /academic/schedule/manual-courses/batch-drafts/{id}/cancel 接收当前用户拥有的草稿 ID。GET /academic/schedule/manual-courses/assistant 支持 includeRevoked=true。POST /academic/schedule/manual-courses/assistant/{id}/revoke 返回 id、semesterId、revokedAt。
- GET /second-classroom/activities/browse 接收 page、search、organization、category、start、end 及 status。返回本页观察到的 categories、items、hasNext 和资格证据状态。
- Agent chat 增加 authorization_required 字段，区分 ACADEMIC 与 SECOND_CLASSROOM。CourseTask 中 committed 和 changed_on 表示已核实写入或需要刷新；课表读取的 X-Aust-Require-Academic 由 Agent 设置，仅用于要求 Java 校验教务授权。

## 主要实现位置

- Java ManualCourseController、ManualCourseService、AcademicTimetableService 调用链、SecondClassroomRecommendations、SecondClassroomReadController、CampusIntegrationsController。
- Python course_workflow.py、deepseek.py、services.py、schemas.py、main.py。
- Android App.tsx、PlatformLogin.tsx、AccountScreen.tsx、AssistantCourseHistory.tsx、ActivitiesScreen.tsx、ChatScreen.tsx、TimetableScreen.tsx、CourseBatchCard.tsx、HomeScreen.tsx、HomeAiAssistant.tsx、api.ts 和 contracts.ts。

## 验证与边界

- Java 135 项单元和 108 项集成通过。真实隔离 PostgreSQL 覆盖 V19 迁移、重复确认、阻止已取消草稿、回滚、用户隔离和阻止撤销手动课程。跨服务用例通过真实 FastAPI 和 Java HTTP 执行文本确认、图片草稿修订、主动教务同步、AI 撤销和重新连接后回读。学校上游由测试样本提供。[Java 验证日志](../backend-java/backend-java/target/v13-verify.log)
- Python 离线 132 项通过、1 项跳过。新增用例检查自然语言确认、写入回查、撤销消歧和双平台授权动作。[Python 报告](../ai-service/logs/v13-offline.xml)
- Android 33 项测试通过，1 项可选在线用例跳过。类型检查、release 构建和 APK v2 验签通过。[联调 APK](../android-app/artifacts/AUST-AI-Phone-Test-local.apk)
- 模拟器使用合成数据实际操作原生应用，在 1080×2400 和 880×1950 检查初次教务登录、应用重启恢复、独立二课授权、聊天原请求续跑和机器人收边。窄屏还核验关键词、分类和未来七天的组合筛选，以及两个平台分别过期时的登录路线。[常规屏证据](../android-app/artifacts/v13-experience/result.json) · [窄屏证据](../android-app/artifacts/v13-experience-narrow/result.json)
- 真实学校账号、新增筛选条件的线上返回、实体 Android 和长时性能未验收。本次附件只含需求文本，机器人按其中的交互描述实现，未取得第 4、5 张参考图。既有生产网关若启用仍先执行其接入校验。
