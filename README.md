# 青途 · AUST AI

青途是为安徽理工大学学生开发的 Android 校园助手。打开首页看今天的课和近期考试，也可以把实验课安排截图发给 AI 学伴，核对时间和教室后再加进课表。

[青途下载页 · austai.top](https://austai.top/) · [直接下载 Android 安装包](https://www.austai.top/download)

<p align="center">
  <a href="https://terry-ggtt.github.io/austAI/?v=4">
    <img src="docs/media/qingtu-cover-portrait-v4.png" width="234" alt="点击播放青途第四版宣传片">
  </a>
  <br>
  <a href="https://terry-ggtt.github.io/austAI/?v=4"><strong>▶ 用一分钟认识青途</strong></a>
  <br>
  <sub>第四版 · 60 秒 · 点击封面在线播放</sub>
</p>

## 从一张实验课截图开始

班群里临时发了两门实验课的安排。把截图交给 AI 学伴星奈，它会整理出课程、周次、节次和地点，等你核对后再加入课表。视频里还演示了如何找空教室、看绩点变化、报名二课活动和填写请假草稿。

## 在校园里用青途

| 想做的事 | 在青途里怎么做 |
| --- | --- |
| 安排今天的学习 | 从首页查看课程和近期考试，打开周课表核对上课时间、教室和教师。 |
| 找一间自习室 | 选择日期、校区和楼栋，按 1–2、3–4 等节次查看空教室。 |
| 查成绩 | 在成绩中心查看课程成绩和学年绩点。弱网时可先查看此前成功加载并缓存的数据。 |
| 找二课活动 | 按兴趣查找活动，查看报名资格、活动时间和学时，再决定是否报名。 |
| 请假 | 告诉学伴要请哪节课，核对请假时间、理由和审批人，按学校要求补充定位或附件。 |
| 看校园动态 | 浏览校园公告，查看通知详情。 |

教务、第二课堂和今日校园分别授权。断网后重新打开青途，联网时会自动核验已有登录状态。学校会话失效且无法恢复时，需要重新授权。添加课程、报名和提交请假申请前都需要本人确认。请假提交后，可在请假记录里查看审批进度。

在「我的」中检查更新。下载开始后可以切换到其他应用，完成后回到青途确认安装。

## 开发与运行

Android 负责界面和交互，Python Agent 理解问题并安排工具调用，Java 负责身份认证、校园接口、业务校验和数据存储。

| 目录 | 主要内容 |
| --- | --- |
| [android-app](android-app) | Expo / React Native 客户端 |
| [ai-service](ai-service) | FastAPI / LangGraph 对话与工具编排 |
| [backend-java/backend-java](backend-java/backend-java) | Spring Boot 后端，Java 构建入口 |
| [notice_crawler](notice_crawler) | 独立运行的校园公告采集任务 |
| [deployment](deployment) | 服务编排、网关和部署脚本 |

在 Windows 上，可从仓库根目录运行 [Start-AustAI.cmd](Start-AustAI.cmd) 启动本地 Java 服务。需要离线检查 Java 和 Agent 时，运行 `Start-Phone-Test.cmd --services-only --offline`。环境准备、USB 连接和热点调试见[启动与真机测试](AUST-AI-启动与真机测试.md)。

<details>
<summary>各模块的测试命令</summary>

在对应目录中执行下列命令。

| 目录 | 命令 |
| --- | --- |
| `android-app` | `npm run typecheck` 和 `npm test` |
| `ai-service` | `python -m pytest -m "not live_java and not live_llm"` |
| `backend-java/backend-java` | `mvn test`，使用隔离的 PostgreSQL 做集成验证时运行 `mvn verify` |
| 仓库根目录 | `python -m pytest notice_crawler/tests` |

</details>

[协作指南](AGENTS.md) · [项目索引](docs/PROJECT_MAP.md) · [系统架构](docs/ARCHITECTURE.md) · [当前状态](docs/CURRENT_STATE.md) · [部署手册](docs/DEPLOYMENT_RUNBOOK.md)
