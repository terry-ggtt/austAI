# 当前状态与恢复点

最后核验：2026-12-06。本地 Agent 已拆分运行时、工具契约和观测模块，完成预算、写入回执及 Redis 故障回归。共享工作树有历史未提交文件，Git 历史仅覆盖部分当前功能。

## 恢复区（只保留最新可行动信息）

- 2026-12-07 今日校园销假中心、假条详情、AI 销假卡和查寝提交已在本地改用确认后的 Android 前台实时定位。Java 校验定位时间和精度并把 WGS84 转为 BD-09，读取的校方围栏只用于校验和标注位置。真实手机定位与校园写入待验收。这次改动尚未上线，公网更新清单仍为 Beta 10。

- 2026-12-07 二课活动及详情、首页二课摘要、「我的」授权和校园服务目录已在本地接入保留内容的定时刷新及手动刷新。二课列表与授权每 2 分钟复查，目录、筛选选项、成绩单和个人资料每 15 分钟复查，定时请求仅在前台可见时运行。Android 类型检查、65 项测试和 bundle 导出通过，1 项联网契约跳过。当前为本地源码，真机待验收。见 [Android 页面与调用链](modules/ANDROID.md#页面与调用链)。

- 2026-12-07 Beta 10 后端（Java `sha256:109ad030...`、Agent `sha256:28f55144...`、Nginx 公私网路由）已部署至上海轻量服务器 `43.143.94.32` 并通过外网 HTTPS 与内部烟测；数据库逻辑备份 `/opt/aust-ai/backups/aust-ai-20261207T130550Z-HDeiNaZ7` 与切换快照 `/opt/aust-ai/backups/cutover-beta10-YpZHEWe6` 已留存，原 PostgreSQL/Redis 实例与 V22 数据无损保留。涵盖：1）登录与「我的」授权：`GET /api/v1/integrations/status` 新增 `cpdaily` 状态，[PlatformLogin.tsx](../android-app/src/PlatformLogin.tsx) 与 [AccountScreen.tsx](../android-app/src/AccountScreen.tsx) 新增今日校园授权卡片（密码 + 官方 App 扫码免密双通道）；2）App 请假/销假/查寝（[CpdailyScreen.tsx](../android-app/src/CpdailyScreen.tsx)、[CpdailyWidgets.tsx](../android-app/src/CpdailyWidgets.tsx)）：完整对齐今日校园表单，含今日校园日期时分滚轮与节次快捷选时、快捷原因与不足 10 字规范补全、动态导员审批流、师生抄录人检索、OBS 附件上传、待审假条撤回、自动匹配校内 BD-09 围栏与 IP 提示的销假中心及月度查寝统计；3）AI 智能请假与一键销假（[leave.py](../ai-service/app/agent/leave.py)、[LeaveChatCards.tsx](../android-app/src/LeaveChatCards.tsx)）：支持快捷原因与自定义输入、不足 10 字自动补全、按课表提取请假时段与导员选项、卡片一键确认提交请假与自动定位确认销假（网关要求官方客户端原生加密签名时返回 `CPDAILY_NATIVE_SIGN_REQUIRED` 并一键唤起官方 App）。Android Beta 10（`2.1.0-beta.10`，`versionCode 13`）未签名 Release 包 `QingTu-v2.1.0-beta.10-unsigned.apk`（SHA-256 `a749b5afdb40a764646c3642eed5090dca63b1c5783b58dbd2503913b7193577`）已编译核验就绪，运行 [Publish-Beta10.ps1](../android-app/Publish-Beta10.ps1) 输入本地备案证书口令即可一键签名并推送公网 OTA 更新。见 [发布记录](BETA_RELEASE.md#2026-12-07-beta-10-今日校园完整表单与-ai-智能请假销假上线)。

- 2026-12-07 Beta 9（versionCode 12）已签名发布。AI 请假表单、本人的销假办理列表及今日校园 App 唤起已上线。Agent 离线 318 项通过、4 项跳过，Android 61 项通过、1 项联网契约跳过。公共更新端点已验证 Beta 8 发现 Beta 9，Beta 9 不重复提示，旧包仍可下载。真实校园写入和真机安装待验收。见 [发布记录](BETA_RELEASE.md#2026-12-07-beta-9-ai-请假表单与销假协助)。

- 2026-12-07 今日校园请假和查寝随青途 Beta 8（versionCode 11）上线。首页支持本人授权、请假列表和审批详情、申请预览及确认、三通道查寝与月度历史。不离校假条按学校配置提示自动销假，手动定位销假或签到在今日校园 App 办理。Java、Nginx 和公网更新清单已切换，Beta 7 能发现更新。真实学校授权、真实写入和真机均待验收。见 [发布记录](BETA_RELEASE.md#2026-12-07-beta-8-今日校园请假与查寝)及[接口契约](API_CONTRACTS.md#今日校园请假与查寝)。

- 2026-12-07 二课状态与查询升级已部署 Java 和 Agent。青途 Beta 7（versionCode 10）已签名并发布，包含网页并行初始化、活动状态、补充详情和更新下载进度。公网下载和 Beta 6 更新发现已核验。原生签到、材料提交及真实学校账号验收仍依赖协议样本和合法测试活动。协议证据与验收见 [二课升级记录](SECOND_CLASSROOM_UPGRADE.md)。
- 2026-12-06 青途 Beta 6（versionCode 9）已部署并发布。学年学分加权绩点已部署到上海轻量服务器，二课参与状态、报名按钮、活动时间和我的报名布局已更新。已核验原备案签名、公网下载摘要以及 Beta 5 的更新发现。真实学校账号和实体手机待验收。见 [发布记录](BETA_RELEASE.md#2026-12-06-beta-6-二课体验与学年绩点)。
- 2026-12-06 青途 Beta 5（versionCode 8）已部署并发布。Flyway V22、长期应用会话、紧凑考试卡片与倒计时、成绩学期格式和精简后的星奈快捷消息均已上线。公网更新清单使 Beta 4 可发现新版，Beta 4 签名包仍可下载。真机覆盖安装和真实学校账号待验收。见 [发布记录](BETA_RELEASE.md#2026-12-06-beta-5-长期登录和应用内更新)。

- 2026-12-06 教务考试 Java 读取、Android 页面及 Agent 询问已通过合成数据验证。使用教务学期目录、独立 ExamTask DTO 和按本人授权隔离的短时缓存。最新工作树尚未在学校账号或真机上联调。学期目录缺完整开学日期时，学期课程可按学期编号查询。已按公开前端确认项目目录、学期标签及 Token 检查；独立动态密钥续期仍待调用和响应证据。见 [教务接口契约](API_CONTRACTS.md)。

- 2026-12-06 青途 V2 Android 改造完成本地构建及模拟器夹具验证。[本地 APK](../android-app/artifacts/Qingtu-V2-Local.apk) 与[改动、选型和待接入契约](ANDROID_V2.md)。后续接入需二课五类平台映射及学校认可赛事名单，逐栋实时复核需正式只读会话。

- 2026-12-05 上海轻量机 Beta 镜像健康，Flyway V21，主机 10.0.0.15:443 已绑定，公网 IP 证书已签发。服务器端内测账号 200、未授权账号 401；工作站公网 443 超时，手机端放行验收待完成。见 [发布记录](BETA_RELEASE.md)。

- 2026-12-05 独立 Beta 的签名 APK、三镜像归档、云端 V19 备份、隔离 V21 迁移、双账号和公网切换准备见 [内测发布记录](BETA_RELEASE.md)。

- 2026-12-04 已更新课程操作、教室/二课约束、竞赛来源与热点移动端。最新构建、验证实数和未验证项见[体验回归](EXPERIENCE_REGRESSION.md)。本轮按要求交付热点 APK；学校实时目录和活动复核需要正式的只读认证链路。

- 2026-12-03 [学伴热点测试包](../android-app/artifacts/AUST-AI-Companions-Hotspot.apk) 已包含六位学伴的专属 2.5D 动作和新版芝士柴。已从 APK 核对六张纹理、动画脚本、热点地址 `192.168.43.130:8787` 与原生网络策略，v2 签名与旧热点包一致。SHA-256 为 `560d120776f10dd57fafc6b3b3ca46225edb111310ca05e59ea4fac51889276f`。热点网关健康检查通过，已从 http://192.168.43.130:8787/download.apk 实际下载并核对 SHA-256 与新版一致。真机安装与交互待验证。

- 2026-12-02 指定课程恢复专项已完成源码和隔离联调。Java V21 按目标 ID、软删除状态与删除修订号恢复；文本和卡片按预览 ID 确认或取消。此版本尚未部署或打包。真实模型合成正例 118/138，跨模块 Python 静态检查仍有诊断，真机未验收。交付清单、接口与结果见 [专项报告](INTENT_EXECUTION.md#2026-12-02-指定课程恢复与会话打断专项)。

- 2026-12-02 已发布新版同热点测试包 [AUST-AI-Intent-Hotspot.apk](../android-app/artifacts/AUST-AI-Intent-Hotspot.apk)，下载地址为 http://192.168.43.130:8787/download.apk。APK v2 签名与旧热点包一致，内置同热点网关，线上下载哈希与本地包一致。电脑热点服务已切换至新 Agent 与 Java，隔离联调库已应用 V21。已验证模拟器安装启动和热点连通，并使用未认证请求验证课程操作路由。实体手机尚未验收。

- 2026-12-02 全局意图与执行重构在源码及隔离环境完成。课程创建/编辑/草稿取消与已保存 AI 课删除、撤销和调整分流。删除、恢复和调整由 Java V21 保存预览，Android 根据回执刷新课表。空教室用教务目录解析楼栋 ID。Python 离线 248 通过，隔离 Redis 另 3 通过。Java 135 单元及 110 PostgreSQL 集成通过，含 FastAPI 桥接。Android 类型、45 项测试和 bundle 导出通过，1 项在线契约按配置跳过。网关 2 项通过。实体手机连接及线上语料评估待完成。入口见 [架构与验证](INTENT_EXECUTION.md)。

- 2026-12-02 已交付新版同热点安装包 [AUST-AI-UI-Motion-Hotspot.apk](../android-app/artifacts/AUST-AI-UI-Motion-Hotspot.apk)（同步更新 [AUST-AI-Schedule-Popup-Hotspot.apk](../android-app/artifacts/AUST-AI-Schedule-Popup-Hotspot.apk)，SHA-256 `47E4B484BD0C954065D4F2DA7AE4B64DEB56611A5BAFCDAD773875B071A20799`，签名证书与原开发包一致可直接覆盖安装）并更新联调缓存 `backend.jar`：1）开放并加固二课取消报名申请接口 `POST /api/v1/second-classroom/activities/{id}/cancel`（校验本人身份、有效参与状态、非空原因与 `CANCEL` 防重锁，同步放行 Nginx 与热点网关，App 详情页支持快捷/手填原因二次确认提交，AI 支持检索本人报名卡片引导取消，严格区分「已受理申请」与「取消审核完成」）；2）修复「撤销所有 AI 加课」及同名多门课程（如两门「计算机网络」）不弹或错弹无关选项的问题；3）重做 [CourseClarifyModal.tsx](../android-app/src/CourseClarifyModal.tsx) 选项卡片（无对勾「选择 ›」胶囊 + 内置手动输入发送框）；4）对齐 Java `SecondClassroomRecommendations.browse` 推荐扫描窗口（`2×40`）消除二课主页与 AI 不一致；5）将 [SecondClassPortal.tsx](../android-app/src/SecondClassPortal.tsx) 基地址改为 `https://win.9xueqi.com/__aust_bootstrap__` 修复官方网页白屏；6）全链路新增淮南校区/合肥校区/线上识别、校区横向筛选及跨校区异地防误报提醒。Python 离线 173 项、Android 类型检查与 44 项测试、热点网关路由核验、Java 打包及 APK v2 验签全部通过。

- 2026-12-01 已完成 AI 自然对话与跳出预设灵活性升级并热重载本地热点 Agent（无需重装 APK，现有手机包即刻生效）：修正独立意图提示使问候寒暄、闲聊倾诉、通用学习/编程/竞赛/校园生活经验与开放追问稳定归入 `general_chat`；移除 `deepseek.py:route` 非 `general_chat` 无工具调用时强制替换为「还没查到结果」模板的拦截，同时保留私有校园事实与未核实写回执守卫；排除概念性绩点咨询误入个人成绩查询；升级 `course_workflow.py` 支持中文数字周次/节次/钟点（如「第一到十二周」「五六节」「晚六点到九点」）、自由语序课名、自然实验室/老师表述、按课程名修改活跃草稿及有界模型结构化兜底提取（禁止猜测未给时间）；解除历史 `max_tokens=320` / `6s` 超时对开放长回答的 `length` 误拒（对话回答保底 1024 tokens、15s 超时）。Agent 离线全套 171 项通过（新增 `tests/test_flexible_conversation.py` 6 项专项），真实 DeepSeek 开放问答与口语加课及本机 `127.0.0.1:39461` 联调 Agent 健康与对话均已核验通过（电脑重连原 `192.168.43.130` 热点即可直接通过 `8787` 网关访问，无需重装 APK）。

- 2026-12-01 已交付新版同热点安装包 [AUST-AI-Schedule-Popup-Hotspot.apk](../android-app/artifacts/AUST-AI-Schedule-Popup-Hotspot.apk)（同步刷新 `AUST-AI-UI-Motion-Hotspot.apk` 下载入口，绑定 `192.168.43.130:8787`）并重载本地热点 Agent：涵盖七日课表跨节次完整覆盖（修复 `18:00–21:00` 及多节次课程仅显示在首个节次格的问题）、仿参考图结构化手动加课页（[ManualCourse.tsx](../android-app/src/ManualCourse.tsx) 与 [coursePresets.ts](../android-app/src/coursePresets.ts) 节次快捷下拉菜单、星期胶囊、周次步进及单双周切换）、以及 AI 聊天可弹出快捷选项与补课面板（[CourseClarifyModal.tsx](../android-app/src/CourseClarifyModal.tsx)，修正 `1–5 点` 区分下午与上午并支持「一上午/一下午/一中午/一晚上/一整天」简称）。APK v2 验签与原开发证书一致，Android 类型检查与 42 项测试、Agent 离线回归 165 项、`192.168.43.130:8787` 健康检查与下载哈希均已核验通过；实体手机覆盖安装验收待进行。

- 2026-12-01 热点 Agent 已更新澄清续写。同一会话可以回复「第一个」「就晚上的」「最后一个」或补充明确钟点，保留上轮目标组。明确选择的口语表达可由模型匹配已有候选。短期选项绑定草稿版本。Agent 离线与隔离 Redis 全套 168 项通过，最终专项和真实模型合成用例通过。热点健康检查通过，当前手机 APK 可直接复用。

- 2026-12-01 热点已更新 [主动澄清 APK](../android-app/artifacts/AUST-AI-Clarification-Hotspot.apk) 和 Agent。「前两组时间都是 6–9 点」保留目标组，返回上午、晚间和自行补充选项；组号歧义、缺字段和低置信度校园查询复用澄清选项。APK v2 验签、热点下载哈希、Agent 离线 164 项、Android 类型检查和 41 项测试通过。模拟器用合成数据验证选项可见、点选发送一次和自填聚焦。网关地址仍为 `192.168.43.130:8787`，沿用现有 Java 和 Redis。实体手机覆盖安装及复验待进行。

- 2026-11-30 热点 Agent 已加载加课续写修复。周次和单双周、日期、星期、节次、时间、地点、教师和课程名共用草稿范围及字段校验。仅识别到起始周或结束周时等待完整周次，恢复旧草稿也会清除标为不确定的候选周。Agent 离线全套 163 项通过，更新后的 HTTP 专项 16 项通过，两张合成图的真实视觉验证通过。热点健康和新路由已核验，沿用当前 APK、Java、Redis 和现有会话数据。实体手机复验待进行。

- 2026-11-30 已交付 [加课与记忆热点 APK](../android-app/artifacts/AUST-AI-Memory-Hotspot.apk)。当前电脑网关 `192.168.43.130:8787` 已运行并提供新版下载，本机通过此网络地址核验下载哈希、公开接口和真实模型聊天。新包支持 ARM64/x86_64，v2 签名与上一版本地包一致。已修正 Java 拒绝长期备注键的问题，隔离 Agent、Java、PostgreSQL 验证了去重、跨会话读取、用户隔离和删除。实体手机安装和真实账号流程待验收。

- 2026-11-30 已修复图片加课的跨轮课程名补全，并将 Android 草稿改为按组、按字段展示。短期对话有界摘录，未完成加课任务用独立 Redis 键，默认保留 24 小时，App 可在同一有效应用会话恢复聊天 ID。该增量的 Agent 离线与隔离 Redis 完整运行 163 项通过，最终专项 23 项通过。Android 类型检查、40 项测试和 Expo Android bundle 导出通过，1 项在线契约跳过。入口见 [Agent 记忆与上下文](modules/AGENT.md#上下文与记忆)。

- 2026-11-30 新增 6 款高精度透明 AI 学伴展厅与一键换装（星奈·萌系、芝士柴·卡通、AURA·高级极光、陆星河·女性向学长、林知夏·男性向学姐、NOVA·科技潮玩），已同时交付 [热点专用安装包](../android-app/artifacts/AUST-AI-Editorial-Hotspot.apk)（已同步至 `AUST-AI-UI-Motion-Hotspot.apk` 下载入口，绑定 `192.168.43.130:8787`）与 [USB 本地包](../android-app/artifacts/AUST-AI-Editorial-local.apk)。支持聊天顶栏、首页浮窗长按与个人工作台三处入口切换并经 `SecureStore` 持久保存；TypeScript 类型检查与 40 项测试通过（1 项可选跳过），本机 `192.168.43.130:8787` 热点网关健康检查、接口转发、防火墙放行规则及 APK 下载哈希均已核验通过，模拟器展厅与全风格截图见 `android-app/artifacts/persona-gallery-ui/`。

- 2026-11-30 截图反馈修复已交付：[少女与紧凑二课热点包](../android-app/artifacts/AUST-AI-Girl-Compact-Hotspot.apk)。移除首页助手整条占位，侧收仅 12dp，换透明少女；活动只保留横向学时种类筛选。列表/详情/聊天统一应用内官方网页，新增本人验证的临时会话交接及关闭清理。39 项 Android 测试、62 项相关 Java 单元、40 项二课集成及 2 项网关测试通过；构建/v2 验签、模拟器侧收点击、筛选高度、网页入口与失败恢复通过。热点本机服务及下载别名已更新。真实学校账号免重复登录、实体手机仍待验收；离线模拟器网页测试明确阻断官方 HTTPS，不能视为学校免登成功。证据见 android-app/artifacts/girl-portal-ui/result.json 与 girl-portal-verification.json。

- 2026-11-30 同热点 APK 已构建并通过 v2 验签：[热点安装包](../android-app/artifacts/AUST-AI-UI-Motion-Hotspot.apk)。`Start-Hotspot-Test.cmd` 提供当前 WLAN 地址的 8787 网关与 APK 下载，复用独立联调双后端；模拟器经该地址读取真实公开公告通过。手机端首次访问仍需用户管理员运行 `Enable-Hotspot-Access.cmd`，本进程修改防火墙因权限不足被拒绝。包绑定当前 IP，更换地址须重构建；实体手机同热点验收待做。步骤见 Android README。

- 2026-11-30 Android UI 交互升级完成本地验证：按钮回弹、保留状态的切页动效、分色快捷入口、浮动底栏、助手浮动及聊天聚焦。类型检查、34 项测试通过（1 项可选跳过）；本地 APK 构建及 v2 验签通过，模拟器 1080/880 宽度下导航、草稿保留和减少动态效果检查通过。入口见 [Android 动态交互](modules/ANDROID.md#ui-动态交互)，[测试包](../android-app/artifacts/AUST-AI-UI-Motion-local.apk)；实体手机和真实校园账号体验仍待验收。

- Agent 工程化已完成本地验证。最终离线 156 项通过，独立 Redis 7 的 2 项测试通过，Android 类型检查和 34 项测试通过。生产仍使用已发布版本。定位、预算、事件和故障语义见 [Agent 运行链路](modules/AGENT.md)。

- 上海轻量服务器迁移已完成。新机五服务健康，数据库逐表数据摘要与原 CVM 一致，公告、DeepSeek、SSH HTTPS 转发和备份通过。两台服务器均运行 v1.0-20261127.1，发布入口在新机仅绑定回环。原 CVM 保留，公网切换在 APP 备案通过后处理。见 [新机迁移验收](DEPLOYMENT_STATUS.md#轻量服务器迁移--2026-11-28)。

- 会话联网已完成本地验证。天气和校方公开页面已真实访问，DeepSeek 已用公开搜索结果生成摘要。Android 模拟器已核验来源卡片与原文浏览器交接。全网 Tavily 查询依赖服务端密钥，已用合成响应验证。见 [Agent 会话联网](modules/AGENT.md#会话联网) 和 [本地 APK](../android-app/artifacts/AUST-AI-Campus-Assistant-local.apk)。

- 本地助手已接入五个部门的八个公告栏目。隔离 PostgreSQL 首次导入 16 条官网公告，重复导入全部识别为已有记录。五个部门均已验证聊天查询和同会话首条正文。生产同步仍以目标环境已应用 V20 及采集器的运行记录为准。见 [本地 USB 安装包](../android-app/artifacts/AUST-AI-Phone-Test-local.apk)。

- V1.3 已实施。入口及验证见 [调用链与交付](V13_LIFECYCLE.md)。V19 需在目标环境迁移后使用。真实学校账号和实体 Android 验收条件仍待提供。

- 学业专项改动与测试见 [本次交付](ACADEMIC_SPRINT.md)。主要入口是 Python course_workflow.py 和 vision.py，Java GradeCenter 与 ManualCourseService，Android GradeCenter 和 CourseBatchCard。真机、手写原图及真实教务个人成绩需要对应测试条件。

- Android 首页改版已完成。今日课表和近期活动沿用既有只读接口，悬浮助手复用原聊天导航。已构建本地测试 APK，并在 Android 模拟器核验两种屏宽。二课形式仅在地址提供明确信息时展示。验证记录见 [AI_CHANGELOG](../AI_CHANGELOG.md)。
- 前次增量为活动意图分流、Java 二课资格检查和 Android 学时卡片。已用真实学校二课数据和官方竞赛公告在隔离后端核验，模拟器用明确标注的演示活动验收界面。详细边界与验证见 [AI_CHANGELOG](../AI_CHANGELOG.md)。
- 一键真机联调入口为 [Start-Phone-Test.cmd](../Start-Phone-Test.cmd)，停止入口为 [Stop-Phone-Test.cmd](../Stop-Phone-Test.cmd)。历史启动器验证记录保留在 AI_CHANGELOG。
- 上一开发增量：报名/公告/意图/记忆/Android，详细变更与边界见 [2026-11-26交付](../AGENT-UPGRADE-DELIVERY.md)；非默认必读。
- 下一次收到具体功能任务：搜索 [PROJECT_MAP](PROJECT_MAP.md) 一行 → 对应AGENTS/模块文档 → 源码符号 → 相关测试。当前没有自动授权的业务开发或部署任务。
- 接续中的任务记录格式：目标；已改文件与入口；已验证证据/时间；待做步骤；阻碍及需要的外部条件。完成后移除临时恢复内容，必要历史放AI_CHANGELOG。禁止保存过程流水账或凭据。

## 功能状态（实现不等于验证）

|能力|已实现|测试/验证范围|未验证或边界|
|---|---|---|---|
|认证、教务、课表|应用会话、独立授权、逐周快照、窗口/详情、手动草稿确认|Java集成及Agent/Android已有自动化证据|本次未重新登录学校或检查真实当前学期数据|
|空教室|真实节次/日期/楼层筛选与保守可用性、原生网格|ClassroomTest/DailyClassroomTest及Python专项测试存在；完整Java报告通过|实时学校数据、实际门禁与课间开放不由排课证明|
|二课|活动、参与记录、资格、推荐、学时、报名确认、原网页入口|真实二课只读推荐和预检，现有隔离集成与 Android 契约，核实网页学校列表|签到、补录、取消报名等交接至原平台，真实报名未验证|
|公告|现有学院来源及 V20 的 8 个部门栏目，支持按来源查列表、正文和覆盖|真实列表与详情，16 条隔离导入与重放，五个部门聊天和正文追问|V20 生产迁移和定时同步、全站历史回填待执行|
|Agent|独立意图、工具白名单、官方竞赛与二课分流、结构化活动推荐及部分失败处理|离线回归，真实官方公告库和学校二课接口跨服务验证|默认查询采用有限分页和详情预算，公告依赖已采集的官方来源|
|记忆|短期 8 轮加最多 8 轮摘录、独立加课任务恢复、Java 持久偏好和长期备注|隔离 Redis、HTTP 合成图片与文本追问、长期记忆跨会话和身份隔离|任务恢复覆盖当前会话的加课草稿，其他流程的通用检查点恢复待开发|
|Android|报名确认与记忆管理，既有课表/公告/教室等页面|测试、类型检查、release构建与验签记录|当前测试包开发签名；本轮未做真机验收|

## 证据账本

下面均为上一开发轮次留下的证据；本次复核文件可读与汇总，不能称为本次重新测试。

|项目|记录结果|证据及可信边界|
|---|---|---|
|Java|239通过，0失败/错误/跳过|[surefire](../backend-java/backend-java/target/surefire-reports)、[failsafe](../backend-java/backend-java/target/failsafe-reports)，本次汇总24份TEST XML|
|Python离线/Redis|110通过|[XML](../ai-service/logs/agent-upgrade-offline.xml)；14个在线可选用例未纳入；Redis运行条件来自上轮交付|
|真实模型记忆|3通过|[XML](../ai-service/logs/agent-upgrade-memory-live.xml)，合成数据|
|真实模型基础路由|4通过（上轮记录）|[交付报告](../AGENT-UPGRADE-DELIVERY.md)与[test_real_deepseek_route](../ai-service/tests/test_deepseek.py)；本次未找到单独命名的对应XML，不升级为独立证据已复核|
|采集器|62通过|[XML](../notice_delivery/agent-upgrade/crawler-tests.xml)|
|隔离跨服务|记忆跨会话/用户隔离/精确删除通过；20条导入、20条重放unchanged、23来源、学校写入0|[acceptance.json](../notice_delivery/agent-upgrade/acceptance.json)，模型Mock|
|Android|22通过、1可选跳过；类型检查通过（上轮记录）|[交付报告](../AGENT-UPGRADE-DELIVERY.md)，本次不重复运行；[构建日志](../android-app/artifacts/gradle-agent-upgrade.log)可追溯构建|

## 待开发、已知缺陷与未知

- 待开发：面向用户的检查点恢复入口、取消后重新报名的受控对账流程。不是当前任务承诺。
- 已知限制：不完整参与记录导致报名预检拒绝；不明资格降低推荐覆盖；历史ACKNOWLEDGED持续阻断重报。对应防误操作设计见D03/D08。
- 二课实测列表和详情均返回 `classifyName` 和 `hours`，详情另有 `definedHours`。现有样本未确认学时类别 ID、多类别上游结构或学时发放条件。
- 运行环境未知：当前服务版本、实际库迁移版本/数据量、采集调度存活、当前学期配置、真实模型额度/学校健康状况均未查询。只读文档任务没有理由访问私有数据或探测线上。
- Git：仅发现Java内层仓库，HEAD为a78ebee；大量未提交实现存在。根文档、Agent与Android目前不能假定被该仓库跟踪；本次不初始化仓库或提交。

## 公网复测结果

2026-12-05 公网 443 放行后复测通过。外网 HTTPS 证书校验成功，受邀请求 200。Android 模拟器安装同一签名 Beta APK，无代理和 ADB 反向转发；受邀账号进入教务登录页，未授权账号收到凭据无效提示。临时账号撤销后外网返回 401。可通知受邀学生开始真机内测，独立手机蜂窝网络及真实校园绑定仍待验收。

## 2026-12-05 取消试用账号准入

公网 Beta 网关现允许匿名访问公开入口，个人成绩、记忆、身份接口匿名请求均返回 401。未登记的 Basic 凭据不授予校园身份。公网业务和 AI 限流按来源 IP 与全局容量执行。旧 beta.1 仍显示试用表单，可填写临时占位值；beta.2 源码直接进入校园登录。

公网图片上传修复：Nginx 内部会话校验子请求继承 8 KiB 限制，已有 9 次 413 转 500。子请求上限已与图片入口对齐，重载后 275 KB 未登录请求返回 401。已登录图片识别待端到端验收。
