# 青途 V2 Android 改造

## 工程与组件选型

Expo 57、React 19.2.3、React Native 0.86.3、TypeScript 6，Gradle 9.3.1，JDK 17，Android API 36。以 `package-lock.json` 和原生配置为准。React Native 新架构已启用。应用壳用 React state 管理六个入口、详情栈和登录会话。原生 StyleSheet、Animated 和 MotionPressable 负责展示和短时反馈。请求经过 CampusApi 和 Zod 契约，应用会话保存在 Expo SecureStore。

| 候选 | 结论 |
|---|---|
| React Native Paper，MIT | React、React Native 与安全区依赖的 peer 范围允许当前版本。现有 ui 与 campusUi 已覆盖本轮所需交互，保留统一组件。 |
| Reanimated 与 Gesture Handler，MIT | Expo 57 有配套版本。当前 Reanimated 最新版 peer 范围已高于 RN 0.86，新增时需按 Expo 对齐 Worklets 与 Reanimated。课表先用相邻周缓存和现有原生触摸回调验证改造。 |
| Gorhom Bottom Sheet，MIT | 还需要 Reanimated 与 Gesture Handler。继续用现有 Modal、原生 Alert 和确认卡处理本轮待确认操作。 |
| Shopify FlashList v2，MIT | 工程满足新版所需的新架构。考试、公告和教室使用 FlatList。学期课程明细按需加载，分批展示。 |
| React Native Calendars，MIT | 通用日历与学校节次网格的布局需求不同。继续使用项目网格和日期计算。 |

本轮无新增依赖。成绩趋势复用已安装的 `react-native-svg`。选型资料见 [Expo 57](https://expo.dev/changelog/sdk-57)、[Reanimated 兼容表](https://docs.swmansion.com/react-native-reanimated/docs/guides/compatibility/) 和 [FlashList 新架构要求](https://shopify.github.io/flash-list/docs/v2-migration/)。

## 页面和数据流

| 页面 | 改造与入口 |
|---|---|
| 品牌与登录 | 用 Word 首图更新登录标识、Launcher 与 Adaptive Icon。教务和试用网关直接呈现登录表单，支持密码可见性、忙碌、失败和隐私说明。 |
| 导航与首页 | `App.tsx` 提供首页、课表、二课、考试、成绩、我的六个入口。AI 学伴从悬浮入口打开，支持返回原标签。首页继续汇总真实课表、活动和公告。 |
| 我的与记忆 | `AccountScreen` 展示已核实档案和学习入口。长期记忆按需打开，支持查看来源、更新时间，以及编辑、删除已有记录。写入仍走用户明确授权链路。 |
| 考试与课表 | `ExamsScreen` 按服务端地址与应用用户隔离本机考试。保存成功后才更新列表和课表。考试进程根据上海时间计算，手动记录用独立课表行展示。教务同步仍走原队列。 |
| 成绩 | `GradeCenter` 从教务读取累计、当前学期和趋势，点击图表点查看该学期绩点。进入指定学期才读取课程明细。支持搜索、排序和分批展示。 |
| 二课 | `ActivitiesScreen` 更新卡片信息层次，显示活动开始与结束，保留平台学时标签和预检。全部活动可按校区与活动时间状态筛选。筛选作用于当前分页窗口。我的二课入口打开本人报名记录。 |
| 公告 | `NoticesScreen` 根据可用来源展示竞赛、培养、学生事务、校园活动和体测栏目。默认在前端弱化已有的「部务公开」分类。全部公告、精确搜索与 AI 公告检索可访问完整已有数据。 |
| 空教室 | 对话和原生查询页默认展示三条，展开后显示本次返回的其余记录。Agent 解析重叠楼名、校区和目录别名。Java 继续校验教务数据和房间归属。 |
| 比赛 | 个人推荐组合校内通知与经核实的主办方目录。二课资料的学院和专业，以及已批准保存的兴趣可影响本地排序。仅按主题关联排序，每项候选的实际资格和本届日期仍需官方证据。 |

## 待接入的数据契约

以下是建议接口及字段，当前工程没有这些契约。

| 需求 | 接口与需要的数据 |
|---|---|
| 教务考试同步 | `GET /api/v1/academic/exams/me?semesterId=...`。按认证身份返回 `sourceId/courseName/examType/date/startTime/endTime/location/updatedAt` 及完整性与错误状态。服务端用用户、学期、来源 ID 幂等更新。课表和考试分别报告结果，任一请求失败时保留该部分已有数据。 |
| AI 记忆授权与结构化候选 | 需要按用户管理的记忆设置和经确认的候选写入。数据需要类型、来源、确认时间、更新时间及撤回行为。现有接口支持已授权记忆 CRUD，当前没有可跨端生效的自动保存开关。 |
| 二课五类 | 需要学校确认的五个学时类型、平台编码及适用范围。公开培养方案六个实践方面不能直接映射为这五项。 |
| 公告细分 | 需要带人工复核样本的分类和重要程度字段。现有大部分学院公告类别是「通知公告」，本轮根据实际来源配置提供栏目。 |
| 学校认可赛事 | 需要用户提供的学校认可目录及年度版本。本届报名截止、规则和资格证据从赛事官方来源核验。 |

真实账号和学校接口核验与夹具测试分别记录。逐栋核验入口为 `ai-service/audit_classrooms.py`，使用正式只读会话后可核对目录、查询参数、房间归属和显示结果。

## 文件清单

- 应用壳与资源包含 `android-app/App.tsx`、`app.config.ts`、`assets/icon*.png`、原生 `res/mipmap-*` 及 `res/values/colors.xml`。
- 通用组件涉及 `ui.tsx`、`campusUi.tsx`、`AiCharacter.tsx` 与 `HomeAiAssistant.tsx`。
- 登录、首页与个人区涉及 `PlatformLogin.tsx`、`GatewaySignIn.tsx`、`HomeScreen.tsx`、`AccountScreen.tsx` 与 `MemoryPanel.tsx`。
- 新增 `ExamsScreen.tsx` 和 `examPresentation.ts`。课表与成绩涉及 `TimetableScreen.tsx`、`timetableGrid.ts` 与 `GradeCenter.tsx`。
- 二课、公告和教室涉及 `ActivitiesScreen.tsx`、`NoticesScreen.tsx`、`CampusBrowse.tsx`、`ChatScreen.tsx` 及 `contracts.ts`。
- Agent 涉及 `app/agent/building_directory.py`、`app/agent/runtime.py`、`app/tools/competition_directory.py` 和 `audit_classrooms.py`。
- 回归涉及 `android-app/tests/exams.test.ts`、`android-app/tests/android/qingtu_v2.py` 和 `ai-service/tests/test_experience_generalization.py`。

## 验证

- Android TypeScript 检查通过。49 项单测中 48 通过，1 项真实 Java 和 Agent 的联网契约按配置跳过。
- Agent 离线套件 314 通过，4 跳过，17 个真实服务标记用例未选择。
- Java 47 项单元测试及 75 项隔离 PostgreSQL 集成测试通过，涉及空教室、二课、课表、公告和记忆。
- Android API 35 模拟器夹具通过。检查了 360、393、412dp 的六入口布局，以及登录、首页、考试录入与重启恢复、考试详情、课表前后周切换、显式同步后考试保留、成绩与学期明细、个人档案、二课详情、公告和前三间空教室的展开交互。[模拟器记录](../android-app/artifacts/qingtu-v2-ui/result.json)
- Expo 的版本检查建议将 Expo 57.0.33 和 Expo Constants 57.0.24 各升级一个补丁版本。本轮维持原锁定版本。
- Android Debug 和本地 Release 均构建成功，包含 arm64-v8a 和 x86_64，通过 APK v2 验签。Release 同时通过 Gradle `lintVitalRelease`。
- 单独运行完整 `lintDebug` 时，离线缓存缺少 AndroidX 测试传递依赖。在线复跑完成了应用分析，在 Expo 子模块测试分析阶段结束尝试，未生成完整 Debug Lint 报告。
- [本地 Release APK](../android-app/artifacts/Qingtu-V2-Local.apk) 包名为 `dev.austai.campus.local`。已核对打包配置、USB 与模拟器地址和 Launcher 资源。SHA-256 为 `21E8BCD2BBFA37FE15A0E1C3639E8B0D2A6289B9565CD20FE5D634110A748982`。
- 全量教务楼栋、真实校园登录与二课授权、正式账号成绩、实体手机和 Launcher 外壳显示效果等待真实环境复验。
