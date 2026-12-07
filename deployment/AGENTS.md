# 部署局部规则

遵循 [根AGENTS](../AGENTS.md)，按需读 [运行说明](../docs/modules/OPERATIONS.md)。

- compose.yaml是部署定义，不证明服务已上线；校园集成另有campus-integrations.yaml。先读目标配置再改，不默认启动整套服务。
- 腾讯云生产使用 `compose.production.yaml` 叠加基础 Compose。主机准备和预检查入口在 `scripts/`，以 [部署状态](../docs/DEPLOYMENT_STATUS.md) 区分已运行和待验收。
- Nginx允许列表、HTTP方法和认证头必须与Java/Agent及移动端一致；内部公告导入不可公开。
- secrets/tls仅通过既有秘密注入机制使用；不得把内容复制进文档或日志。
- verify_agent_upgrade.py会启动隔离服务/数据库并导入公开样本，不是纯静态检查；按需使用，清理只限本轮拥有的资源。
- 不操作用户其他Redis/数据库，不为验证文档启动Docker或部署。

