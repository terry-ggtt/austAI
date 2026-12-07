# AUST AI 校园助手 Agent V2.0

> Current project context: [local rules](AGENTS.md) | [module guide](../docs/modules/AGENT.md) | [current state](../docs/CURRENT_STATE.md). Earlier sections below retain their original version scope.

V2.0 使用 DeepSeek 原生工具调用，覆盖教务、二课、公告和普通聊天。旧公告链继续负责来源覆盖、正文、附件和引用。配置 DeepSeek 后，模型错误会明确返回，不会自动切换到下述旧版演示模式。完整工具、课表权限与验收见 [`V2-CURRENT-DELIVERY.md`](../V2-CURRENT-DELIVERY.md)。

在服务目录复制 `.env.example` 到 `.env`，填写自己的 `DEEPSEEK_API_KEY`（或沿用已部署的 Secret），保留 `AUST_AGENT_LLM_PROVIDER=deepseek`。模型和 API Base URL 可通过 `DEEPSEEK_MODEL`、`DEEPSEEK_BASE_URL` 配置。不要在 Android 或提交中使用这个密钥。以下公告链和 `disabled` 启动示例仅用于离线开发与旧公告回归，不是 V2 生产设置。

## 数据链路

```text
POST /api/v1/agent/chat
  → 解析公告意图、日期和关键词
  → 用 Java 学院目录解析正式名称与简称
  → 先检查来源覆盖，再查询公告
  → 按需读取详情，校验学院、公告 ID、日期和官方来源
  → 模型选择呈现方式，应用用已验证的事实填充答案与引用
  → 返回稳定的 JSON
```

该服务与 Java、爬虫分开部署。Python 启动时复用一个只读的 HTTP 连接池，所有工具访问配置中的 Java 服务及固定相对路由。每个请求最多 12 次逻辑工具调用，一次 GET 默认最多两次尝试。超时、网络故障及明确列出的暂态 HTTP 状态允许重试。常规 4xx 和响应结构错误立即结束相应调用。连通性失败和响应契约错误分别使用 503 和 502，详情 ID 不存在用 404。应用整体默认 20 秒请求时限。

图使用 LangGraph `StateGraph` 和条件边。运行时上下文包含 Java 工具预算、可配置模型和时钟。可选 `session_id` 只作为会话标识返回，每次请求都有独立状态和 `request_id`。未来可在稳定的最终响应之外增加 SSE 事件。参考 [LangGraph Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api) 和 [HTTPX 客户端](https://www.python-httpx.org/advanced/clients/)。

## 已验证的 Java 契约

| Java 读取接口 | 工具与约束 |
| --- | --- |
| `GET /api/v1/colleges` | 使用实际目录解析全称、`shortName`、`aliases`，再补充少量院名对照表 |
| `GET /api/v1/colleges/{id}` | 用校验后的正整数 ID 读取学院详情 |
| `GET /api/v1/notices` | 参数 `collegeId`、`keyword`、`startDate`、`endDate`、`page`、`size` |
| `GET /api/v1/notices/{id}` | 实际返回正文、附件及官方 `sourceUrl` |
| `GET /api/v1/notices/coverage` | `collegeId` 可空，返回 `configurationStatus`、各来源近期和完整扫描状态 |

Java 的关键词在标题中按字面匹配。Agent 对竞赛等少数主题做有限同义扩展，查询每个词至多读两页，每页五条，合并去重后最多返回五条；详情最多读三条。答案展示范围受限时，响应会标记 `results_truncated`。公告事实、结构化附件和引用来自 Java DTO，引用链接校验为学校官方域名。用户输入中出现的 URL 不进入 HTTP 调用。

默认时区 `Asia/Shanghai`。不带日期的“最近”按含今天的最近 30 天处理。“最近两周”含首尾共 14 天。“这周”从本周一到今天。“最近一个月”回到上月对应日期。支持明确日期范围和 `公告 ID 123`。查询注明已识别的范围。多学院歧义时请求明确范围。

## HTTP 响应

`POST /api/v1/agent/chat` 接受 `question` 和可选的 `session_id`。稳定响应包括 `answer`、`notices`、`citations`、`coverage`、`warnings`、`request_id`，以及 `outcome`、日期范围、检索词、`composition` 和安全错误码。

- `NO_SOURCE` 表示学院尚未配置启用来源。没有来源时跳过公告列表，材料学院是实际例子。
- `NO_MATCH` 表示在所查日期和已接入栏目中没有匹配记录。覆盖不足或结果受限时为 `LIMITED_NO_MATCH`。
- 短期范围按近期状态评估，超出最近 14 天或历史查询看完整扫描状态。仅近期数据新鲜时，标注无法确认回扫页包含整个日期范围。完整扫描表示接入栏目的可访问归档。
- 全校查询范围仍为已接入栏目，响应包含尚未接入的学院数量。最近同步失败、过期和未完成分别返回状态及成功扫描时间，已有公告可继续返回。
- 公告正文及附件属于不可信网页内容。请求、标题、正文和链接都不交给模型。模型只接收公告数字 ID、日期及证据计数，返回版式与有效 ID 排序。非法 ID、额外事实字段或不满足约束的排序会触发模板。对返回的正文，客户端应使用纯文本渲染。

## PowerShell 启动

Java 服务应已启动。AI 服务使用独立虚拟环境。

```powershell
Set-Location D:\AustAI\ai-service
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e '.[test]'

$env:AUST_AGENT_JAVA_BASE_URL = 'http://127.0.0.1:8081'
$env:AUST_AGENT_LLM_PROVIDER = 'disabled'
.\.venv\Scripts\python.exe -m uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8001
```

另一窗口发送请求：

```powershell
$uri = 'http://127.0.0.1:8001/api/v1/agent/chat'
$body = @{ question = '计算机学院最近有什么通知？'; session_id = 'local-demo' } |
    ConvertTo-Json -Compress
Invoke-RestMethod -Uri $uri -Method Post -ContentType 'application/json; charset=utf-8' -Body $body
```

启用 DashScope 时设置 `AUST_AGENT_LLM_PROVIDER=dashscope` 和 `AUST_AGENT_LLM_MODEL=qwen-plus`，在服务端环境预先注入有效的 `DASHSCOPE_API_KEY`。`AUST_AGENT_LLM_BASE_URL` 可配置密钥所属地域及工作空间的兼容 Base URL，省略 `/chat/completions`。OpenAI 使用 `AUST_AGENT_LLM_PROVIDER=openai`、显式模型名和 `OPENAI_API_KEY`。两者也支持 `AUST_AGENT_LLM_API_KEY` 环境变量，或 Compose 挂载的同名密钥文件。参考 [DashScope 兼容接口](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope) 和 [OpenAI API 错误码](https://developers.openai.com/api/docs/guides/error-codes)。

`AUST_AGENT_ENVIRONMENT=development` 下可以显式选择 `disabled` 启用模板调试。`production` 启动时需要已启用的供应商、模型名和密钥配置。供应商凭据有效性由真实 API 验收确认。生产回答的 `composition` 为 `MODEL` 时通过了模型编排和引用校验。模型异常时使用 `DATA_ONLY`，保留权威公告和引用，在正文与 `warnings` 中提示原因。未接入、无匹配、Java 故障等无需模型的结果使用 `NOT_REQUIRED`。模型仅接收至多 5 条公告的 ID、日期及计数。解析、工具选择、事实填充、优先级和引用由程序决定。

文本模型默认每次超时 6 秒，输出最多 1024 Token，单 worker 并发最多两次，每 UTC 日最多 200 次实际尝试。单轮预算默认 8 次，包含文本、图片和已发出的重试。超限返回 `MODEL_BUDGET_EXHAUSTED`，已有工具证据时可继续返回。运行事件按响应的请求 ID 关联，文本供应商的 Token 用量仍记录在 `llm_usage`。环境样例列出各项配置，Compose 可覆盖服务默认值。日计数按进程保留，可与供应商账户额度同时使用。详见 [Agent 运行与排障](../docs/modules/AGENT.md#测试与配置定位)。

## 测试与验收

```powershell
Set-Location D:\AustAI\ai-service
.\.venv\Scripts\python.exe -m pytest -q -m 'not live_java and not live_llm'

$env:AUST_LIVE_JAVA_URL = 'http://127.0.0.1:8081'
.\.venv\Scripts\python.exe -m pytest -q -m live_java

# 在环境已注入可用的真实模型凭据后运行。
$env:AUST_LIVE_MODEL_PROVIDER = 'dashscope'
$env:AUST_LIVE_MODEL_NAME = 'qwen-plus'
.\.venv\Scripts\python.exe -m pytest -q -m live_llm
```

真实 Java 集成固定为 2026-11-20 的本地时钟，便于从已知日期的公告重复验收。部署进程使用系统当前时间。本机 8001 的手动请求另外验证了三个学院、材料学院、全校范围、竞赛关键词和显式公告详情。未修改 Java 源码、数据库模型、原爬虫或定时任务。

V1.3 的真实模型标记要求两个用例都返回 `MODEL` 并逐条对照真实 Java。2026-11-20 对 DashScope 北京通用端点和 OpenAI 官方端点各跑了两例，两边均收到 401 `invalid_api_key`，模型验收仍需有效密钥。真实 Java 数据和引用校验通过，生产响应准确标记为 `DATA_ONLY` 及 `MODEL_AUTHENTICATION`。模板及 Mock 用例分别验证了无来源、网络故障、预算和注入防护。部署流程见 [`deployment/README.md`](../deployment/README.md)。

## 文件

| 路径 | 作用 |
| --- | --- |
| `app/main.py`、`app/config.py` | FastAPI 路由、连接生命周期及环境配置 |
| `app/schemas.py` | Java DTO、工具输入及稳定响应定义 |
| `app/clients/java.py`、`app/tools/campus.py` | 固定路由、校验、重试和请求预算 |
| `app/clients/model.py` | 受约束的模型请求与输出契约 |
| `app/agent/query.py`、`state.py`、`graph.py`、`answer.py` | 时间和学院解析、条件流转、结果校验与渲染 |
| `tests/conftest.py`、`tests/test_agent.py`、`tests/test_live.py` | 替身测试与可选真实联调 |
| `pyproject.toml`、`.env.example`、`.gitignore` | 安装、配置示例和本机文件隔离 |

## 2026-11-26 校园 Agent 升级

当前编排加入独立意图识别、本人长期偏好和可选 Redis 短期历史/检查点。报名仅引导到 Android 详情，由用户明确确认后通过 Java 提交。部署配置、接口契约、自动化证据与已知边界以[本轮交付文档](../AGENT-UPGRADE-DELIVERY.md)为准；上文为历史版本记录。本轮未部署到原环境或操作真实学生报名。
