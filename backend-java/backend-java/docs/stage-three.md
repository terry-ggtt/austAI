# 第三阶段：本地教务登录与课表同步

## 交付状态

已有第二阶段基线已检查，仍为 Spring Boot 4.1.2 / Java 21。现有数据库模型、Flyway V1/V2、标准化适配器、原子 Upsert 与同步事务均复用；本阶段没有修改数据库结构、Python 实验文件或 Git 分支，也没有提交或推送。

已实现真实协议客户端与本地页面，并以 Mock 学校 HTTP 服务和真实 PostgreSQL 验证。**没有使用本人账号发起真实学校登录；真实端到端登录成功尚未验证。**默认 `AUST_ACADEMIC_ENABLED=false`，所有学校 HTTP 请求在发送前被拒绝；不会以 Mock 登录冒充真实成功。

## 登录与签名依据

2026-11-16 只读取学校公开前端静态资源，没有向学校认证或课表接口提交请求。

- 主脚本：[main.26d579a83d81d72a3288.js](https://jwglyd.aust.edu.cn/app-web/main.26d579a83d81d72a3288.js)
- 主脚本 SHA-256：`bcc115fb2731cd09503bd3f3aca4265f5abbfcb83e24fd99202ad45b7eb00549`
- 登录模块：[45.60e011022e76f68a0062.js](https://jwglyd.aust.edu.cn/app-web/45.60e011022e76f68a0062.js)
- 登录模块 SHA-256：`d05c8f424a820366dec8e0534712b851666bc0c7c408a92fadc627e2c0684106`

此前仓库没有登录请求脚本或 JS 文件。通过公开 runtime 的模块映射定位登录 chunk 后，确认了实际调用链，而非把其他接口的默认密钥猜作登录密钥：

1. 登录模块 `checkLogin` 调用 API login，把 `QY5T.defaultSecret` 作为第一个参数。
2. 密码通过 `base64Encrypt`（UTF-8 → Base64）转换后作为 passwd；这只是协议编码，不是密码加密。
3. API login 发送 user_code / passwd；统一请求模块签名原始业务字段。
4. `saveApiLoginUser` 将同一响应中的 token 与 secret 保存为会话对；随后请求使用该动态 secret。
5. 原有 `aust_schedule.py` 的签名和课表参数与上述统一签名代码一致。

签名原文为：`密钥|按参数名排序后的值1|值2|…|毫秒时间戳|0到99999随机整数`。按 UTF-8 计算 MD5 并输出大写十六进制，再加入 sign/timestamp/random。输入中若已经出现这三个生成字段会拒绝。表单采用标准 URL 编码（与现有 Python requests 一致），避免 Base64 中的 +、= 被错误解释。

`academic-protocol.properties` 中是公开前端协议常量，不是用户 Token/Secret。它来自上述明确的登录调用链。本地 `1.py` 的已取得登录样例只用于确认结构：login_status 字符串 true、cur_identity 字符串 0、user_info.user_code/name、biz_type_infos 的字符串 ID 以及 token/secret。没有复制真实值。

## 验证码与学期

公开登录模块在登录前调用 `/verify-code`。只有解析到布尔 `enable=false` 才提交账号密码；enable=true 返回 ADDITIONAL_VERIFICATION_REQUIRED，缺失或类型不符则拒绝继续。未实现验证码或二次认证绕过，也不调用 login-with-verify-code。

公开源码确认 `/common/get-semester` 的业务参数为 token、biz_type_id；响应包含 cur_semester_id 和 semesters 数组。本实现校验当前 ID 存在于数组中。若用户显式填写 semesterId，则使用该值，不永久硬编码 340。教学项目只有一个时自动选择；多个时必须提供属于该登录身份的 bizTypeId，不能任意选择他人项目。

以上是源码/历史样例证据，实时服务开关、失败业务码、服务器当前行为还需用户本人主动联调。

## 数据与事务链路

本地页面 → Origin/请求大小检查 → 验证码开关 → 学校登录 → 严格核对响应 user_code → 服务器 HttpSession 保存配对凭证 → 教学项目/学期 → 学校课表 → 既有 AcademicScheduleAdapter → 既有 ScheduleSyncService → PostgreSQL。

外部 HTTP 不放入数据库事务。整批课程写入继续使用已有 owner 事务锁与原子 Upsert，不删除缺失日期；成功后返回已标准化、按日期/开始时间排序的本批课程。既有 GET /api/v1/schedule 则查询该登录身份的已持久化课程。

owner 是学校命名空间加已验证 user_code 的 SHA-256 十六进制值（64 字符）。它用于稳定归属，不是对学号的不可逆匿名化保证。请求中的身份必须与学校返回身份完全匹配。不同浏览器的学校会话独立，不存在全局“当前学生”。没有会话 Cookie 的旧演示调用仍使用 local-demo，过期 Cookie 不静默降级为 demo。

认证成功与同步成功分别返回 authenticated / synced。后续学期、获取、解析或数据库失败时 authenticated=true、synced=false，同时返回 stage/code；不能误报密码错误或全部成功。authenticated 表示该次认证已通过，不承诺随后学校凭证仍有效。

## API

- `POST /api/v1/academic/login-and-sync`：studentId、password 必填；startDate/endDate、semesterId、bizTypeId 可选。
- 日期均省略时按 Asia/Shanghai 计算当前自然周（周一至周日）；只填一个日期或范围超过一年拒绝。
- `POST /api/v1/academic/sync`：请求 `{}` 或日期/学期/项目选项；仅复用当前浏览器的凭证，不接收密码。
- `POST /api/v1/academic/logout`：失效服务器会话。
- `GET /api/v1/schedule?start=...&end=...`：同一浏览器 Cookie 下查询已验证用户课程。
- `GET /academic`：本地联调页面；非 local profile 返回 404。

成功响应含 authenticated=true、synced=true、stage=complete、code=OK、student、semesterId、sync、courses。学生信息仅含学号和姓名；学校 token/secret/password 从不进入响应。

主要失败码：LIVE_ACCESS_DISABLED、ADDITIONAL_VERIFICATION_REQUIRED、AUTHENTICATION_REJECTED、IDENTITY_MISMATCH、SCHOOL_UNAVAILABLE、SCHOOL_TIMEOUT、SCHOOL_RESPONSE_INVALID、SCHOOL_RESPONSE_TOO_LARGE、SCHOOL_BUSINESS_REJECTED、SCHOOL_SESSION_REJECTED、SESSION_EXPIRED、PROJECT_SELECTION_REQUIRED、SEMESTER_SELECTION_REQUIRED、DATABASE_WRITE_FAILED，以及既有课程解析错误码。

尚未得到“账号密码错误”的专用业务码证据，因此没有把所有非 00000 响应都编造成密码错误。login_status=false 为认证拒绝；其他学校业务拒绝使用泛化错误码且不回显 err_msg。HTTP 401/403 会停止使用该学校会话；本地绝对过期使用 SESSION_EXPIRED。学校特定 Token 过期业务码尚未建立映射。

## 本地运行（PowerShell 7）

```powershell
Set-Location 'D:\AustAI\backend-java\backend-java'
$env:JAVA_HOME = 'C:\Users\gtr\.jdks\openjdk-21.0.2'
$env:AUST_DB_PASSWORD = Read-Host '本地数据库密码，已有卷用原密码' -MaskInput
docker compose up -d postgres
.\mvnw.cmd clean verify

# 只有准备亲自测试自己有权访问的账号时才开启。
$env:AUST_ACADEMIC_ENABLED = 'true'
.\mvnw.cmd spring-boot:run '-Dspring-boot.run.profiles=local'
```

在本机浏览器打开 [本地登录页面](http://127.0.0.1:8080/academic)，输入本人账号并点击“登录并同步”。日期可留空；学期查询失败时填写明确的学期 ID，再点击“再次同步”。此按钮重用服务器会话，不需要再次输入教务密码。

该页面无前端构建依赖，不写 localStorage/sessionStorage/IndexedDB；密码提交后立即清空输入框。浏览器自身的密码管理功能由浏览器控制，页面设置 autocomplete=off，但不保证第三方密码管理器遵从。

若仅检查本地页面，将 `AUST_ACADEMIC_ENABLED` 保持 false。此时登录请求返回 LIVE_ACCESS_DISABLED，不接触学校服务。不要把学校密码写入命令行、代码或配置文件。

## 安全边界与取舍

- local profile 只允许 server.address=127.0.0.1；同源/回环地址检查减少跨站请求和错误暴露风险。不是正式 AUST AI 用户认证体系。
- Cookie 使用 HttpOnly、SameSite=Strict；本地 HTTP 不设置 Secure，以便回环调试。正式版本需要 HTTPS、Secure Cookie 和正式认证/授权。
- token/secret 仅在服务器 HttpSession 内存存储，绝对使用期限 10 分钟，并设置 10 分钟空闲超时；退出/失效后拒绝重用，重启应用需重新登录。没有保存教务密码或自动续期。
- 请求体上限 16 KiB（登录）；学校响应上限 2 MiB，连接超时 5 秒，完整响应超时 15 秒；无重试循环、无 HTTP 重定向、保持默认 TLS 证书验证。
- 生产客户端目标固定为学校 HTTPS；测试客户端只使用 127.0.0.1 Mock HTTP，不接受前端传入目标 URL。
- 不记录请求体、完整响应或上游异常 cause。登录 DTO 和会话对象诊断字符串已脱敏；日志/响应有敏感标记断言。不要自行开启 HTTP wire/debug 或收集包含请求内存的调试转储。
- 当前仍允许 cookie-free 本地演示课表接口，不能当作生产权限模型。正式面向其他学生之前，须取得学校许可，完成自身认证、权限隔离、会话存储和审计设计。

## 实际验证（2026-11-16）

- `.\mvnw.cmd -B clean verify`：BUILD SUCCESS；29 项单元测试 + 26 项集成测试，共 55 项，失败/错误/跳过均为 0。
- 新增 4 项签名与安全单元测试、11 项登录链路集成测试。Mock HTTP 核对表单、Base64 密码、固定签名、动态凭证配对、默认周、当前学期、幂等、用户隔离、错误分阶段、数据库回滚、验证码阻断、大小限制、会话复用/退出、日志与响应无凭据。
- `node --check src/main/resources/academic-ui/app.js`：通过。
- `.\scripts\verify-local.ps1`：PASS，打包后的本地页面/脚本正常，默认禁用真实登录；原有标准/教务导入、统计、更新、查询及重启持久化通过。
- `git diff --check`：通过。
- 未使用真实学生凭据；未向真实学校 Login/verify-code/get-semester/课表接口发请求。只下载公开 JS。未人工完成真实浏览器登录，因此不宣称真实登录验收通过。
- 所有数据库验证使用临时独立 PostgreSQL；测试结束清理自己的容器和进程，原有卷未清理。

## 文件清单

| 文件 | 用途 |
|---|---|
| `src/main/java/dev/austai/backend/academic/AcademicRequestSigner.java` | 签名排序、字段拼接、MD5 大写和固定测试向量 |
| `src/main/java/dev/austai/backend/academic/AcademicHttpClient.java` | 固定目标、表单编码、超时、响应体限制和安全错误 |
| `src/main/java/dev/austai/backend/academic/AcademicConfiguration.java` | 公共协议常量与默认关闭的网络访问配置 |
| `src/main/java/dev/austai/backend/academic/AcademicAuthClient.java` | 验证码开关、登录、响应身份验证与凭证配对 |
| `src/main/java/dev/austai/backend/academic/AcademicSession.java` | 仅在服务器内存中的凭证与身份对象 |
| `src/main/java/dev/austai/backend/academic/AcademicSessionService.java` | 浏览器作用域、会话轮换、失效和退出 |
| `src/main/java/dev/austai/backend/academic/AcademicScheduleClient.java` | 教学项目选择、当前学期和原始课表获取 |
| `src/main/java/dev/austai/backend/academic/AcademicLoginSyncService.java` | 登录/同步分阶段编排，复用既有持久化链路 |
| `src/main/java/dev/austai/backend/academic/AcademicController.java` | 登录并同步、会话内同步、退出 API |
| `src/main/java/dev/austai/backend/academic/AcademicFailure.java` | 不带敏感上游内容的错误类别 |
| `src/main/java/dev/austai/backend/academic/LocalAcademicGuard.java` | 本机监听约束、同源校验与禁止缓存 |
| `src/main/java/dev/austai/backend/academic/AcademicPageController.java` | 仅 local 环境提供页面和脚本 |
| `src/main/resources/academic-protocol.properties` | 学校公开前端中的 bootstrap 协议常量，非学生凭据 |
| `src/main/resources/academic-ui/login.html` | 最简本地登录与课表页面 |
| `src/main/resources/academic-ui/app.js` | 登录、会话内同步、退出、状态提示与安全文本渲染 |
| `src/main/resources/application.properties` | 访问开关、会话 Cookie 生命周期与日志配置 |
| `src/main/java/dev/austai/backend/schedule/controller/ScheduleController.java` | 原查询和导入使用已验证浏览器身份 |
| `src/main/java/dev/austai/backend/schedule/controller/AcademicScheduleController.java` | 原教务 JSON 导入使用已验证浏览器身份 |
| `src/main/java/dev/austai/backend/common/AcademicRequestLimitFilter.java` | 增加登录请求 16 KiB 限制 |
| `src/main/java/dev/austai/backend/common/ApiExceptionHandler.java` | 本地会话失效的稳定错误响应 |
| `src/test/java/dev/austai/backend/AcademicSignerTest.java` | 4 项签名、配置与日志表示测试 |
| `src/test/java/dev/austai/backend/AcademicLoginIT.java` | 11 项 Mock HTTP + PostgreSQL + 浏览器会话测试 |
| `src/test/java/dev/austai/backend/LocalProfileBoundaryIT.java` | 非 local 环境关闭登录 API 与页面 |
| `scripts/verify-local.ps1` | 页面/关闭状态检查，保留原导入与重启验收 |
| `.gitignore` | 忽略第三阶段构建日志 |
| `docs/stage-three.md` | 实现依据、限制、接口、启动与验证报告 |
| `AI_CHANGELOG.md` | 追加第三阶段开发记录 |

## 后续建议

首先由用户本人从本机页面主动完成一次真实联调，记录脱敏错误类别、阶段和是否成功，不收集密码/Token。遇到验证码或额外认证立即停止并使用学校官方入口。根据真实失败证据完善错误码和过期映射，再考虑正式 AUST AI 自身认证与许可范围内的部署。
