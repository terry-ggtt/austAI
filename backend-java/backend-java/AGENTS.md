# Java 局部规则

全局规则见 [根AGENTS](../../AGENTS.md)，模块说明见 [Java](../../docs/modules/JAVA.md)。只在本目录运行Maven；外层pom不是项目入口。

- 包根 `src/main/java/dev/austai/backend`。Controller接收/认证，Service执行业务，Repository/Client负责存储/上游；Adapter只做学校响应校验转换。既有部分模块直接用JdbcTemplate，不为统一命名重构。
- 应用会话、教务授权、二课授权是不同状态；当前用户由认证上下文确定。新增路由同时核对SecurityConfiguration、NoticeSecurity与网关允许列表。
- 已发布迁移不可修改；源码目前到V22，运行库版本以实际 Flyway 记录为准。
- 普通测试在surefire、`*IT`在failsafe；完整 `.\mvnw.cmd verify` 需要可用Docker/PostgreSQL测试环境。先跑相关测试，不能仅凭compile判定集成成功。
- 学校字段/枚举缺证据时保留未知。报名受理及UNKNOWN保持防重；取消接口虽有Controller仍被安全配置禁止。

