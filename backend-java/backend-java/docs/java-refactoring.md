# Java 包结构与代码规范化验收

日期：2026-11-16。实际 Maven/Git 根目录：`D:/AustAI/backend-java/backend-java`。

## 目录与类移动

以下均相对 `src/main/java/dev/austai/backend`；所有列出的类型各占一个同名 Java 文件。

```text
dev.austai.backend
├── BackendJavaApplication
├── academic
│   ├── adapter: AcademicScheduleAdapter, ScheduleSourceAdapter
│   ├── client: AcademicAuthClient, AcademicHttpClient, AcademicScheduleClient
│   ├── config: AcademicConfiguration
│   ├── controller: AcademicController, AcademicPageController
│   ├── dto: AcademicLoginRequest, AcademicSyncRequest, AcademicStudent, AcademicSyncResponse
│   ├── exception: AcademicFailure, AcademicImportException
│   ├── model: AcademicSession
│   ├── security: AcademicRequestSigner, AcademicRequestLimitFilter, LocalAcademicGuard
│   └── service: AcademicLoginSyncService, AcademicSessionService
├── schedule
│   ├── controller: AcademicScheduleController, ScheduleController
│   ├── entity: CourseSessionEntity
│   ├── model: CourseSession
│   ├── repository: CourseSessionRepository, ScheduleWriteLock
│   └── service: ScheduleService, ScheduleSyncService
└── common
    ├── controller: HealthController
    └── exception: ApiExceptionHandler
```

| 旧位置 | 新位置 |
| --- | --- |
| academic/AcademicAuthClient.java | academic/client/AcademicAuthClient.java |
| academic/AcademicHttpClient.java | academic/client/AcademicHttpClient.java |
| academic/AcademicScheduleClient.java | academic/client/AcademicScheduleClient.java |
| academic/AcademicConfiguration.java | academic/config/AcademicConfiguration.java |
| academic/AcademicController.java | academic/controller/AcademicController.java |
| academic/AcademicPageController.java | academic/controller/AcademicPageController.java |
| academic/AcademicLoginSyncService.java | academic/service/AcademicLoginSyncService.java |
| academic/AcademicSessionService.java | academic/service/AcademicSessionService.java |
| academic/AcademicSession.java | academic/model/AcademicSession.java |
| academic/AcademicFailure.java | academic/exception/AcademicFailure.java |
| academic/AcademicRequestSigner.java | academic/security/AcademicRequestSigner.java |
| academic/LocalAcademicGuard.java | academic/security/LocalAcademicGuard.java |
| common/AcademicRequestLimitFilter.java | academic/security/AcademicRequestLimitFilter.java |
| common/ApiExceptionHandler.java | common/exception/ApiExceptionHandler.java |
| integration/academic/AcademicScheduleAdapter.java | academic/adapter/AcademicScheduleAdapter.java |
| integration/academic/ScheduleSourceAdapter.java | academic/adapter/ScheduleSourceAdapter.java |
| integration/academic/AcademicImportException.java | academic/exception/AcademicImportException.java |
| HealthController.java | common/controller/HealthController.java |

原嵌套 `AcademicController.LoginRequest/SyncRequest` 分别提取为 `academic/dto/AcademicLoginRequest.java` 和 `AcademicSyncRequest.java`。
原嵌套 `AcademicLoginSyncService.Student/Result` 分别提取为 `academic/dto/AcademicStudent.java` 和 `AcademicSyncResponse.java`。
这些 Java 类型名变化不改变 JSON 属性、约束、字段顺序或脱敏输出；调用方及测试引用已更新。

## 设计与可读性

- 对现有 37 个 Java 文件和提取的 4 个 DTO 共 41 个文件统一格式化，覆盖生产与测试代码。
- 使用 JavaParser 解析语法树后移动声明、更新类型引用、拆开变量声明、补全控制流大括号；使用编译及测试验证，未对整个仓库直接批量替换包名字串。
- 使用显式 import，清除无用 import 与不必要全限定类名；展开压缩语句、长参数和调用链，修复压在一行的 JavaDoc 标签。
- 将课表处理中的业务变量 `c` 改为 `course`；保留有实际意义的事务、凭证和数据解析说明。
- `integration.academic` 只含教务源适配契约、实现及异常，没有其他集成源，迁入 academic 后仍保持“只解析、不访问网络和数据库”的边界。
- 请求大小过滤器只覆盖教务登录与教务 JSON 导入，移到 academic.security；访问规则、顺序和 Profile 不变。
- 保留主启动类的根包与默认 Spring 扫描，不添加 ComponentScan、EntityScan 或 EnableJpaRepositories。
- 会话字段改为私有不可变字段并提供非 JavaBean 风格访问方法；保持脱敏 toString，避免因移动包而公开凭证字段。会话 attribute key 固定为原来的字符串，源码中唯一残留旧全限定类名正是这一兼容性常量。
- `login()` 保留参数检查 → 清理旧会话 → 认证 → 绑定 → 同步的顺序，不做无意义拆分。
- `synchronize()` 提取 `parseCoursesWithinRange()`；阶段赋值、全部 catch 分类、SESSION_REJECTED 清理条件、同步后排序顺序均不改变。
- 移除编排 Service 中从未使用的 ScheduleService 注入；数据库调用仍通过 ScheduleSyncService 原事务代理进入，原事务注解不变。

## 验证

- 重构前保存 src、pom、AI_CHANGELOG 以及 Git 状态的独立临时备份。原有 staged/unstaged/untracked 工作保留，没有 reset、提交或推送。
- 使用本机 OpenJDK 21.0.2，重构前后均在实际 Maven 根执行 `.\mvnw.cmd -B clean verify`，BUILD SUCCESS。
- 前后测试结果一致：29 单元测试 + 26 集成测试 = 55 项；0 failure、0 error、0 skipped。
- Docker 可用，Testcontainers 使用隔离的 PostgreSQL 17 Alpine 容器；未连接实际应用数据库、未访问真实学校账号。
- 集成测试实际启动 Spring Boot/Tomcat，验证 Controller 发现、Service/Repository 注入、测试 HTTP client 配置、local Profile、登录签名、会话隔离、导入/查询/幂等同步、事务回滚、错误响应和请求过滤器。
- 语法树审计确认 138 个既有断言调用的名称、数量与参数个数保持一致，全部测试字面量保持一致；生产字面量除固定保留的历史会话键外不变（字符串换行拼接经归一化）。
- 所有 src/main/resources 文件与重构前逐个哈希一致，包括应用配置、学校协议参数、页面和 Flyway 迁移；pom.xml 未修改。
- 格式化检查 `scripts/format-java.ps1 -Check` 与 `git diff --check` 通过；无通配 import。运行时代码、脚本、IDE 配置无失效旧包引用。
- 中间检查曾发现 import 清理遗漏注解类型，已补齐并重新完整构建通过；不以中间失败或部分测试作为最终结果。

## 后续质量事项

- AcademicScheduleAdapter 的严格解析和 AcademicHttpClient 的传输方法仍较长，可在独立任务中进一步拆分；本次保留其既有校验顺序与异常语义。
- 项目仍有部分紧密关联的嵌套响应 record；本次优先移除了 Controller/Service 之间的反向 DTO 依赖，没有把所有 record 机械拆成独立文件。
- 测试存在 Mockito 动态 agent 加载提示，这是既有环境提示，不影响当前 JDK 21 验证结果。
- 格式化检查可手动复用，尚未接入 CI 强制执行。没有新增互相冲突的格式化插件。
- 学校真实网络与账号登录未重新联调；此次通过的是既有 Mock HTTP + PostgreSQL 回归测试。
