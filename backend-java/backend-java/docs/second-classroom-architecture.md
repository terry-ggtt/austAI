> 本阶段扩展与最新边界请看 [第二课堂扩展交付与验收](second-classroom-completion.md)。下文保留上一阶段记录。

# 第二课堂工程架构与运行

## 系统位置

手机端 → 现有 Spring Security/AppTokenFilter → 第二课堂 Controller → Auth/Read Service → 当前用户 Session Service → PostgreSQL加密会话 → Client → 学校 → Adapter → 最小业务DTO。
Java负责认证、持久化和业务，未新增Python服务或移动端。

登录链：已有应用登录 → 校验输入学号等于应用身份 → 检查加密密钥 → 单次POST /token查询参数登录 → 读取data.access_token → 原始JWT请求my-info → 校验schoolId=10361、code一致、id及name存在 → AES-GCM加密 → 原子upsert → 返回Profile。
JWT payload不用于验证身份，不推算有效期，不刷新、不生成学校JWT。密码只在这条调用链临时存在；Java字符串不能保证立即内存擦除，但无字段缓存、持久化或日志引用。

## 复用与隔离

- 复用原用户表、应用Bearer认证、传输HTTPS约束、登录IP限流、JdbcTemplate/PostgreSQL、Flyway、Clock、ApiError。
- 原HTTP实现只存在教务专用版本，无法直接复用签名/信封。提取 `common/http/SchoolHttpTransport` 供两模块使用相同的5秒连接超时、禁重定向与2MiB订阅器。教务协议、签名、Token/Secret及业务解析保持原逻辑。
- 第二课堂HttpClient独立负责code/data信封、params编码、原始Authorization、text/plain JSON和gzip。Jackson3使用USE_BIG_DECIMAL_FOR_FLOATS和FAIL_ON_TRAILING_TOKENS。
- 成功直接DTO、失败统一ApiError；未知字段不直接将整个学校JSON发送给客户端。
- Repository将账号关联与唯一当前会话合成一张表，减少第一阶段不必要连接；后续若需历史绑定再拆表。

## 密钥、迁移与并发

`V4__second_classroom_sessions.sql` 新表含 user_id外键、固定school_id、student_code、external_user_id、encrypted_token、status、created_at、verified_at、generation及最小Profile。
user_id主键，学校/学号与学校/外部ID唯一约束；不保存政治面貌、民族、手机号、邮箱、明文密码或排行资料。
状态为本地 ACTIVE/INVALID，不是自创学校业务状态。INVALID清空密文。last verified只在成功身份校验后更新。
数据库使用已存在的Flyway自动迁移及Hibernate validate，不使用自动建表。

AES-256-GCM：随机12字节nonce、128位认证tag；AAD绑定模块+学校+内部用户ID，防止跨用户复制密文。存储 `v1.<base64 nonce>.<base64 ciphertext+tag>`。
密钥为环境变量提供的base64 32字节随机值，无默认生产密钥；未配置时模块无法进行凭证操作，但原教务模块仍可启动。
登录保存前先完成所有网络/身份验证，DB单条upsert原子更新。每次登录生成新generation，401仅按user_id+generation失效，避免迟到失败破坏新会话。
一个内部用户共享一个第二课堂绑定。删除本地绑定不影响应用Bearer或教务会话，也不能撤销上游JWT。
密钥轮换目前需要先删除第二课堂会话并要求用户重新授权，尚无多密钥迁移工具；备份恢复需妥善保存对应密钥。

## 稳定性与取舍

- 完整响应超时15秒，包括响应体读取；网络连接5秒。压缩和解压后的内容均限制2MiB，gzip不会无限展开。
- 默认每进程120上游请求/分钟，学校调用失败也消耗预算；入口登录复用已有每IP默认10次/分钟限制。
- 不自动重试任何操作，尤其密码登录/认证失败/业务失败；牺牲少量临时故障恢复，避免重复认证及放大上游负载。若后续有实测证据，可仅对幂等GET临时网络故障加入有界退避。
- 不缓存个人数据或排名，不持久化其他学生信息；配置/组织第一阶段同样实时查询。更高流量时优先增加学校级配置缓存，再按真实权限设计活动缓存。
- 现有限流为单进程，多副本部署需入口集中限流或Redis预算。项目当前没有Redis依赖，不为本任务额外引入基础设施。
- 错误均为安全分类，不记录URI/原始响应/个人明细。保留未知业务状态和未知字段名便于演进，不自动放宽结构类型校验。
- 不把403或任意业务code当成失效；仅已明确的HTTP401标记本地会话失效。业务过期码补齐后再扩展。
- HTML介绍、附件、头像和联系人子结构视为不可信内容；服务端不抓取任意外部URL，不自动执行HTML。
- 生产接入APM/代理时必须禁用上游登录URI查询、Authorization和请求体采集；应用默认关闭Tomcat访问日志及JDK HTTP日志，运维不可启用wire logging。
- 当前没有独立指标仪表盘/分布式限流/自动刷新/多密钥轮换工具；沿用已有健康检查与分类API错误，不能将第一阶段实现当作已完成大规模生产治理。

## IDEA 启动

1. 打开实际 `D:/AustAI/backend-java/backend-java/pom.xml`，选择JDK21，加载Maven。
2. 使用现有PostgreSQL配置；环境变量 `AUST_DB_PASSWORD` 必填，其余沿用 `AUST_DB_URL/AUST_DB_USER/AUST_PORT`。
3. 本地运行 `BackendJavaApplication`，profile为local，默认绑定127.0.0.1；若先用已有教务登录获取APP_TOKEN，需显式设置 `AUST_ACADEMIC_ENABLED=true`。
4. 第二课堂只有本人主动联调时设置 `AUST_SECOND_CLASSROOM_ENABLED=true`。配置 `AUST_SECOND_CLASSROOM_TOKEN_KEY` 为密码管理器生成并妥善保存的base64 32字节随机密钥；不要复制测试中的全零测试密钥，不写入Git或共享IDE配置。
5. 可选 `AUST_SECOND_CLASSROOM_REQUESTS_PER_MINUTE` 默认120；原 `AUST_LOGIN_PER_MINUTE` 默认10。
6. 应用启动自动执行V4；先检查 `/actuator/health`，再按API文档调用。本地测试页面已加入第二课堂区域：`http://127.0.0.1:8080/academic#second-section`。先登录应用，再独立授权第二课堂。
7. 缺密钥时登录返回KEY_UNAVAILABLE；未启用真实外呼返回DISABLED。通用启动器默认关闭第二课堂外呼；`Start-SecondClassroom.cmd` 专门启用本人手动测试。

PowerShell构建验证：
```powershell
$env:JAVA_HOME = 'C:\Users\gtr\.jdks\openjdk-21.0.2'
.\mvnw.cmd verify
```
Docker Desktop必须运行，集成测试用Testcontainers PostgreSQL17临时容器；测试学校请求只走127.0.0.1 Mock或Mockito，不使用真实学校账号。
现有启动器占用输出jar时先运行Stop-AustAI.cmd；验证完成再Start-AustAI.cmd，或由IDEA启动。停止器保留数据库。

## 测试与文件交付

详细执行结果和完整文件清单见同目录 `second-classroom-delivery.md`。

## 本地测试界面（2026-11-18补充）

双击 `D:/AustAI/Start-SecondClassroom.cmd` 或工程目录同名启动器。它先停止旧的本地应用，再启用第二课堂访问并打开现有测试页面。
首次运行使用安全随机数生成32字节AES密钥，借助当前Windows用户DPAPI加密保存到 `%LOCALAPPDATA%/AustAI/<项目标识>/second-classroom-key.dpapi`，重启沿用同一密钥。密钥不写入仓库、配置示例、命令行参数或日志。已有私密环境密钥优先。不要删除该加密文件，否则已保存JWT将无法解密。

页面操作：
1. 上方填写学号与教务密码，点击“登录并同步”。即使课表同步失败，只要应用登录成功，仍可使用第二课堂。
2. 第二课堂区域自动显示当前学号，输入第二课堂密码并点击“登录第二课堂”；不会自动复用教务密码。
3. 按需点击活动、详情、组织、成绩单、排行榜、我的排名、学校配置；页码/条数用于分页，排名仅班级和专业。
4. 页面仅内存保存应用Bearer；第二课堂JWT仅在服务端加密存储。发送后立即清空密码输入框，退出应用或切换账号清除查询结果。
5. “删除本地第二课堂授权”只删除当前用户模块会话，应用登录保留。刷新后重新登录应用，可点击“检查已有授权”验证已保存会话。

活动详情介绍以文本安全展示，不执行学校HTML。平台返回错误会显示可读原因与操作提示，不显示原始私密错误内容。所有查询按点击触发，无自动重试。


活动与组织认证/默认参数修复的真实证据、边界与复测方法见 [排查记录](second-classroom-read-auth-fix.md)。

活动详情操作补充：先点击“查询活动列表”，再点击对应活动行的“查看详情”，页面自动填写并使用该ID。手动ID为空或无效时，单独的“查询活动详情”按钮禁用。若列表中的某个活动仍返回业务拒绝，请提供该活动ID，不能把通用拒绝直接判断为密码错误。
