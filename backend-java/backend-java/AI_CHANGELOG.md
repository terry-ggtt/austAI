
## 2026-11-15 — 阶段一课表 PostgreSQL 持久化闭环

- Request: 执行用户提供的阶段一要求，保留现有项目并实现可验证的课表持久化。
- Clarifications: None required；使用明确授权的 D:\AustAI，实际 Maven 根目录保持嵌套结构。
- Scope: 修复整学期删除，扩展数据结构与校验、事务、本地接口边界、测试与运行文档。未修改 Python、原 V1、Compose、示例数据、已有工作流；未提交、切换分支或推送。
- Change chain: HTTP → local-profile Controller → Service 全批校验与事务 → Repository 原子 Upsert / owner 范围查询 → PostgreSQL → DTO；Flyway V1 → V2，Hibernate validate。
- Files:
  - `pom.xml`: 依赖与集成测试生命周期。
  - `.gitignore`: .env 忽略规则与构建日志忽略。
  - `.env.example`: 本地环境变量示例。
  - `src/main/resources/application.properties`: 数据库环境变量、健康检查、驱动错误详情保护。
  - `src/main/resources/db/migration/V2__course_session_details.sql`: 增量扩展结构与数据回填。
  - `src/main/java/dev/austai/backend/schedule/model/CourseSession.java`: 验证 DTO 和结构化数组。
  - `src/main/java/dev/austai/backend/schedule/entity/CourseSessionEntity.java`: JSONB 与时间字段映射。
  - `src/main/java/dev/austai/backend/schedule/repository/CourseSessionRepository.java`: Upsert 与归属查询。
  - `src/main/java/dev/austai/backend/schedule/service/ScheduleService.java`: 事务、校验与幂等导入。
  - `src/main/java/dev/austai/backend/schedule/controller/ScheduleController.java`: local profile 接口与服务端身份。
  - `src/main/java/dev/austai/backend/common/ApiExceptionHandler.java`: 稳定错误响应。
  - `src/test/java/dev/austai/backend/ScheduleServiceTest.java`: 八项单元测试。
  - `src/test/java/dev/austai/backend/PostgresIntegrationSupport.java`: 隔离 PostgreSQL 容器。
  - `src/test/java/dev/austai/backend/BackendJavaApplicationIT.java`: 原 BackendJavaApplicationTests 重命名，保留上下文测试。
  - `src/test/java/dev/austai/backend/SchedulePersistenceIT.java`: 六项持久化和 HTTP 测试。
  - `src/test/java/dev/austai/backend/LocalProfileBoundaryIT.java`: 非本地接口关闭测试。
  - `scripts/verify-local.ps1`: HTTP 和实际 Java 重启验收。
  - `docs/stage-one.md`: 架构、文件清单、运行与验收说明。
- Decisions: 保留已有五字段唯一键；PostgreSQL ON CONFLICT 解决并发插入竞争；数组用 JSONB 保留结构；本地身份来自服务器；整批事务，不执行删除；最多 1000 条/批，一年/查询。
- Verification: Java 21.0.2 下 `.\mvnw.cmd -B clean verify` BUILD SUCCESS，8 单元+8 集成=16 项，0 失败/错误/跳过；`.\scripts\verify-local.ps1` PASS，实际重启 Java 后数据保持；git diff --check 通过。初次编译的测试端口注解错误和验收脚本的等待/数组计数问题已修正并复跑通过。故障回滚测试故意触发数据库约束异常，确认之前写入回滚。Testcontainers 与验收容器不触及已有数据库卷，临时进程/容器已结束。
- Follow-ups: 日期或开始时间变化暂按新课次处理；需要下一阶段定义稳定外部标识和快照/日期窗口取消规则；正式认证在第三阶段接入。当前只有本地单用户 API，不具备公网部署条件。历史数据迁移时间不等于真实创建时间；V2 若遇历史非法节次则需纠正数据，不能重置数据库。

## 2026-11-16 — 第二阶段教务响应适配与事务同步

- Request: 增量实现已取得教务响应的解析、标准化、幂等同步、统计、HTTP 接口及自动化验收。
- Clarifications: None required。以本地实际样例确认字段形状；没有调用学校接口或修改 Python 文件；未知周次字段不推断。
- Scope: 新增只在 local 环境开放的教务导入链路；复用已有 CourseSession/JSONB/Upsert；旧接口加入共享事务锁。表结构与 Flyway、Spring Boot 4.1.2、pom 保持本阶段开始时状态。
- Change chain: bounded HTTP body → Controller → AcademicScheduleAdapter → normalized CourseSession → ScheduleSyncService owner transaction lock → scoped repository read → shared ScheduleService atomic upsert → PostgreSQL → counts after transaction completion。
- Files:
  - `src/main/java/dev/austai/backend/integration/academic/ScheduleSourceAdapter.java`: 新增：数据源到标准课程的最小适配接口。
  - `src/main/java/dev/austai/backend/integration/academic/AcademicScheduleAdapter.java`: 新增：外层校验、Base64/UTF-8/JSON 解码及字段映射。
  - `src/main/java/dev/austai/backend/integration/academic/AcademicImportException.java`: 新增：不含原始值的错误类别、记录下标和字段名。
  - `src/main/java/dev/austai/backend/schedule/controller/AcademicScheduleController.java`: 新增：仅 local 开启的原始响应导入接口。
  - `src/main/java/dev/austai/backend/schedule/service/ScheduleSyncService.java`: 新增：事务内分类、同步和统计。
  - `src/main/java/dev/austai/backend/schedule/repository/ScheduleWriteLock.java`: 新增：事务级数据库用户写锁。
  - `src/main/java/dev/austai/backend/schedule/service/ScheduleService.java`: 修改：复用整批校验，旧导入也使用共享写锁。
  - `src/main/java/dev/austai/backend/schedule/repository/CourseSessionRepository.java`: 修改：新增用户/学期/日期窗口查询。
  - `src/main/java/dev/austai/backend/common/AcademicRequestLimitFilter.java`: 新增：在 JSON 绑定前限制实际请求字节数。
  - `src/main/java/dev/austai/backend/common/ApiExceptionHandler.java`: 修改：教务错误和 Jakarta 请求校验响应。
  - `src/test/java/dev/austai/backend/AcademicFixtures.java`: 新增：明确合成的测试数据工具。
  - `src/test/java/dev/austai/backend/AcademicScheduleAdapterTest.java`: 新增：17 项解析测试。
  - `src/test/java/dev/austai/backend/AcademicScheduleSyncIT.java`: 新增：7 项 PostgreSQL/HTTP 同步测试。
  - `src/test/java/dev/austai/backend/ScheduleServiceTest.java`: 修改：注入锁的 Mockito 替身，保留原有断言。
  - `src/test/java/dev/austai/backend/LocalProfileBoundaryIT.java`: 修改：增加新接口在非 local 环境的关闭检查。
  - `src/test/resources/academic/synthetic-decoded.json`: 新增：完全虚构的两课次样例。
  - `examples/academic-response.synthetic.json`: 新增：可直接使用的虚构教务响应。
  - `scripts/verify-local.ps1`: 修改：保留阶段一验收，增加教务导入统计和重启验收。
  - `.gitignore`: 修改：忽略第二阶段本地构建日志。
  - `docs/stage-two.md`: 新增：数据映射、取舍、错误码、运行方式和验收结果。
- Decisions: 标准 Base64/严格 UTF-8/严格 JSON 与字段校验；教师教室全部 JSONB 保留；最小适配接口避免网络和数据库耦合；沿用五字段唯一键；新旧写入共用 PostgreSQL 用户事务锁，读取后只写新增/变化项，unchanged 不改变时间；total 为唯一课次数，duplicates 单独统计；不删除缺失课次。请求 2 MiB、解码 1 MiB、1000 条/批。
- Verification: 第一阶段基线 clean verify 16 项通过；第二阶段 Java 21.0.2 执行 `.\mvnw.cmd -B clean verify` BUILD SUCCESS，25 单元+15 集成=40 项，0 失败/错误/跳过；实际 `.\scripts\verify-local.ps1` PASS，原/新接口导入、更新、重复同步和 Java 进程重启持久化通过；git diff --check 通过。测试仅用合成数据与隔离 PostgreSQL，测试容器/进程已清理。
- Follow-ups: 本地接口未实现正式认证；下一阶段从认证上下文取 owner。weeks/weekstate 等非必要顶层元数据尚不持久化；未知字段语义需更多授权样例确认。课次日期/开始时间变化作为新增，不处理取消。可选字段缺失按空值更新，非 patch。直接 SQL 或未来新写入口必须遵循共享锁协议才能保证统计；Base64 不提供密码学完整性证明。

## 2026-11-16 — 第三阶段本地教务登录与自动课表同步

- Request: 在现有项目增加本人本地教务登录、会话、当前学期/自然周同步、最简浏览器页面及 Mock HTTP 验证。
- Clarifications: 用户询问应如何补足协议证据；采用只读分析公开学校前端调用链，真实账号请求仍由用户主动触发。
- Scope: 复用第二阶段适配和持久化；新增登录/会话/HTTP/页面。本阶段没有修改 pom、迁移、Python 或原有数据库数据，没有提交或推送。
- Change chain: loopback/origin/size guard → verify-code switch → signed login → returned identity verification → browser-scoped paired session → project/semester → schedule HTTP → existing adapter → existing transactional sync → PostgreSQL → safe result; existing schedule API resolves verified session owner。
- Files:
  - `src/main/java/dev/austai/backend/academic/AcademicRequestSigner.java`: 签名排序、字段拼接、MD5 大写和固定测试向量。
  - `src/main/java/dev/austai/backend/academic/AcademicHttpClient.java`: 固定目标、表单编码、超时、响应体限制和安全错误。
  - `src/main/java/dev/austai/backend/academic/AcademicConfiguration.java`: 公共协议常量与默认关闭的网络访问配置。
  - `src/main/java/dev/austai/backend/academic/AcademicAuthClient.java`: 验证码开关、登录、响应身份验证与凭证配对。
  - `src/main/java/dev/austai/backend/academic/AcademicSession.java`: 仅在服务器内存中的凭证与身份对象。
  - `src/main/java/dev/austai/backend/academic/AcademicSessionService.java`: 浏览器作用域、会话轮换、失效和退出。
  - `src/main/java/dev/austai/backend/academic/AcademicScheduleClient.java`: 教学项目选择、当前学期和原始课表获取。
  - `src/main/java/dev/austai/backend/academic/AcademicLoginSyncService.java`: 登录/同步分阶段编排，复用既有持久化链路。
  - `src/main/java/dev/austai/backend/academic/AcademicController.java`: 登录并同步、会话内同步、退出 API。
  - `src/main/java/dev/austai/backend/academic/AcademicFailure.java`: 不带敏感上游内容的错误类别。
  - `src/main/java/dev/austai/backend/academic/LocalAcademicGuard.java`: 本机监听约束、同源校验与禁止缓存。
  - `src/main/java/dev/austai/backend/academic/AcademicPageController.java`: 仅 local 环境提供页面和脚本。
  - `src/main/resources/academic-protocol.properties`: 学校公开前端中的 bootstrap 协议常量，非学生凭据。
  - `src/main/resources/academic-ui/login.html`: 最简本地登录与课表页面。
  - `src/main/resources/academic-ui/app.js`: 登录、会话内同步、退出、状态提示与安全文本渲染。
  - `src/main/resources/application.properties`: 访问开关、会话 Cookie 生命周期与日志配置。
  - `src/main/java/dev/austai/backend/schedule/controller/ScheduleController.java`: 原查询和导入使用已验证浏览器身份。
  - `src/main/java/dev/austai/backend/schedule/controller/AcademicScheduleController.java`: 原教务 JSON 导入使用已验证浏览器身份。
  - `src/main/java/dev/austai/backend/common/AcademicRequestLimitFilter.java`: 增加登录请求 16 KiB 限制。
  - `src/main/java/dev/austai/backend/common/ApiExceptionHandler.java`: 本地会话失效的稳定错误响应。
  - `src/test/java/dev/austai/backend/AcademicSignerTest.java`: 4 项签名、配置与日志表示测试。
  - `src/test/java/dev/austai/backend/AcademicLoginIT.java`: 11 项 Mock HTTP + PostgreSQL + 浏览器会话测试。
  - `src/test/java/dev/austai/backend/LocalProfileBoundaryIT.java`: 非 local 环境关闭登录 API 与页面。
  - `scripts/verify-local.ps1`: 页面/关闭状态检查，保留原导入与重启验收。
  - `.gitignore`: 忽略第三阶段构建日志。
  - `docs/stage-three.md`: 实现依据、限制、接口、启动与验证报告。
- Decisions: 公开登录 chunk 证明 defaultSecret 为登录签名来源、passwd 需 UTF-8 Base64；动态 Secret 只取同次登录响应。验证码必须明确关闭才允许普通登录。默认关闭 live HTTP，固定 HTTPS 目标；外部调用在数据库事务之外；当前学期按公开 cur_semester_id/semesters 契约取得。凭证只在浏览器作用域服务器内存，10 分钟期限，密码不持久化；同源与回环限制保留本地边界。
- Verification: Java 21 下 `.\mvnw.cmd -B clean verify` BUILD SUCCESS，29 单元+26 集成=55 项、0 失败/错误/跳过；独立 Python hashlib 固定签名向量通过；Mock HTTP+真实 PostgreSQL 验证登录参数、凭证配对、身份校验、验证码阻断、学期/周范围、幂等、隔离、错误分阶段、回滚、会话复用/退出与日志/响应无凭据；node --check 通过；扩展 verify-local.ps1 PASS（页面、live disabled、原功能与重启持久化）。git diff --check 通过。开发中的页面编辑脚本曾遇到默认 GBK 解码问题，改为显式 UTF-8 后完成最终构建和验收。
- Follow-ups: 真实本人账号登录尚未执行，不把 Mock 成功等同真实登录。学校专用密码错误/Token 过期业务码仍未验证；未知业务拒绝安全泛化，验证码流程不支持。正式部署前需要学校许可与 AUST AI 自身认证授权；当前仅本机原型。公开 JS URLs/哈希与具体依据见 docs/stage-three.md。

## 2026-11-16 — Windows 双击启动与停止

- Request: 用户反馈真实联调测试成功，希望避免每次输入多条启动命令。成功为用户报告，本次未重复学校账号联调。
- Clarifications: None required；沿用本地 Java 21、PostgreSQL 5433、应用 8080 与真实访问显式用户操作边界。
- Scope: 新增启动/停止包装与本地加密配置，不修改业务 Java、数据库、学校密码保存策略、Git 分支或远程仓库。
- Change chain: 双击 CMD → Windows PowerShell 启动器 → Java/Docker 检查 → 当前用户 DPAPI 数据库密码 → Compose → 源码内容指纹/必要打包 → 隐藏 Java 进程 → 健康检查 → 浏览器；停止根据 PID 和随机标识确认归属后执行。
- Files:
  - `scripts/local-app.ps1`: 启停、加密密码、健康检查、内容指纹和进程归属校验。
  - `Start-AustAI.cmd` / `Stop-AustAI.cmd`: 仓库内 Windows 双击入口。
  - `D:\AustAI\Start-AustAI.cmd` / `D:\AustAI\Stop-AustAI.cmd`: 用户项目顶层快捷入口。
  - `.gitignore`: 忽略 .local-runtime 运行记录与日志。
  - `docs/local-launcher.md`: 日常使用、当前手动进程切换、重设本地密码和验证边界。
- Decisions: 只保存用 Windows 当前用户 DPAPI 加密的数据库密码，置于 LocalAppData；复用健康现有服务，不接管/终止手动进程；PostgreSQL 保持运行且不清数据；源码指纹判断打包，避免 Maven 固定 jar 时间戳造成每次重建。常规启动启用学校访问，但不自动提交登录或同步请求。
- Verification: Windows PowerShell 5.1 下在 18081 实测启动、重复启动、停止、加密密码读取、新启动跳过打包全部通过；原有 8080 手动服务保持 UP，停止器拒绝误停；Maven 必要打包成功，git diff --check 通过。修复 stderr、JSON 数组展开、DPAPI 文件换行及 jar 固定时间戳问题后复跑验证。测试启用 DisableLive，不触发学校请求。未重跑 55 项业务测试，未测试关闭 Docker 后的自动拉起，以免影响其他容器。
- Follow-ups: 当前手动服务需用户首次在原终端 Ctrl+C 或 IDEA Stop，再用新入口启动；若数据库角色密码曾改变，需要 ResetPassword 更新加密本地副本。原有数据保持。

## 2026-11-16 — Java 格式统一与业务模块内分层

- Request: 只做源码可读性、包结构与必要的方法拆分，保持 API、认证签名、解析、数据库和事务行为。
- Clarifications: None required；实际仓库位于 D:/AustAI/backend-java/backend-java，聊天工作目录为空。
- Scope: 18 个生产类移动；4 个嵌套 DTO 提取；全部 41 个 Java 文件统一格式化；未修改 pom、资源、迁移、真实数据库数据或 Git 暂存状态。
- Change chain: academic.controller → academic.service → academic.client / academic.adapter → schedule.service → schedule.repository → PostgreSQL；academic.security 保留本地访问与请求大小限制，common.exception 保留跨模块错误转换。
- Files: docs/java-refactoring.md 记录每个类的新旧路径、完整树与验证；src/main/java 下 31 个类负责业务实现/DTO，src/test/java 下原有 10 个测试及辅助文件仅更新引用与格式；.editorconfig、scripts/format-java.ps1、docs/java-code-style.md 提供一致的 UTF-8、4 空格和固定格式化工具；本文件记录变更。
- Decisions: 使用语法树移动和引用更新；原 integration.academic 只负责教务数据适配，统一到 academic 内。请求大小过滤器保持教务专用。DTO 独立后 Service 不再依赖 Controller。会话字段私有化并保留原存储键；不增加扫描注解。只抽取同步阶段的解析及日期范围校验，保留阶段和 catch 顺序；删除未使用的 ScheduleService 注入。
- Verification: 重构前后 Java 21 下 mvnw.cmd -B clean verify 均 BUILD SUCCESS，29 单元+26 集成=55 项，0 失败/错误/跳过；Docker/Testcontainers 隔离 PostgreSQL 启动成功，Spring Boot 随集成测试正常启动。格式检查与 git diff --check 通过。138 个断言调用的名称、数量和参数个数、所有测试字面量保持一致；生产字面量除历史会话键常量外一致。所有 resources 和 pom 与备份哈希一致。中间注解 import 遗漏已修复并完整重跑。
- Follow-ups: 严格解析和 HTTP 传输方法仍可继续细化；Mockito 动态 agent 为既有提示；格式检查尚未接入 CI；此次不声称重新完成学校真实账号联调。移动列表、工具用法和边界见上述文档。


## 2026-11-17 — 第四阶段应用会话与多用户隔离

- Request: 在已有教务认证/同步上加入应用用户、不透明 Bearer 会话、Spring Security、历史归属保留和多用户隔离。
- Clarifications: 用户确认项目在 D:/AustAI；实际 Maven 根为 backend-java/backend-java。未引入新的教务认证实现。
- Scope: 新增用户/应用会话持久化、安全过滤链、V3、课程 ID 级安全更新删除与测试；原 Cookie/匿名 demo 入口切换为 Bearer；没有修改真实学生记录、学校签名算法、V1/V2、用户暂存 CI 文件，没有提交或推送。
- Change chain: 请求限制 → 原 AcademicAuthClient 验证 → UserRepository + AuthSessionRepository 同事务提交 → 每设备临时学校凭证 → 原 AcademicLoginSyncService/Adapter/SyncService → owner 限定持久化；后续 Bearer 摘要查库 → SecurityContext → Service → owner 限定 Repository。
- Files: docs/stage-four.md 包含完整新增/修改文件清单及最终目录树；user 下 Controller/DTO/Service/Repository 负责登录用户，security 下 config/filter/model/service/repository 负责会话和安全链；V3 创建用户与会话并约束历史 owner；academic 服务和本地页面适配新会话；schedule 服务/仓库增加联合 ID+owner 修改删除；ApiExceptionHandler 统一错误；application.properties、pom.xml、scripts/verify-local.ps1 配置和验收；新增 AppAuthenticationIT、AuthBoundaryTest、UserMigrationIT，更新原 HTTP 测试而不删除测试。
- Decisions: 32 字节 SecureRandom、SHA-256 摘要、默认 24 小时；每次查询数据库支持即时撤销和禁用；用户与会话同事务，外部学校访问不持有数据库事务。保留 VARCHAR owner 类型及全部原课程行，为每个历史 owner 创建禁用 legacy 用户，不自动认领。学校凭证按 app session UUID 存内存，10 分钟期限、定期清理和容量上限。API 为显式头认证，CSRF 只对 API 忽略，CORS 精确来源，非本机强制 HTTPS，local 回环约束保留。
- Verification: 原基线 55 项通过（系统 Java 24）；最终 Java 21 的 mvnw.cmd clean verify BUILD SUCCESS，31 单元 + 34 集成 = 65 项，0 失败/错误/跳过。Mock 学校 HTTP 验证原签名和登录同步回归；Testcontainers PostgreSQL 验证隔离/并发/回滚/撤销及带数据 V2→V3。独立打包应用启动和重启 smoke 全通过，包括持久化会话、学校会话缺失 409、退出后 401。开发中修复旧响应断言与 Mockito 重设已抛异常 mock 的问题后复跑成功。真实库只读检查 V2、8 条课程/1 owner，未执行 V3。
- Follow-ups: 真实学校认证/许可未在本次验证；验证码与特定上游错误码、生产 TLS/代理、多节点凭证/分布式限流、会话归档、设备管理 UI、历史记录人工核验迁移仍需后续工作。真实数据库 V3 在用户启动新版时执行。Mock 验证不代表真实学校登录通过。


## 2026-11-17 — 教务 API 离线提取、编目与受控集成

- Request: 实现本地 JavaScript AST API 提取、可追溯 Catalog、受控通用 Client、只读示范和草稿门槛，避免人工复制及未经验证批量接入。
- Clarifications: None required。实际源码缺失，不从学校下载；复用已有学期/教学项目契约，不猜测校区/教室/考试请求。
- Scope: 仅离线提取工具及 academic 内小范围复用；保留上一阶段未提交修改，未修改认证 Client/签名协议/数据库结构/真实学生数据或用户已暂存 CI。
- Change chain: 本地 JS → Babel parser/traverse → 作用域/静态参数证据 → 去重目录 → 人工证据/权限审核 → 草稿 → 白名单操作 → 已有会话配对 Client → 学期 Adapter → 受 Bearer 保护的只读 Controller。
- Files: scripts/academic-api 下工具、测试、锁文件与 reviewed.json；docs/academic-api-catalog.md/json、academic-api-toolchain.md；新 AcademicOperation、AcademicSemesterAdapter、AcademicSemesterResponse、AcademicContextService、AcademicContextController；修改 AcademicHttpClient、AcademicScheduleClient、AcademicConfiguration、ApiExceptionHandler；新 AcademicClientTest、扩展 AcademicLoginIT；.gitignore 增加本地源码/草稿/依赖/构建日志忽略。
- Decisions: 无原始学校 JS，所以真实 AST 发现为 0；已有集成单独登记 4，角色依据仅表示已审计学生调用流。自动提取最高 MAPPED，不升级 VERIFIED；人工登记哈希校验防证据漂移。仅经审核只读学生接口+授权脱敏样例才能生成 DTO 草稿，当前仅生成学期 REVIEW 清单。新统一 Client 严格操作/参数白名单、同会话 token/secret 配对、每分钟默认 120 次预算，无自动重试；原算法及编码不变。
- Verification: Node 24.19.0 下 14 项测试通过；CLI 实际生成两种目录（files=0/discovered=0/reviewed=4）和受限草稿清单。Java 21 clean verify BUILD SUCCESS，36 单元+35集成=71，0失败/错误/跳过；新本机 Mock HTTP/Adapter/上下文接口测试及原签名、认证、课表、多用户测试全部通过。格式与 git diff --check 通过。开发中发现 Windows 换行导致审计哈希不匹配，改为对真实文件字节哈希后重新生成并验证。没有真实学校请求。
- Follow-ups: 提供授权原始 JS 后实际运行发现、审查 UNKNOWN；校区/教室/考试参数与响应、学校授权条件、跨 chunk 分析、生产多节点限流仍待补充。单样例草稿不推断字段必填/类型。人工审查后才加入正式模块；未提交/推送。


## 2026-11-17 — 四个手动抓包只读契约集成与未验证教室隔离

- Request: 最初请求空教室模块；用户随后明确调整为校区/教学楼、个人培养方案、空校历及个人成绩四个已手动观察接口，不能声称完成空教室业务。
- Clarifications: 用户补充四个路径的请求/响应字段契约；没有原始响应文件。采用该手动观察说明，合成脱敏夹具只作 Mock，实际 Java 学校联调未执行。
- Scope: 复用原 HTTP/签名/会话/安全链；新增四个业务解析和五个 GET 入口；无新表、无真实数据修改、无 Git 提交推送。前段已实现的未知教室/占用草稿继续关闭真实访问，不计入完成业务。
- Change chain: Bearer → 当前用户学校会话 → AcademicReadService → AcademicReadClient → 原 postSession/签名/信封解码 → 四个 Adapter → 最小化 DTO；学校拒绝清理当前设备并返回重新认证。
- Files: docs/four-read-integration.md 列出完整生产/测试文件和保留草稿；docs/four-read-capture-evidence.md 记录来源；Catalog/tool registry 区分手动观察、Mock 与真实联调；新 AcademicReadClient/Service/Controller、CampusController、4 个 Adapter、AcademicValueReader、AcademicReadModels；更新 AcademicOperation/HttpClient/异常映射与课堂草稿路由；AcademicReadAdaptersTest、AcademicLoginIT/AcademicClientTest/AppAuthenticationIT 和脱敏夹具。
- Decisions: 一个明确四方法的 Client 避免重复组件；校区 code/id 独立，missing buildings 标未知；方案树和未知子结构保留 JsonNode；BigDecimal+原文+解析状态处理数值，布尔不把未知当false，scoreText 不强制数值，校历空数组成功。个人数据不缓存/落库，身份不可由查询参数切换。建筑仅启用已观察 authorized=false；其余教室路径不启用。修正统一 HTTP 超时分类并保留小数精度。
- Verification: Java21 clean verify BUILD SUCCESS：48单元+38集成=86，零失败/错误/跳过；Node15项通过。原签名/认证/课表/隔离回归保留，新字段映射、空数组、树、成绩组件、日志脱敏、A/B会话隔离、学校拒绝后重新认证和应用课表保留均通过。实际本机延迟HTTP验证超时。格式和diff检查通过；无真实学校请求。开发期间注释标签整理造成多余空行已撤回，原认证/签名源码无diff。
- Follow-ups: 原始抓包文件/完整方法、非空假期元素、分组关联/枚举、考试成绩组成字段及完整错误码尚未知；需用户本人主动执行Java真实联调。学校面向第三方服务许可需确认；空教室真实业务未实现。

## 2026-11-17 — 四项教务查询的本地测试页面

- Request: 用户需要在前端直接测试新增的四项只读功能。
- Clarifications: None required；复用现有 /academic 登录入口及受当前用户会话保护的 API，不新增认证或学校协议。
- Scope: 补齐校区/教学楼、培养方案、校历假期、个人成绩页面入口，保留登录与课表同步；不改 Java 业务、数据库、签名或权限，不提交推送 Git。
- Change chain: 本人手动点击 → 内存 Bearer / 同源 GET → 已有 Controller/Service/Client/Adapter → 表格或保留层级的 JSON 展示；退出/失效 → 中止待完成请求、递增会话代次、清空个人结果。
- Files: src/main/resources/academic-ui/login.html 提供四个结果区域与学期/校区控件；同目录 app.js 复用认证、按需请求、处理错误与安全文本渲染；scripts/academic-ui.test.mjs 提供本机浏览器 Mock 验收；docs/four-read-integration.md 增加页面操作与测试命令；本文件记录交付。
- Decisions: 每次仅执行一个显式查询，不轮询、不自动重试；校区下拉筛选已返回数据；校历可读取当前学期或输入 ID；未知结构用可展开文本保留而不推断字段含义。成绩保留原文与转换标记，不计算学校公式；不使用浏览器持久存储；退出立即清除数据并忽略迟到响应。登录成功但同步失败时仍允许只读查询。
- Verification: Node 语法检查与 git diff --check 通过；Edge 无头浏览器 6 项测试全部通过，覆盖四项展示、动态学期/项目、空结果、HTML 注入防护、未登录门禁、超时无重试、过期清理、退出竞态及移动端布局；已检查合成数据截图。Java21 mvnw.cmd clean verify：86 项通过、0失败/错误/跳过。首次 clean 因运行中的 jar 被 Windows 占用失败，使用已有停止器关闭应用后完整重跑通过。浏览器测试仅独立本机 Mock，Java 测试继续使用 Mock/Testcontainers，没有真实学校请求。
- Follow-ups: 本人真实账号联调需用户在页面主动操作；非空假期、分组关联与成绩组成的未知字段维持上一阶段限制。此页面是本地验收入口，没有实现空教室计算。

## 2026-11-18 — 单日教学楼占用与连续空闲节次

- Request: 实现单楼单日占用、连续空闲节次与楼层/容量/类型筛选，提供标准化 API 和本地测试入口。
- Clarifications: 用户补充 occupancy/search 的单日 end_date 空字符串和单间教室响应；明确以前一条已确认的 0 空闲、1 非空闲及 12 节时间表为准。完整 63 间响应未提供，批量测试明确为合成数据。
- Scope: 扩展已有 academic/classroom 组件和页面，新增集中时间配置及 DTO；保留未验证旧分页/房间草稿门禁，不修改认证签名、数据库或用户暂存内容，不提交推送。
- Change chain: 当前用户 → 学校会话 → 单次带签名表单请求 → 原信封解码 → 每日 Adapter → 内存连续位图与元数据筛选 → 标准化 JSON/页面；拒绝凭证清理当前设备学校会话。
- Files: docs/classroom-availability.md 含完整文件清单、调用契约与验收；docs/classroom-daily-evidence.md 和单教室 Fixture 记录用户证据；AcademicClassroomAdapter/Client、AcademicHttpClient/Operation、ClassroomController/Service/AvailabilityService 扩展实现；DailyRoomOccupancy、UnitAvailabilityQuery、RoomOccupancyResponse、ClassroomTimetable 和 classroom-times.properties 新增数据/配置；ClassroomFixtures/DailyClassroomTest 及已有 HTTP/集成测试覆盖边界；本地 HTML/JS 和浏览器测试增加使用入口；Catalog 人工审查条目更新为 9 项。
- Decisions: end_date 空值仅对已观察操作字段开放；building ID 与 code 不混用；一批数据只查一次，无缓存及逐房间请求；单节/连续范围必须全部为空闲；未知编码单列 unknownRooms；未知筛选元数据排除并计数；空返回与业务失败分开；日期/节数结构错误拒绝；时间未确认时不提供实际时间、语义未确认时不提供 AVAILABLE。响应说明查询时刻、系统覆盖和物理开放限制。
- Verification: Java21 clean verify：104 项（64 单元、40 集成）全部通过；浏览器 Mock 7 项通过；离线工具 15 项通过；格式和 diff 检查通过。一次离线 CLI 测试从仓库根启动导致路径失败，改用既有 npm --prefix scripts/academic-api test 后通过。学校真实接口未调用；原认证和签名文件无 diff。
- Follow-ups: 用户本人真实 Java 联调、完整 63 间抓包、学校业务过期码、临时调课/考试/预约覆盖、全量目录与物理开放情况仍需确认；正式第三方服务授权条件沿用之前限制。

## 2026-11-18 — 培养方案递归课程与授权详情

- Request: 完善方案课程树、课程详情及空替代课程展示，复用现有教务组件。
- Clarifications: None required；采用用户提供字段契约与课程示例，原始完整抓包未提供。
- Scope: 扩展现有 Read Client/Service/Controller/Adapter/DTO 和页面，增加一个受控学校详情操作；认证、签名、数据库不变，无 Git 提交推送。
- Change chain: 当前学校会话 → my-plan → 递归分组/课程 DTO → 页面三类视图；点击课程 → 后端重新读取本人方案并核对课程 ID → 从方案取得 plan_type → course-detail → 递归详情 DTO。
- Files: docs/academic-plan-integration.md 列出变更文件、状态、API、DTO 示例；AcademicReadModels/AcademicTrainingPlanAdapter/AcademicReadClient/AcademicReadService/AcademicReadController/AcademicOperation/ApiExceptionHandler 扩展解析和权限；新增 AcademicPlanTest 和两个明确合成的 JSON Fixture；扩展 AcademicClientTest/AcademicLoginIT；更新页面 JS、浏览器测试和 Catalog。
- Decisions: 保留原 courseGroups 字段并新增 courseTree，避免破坏已有消费者；顶层为空时仍保留嵌套课程；父子学分不相加，BigDecimal 和 compulsory/remark 原意保留。详情验证使用同一学校会话，不接受用户覆盖 plan_type，不按课程编码匹配课程 ID；非本人课程 403 且不调用学校详情。未知详情类型保留 content，缺失 textarea 内容显式标记；递归有深度/节点预算。替代数组空则显示暂无，不推断关系。按需查询无跨用户缓存。
- Verification: Java21 mvnw.cmd clean verify BUILD SUCCESS，109 项（68 单元、41 集成），零失败/错误/跳过；8 项浏览器 Mock 测试与15项离线工具测试通过；Java格式、JS语法和diff检查通过。测试包含本人/他人课程HTTP权限、服务端type取值、嵌套课程、学分精度、缺失/未知详情、失效会话与超时传播；原课表/成绩/教室回归通过。没有真实学校请求。
- Follow-ups: 两个接口实际 Java 学校联调未执行；完整原始抓包、非空替代关系字段及学校完整错误码未知。详细规则见交付文档。

## 2026-11-18 — 真实培养方案缺失顶层课程字段修复

- Request: 使用用户真实解码文件定位解析错误，确保 4 个一级类别与 95 门课程无丢失。
- Clarifications: 文件实际位于 D:/下载文件/aust_my_plan_decoded.json 和用户 Downloads 的详情 JSON，仓库目标路径初始不存在；按用户要求原样复制到 tests/fixtures/academic，并核对字节一致。
- Scope: 仅修复 AcademicTrainingPlanAdapter 顶层 plan_courses 的存在性规则；保留所有已存在字段的类型校验及嵌套递归边界。不改公共 Reader、DTO、认证、签名、数据库或页面，不提交推送。
- Change chain: 真实解码文件 → 旧 Adapter 复现 SCHOOL_READ_RESPONSE_INVALID → JSONPath $.plan_courses 实际 MISSING、旧规则必须 Array → 针对缺失字段允许无顶层课程 → 原递归树完整映射；另经本机签名 HTTP/Base64 信封回归验证。
- Files: AcademicTrainingPlanAdapter.java 修复；AcademicRealPlanTest.java 新增真实样例及负例；AcademicClientTest.java 新增信封回归；tests/fixtures/academic 两份用户解码文件；docs/academic-plan-real-regression.md 记录根因和边界；Catalog/registry 更新证据来源和哈希。
- Decisions: 数据本身未出现被怀疑的非法字段；缺少顶层独立课程不影响分组内课程。仅 missing 合法，显式 null/object/string/number 仍拒绝，非法嵌套数组也拒绝。字符串ID、0和0.75学分原样处理；原始分组JSON和标准化树逐字段验证。测试加载器采用与生产一致的 BigDecimal 设置，避免 DoubleNode/DecimalNode 类型差异导致误报，并未修改生产精度策略。
- Verification: 修复前真实文件测试稳定失败于 AcademicValueReader.array / AcademicTrainingPlanAdapter.adapt；修复后 4 一级类别、17 分组、95 课程逐字段验证通过。Java21 clean verify：112 项（71 单元、41 集成）全通过，零失败/错误/跳过；15项离线工具测试、格式/diff检查通过。Mock HTTP完整信封验证成功；无真实学校请求，两份源文件与复制文件字节一致。
- Follow-ups: 用户刷新后主动复测实时学校查询；非空替代课程关系及完整学校错误码仍未知。此次样例对应数据没有丢失。


## 2026-11-18 — 第二课堂独立认证与只读业务模块

- Request: 基于用户完整任务说明实现独立Java第二课堂模块，含认证、会话、活动/组织、成绩单、配置、班级/专业排名、测试与文档。
- Clarifications: None required；实际工程位于D:/AustAI/backend-java/backend-java。采用用户手动抓包说明，不编造未知协议；默认关闭真实访问，未知枚举原值保留。
- Scope: 新增第二课堂模块及V4；复用原身份/权限/数据库/Flyway/错误/登录限流，提取共享有界HTTP基础组件。保留所有已有未提交工作；无Python/移动端、无学校写操作、无Git提交/推送。
- Change chain: 应用Bearer → Controller → Auth/Read Service → 当前内部用户 → 独立JWT/Repository → 平台Client → 严格Adapter → 最小DTO；登录经过/token→my-info→身份验证→AES-GCM→原子upsert；401按generation失效。
- Files: docs/second-classroom-delivery.md逐项列出6个既有文件修改和27个新增文件及角色；包含18个模块Java类、共享SchoolHttpTransport、V4、3个测试类与4份文档；本文件追加交付记录。
- Decisions: 独立code/data信封、原始JWT Authorization、双层params精确回归；密码不保存、不重试。AES-256-GCM使用环境密钥与随机nonce及owner/school AAD，无默认密钥；单用户单绑定，旧401不覆盖新登录。仅支持排名9/10和scoreStatus0；活动三接口认证待确认，匿名上游请求不自动追加凭证。原值/BigDecimal/解析状态及同名组织ID保留；peer学号脱敏、无个人共享缓存。密钥缺失不影响原教务启动但禁止存取第二课堂凭证。
- Verification: 最终Java21 Maven verify BUILD SUCCESS：183项（123单元+60集成），0失败/错误/跳过；新增71项（52单元+19集成），原112项全部通过。先前clean verify也通过；最终新增双用户/日志用例后重新全量verify。格式检查、diff检查通过。初次打包遭运行JAR占用，已有停止器释放后重跑；一次临时脚本编码错误已修复。全部学校请求Mock，本机PostgreSQL容器验证V4。恢复8080应用health=UP，本地V3→V4迁移前后2用户/16课表不变。
- Follow-ups: 学校真实联调未做；活动认证、动态日期、特殊字符密码完整抓包、JWT业务过期码及复杂字段/枚举待补齐。多副本限流、指标仪表盘、缓存、密钥轮换工具待实际规模驱动。IDEA运行与私密环境变量配置详见architecture；本地第二课堂默认仍关闭。

## 2026-11-18 — 第二课堂本机测试界面与专用启动器

- Request: 用户要求可以直接操作的第二课堂测试界面。
- Clarifications: None required；扩展现有 /academic 本地页面，复用已有应用登录和第二课堂API，不添加手机端或新的认证协议。
- Scope: 增加独立第二课堂登录、个人信息、活动/详情、组织、成绩单、两类排名、配置和删除授权；提供本机专用启动器，用户明确点击后才发起学校请求。无Git提交推送。
- Change chain: 本机启动器 → Windows DPAPI保护的稳定随机AES密钥 → 现有Java服务；页面应用登录 → 自动填入当前学号 → 独立第二课堂密码登录 → 当前用户只读API → 安全文本/表格 → 退出清空、取消并忽略旧响应。
- Files: src/main/resources/academic-ui/login.html 增加入口/表单/查询区；app.js 增加安全展示、分类错误、20秒超时和204处理；scripts/local-app.ps1 增加显式EnableSecondClassroom及DPAPI密钥管理；工程根Start-SecondClassroom.cmd和D:/AustAI/Start-SecondClassroom.cmd提供一键启动；scripts/academic-ui.test.mjs扩展浏览器Mock；scripts/second-classroom-launcher.test.ps1验证密钥行为；docs/second-classroom-api.md/architecture.md增加使用说明；本文件记录交付。
- Decisions: 应用Bearer只在浏览器内存，学校JWT只由后端管理；不复用教务密码，发送后清空输入；学校403/409不误清应用登录；所有HTML介绍仅文本展示。专用启动器明确启用真实第二课堂访问；通用启动器维持关闭，DisableLive优先。随机密钥保存在LOCALAPPDATA的Windows用户加密文件中，不写入仓库或明文日志；损坏密钥拒绝静默替换。
- Verification: Edge无头浏览器10项全部通过（新增第二课堂全操作/隔离测试），检查合成页面截图；本机密钥5项检查通过（32字节随机、加密保存、稳定重载、环境变量优先、损坏拒绝）。JS/PowerShell语法、git diff --check通过。Maven verify 183项全通过（123单元+60集成），0失败/错误/跳过。服务已恢复8080，health=UP，HTTP确认新表单和排名按钮存在；所有自动测试仅Mock，未向学校发送真实登录或查询。自动打开浏览器被执行策略拦截，改交付可点击本地链接，没有绕过策略。
- Follow-ups: 用户在 http://127.0.0.1:8080/academic#second-section 先登录应用再独立授权第二课堂进行真实联调；上游编码、活动认证及业务错误码的原有待确认项不变。专用启动器会重启本机服务，页面需重新登录。

## 2026-11-18 — 第二课堂活动/组织真实拒绝排查与修复

- Request: 用户反馈活动列表、详情、组织均出现“核对账号密码”的业务拒绝，要求核查原因并解决。
- Clarifications: None required；根据用户当前故障进行有限只读真实对照，使用本机唯一ACTIVE绑定，不提交密码、不调用写接口、不保存原始响应或凭证。自动化测试仍全部Mock。
- Scope: 修正三个Operation认证、Service会话路由与活动默认参数组合；更正页面误导文案，补充安全诊断及契约文档。教务协议、用户表/迁移、密钥和JWT不变，无Git提交推送。
- Change chain: 当前应用用户 → sessions.require/execute → 对应JWT → 原始Authorization → 完整活动参数 → 上游code/data → 严格Adapter → DTO；业务错误只记录固定operation与有界数值code。
- Files: SecondClassroomOperation.java/SecondClassroomReadService.java启用三个会话读取并补齐默认筛选；SecondClassroomHttpClient.java增加不含URI/msg/凭证的诊断；academic-ui/app.js/login.html更正提示；SecondClassroomHttpTest.java/SecondClassroomIT.java及scripts/academic-ui.test.mjs补充回归；docs/second-classroom-api.md/architecture.md/api-catalog.md更新当前契约，新docs/second-classroom-read-auth-fix.md记录精确证据。
- Decisions: 实测三个匿名请求均HTTP200/code10001；详情/组织带JWT立即code0；列表最小参数及仅增加sortType仍10000，完整已抓包组合（无日期）code0。不猜某个单字段唯一必填，不硬编码activityTime；显式参数覆盖默认组合。10001尚未扩展为所有接口的自动失效枚举，保持HTTP401既有失效逻辑。未知code仍安全失败。
- Verification: 真实对照9次GET，加实际修改后Java HttpClient+Adapter三次GET，活动10/详情1/组织166全部解析成功；仅输出结构和数量。Java21 Maven verify190项（125单元+65集成）全通过，0失败/错误/跳过；浏览器11项通过。回归覆盖原始JWT、未绑定拒绝、默认参数/显式覆盖/无默认日期、三个路径401会话失效、日志及页面脱敏。格式/JS/diff检查通过（一次Google格式二次规范化后通过）；一次Maven属性因PowerShell未引用被拆分，修正引用后正常执行。修复应用8080已重启，health=UP，新页面提示HTTP验证通过。
- Follow-ups: 用户刷新并重新登录应用，检查已保存第二课堂授权后复测。活动日期动态规则、每个筛选字段必要性、平台完整业务失效码及其他接口的真实联调仍未确认；本次三接口成功不推断其他接口。需按真实规模补充分布式限流等既有生产治理事项。

## 2026-11-18 — 活动列表直接打开详情与空ID门禁

- Request: 用户反馈详情仍出现旧拒绝提示，随后明确没有输入活动ID。
- Clarifications: 用户确认未填ID。现有后端日志出现DETAIL/code10000，但未保留请求ID，不能将这些历史失败直接归因为空ID；旧JS也已有空值拦截。当前HTTP返回新提示且Cache-Control=no-store，旧标签页状态未直接读取，不能声称缓存已证实。
- Scope: 改进本地详情选择交互，无Java业务/协议/数据库变更，无真实学校调用、无Git提交推送。
- Change chain: 当前用户 → 查询活动列表 → 对应行查看详情 → 自动填写学校返回的活动ID → 原第二课堂详情API；手动输入空/无效时禁用按钮，保留发送前二次校验；退出清空活动ID。
- Files: academic-ui/login.html增加操作说明及脚本版本查询串；academic-ui/app.js增加行内详情入口与有效ID门禁；scripts/academic-ui.test.mjs支持带版本脚本URL并验证空ID零请求、精确列表ID与详情展示；docs/second-classroom-architecture.md补充操作路径；本文件记录。
- Decisions: 直接从返回列表选择，避免用户猜ID；不把历史BUSINESS失败断定成密码或ID错误，不放宽后端校验。脚本版本串帮助重新加载页面取得当前实现，不声称会替换已打开标签页内存中的旧代码。
- Verification: 浏览器Mock12项全部通过，0失败；JS语法及git diff检查通过。此次仅资源/文档更改，未重复运行无改动的Java测试；通过启动器重新打包并恢复8080，实际HTTP确认新版页面和直接详情逻辑，health=UP。上一阶段190项Java回归记录继续有效。
- Follow-ups: 用户刷新页面重新登录应用，检查已有第二课堂授权后按列表行查看详情；如特定有效ID仍失败，需提供该ID以定位对应学校code10000原因。


## 2026-11-18 — 第二课堂业务查询、确认报名和取消申请

- Request: 按最新用户完整任务扩展现有 Java 第二课堂模块及手机浏览器页面，严格以抓包证据为界。
- Clarifications: None required；目标工程在 D:/AustAI/backend-java/backend-java。本次指令明确 POST form，因此替换旧登录 query-body 协议；真实联调未执行。
- Scope: 新增我的活动/参与状态/诚信规则/申诉空页/通知/开关查询，确认报名与取消申请、V5 防重、配置缓存、前端操作与测试。不改原教务业务，不新建 Python 或原生手机工程，不提交 Git。
- Change chain: 当前应用身份 → 独立学校会话 → Service 预检 → PostgreSQL 原子防重 → 单次学校 POST → 独立参与状态回查 → 页面刷新；学校401按凭证版本失效。UNKNOWN/PENDING 保留锁，不能以新请求绕过。
- Files: docs/second-classroom-completion.md 列出全部修改/新增文件与职责；新增 MemberService、ActivityService、MemberController、OperationRepository、V5、WorkflowTest；修改独立 Client/Codec/Adapter、AuthController、SessionService、ReadService、统一错误、页面及现有三类测试；旧四份文档指向最新报告。
- Decisions: 状态原值保留，取消回执不当成审核完成；报名材料必须明确为空数组，否则拒绝；确认前后分别读取详情。未证实的资格枚举交由学校裁定并明确显示未知，不虚构黑名单状态/全校排名/写接口。学校业务原因只对当前用户以安全文本显示，不记录日志。学校配置按身份/凭证版本缓存5分钟。非空申诉记录结构未确认时明确报错，不静默丢字段。
- Verification: Java21 Maven verify BUILD SUCCESS：207项（134单元、73集成）0失败/错误/跳过；包含V5新建与历史升级、重复请求、材料门禁、未知提交锁、回查失败、取消状态1/2/999、动态规则、配置缓存与原模块回归。浏览器13项、原离线工具15项通过；JS语法、Java格式、diff检查通过。初轮数字学时旧断言已按兼容要求更新为正向精度测试；一次旧JAR占用导致打包失败，使用已有停止器后重跑通过。没有学校真实请求。
- Follow-ups: 详见最新报告：非空报名材料/申诉/附件对象/流程模板、资格完整枚举、黑名单成员状态、通知跳转规则、校方业务Token失效码、真实授权联调；UNKNOWN对账目前需受控人工核实，尚无自动任务或管理页面。已有页面为响应式本地测试入口，未声称完整原生App或企业运维能力已交付。
## 2026-11-19 — 公告入库与增量更新 V1

- Request: 持久化133条真实公告、幂等更新、附件与历史版本、内部导入及公开查询、可控增量流程。
- Clarifications: None required；复用现有Boot4.1.2/Java21、JDBC、Flyway和安全配置。
- Scope: 新增notice包、V6、测试、文档及独立8081启动器；未重组或停止8080教务/第二课堂服务。Python新增导入与增量入口，原爬虫保持兼容。
- Change chain: Crawler -> Python DTO校验/分批重试 -> 独立服务密钥过滤器 -> Java事务Service -> PostgreSQL来源锁/唯一键/附件/旧版本 -> 公开查询DTO。
- Files: notice/NoticeDtos.java、NoticeRepository.java、NoticeService.java、NoticeController.java、NoticeSecurity.java；V6__campus_notices.sql；SecurityConfiguration.java公告GET权限；application.properties密钥占位；pom.xml可配置artifact-name；NoticeIT.java/NoticeNormalizationTest.java/history.json；scripts/notices-local.ps1；docs/notices-v1.md。D:/AustAI/notice_crawler/import_client.py、pipeline.py、tests/test_import.py；notice_delivery脚本与日志为验收证据。
- Decisions: 业务hash排除观察时间/别名，空白与附件排序规范化；失败快照不覆盖正文附件；来源内事务锁序列化身份升级，数据库唯一约束兜底；批次原子回滚；只保存文本和链接，不下载附件。可信身份不从路径数字猜测。无人值守任务未启用，DPAPI服务密钥不入库/Git/日志。
- Verification: 最终Java verify 220项（137单元+83真实PostgreSQL集成），Python44项，全部0失败/错误/跳过。实际V6成功；第一次INSERT133，第二次UNCHANGED133，最终构建再次UNCHANGED133；实际DB133公告/213附件/0版本。标题和正文逐条比对一致。HTTP列表200/详情200/非法分页400/不存在404/未授权导入401。真实增量三次失败均在学校连接/robots或首页TLS，0页，未调用导入API，不声称实时增量完成。
- Follow-ups: 网络恢复后重跑增量；生产迁移备份/服务密钥轮换/任务JSON备份与告警；未知URL别名不自动合并。启动器使用8081最终JAR；默认构建JAR曾因8080占用无法repackage，改用独立artifact，保留原服务。

## 2026-11-20 — 校园数据平台 V1

- Request: 在现有公告链路交付学院目录、可恢复增量、公开分页查询和 Agent 接口契约。
- Clarifications: 无需确认。官网教学单位目录提供 23 个正式链接。创新创业学院作为独立公告来源，学院外键为空。
- Scope: 扩展现有 V6 公告数据、独立 8081 服务和采集流程。保留原公告查询及课程与认证入口。
- Change chain: 官网 → Python 断点及 DTO → Java 服务令牌与事务 → PostgreSQL → 公共目录、查询及扫描覆盖状态。
- Files: docs/campus-data-v1.md 的文件表列出 V7、V8、college 和 notice 包、公开路由白名单、时效配置、集成测试、脚本和采集改动。
- Decisions: Flyway 管理所有数据库迁移。Python 的 checkpoint.json 是唯一恢复状态。扫描成功水位按近期和完整分别跟踪。已有 URL 和可信身份双约束保障幂等。学院 code 使目录种子重放保留改名与停用。
- Verification: Java 225 项、Python 52 项通过。V7/V8 在现有库成功执行。历史重导 133 条未变化，库内 23 学院、133 公告、213 附件。HTTP 200/400/404 和 coverage 已验证。真实两页增量扫描 40 条，0 新增、26 更新、14 未变化，重放 40 未变化。
- Follow-ups: 完整历史扫描、任务计划和其他学院公告站点仍待接入。19 条实际更新仅为空白差异，原快照保留在版本表。

## 2026-11-20 — 校园公告多来源与自动同步 V1.1

- Request: 在 V1 上接入三个真实学院来源、独立周期与断点、覆盖状态及正文版本改进。
- Clarifications: 无需确认。三所优先学院均有官方通知公告栏目，创新创业学院保持独立。
- Scope: 来源登记与状态、现有爬虫和 Java 公告流程、Windows 调度、回归测试及运行文档。
- Change chain: 外部调度 → Java 私有配置 → Python 来源锁、断点与退避 → Java 批次写入及扫描结果 → PostgreSQL → 公共查询与覆盖。
- Files: docs/campus-data-v1.1.md 列出迁移 V9/V10、四个 notice 类、两组 Java 测试、两个 PowerShell 启动脚本以及 Python 采集、调度和样例文件。
- Decisions: 单机共享状态根目录保证同一来源互斥。近期与完整覆盖有独立水位。公开错误使用枚举。正文保留原格式，比较忽略明确的排版差异，保留有语义的标点、数字与表格边界。PDF 公告保存官方链接。
- Verification: Java 229、Python 60 均全通过。V9/V10 在实际库成功。新来源历史 214、23、7 条，重导均未变化。近期同版本实测 60 条均未变化。任务计划程序首次自动深扫创新创业学院 7 页 133 条，退出码 0。8081 最终构建健康及覆盖接口确认可用。
- Follow-ups: 电气学院一条跨站置顶引用按来源边界跳过。当前机器依赖登录用户、Java 8081 与 PostgreSQL 可用。多执行主机需引入跨主机锁。
