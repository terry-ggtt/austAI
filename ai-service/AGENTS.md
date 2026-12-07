# Agent 局部规则

先遵循 [根AGENTS](../AGENTS.md)，按需读 [Agent说明](../docs/modules/AGENT.md)。

- 入口 `app/main.py:create_app` 装配 `app/agent/runtime.py:AgentRuntime`。对话图、公告图及规则图按请求分派。
- 校园业务工具注册在 `app/agent/tool_registry.py:REGISTRY`。意图白名单在 intent，工具别名在注册表归一，整批参数在调用前校验，写工具独立执行。校园业务请求经固定 Java 路径。公开检索见 `app/tools/public_info.py`。
- 长期记忆写入需明确原话授权；短期上下文按应用会话摘要隔离；Checkpoint不可序列化Runtime、HTTP客户端或凭据。
- 模型调用受时限、并发、单轮与日预算约束；配置 Redis 时由各 Worker 共享日预算。新增工具验证部分失败、拒绝访问和空结果。观测事件记录请求 ID、阶段、结果码和用量等固定字段。
- 本目录 `.venv/Scripts/python.exe -m pytest -m "not live_java and not live_llm"` 为离线选择；标记live的测试须指定环境，不能默认为安全离线。
- 配置定义在config.py；不读取/输出.env内容，不用真实校园私有数据做模型测试。

