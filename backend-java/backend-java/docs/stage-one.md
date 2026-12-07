# 阶段一：课表持久化

## 系统位置与范围

当前链路：本地 HTTP 请求 → ScheduleController → ScheduleService → CourseSessionRepository → PostgreSQL。
后续移动端和 Python Agent 通过 Java 业务接口访问课表；本阶段没有接入学校系统、认证系统或 AI。
实际 Maven 根目录为 `D:\AustAI\backend-java\backend-java`；外层空 pom 未移动。
使用原有 Spring Boot 4.1.2、Maven Wrapper 3.10.0，编译及验证使用 Java 21。

## 工程决策

旧实现删除整学期再写入，部分日期响应会误删其他周。因此改为 PostgreSQL 原子 Upsert，不删除本批没有出现的记录。
先查询再插入会在并发时竞争；`ON CONFLICT` 用数据库唯一约束裁决竞争，代价是 SQL 依赖 PostgreSQL。
保留唯一键 `(owner_id, semester_id, lesson_id, class_date, start_time)` 和查询索引 `(owner_id, class_date, start_time)`。
这个键沿用已有语义，不保证能识别改期：日期或开始时间变更会产生新课次。未来取得稳定外部课次标识、完整快照/窗口边界后再处理取消和删除。

- DTO：CourseSession 是接口数据，不直接暴露 Entity。原字段兼容，新增 rooms/teachers 对象数组保留来源 ID 等信息；缺失数组时将旧 classroom/teacher 转为 name 对象。显式空数组表示清空结构化信息。
- Entity：保留内部 ID、owner_id、课程字段，补充 JSONB 数组和创建/更新时间；Hibernate 只校验结构。
- Repository：有归属限制的日期查询和原子 Upsert；不进行逐课次预查询，没有关联表 N+1。
- Service：先验证整批，再在单个事务中写入；任何写入失败都会回滚。批内完全重复记录折叠，冲突内容拒绝。写入采用固定键顺序，降低重叠批次死锁概率。
- 可扩展性：每批最多 1000 条，查询窗口最多一年；当前每课次一条写 SQL，适合个人课表规模。大规模同步再评估 JDBC batch 或集合式 SQL，不提前引入队列。
- 日期：LocalDate/LocalTime；today 使用 Asia/Shanghai。时间只接受整秒，避免数据库微秒精度截断导致键碰撞。
- Flyway：保留 V1 字节内容，增加 V2。旧字符串字段回填为 JSONB 数组；创建时间对历史记录取迁移时间，不能还原真实历史。
- 安全：只有显式 local profile 注册课表 HTTP 接口，默认绑定 127.0.0.1。owner 固定由服务端提供，客户端 ownerId 不参与权限判断。非 local profile 返回 404；这不等于已完成正式认证。
- 错误：请求错误返回 400 / INVALID_REQUEST；数据库或事务错误返回 503 / STORAGE_UNAVAILABLE，不回传 SQL 或参数。PostgreSQL 驱动关闭服务器错误行详情，避免错误日志包含行数据。

## Windows PowerShell 启动

先启动 Docker Desktop，再在 PowerShell 执行：

```powershell
Set-Location 'D:\AustAI\backend-java\backend-java'
$env:JAVA_HOME = 'C:\Users\gtr\.jdks\openjdk-21.0.2'
# 在提示中输入你自己设置的本地密码；已有卷必须用原密码。
$env:AUST_DB_PASSWORD = Read-Host 'PostgreSQL 本地密码' -MaskInput
$env:AUST_DB_USER = 'aust'
$env:AUST_DB_URL = 'jdbc:postgresql://localhost:5433/aust_ai'
docker compose up -d postgres
.\mvnw.cmd clean verify
.\mvnw.cmd spring-boot:run '-Dspring-boot.run.profiles=local'
```

`-MaskInput` 适用于 PowerShell 7。Compose 和 Java 从进程环境读取密码；`.env.example` 只作示例，Maven 不会自动读取 `.env`。
首次启动 Flyway 自动应用迁移。现有卷不会被清空；不要运行 `docker compose down -v`。
如 V2 因历史非法节次数据失败，先检查并纠正数据，不要删除迁移历史、重置卷或擅自 repair 校验和。

另开终端验证接口：

```powershell
Set-Location 'D:\AustAI\backend-java\backend-java'
Invoke-RestMethod 'http://127.0.0.1:8080/actuator/health'
Invoke-RestMethod 'http://127.0.0.1:8080/api/v1/schedule/import?semesterId=340' `
  -Method Post -ContentType 'application/json; charset=utf-8' -InFile '.\demo-schedule.json'
Invoke-RestMethod 'http://127.0.0.1:8080/api/v1/schedule?start=2026-11-01&end=2026-11-30'
Invoke-RestMethod 'http://127.0.0.1:8080/api/v1/schedule/today'
```

`/api/health` 保留原有存活检查；`/actuator/health` 同时检查数据库状态。

## 自动化验证

```powershell
$env:JAVA_HOME = 'C:\Users\gtr\.jdks\openjdk-21.0.2'
.\mvnw.cmd clean verify
.\scripts\verify-local.ps1
```

- Surefire 运行 Service 单元测试；Failsafe 运行 `*IT` 真实 PostgreSQL 集成测试，包括原有 contextLoads（重命名保留）。
- Testcontainers 使用独立 PostgreSQL 17 容器，不读取开发数据库密码，不触碰开发数据卷。
- 无 Docker 时可用 `.\mvnw.cmd test` 验证单元测试；完整 verify 会失败，不会静默跳过数据库测试。
- verify-local.ps1 建立独立临时数据库，启动打包后的 Java 服务，通过 HTTP 导入/查询/重复导入/更新，关闭并重新启动 Java，再验证数据仍在。完成后仅清理本次创建的进程与临时容器。
- 测试报告位于 target/surefire-reports、target/failsafe-reports；重启验收日志位于 target/smoke-1.log、target/smoke-2.log。

## 变更文件

| 文件 | 用途 |
|---|---|
| pom.xml | Validation、Actuator、Testcontainers、Failsafe |
| .gitignore / .env.example | 防止本地凭据进入 Git，提供环境示例 |
| src/main/resources/application.properties | 环境化数据库配置、本地监听、健康检查、错误详情隐私保护 |
| src/main/resources/db/migration/V2__course_session_details.sql | JSONB、审计时间、约束和旧数据回填 |
| src/main/java/dev/austai/backend/schedule/model/CourseSession.java | 带 Jakarta 约束的 DTO |
| src/main/java/dev/austai/backend/schedule/entity/CourseSessionEntity.java | 扩展持久化字段映射 |
| src/main/java/dev/austai/backend/schedule/repository/CourseSessionRepository.java | 原子 Upsert 和归属查询 |
| src/main/java/dev/austai/backend/schedule/service/ScheduleService.java | 校验、事务、幂等导入 |
| src/main/java/dev/austai/backend/schedule/controller/ScheduleController.java | 兼容现有路由，限制 local profile |
| src/main/java/dev/austai/backend/common/ApiExceptionHandler.java | 统一错误结构 |
| src/test/java/dev/austai/backend/ScheduleServiceTest.java | Mockito 单元测试 |
| src/test/java/dev/austai/backend/PostgresIntegrationSupport.java | 共享独立 PostgreSQL 测试容器 |
| src/test/java/dev/austai/backend/BackendJavaApplicationIT.java | 保留原有启动测试并改用隔离数据库 |
| src/test/java/dev/austai/backend/SchedulePersistenceIT.java | 幂等、更新、范围、排序、回滚、并发、隔离和 HTTP |
| src/test/java/dev/austai/backend/LocalProfileBoundaryIT.java | 非 local 环境关闭无认证路由 |
| scripts/verify-local.ps1 | 打包产物与进程重启验收 |
| docs/stage-one.md / AI_CHANGELOG.md | 运行说明和变更记录 |

已有 compose.yaml、demo-schedule.json、V1 迁移和 Python 实验文件均未改动。保留了全部原有 Git 暂存状态，没有提交、切换分支或推送。

## 边界与下一阶段

当前是可验证的本地单用户业务闭环，不具备公网部署条件。尚无登录认证、分页、取消课程识别或正式教务授权接入。
下一阶段只推进可替换数据源接口、脱敏 JSON 适配、字段映射及同步范围契约；正式认证在第三阶段完成，届时从认证上下文取得 owner。

## 本次实际验证结果（2026-11-15）

- `JAVA_HOME=C:\Users\gtr\.jdks\openjdk-21.0.2`，执行 `.\mvnw.cmd -B clean verify`：BUILD SUCCESS。
- 单元测试 8 项、数据库/HTTP/环境边界集成测试 8 项，共 16 项；失败 0、错误 0、跳过 0。
- `.\scripts\verify-local.ps1`：PASS；真实 PostgreSQL、Flyway、HTTP 导入查询、重复导入、更新、应用进程重启后数据保留全部通过。
- `git diff --check` 通过。所有验证使用临时隔离数据库，未测试或修改既有业务数据卷。
- 初次测试编译曾因测试端口注解包路径不匹配失败，改为注入实际端口后通过；验收脚本先后修复启动等待超时处理和 PowerShell 返回数组计数，最终完整复跑通过。
