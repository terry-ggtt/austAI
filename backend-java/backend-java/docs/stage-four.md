# 第四阶段：应用身份、安全链与多用户课表

验收日期：2026-11-17。实际项目：`D:\AustAI\backend-java\backend-java`。

## 系统位置与设计理由

手机 App / 本地页面 → HTTPS / 请求限制 → Spring Security → 应用 Token 摘要校验 → SecurityContext → Controller → Service → Repository → PostgreSQL。

登录是另一条明确的链路：请求验证 → 原 AcademicAuthClient → 学校确认身份并核对学号 → 用户与应用会话同事务写入 → 按应用 session UUID 绑定临时学校凭证 → 原 AcademicLoginSyncService → AcademicScheduleClient → Adapter → ScheduleSyncService → 按用户加锁、事务写入。

旧实现依赖浏览器 HttpSession，且未携带 Cookie 时允许 local-demo。手机端需要独立凭证，多用户环境也不能接受匿名默认归属。因此改为 32 字节 SecureRandom 不透明 Token，客户端仅持有应用 Token，数据库只保存 SHA-256 摘要。每次请求查数据库，牺牲一次查询开销，换取可直接撤销、检查账号状态及跨应用实例一致的应用认证。当前无需 JWT/OAuth2 服务端。

## 已实现与接口

- `POST /api/v1/auth/login`：复用学校认证，原学号/密码校验不变；支持原日期、学期、教学项目选项。可选 `X-Device-Name`（最多 100 字符）只作为设备标签，每次登录均创建独立会话。
- `GET /api/v1/auth/me`：返回当前内部用户 ID、学号、姓名。
- `POST /api/v1/auth/logout`：撤销当前设备应用会话并释放对应学校凭证，不影响其他设备。
- `GET /api/v1/schedule`：无日期时默认上海时区本周；也支持 start/end。`/today` 保留。
- `POST /api/v1/schedule/sync`：复用当前设备学校临时凭证。缺失/过期返回 409 `SCHOOL_REAUTHENTICATION_REQUIRED`，应用身份依然可查询存储的课表。
- `PUT /api/v1/schedule/{id}`、`DELETE /api/v1/schedule/{id}`：按课程 ID 和当前用户联合定位；非本人记录返回 404，避免泄露记录存在性。更新仅允许修改课程展示字段，不能修改课次自然键。
- 原 JSON 导入仍可用且需要 Bearer；教务原始 JSON 导入仍仅在 local profile 开放。
- 旧 `/academic/login-and-sync` 不再作为匿名登录入口；认证后调用返回 410 `USE_APP_AUTH_LOGIN`。旧 local sync/logout 路径仍受 Bearer 保护。网页已切换到新登录、同步、退出接口。
- 登录成功后的同步失败以 HTTP 200 的 `scheduleSync` 分阶段结果表示；不会描述成密码错误。示例字段为 `authenticated`、`synced`、`stage`、`code`、`sync`、`courses`，沿用已有同步 DTO。

## 数据库与历史归属

新增 `V3__users_and_application_sessions.sql`，没有修改 V1/V2。

| 表 | 关键字段与约束 |
|---|---|
| users | id VARCHAR(64) 主键，新用户使用随机 UUID 文本；auth_provider、student_id 联合唯一；display_name；ACTIVE/DISABLED；created_at、updated_at、last_login_at |
| auth_sessions | id UUID 主键；user_id 外键；token_hash CHAR(64) 唯一；device_label；created_at、expires_at、revoked_at；user_id 索引、未撤销会话 expires_at 索引 |
| course_sessions | 保留 owner_id VARCHAR(64)，新增指向 users.id 的外键；原 owner + semester + lesson + date + start_time 唯一键及查询索引不变 |

保留 VARCHAR 是为避免重写历史课程和关联索引。每个旧 owner_id 创建一个 `auth_provider=legacy`、`account_status=DISABLED`、student_id 为空的历史用户，课程行不移动、不删除。旧学校学号摘要也不会自动认领。重新登录创建新的内部用户，重新同步生成该用户自己的记录；历史记录保留供后续人工核验迁移，不会出现在第一个登录学生的课表中。

只读核对真实本地库：V1/V2 已执行；8 条课程、1 个 owner；未修改数据，未应用 V3。首次使用新版连接该库启动时 Flyway 会执行 V3，建议先备份。已在临时 PostgreSQL 验证 V2 带数据升级 V3、历史归属禁用、外键拒绝未知用户。

UserRepository 使用 JDBC 的 PostgreSQL `ON CONFLICT ... RETURNING`；AppSessionService 的 Spring 事务覆盖用户 upsert 和会话 insert，避免首次并发登录重复用户，写入失败整体回滚。没有额外创建无用途的 JPA 用户 Entity；课表保持已有 JPA Entity/Repository。

## 认证、安全边界与凭证隔离

过滤顺序：传输与登录频率限制 → SecurityContext 生命周期 → AppTokenFilter → AnonymousAuthenticationFilter → AuthorizationFilter → MVC。自定义认证过滤器只注册在安全链一次。

匿名白名单仅 POST 登录、GET 两个健康接口，以及 local 的两个页面资源。其余请求必须认证。未登录、无效/过期/撤销 Token 返回 401；拒绝访问返回 403；数据库认证查询故障返回 503；不向客户端返回 SQL 或堆栈。

应用 Token 有效期 `AUST_TOKEN_TTL`，默认 `PT24H`。明文只存在签发响应/请求内存；数据库保存摘要；没有密码存储、自动续期或刷新 Token。账号禁用及管理员设置 revoked_at 后，下一次请求立即失效。已开始处理的请求可能完成，退出不强制取消正在执行的事务。

学校 Token/Secret 仍由原认证响应成对获取，签名算法完全不变；仅保存在服务器内存，键为应用 session UUID，值包含同一已验证用户的身份。绑定校验学号，读取校验内部 owner。最多 10 分钟、每分钟清理、上限 10000 个。重启后学校凭证消失，数据库中的应用会话仍有效；无需重新认证即可读已有课表，但同步需要重新登录。退出仅清理当前设备。后台直接撤销会话后凭证不可使用，内存项最迟在清理周期后随学校有效期释放。

API 只认显式 Authorization 头，不使用 Cookie、HTTP Basic、表单登录，Spring Security 为 STATELESS。因此只对 `/api/**` 忽略 CSRF；非 API 默认 CSRF 仍启用，不能以后添加 Cookie 认证却沿用该配置。依据：[Spring Security CSRF](https://docs.spring.io/spring-security/reference/servlet/exploits/csrf.html)、[会话管理](https://docs.spring.io/spring-security/reference/servlet/authentication/session-management.html)。

CORS 默认不允许跨来源；`AUST_CORS_ORIGINS` 为逗号分隔的精确来源，拒绝通配符，禁用 Cookie 凭据。local profile 仍保留更严格的同源/回环检查。默认监听 127.0.0.1；非回环请求必须 HTTPS，不信任客户端 Forwarded/X-Forwarded-*。当前配置适合应用直接终止 TLS；反向代理生产部署必须另行配置可信代理边界与强制 HTTPS，不能直接信任公网转发头。

登录限流默认每真实连接 IP 每分钟 10 次（`AUST_LOGIN_PER_MINUTE`），拒绝为 429 + Retry-After。窗口状态最多 10000 地址；按进程计数，尚非多节点分布式防爆破。登录请求体最多 16 KiB，支持限制 chunked 实际读取量。

## 隔离落点

1. AcademicSessionService.current/currentOwner 从 SecurityContext 获取 AuthenticatedUser，无匿名 demo fallback。
2. Controller 不读取用户传入 ownerId；其值不能改变归属。
3. ScheduleService.findBetween、CourseSessionRepository 查询始终包含 owner；PUT/DELETE 联合 ID 和 owner。
4. ScheduleSyncService 沿用按 owner 的 PostgreSQL advisory transaction lock；读、去重、分类、upsert 同属当前用户事务。
5. 唯一键含 owner，多人同一课号不会覆盖；批量导入失败原子回滚。不存在无 owner 限制的 HTTP 批量删除接口。

## Windows PowerShell 验收

自动化完全使用模拟学校或一次性数据库，不需要学校账号。Docker Desktop 需已运行。

```powershell
Set-Location 'D:\AustAI\backend-java\backend-java'
$env:JAVA_HOME = 'C:\Users\gtr\.jdks\openjdk-21.0.2'
.\mvnw.cmd clean verify
.\scripts\format-java.ps1 -Check
# 以下脚本使用 PowerShell 7，创建临时数据库并启动/重启打包后的应用
pwsh -NoProfile -File .\scripts\verify-local.ps1
```

以下为本人授权账号的手动 HTTP 示例，不在自动化测试中执行。服务须已经配置数据库并显式开启学校访问；正式部署前须确认学校允许第三方认证和数据访问。密码不写进命令字面量或历史，不输出 Token。

```powershell
$base = 'http://127.0.0.1:8080' # 非本机必须 https
$student = Read-Host '本人学号'
$credential = Get-Credential -UserName $student -Message '本人教务密码，仅用于本次认证'
$body = @{ studentId = $student; password = $credential.GetNetworkCredential().Password } | ConvertTo-Json
try {
    $login = Invoke-RestMethod "$base/api/v1/auth/login" -Method Post `
        -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Device-Name' = 'Windows' } `
        -Body ([Text.Encoding]::UTF8.GetBytes($body))
} finally {
    Remove-Variable body,credential -ErrorAction SilentlyContinue
}
$headers = @{ Authorization = "Bearer $($login.accessToken)" }
$login.user
$login.scheduleSync | Select-Object authenticated,synced,stage,code
Invoke-RestMethod "$base/api/v1/auth/me" -Headers $headers
Invoke-RestMethod "$base/api/v1/schedule?start=2026-11-16&end=2026-11-22" -Headers $headers
Invoke-RestMethod "$base/api/v1/schedule/sync" -Headers $headers -Method Post -ContentType 'application/json' -Body '{}'
Invoke-RestMethod "$base/api/v1/auth/logout" -Headers $headers -Method Post
try {
    Invoke-RestMethod "$base/api/v1/auth/me" -Headers $headers
    throw '退出后 Token 仍有效'
} catch {
    if ($_.Exception.Response.StatusCode.value__ -ne 401) { throw }
    'PASS: 已撤销的 Token 返回 401'
}
Remove-Variable login,headers -ErrorAction SilentlyContinue
```

## 实际验证

- 修改前 clean verify：29 单元 + 26 集成 = 55 全通过，首次使用系统 Java 24；后续全部切换 Java 21。
- 最终 Java 21 clean verify：31 单元 + 34 集成 = 65，全通过，0 跳过。
- 原测试未删除；将原 Cookie/匿名契约更新为 Bearer 契约，保留签名、Mock HTTP、适配、并发同步、回滚、持久化与日志泄漏断言。
- 新测试：认证失败/身份错配、首次/重复/并发登录、多设备、到期/撤销/禁用、跨用户读写删除、用户会话事务回滚、学校超时、Spring Security Test、限流/HTTPS、256 位 Token 编码与摘要、V2 带数据升级 V3。
- 打包应用 smoke：独立启动、健康 UP、页面与脚本、关闭真实学校访问、匿名 401、两种导入、更新、重启后会话与课程持久化、学校会话丢失 409、退出撤销 401，全通过。脚本直接在自己创建的临时数据库植入合成会话，不代表真实学校认证。
- 学校签名源码及 V1/V2 未改变；未提交或推送 Git，保留用户已有暂存的 CI 文件。

## 上线前尚需处理

- 本次没有真实学校账号联调，Mock 成功不代表真实认证已通过；学校授权、验证码支持及学校特定业务错误码仍需实际确认。
- 学校凭证和限流是单进程状态。多节点需粘性路由或专门设计加密短期凭证存储、分布式限流；应用会话本身已持久化可跨实例验证。
- 无长期无人值守学校登录、密码保管、refresh token、设备管理 UI 或管理员撤销 API。管理员当前可由受控数据库操作设置 revoked_at；失效会话的数据库归档/定期清理尚未实现。
- 历史课程不自动认领，人工归属迁移需额外核验；生产数据库尚未升级 V3。
- 本地页面的应用 Token 仅在 JS 内存，刷新后需重新登录；手机端应使用平台安全存储。应用默认 TTL 为 24 小时，临时学校凭证为 10 分钟。
- 多节点容量压测、负载均衡/TLS 配置、生产审计告警不在本阶段验收内。现有 Mockito 动态 agent 提示不影响此次测试结果。

## 新增与修改文件

- `.gitignore`
- `AI_CHANGELOG.md`
- `docs/stage-four.md`
- `pom.xml`
- `scripts/verify-local.ps1`
- `src/main/java/dev/austai/backend/academic/controller/AcademicController.java`
- `src/main/java/dev/austai/backend/academic/security/AcademicRequestLimitFilter.java`
- `src/main/java/dev/austai/backend/academic/service/AcademicLoginSyncService.java`
- `src/main/java/dev/austai/backend/academic/service/AcademicSessionService.java`
- `src/main/java/dev/austai/backend/common/exception/ApiExceptionHandler.java`
- `src/main/java/dev/austai/backend/schedule/controller/AcademicScheduleController.java`
- `src/main/java/dev/austai/backend/schedule/controller/ScheduleController.java`
- `src/main/java/dev/austai/backend/schedule/repository/CourseSessionRepository.java`
- `src/main/java/dev/austai/backend/schedule/service/ScheduleService.java`
- `src/main/java/dev/austai/backend/security/config/SecurityConfiguration.java`
- `src/main/java/dev/austai/backend/security/filter/AppTokenFilter.java`
- `src/main/java/dev/austai/backend/security/filter/TransportAndLoginLimitFilter.java`
- `src/main/java/dev/austai/backend/security/model/AuthFailure.java`
- `src/main/java/dev/austai/backend/security/model/AuthenticatedUser.java`
- `src/main/java/dev/austai/backend/security/repository/AuthSessionRepository.java`
- `src/main/java/dev/austai/backend/security/service/AppSessionService.java`
- `src/main/java/dev/austai/backend/security/service/TokenCodec.java`
- `src/main/java/dev/austai/backend/user/controller/AuthController.java`
- `src/main/java/dev/austai/backend/user/dto/LoginResponse.java`
- `src/main/java/dev/austai/backend/user/dto/UserResponse.java`
- `src/main/java/dev/austai/backend/user/repository/UserRepository.java`
- `src/main/java/dev/austai/backend/user/service/LoginService.java`
- `src/main/resources/academic-ui/app.js`
- `src/main/resources/academic-ui/login.html`
- `src/main/resources/application.properties`
- `src/main/resources/db/migration/V3__users_and_application_sessions.sql`
- `src/test/java/dev/austai/backend/AcademicLoginIT.java`
- `src/test/java/dev/austai/backend/AcademicScheduleSyncIT.java`
- `src/test/java/dev/austai/backend/AppAuthenticationIT.java`
- `src/test/java/dev/austai/backend/AuthBoundaryTest.java`
- `src/test/java/dev/austai/backend/LocalProfileBoundaryIT.java`
- `src/test/java/dev/austai/backend/PostgresIntegrationSupport.java`
- `src/test/java/dev/austai/backend/SchedulePersistenceIT.java`
- `src/test/java/dev/austai/backend/UserMigrationIT.java`

## 最终生产目录结构

```text
java/
  dev/
    austai/
      backend/
        academic/
          adapter/
            AcademicScheduleAdapter.java
            ScheduleSourceAdapter.java
          client/
            AcademicAuthClient.java
            AcademicHttpClient.java
            AcademicScheduleClient.java
          config/
            AcademicConfiguration.java
          controller/
            AcademicController.java
            AcademicPageController.java
          dto/
            AcademicLoginRequest.java
            AcademicStudent.java
            AcademicSyncRequest.java
            AcademicSyncResponse.java
          exception/
            AcademicFailure.java
            AcademicImportException.java
          model/
            AcademicSession.java
          security/
            AcademicRequestLimitFilter.java
            AcademicRequestSigner.java
            LocalAcademicGuard.java
          service/
            AcademicLoginSyncService.java
            AcademicSessionService.java
        BackendJavaApplication.java
        common/
          controller/
            HealthController.java
          exception/
            ApiExceptionHandler.java
        integration/
          academic/
        schedule/
          controller/
            AcademicScheduleController.java
            ScheduleController.java
          entity/
            CourseSessionEntity.java
          model/
            CourseSession.java
          repository/
            CourseSessionRepository.java
            ScheduleWriteLock.java
          service/
            ScheduleService.java
            ScheduleSyncService.java
        security/
          config/
            SecurityConfiguration.java
          filter/
            AppTokenFilter.java
            TransportAndLoginLimitFilter.java
          model/
            AuthenticatedUser.java
            AuthFailure.java
          repository/
            AuthSessionRepository.java
          service/
            AppSessionService.java
            TokenCodec.java
        user/
          controller/
            AuthController.java
          dto/
            LoginResponse.java
            UserResponse.java
          repository/
            UserRepository.java
          service/
            LoginService.java
resources/
  academic-protocol.properties
  academic-ui/
    app.js
    login.html
  application.properties
  db/
    migration/
      V1__create_course_sessions.sql
      V2__course_session_details.sql
      V3__users_and_application_sessions.sql
  static/
  templates/
```
