# AUST AI（青途）

青途是面向安徽理工大学的校园助手。Android 提供课表、学业、空教室、二课、公告和 AI 对话；Python Agent 编排查询；Java 管理校园认证、业务规则和个人数据。

<p align="center">
  <a href="https://raw.githubusercontent.com/terry-ggtt/austAI/main/docs/media/qingtu-promo-portrait-v3.mp4">
    <img src="docs/media/qingtu-cover-portrait-v3.png" width="240" alt="青途第三版宣传片封面，点击观看完整视频">
  </a>
  <br>
  <a href="https://raw.githubusercontent.com/terry-ggtt/austAI/main/docs/media/qingtu-promo-portrait-v3.mp4"><strong>▶ 观看青途宣传片 · 第三版</strong></a>
  <br>
  <sub>1 分 20 秒 · 1080 × 1920 · 60 帧/秒 · MP4 约 38 MB</sub>
</p>

| 模块 | 入口 |
| --- | --- |
| Android | [android-app](android-app)，Expo / React Native |
| Agent | [ai-service](ai-service)，FastAPI / LangGraph |
| Java | [backend-java/backend-java](backend-java/backend-java)，Spring Boot / PostgreSQL |
| 公告采集 | [notice_crawler](notice_crawler)，独立任务 |
| 本地与生产运行 | [deployment](deployment)，网关与部署配置 |

Windows 本地 Java 使用 [Start-AustAI.cmd](Start-AustAI.cmd)。双后端离线烟测可用 `Start-Phone-Test.cmd --services-only --offline`。USB 和热点测试见 [启动与真机测试](AUST-AI-启动与真机测试.md)，生产运行见 [部署手册](docs/DEPLOYMENT_RUNBOOK.md)。

开发前读 [AGENTS.md](AGENTS.md)，按功能查 [项目索引](docs/PROJECT_MAP.md) 和 [当前状态](docs/CURRENT_STATE.md)。常规验证如下。

- Agent 在 `ai-service` 运行 `python -m pytest -m "not live_java and not live_llm"`。
- Android 在 `android-app` 运行 `npm run typecheck` 和 `npm test`。
- Java 在 Maven 工程目录运行 `mvn test`。需要隔离 PostgreSQL 的完整测试使用 `mvn verify`。
- 公告采集从根目录运行 `python -m pytest notice_crawler/tests`。
