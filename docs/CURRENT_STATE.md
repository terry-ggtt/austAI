# 当前状态与恢复点

最后核验日期为 2026-12-23。生产发布记录维护在 [BETA_RELEASE](BETA_RELEASE.md)，前序本地记录可在审计基准的同名文件查询。

## 当前实现

- 2026-12-27: Agent-only integration based on GitHub Beta 26 (b872d11): bounded session hints, phrase recall and verified timetable availability routing. The earlier local paired measurements and sanitized usage data are linked from docs/modules/AGENT.md; they are not measurements of a deployed Beta 26 build. No Android version bump, Java change or deployment.

- 2026-12-23 在 Beta 25 基线上完成本地修改，尚未发布。教务支持独立会话核验和本机密码重连，查寝补充围栏外原因并回查任务状态。上线需同步 Java、网关和含原生跳转插件的 Android 包。Java 定向测试共 83 项通过，Android 类型检查通过，124 项测试通过、1 项实时服务测试跳过。两套网关已做隔离检查。未使用真实学生账号或手机，校方是否接受青途直接签到、官方 App 是否支持分通道跳转仍待验证。

- 2026-12-17 本地待发布。线上清单与 GitHub main 的基线为 Beta 24（`60524e3`）。本次在发布仓库增加教务和今日校园本机自动登录、修正逾期假条与销假权限、增加 AI 请假定位提醒。Java 38 项专项和 14 项隔离 PostgreSQL 认证集成测试、Agent 请假 18 项、Android 类型检查和 119 项离线测试通过。Android 实时服务测试跳过。未验证真实校园账号、真实假条和实体设备。上线涉及 Java、Agent 及包含原生定位插件的新版 Android 包。

- 已发布 Beta 23（版本码 26），Java 对应 `eda35b4`，Agent 和 Android 对应 `e9a32ec`。Java 已应用 V24 并沿用原加密密钥。三平台支持断网后恢复授权状态，历史进程中未落盘的教务会话首次切换后可能需要重新连接一次。后台下载从安装含新更新器的客户端后生效。
- [青途下载页](https://www.austai.top/) 提供第四版宣传片、手机扫码和 [Android 直接下载](https://www.austai.top/download)。发布、校验和回滚见 [常规发布说明](RELEASE_WORKFLOW.md) 和 [Beta 23 记录](BETA_RELEASE.md#2026-12-15-青途-beta-23)。

- 教务登录与个人会话通过 Java 验证。课表、成绩、绩点、考试和空教室继续使用本人授权及教务目录。`backend-java/backend-java` 仍是 Maven 工程。
- Agent 对明确的今日、明日和整周课表直接调用 Java。其他请求支持结构化规划及有界回退，文本与图片在配置 Redis 时共享模型日配额。
- Android 文字聊天使用协商 SSE 显示执行阶段和答复，图片问答显示实际上传进度并读取完整 JSON。断线时不会自动补发校园操作。
- Android 批量加课卡发送 Java 草稿 ID、会话草稿修订号及动作。Agent 回读 Java 的持久记录再报告确认。原 Java 接口仍服务旧客户端。
- 首页与活动广场共用本人可报名活动第一页和前台缓存。学伴使用原生立绘，保留六款选择及原有保存键。二课官方门户沿用专用 WebView。
- 课表按当前账号加密保存最近四个已核验周，退出时清除。网络不可用且设备上的本人会话在 24 小时内通过验证时，可以只读查看离线课表。
- 今日校园的请假、撤回、销假、查寝共用保留未知结果的写入防重流程，继续独立授权和确认。真实校园操作及实体设备仍待验证。
- 公告继续独立采集和入库。离线回归自带合成样本。原始公开页面核验使用独立证据。
- 2026-12-08 今日校园与 AI 表单改动处于本地验证。请假从 AI 草稿进入正式表单，Java 核验学校回执和本人详情。两种历史真实配置样本均为附件可选、关闭考勤和自定义题、开启免责声明。Java 请假专项、Android 契约、隔离 Nginx 转发以及合成图片的真实 DeepSeek 请求已通过。当前真实提交、OBS、核验二维码和真机交互待验收。Beta 12 的 Java、Agent 与网关已部署。当时 App 更新清单为 Beta 12（versionCode 15）。见 [接口契约](API_CONTRACTS.md#今日校园请假与查寝)。
- 2026-12-08 Agent `ac5190c` 已部署，新增请假草稿独立保留和加课草稿按组改名。JSON 与 SSE 烟测和公网鉴权探测通过。Android Beta 13（versionCode 16）已发布，公开下载校验通过，Beta 12 可发现更新。应用发布与回滚证据见 [Beta 发布记录](BETA_RELEASE.md#2026-12-08-beta-13-草稿与二课扫码)。
- 2026-12-09 Android Beta 14（versionCode 17）已发布。Java 和 Agent 已部署，图片问答完整 JSON、加课选填项和请假审批人及定位链路已更新。线上健康和下载校验通过，真机和真实校园提交待验收。见 [发布记录](BETA_RELEASE.md#2026-12-09-beta-14-图片问答加课和请假表单)。

- 2026-12-09 Android Beta 17（versionCode 20）已发布。考试聊天返回教务结果卡，短请假理由在草稿中自动补全，表单支持同类随机措辞。真实账号和真机安装待验收。见 [发布记录](BETA_RELEASE.md#2026-12-09-聊天考试与请假理由-agent-热修复)。

## 恢复与验收

- 重构基准为 `e450f743536152b09a76f1a7405b2081d03ceaf1`。分支 `codex/austai-core-simplification` 位于独立 worktree，原工作区及嵌套 Java Git 工作区可继续使用。
- 结构化课程卡涉及 Android 与 Agent 同步更新，Java 数据结构无迁移。回退时一起恢复这两端的课程卡和请求处理，其余模块按路径回退。需要保持正在进行的改动时，可重新从基准建立干净 worktree。
- 未验收实体设备、真实学号授权、真实校园数据及写入。流式上屏按已核验答复段落交付。运行与测试入口见 [README](../README.md) 和 [体验回归](EXPERIENCE_REGRESSION.md)。
- 基准、实际差异、风险及测量范围见 [本轮审计记录](CONTEXT_VALIDATION.md#aust-ai-全仓审计与重构)。
