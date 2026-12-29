# Android交互与契约

按需入口：[索引](../PROJECT_MAP.md) / [局部规则](../../android-app/AGENTS.md)。这是Expo/React Native应用，业务不是Kotlin主模块。

## 页面与调用链

- [App.tsx](../../android-app/App.tsx)：initialize选择连接模式；CampusShell拥有五个Tab、详情栈及私有视图生命周期，authChange更新应用会话并失效旧视图。
- [api.ts](../../android-app/src/api.ts)：createApi集中Java/Agent请求、会话头、错误转换与超时；[contracts.ts](../../android-app/src/contracts.ts)做Zod校验；[network.ts](../../android-app/src/network.ts)决定直连/网关地址。
- [HomeScreen](../../android-app/src/HomeScreen.tsx)读取当前学期当天课表、二课活动广场和公开公告。[homePresentation](../../android-app/src/homePresentation.ts)负责展示映射，[HomeAiAssistant](../../android-app/src/HomeAiAssistant.tsx)在首页内容区悬浮并打开现有 AI 聊天页。
- 首页遇到过期窗口或学期尚未就绪时，由 [timetableSync](../../android-app/src/timetableSync.ts) 跟踪已有任务，必要时核验教务会话并同步本学期。自动发起间隔至少 15 分钟，同一会话内可在首页手动重试。完成后回读当天，只有核验过的结果写入今日缓存。过期课次可标记为上次课表，过期空结果不能判为无课。
- [ChatScreen](../../android-app/src/ChatScreen.tsx) 把图片准备为不超过 3 MiB 的 JPEG，并保留原图预览。加课草稿按组使用 [CourseClarifyModal](../../android-app/src/CourseClarifyModal.tsx) 的结构化字段，精确补时间时携带草稿修订号与稳定组 ID。请假聊天卡只展示摘要和打开/取消草稿，实际字段、学校预检及确认集中于 [CpdailyScreen](../../android-app/src/CpdailyScreen.tsx)。
- [CourseBatchCard](../../android-app/src/CourseBatchCard.tsx) 按组分行显示星期、节次、时间、周次、地点、教师和实际日期，并标出待补字段与冲突。点击待补提示或「选择节次/时间」「弹出修改」可唤起 [CourseClarifyModal](../../android-app/src/CourseClarifyModal.tsx) 底部弹窗按组选择节次预设、周次单双周或课程信息。确认调用 Java 后回读本学期课表，核验课次和来源并定位到首课周。聊天附件使用 Expo ImagePicker 和原生上传进度。
- [ChatScreen](../../android-app/src/ChatScreen.tsx) 在收到澄清响应或加课缺项时自动弹出 [CourseClarifyModal](../../android-app/src/CourseClarifyModal.tsx) 底部面板：候选卡右侧采用无对勾「选择 ›」胶囊避免已选中误解，底部内置可直接编辑并手动点击「发送」的内联输入框（不会因点击切换而自动发消息），节次预设与钟点胶囊改为选中/填入后由用户点击确认发送。关闭面板后保留输入框上方的「弹出选项面板」按钮与快捷回复项。
- 应用会话通过 Java 重验后从 SecureStore 恢复同一个聊天 ID，恢复会话时不在欢迎页展示草稿横幅，右上角对话选项中的「查找加课草稿」可取回待办。开启新对话生成另一 ID，登出清除本地会话记录。公开网关启动不再经过试用账号页，自动检查更新延后 3 秒。覆盖安装后沿用有效的应用会话，授权失效时仍需登录。
- [academicCache](../../android-app/src/academicCache.ts) 与 [useSnapshot](../../android-app/src/useSnapshot.ts) 按网关和账号隔离保存今日课表、学期目录、考试和已读成绩，最多 20 条，最长 14 天。启动重验超过 1.2 秒或遇到网络故障时，仅最近 24 小时验证过的账号可进入只读缓存页。完整周课表沿用 TimetableCache。退出时清除学业缓存。
- 空教室支持日期滚轮和双节筛选，两节均未排课才匹配。AI 请假草稿默认开启定位，同一草稿保留用户选择。表单通过 [cpdailyLocation](../../android-app/src/cpdailyLocation.ts) 检查精确位置权限和 GPS 开关，缺少时弹窗引导设置，预览时才获取本次位置。审批人从当前候选中匹配该账号在本机记住的选择。公告无正文及附件时在应用内加载学校 HTTPS 原文。
- [campusReauth](../../android-app/src/campusReauth.ts) 对教务、今日校园分别管理本机自动登录。仅 HTTPS 模式提供开关，默认关闭。密码授权成功且用户开启时才写入 SecureStore，按网关、应用会话和本人身份匹配。关闭、断开平台、扫码替换今日校园密码授权、退出青途和应用会话被撤销时清除相应密码。验证码、密码拒绝或身份冲突会停止自动尝试。聊天只传业务数据，收到授权提示后先向 Java 核验。
- 更新器从用户点击更新时启动私有 `dataSync` 前台服务，按版本与摘要保存下载分片，支持四路 Range 请求和断点续传。安装前校验大小、摘要、包名、版本和签名。后台完成时返回 `READY`，回到青途后可点击「继续安装」。强制停止后需再次发起更新。
- [GradeCenter](../../android-app/src/GradeCenter.tsx)从「我的成绩」或聊天导航进入，先读汇总，再读所选学期，支持课程名搜索及成绩/绩点排序。
- 成绩页的累计、学期和单科学分由 [gradePresentation](../../android-app/src/gradePresentation.ts) 格式化，最多显示两位小数，保留 0 与缺失状态。窄屏和大字号下总览按行排列。显示格式不改变教务原始学分及绩点计算。
- [TimetableScreen](../../android-app/src/TimetableScreen.tsx)、[timetableGrid](../../android-app/src/timetableGrid.ts) 及 [ManualCourse](../../android-app/src/ManualCourse.tsx)：周表固定在可用高度内，横向拖动切周，列表可上下滚动。七日课表对跨节次课程（如 `18:00–21:00` 覆盖第 9 节与第 10–11 节，或第 1–4 节覆盖上午两段）填充全部重叠节次行；手动加课采用分区表单、星期胶囊、12 节次及半天/全天预设下拉弹窗、周次步进与每周/单双周切换。
- [ActivitiesScreen](../../android-app/src/ActivitiesScreen.tsx) 与 [activityPresentation.ts](../../android-app/src/activityPresentation.ts)：活动列表保留校区、活动状态筛选和学时标签。详情用两行显示活动时段和报名时段。[enrollment.ts](../../android-app/src/enrollment.ts) 在本人报名列表中匹配活动 ID 后读取参与详情。完整列表中缺席才显示未报名，缺页或请求失败时等待核实。报名与取消申请共用一个操作位，二者继续使用明确确认。`ACKNOWLEDGED` 表示平台受理，重新查到本人报名记录后才出现取消入口。我的报名将可折叠的成绩单和报名记录分别显示。
- [AccountScreen](../../android-app/src/AccountScreen.tsx) 分别用教务会话、二课本人资料和今日校园会话接口核验授权。旧网关尚未支持教务会话读取时沿用项目列表。网络错误显示待核验，教务可直接重新授权或用已保存的本机密码重连。[connectivity](../../android-app/src/connectivity.ts) 通过 expo-network 监听联网，恢复应用身份并重试失败的只读请求。24 小时限制只决定是否可显示离线缓存。断开单个平台只清理相关授权。[MemoryPanel](../../android-app/src/MemoryPanel.tsx) 负责本人记忆查看、修改和清除，写操作显式触发。
- [查寝](../../android-app/src/CpdailyScreen.tsx) 在范围外提示补充原因，重新确认时重新定位。校方拒绝时可按任务通道打开今日校园，无法直达时回落至官方应用首页。回到青途后只刷新任务详情，按校方状态显示结果。
- [BetaUpdatePrompt](../../android-app/src/BetaUpdatePrompt.tsx) 显示原生下载器报告的已写入字节数和总大小。下载完成后切换到校验状态，校验通过后交给 Android 安装界面。
- [NoticesScreen](../../android-app/src/NoticesScreen.tsx)/[DetailScreen](../../android-app/src/DetailScreen.tsx)展示公告及原文；[CampusBrowse](../../android-app/src/CampusBrowse.tsx)涵盖教室/服务/培养方案。

## 验证与发布边界

从android-app运行 `npm test` 和 `npm run typecheck`，定义见 [package.json](../../android-app/package.json)。测试入口为 [mobile.test.ts](../../android-app/tests/mobile.test.ts)、[enrollment.test.ts](../../android-app/tests/enrollment.test.ts)；UI/设备脚本在tests/android，只在任务授权时使用。

[app.config.ts](../../android-app/app.config.ts)与plugins决定网络配置；生产配置与正式签名是两回事。release构建、验签、接口测试和真机交互应分开记录。现有产物状态只引用 [CURRENT_STATE](../CURRENT_STATE.md)，不在此复制APK哈希或历史测试数。


V1.3 的课程生命周期、二课筛选、授权交互和验证见 [交付与调用链](../V13_LIFECYCLE.md)。

## UI 动态交互

- `src/motion.tsx` 的 `MotionPressable` 使用原生驱动弹簧反馈；`MotionSurface` 负责保留页面实例的轻移淡入。五个 Tab 只改变可见状态，聊天草稿和页面状态不会因动效重新挂载。
- `useMotionDisabled` 订阅系统减少动态效果和应用前后台状态；初始采用静态呈现，未获知系统偏好时不启动动画。首页助手仅在展开且应用前台时轻浮，滚动时沿用侧边收起。
- 首页采用分色快捷入口、课程时间线和轻阴影卡片；底栏使用圆角悬浮样式；聊天输入聚焦时突出边框。沿用既有路由、接口和写入确认。
- 模拟器验收：`ai-service/.venv/Scripts/python.exe android-app/tests/android/ui_motion.py --adb D:/Android/Sdk/platform-tools/adb.exe --serial emulator-5562 --output android-app/artifacts/ui-motion`（从项目根运行）。仅接受模拟器及合成数据；交互断言时关闭动画，动态截图时恢复动画，避免 UIAutomator 空闲检测被持续浮动阻塞。测试会恢复显示、动态偏好和代理设置。

## 轻办公 UI 体系、6 款可选 AI 学伴与官方网页

形象展厅和聊天空状态复用透明学伴立绘及原生点击动效。六款形象 ID 与本地保存键沿用旧版。二课官方门户继续使用自己的 WebView。

全局视觉由 `src/ui.tsx` 与 `src/campusUi.tsx` 提供暖白纸感色板（`#F7F7F4`）、细边卡片、`SegmentedTabs` 分段切换器与 `InfoRow` 键值行。`src/personaCatalog.ts` 与 `src/personas.tsx` 提供 6 款本地持久化（`SecureStore`）的高清透明 AI 学伴（软萌系「星奈」、卡通萌宠「芝士柴」、高级极光智核「AURA」、清朗学长「陆星河」、温柔学姐「林知夏」、科技潮玩「NOVA」），`PersonaPickerModal.tsx` 提供实时预览展厅，可从聊天页顶栏「切换形象」、首页浮窗长按或个人工作台装扮卡片随时切换。`src/AiCharacter.tsx` 结合高清立绘、SVG 主题光环、呼吸浮动及 `idle / happy / thinking / speaking / alert` 情绪徽章，并在减少动态效果或后台时自动静止。

二课推荐/全部活动使用分段切换器与单行横向学时种类筛选，单层卡片消除嵌套边框；选择种类重置分页。我的报名和成绩单入口仍独立，网页按钮位于标题栏右上角。

二课活动、报名记录、最近打开的活动详情、首页二课摘要和「我的」授权状态在页面可见且 App 前台时每 2 分钟复查。校园服务目录、二课筛选选项、二课成绩单和个人资料每 15 分钟复查。当次查询按会话及筛选条件保留在内存中，手动刷新和定时刷新都保留已显示的内容。换号、平台授权变化或服务端拒绝授权时失效，报名或取消请求发出后复查相关二课数据。

列表、详情、聊天入口统一打开 `SecondClassPortal.tsx`；`secondPortal.ts` 使用同源独立路径 `https://win.9xueqi.com/__aust_bootstrap__` 作为 `loadDataWithBaseURL` 基地址（避免 `location.replace('/#/home')` 被 Android WebView 当作页内 hash 跳转导致白屏），仅对主文档 HTTP 4xx/5xx 判定失败，并在顶栏提供系统浏览器打开入口。`api.secondWebSession` 仅在用户点击后请求本人验证的敏感交接数据。关闭时中止请求并通过 `plugins/withAustPortalPrivacy.cjs` 安装的固定 origin 原生模块清理网页存储，进程启动再次清理。WebView 使用无缓存/无表单保存配置，不自动填写或存储学校密码。认证契约见 API_CONTRACTS 对应段。

验收脚本 `tests/android/girl_portal_experience.py` 仅用合成身份和模拟器 HTTP 代理检查原生布局、可点侧收入口、筛选高度及浏览器入口/失败恢复，明确阻断真实官方 HTTPS，不代表真实学校账号免登验收。原生依赖使用 Expo 本机版本表匹配的 react-native-webview 13.16.1；本机构建通过 `artifacts/align-webview.gradle` 为其 buildscript 补充 Maven Central 并对齐已有 React Native 8.12.0 Android 构建插件。

### Beta 18 交互

聊天输入状态归输入组件所有，保留流式接收和取消。课程、活动筛选及请假使用共享 [CalendarField](../../android-app/src/CalendarField.tsx)。请假先核对校方要求和审批人，再明确确认。详细案例见 [Android 体验实战](../ANDROID_UX_CASE_STUDY.md)。
