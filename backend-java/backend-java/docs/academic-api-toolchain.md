# 教务 API 离线发现与集成工具链

## 本次结果与证据边界

实际项目是 `D:\AustAI\backend-java\backend-java`，Java 21 / Spring Boot 4.1.2。现有 academic 内的 client、security、adapter、service、controller、dto 分层保留。检查了原 HTTP Client、签名器、认证 Client、课表 Client/Adapter、学校会话、配置及测试。

仓库、D:/AustAI 和相关临时目录中未找到之前下载的学校原始 JS。历史 docs/stage-three.md 保留源码 URL、哈希和调用链说明，但没有可重新执行 AST 分析的原文件。本次没有下载学校脚本，也没有向学校 API 发请求。

因此统计分开：

|来源|认证|学期/项目上下文|课表|校区/教室/考试|合计|
|---|---:|---:|---:|---:|---:|
|本次真实学校 JS AST 发现|0|0|0|0|0|
|已有 Java 契约登记|2|1|1|0|4|

本地测试里的合成路径不算学校发现接口。已有 4 个登记状态为 INTEGRATED，含义是已实现并通过 Mock 测试；`liveVerification=NOT_PERFORMED_THIS_TASK`，不代表本次真实学校调用成功。教学项目列表来自已有登录会话，不虚构第五个学校网络 API。

生成结果：`docs/academic-api-catalog.json` 与 `.md`。JSON 保留位置、源码 SHA-256、条件字段、动态路径、UNKNOWN、启发式业务模块/优先级及签名候选。人工登记在 `scripts/academic-api/reviewed.json`，与 AST 发现分栏显示；证据文件哈希变化时 CLI 拒绝复用旧审核结果。哈希按文件原始 UTF-8 字节计算，包括换行符。

## 使用方法

Node 要求 `^22.18.0 || >=24.11.0`；本次使用 24.19.0。Babel parser/traverse 固定为 8.1.2，有 package-lock。首次安装会访问包仓库，提取过程本身完全离线。

```powershell
Set-Location 'D:\AustAI\backend-java\backend-java'
npm ci --prefix scripts/academic-api --ignore-scripts
npm test --prefix scripts/academic-api
# 把获得授权的学校原始 .js/.mjs/.cjs 文件放在这里，保留原文件名
New-Item -ItemType Directory -Force local/academic-js
node scripts/academic-api/cli.mjs
# 或指定本地来源目录和输出目录
node scripts/academic-api/cli.mjs 'D:\authorized-school-js' 'D:\api-analysis-output'
# 审核草稿，仅写 local/academic-drafts，不进入正式 Java 源码
node scripts/academic-api/draft-cli.mjs get-semester
```

`local/academic-js`、`local/academic-drafts` 和 node_modules 已加入忽略规则，不提交授权源码或敏感样例。没有源码时目录正常生成，明确显示 files=0/discovered=0。草稿命令拒绝覆盖已有文件；重复生成请先人工移动旧草稿目录。此次已生成 get-semester 的 REVIEW.md，只有待审核清单。

## 工程流程

旧流程需要逐个搜索压缩 JS、复制 URL/字段，容易遗漏证据并把发现当成验证。现在流程是：

本地原始 JS → Babel AST → 词法作用域与不可变引用分析 → 接口/调用证据 → 去重 Catalog → 人工权限与响应验证 → 草稿 → 人工加入白名单/业务适配器 → Mock 回归。

提取器不 eval、不 import 输入、不请求 URL、不执行 bundle。递归扫描跳过符号链接、node_modules、.git；单文件超过 20 MiB 拒绝；解析失败写诊断并返回非零退出码。Babel 依据：[parser 文档](https://babeljs.io/docs/babel-parser)。

支持 apiUrlKey 对象声明、对象属性、命名空间赋值、class this.apiUrlKey，getWholeUrl 调用，以及显式 get/post/put/delete/patch、fetch/request 配置中的方法。支持局部不可变别名、常量字符串拼接、静态模板、对象参数、可解析 spread、条件参数。

未知包装函数、跨文件 import/webpack 模块数据流、混淆后的自定义请求协议、运行时路径/计算属性、URL 先赋变量再远处调用等尚不做完整程序分析。这些不能推断为确定的参数或 HTTP 方法。对象逃逸/修改标记不完整；动态路径保留 UNKNOWN；词法遮蔽不跨作用域错误关联。`post` 只是静态调用证据，不证明接口会修改业务数据。签名识别是 getMd5Sign/signRequest 等候选定义/调用位置，不能替代协议审核。

去重键为已知路径+方法，动态路径用来源身份区别；多个调用的字段差异标为条件字段。目录每次重建，不会因为旧目录有 VERIFIED 就自动继承。当前没有原始 bundle，不能声称已经覆盖学校实际打包形式；需要放入原文件后检查 diagnostics、UNKNOWN 和遗漏，并按实际语法增加测试。

状态规则：DISCOVERED 只有定义或不完整调用；MAPPED 有静态路径、方法和可完整枚举参数；VERIFIED 必须有人工确认的授权调用或官方证据；INTEGRATED 表示 Java 业务集成与测试完成。提取器本身最高生成 MAPPED，绝不自动升为 VERIFIED。

## 已知参数与优先级

|学校路径|已确定业务字段|备注|
|---|---|---|
|verify-code|无|沿用验证码开关检查|
|login|user_code、passwd|沿用 UTF-8 Base64 密码编码和身份一致性检查|
|common/get-semester|token、biz_type_id|当前高优先级示范|
|student/course/schedule/get-course-tables|token、biz_type_id、semester_id、start_date、end_date|已有课表集成保持|

sign、timestamp、random 为共享签名层生成字段，不允许业务调用方提供。角色标注表示当前 AUST AI 已审计的学生调用流，不代表学校接口只允许该角色。未观察到的可选字段、完整响应类型/可空性、业务错误码和当前学校授权条件仍未知。

优先候选：校区/教学楼、学生教室占用/空教室、个人考试。它们尚无本地原始源码/响应证据，路径、方法、字段、权限全部 UNKNOWN；没有猜测请求，也没有批量调用。管理端、教师操作不集成；成绩/个人信息不新增。

## Java 通用 Client 与只读示范

保留原 AcademicHttpClient，不新建另一套 HTTP/签名系统。新增 AcademicOperation 维护 4 个已审核操作的固定路径与精确参数集合；Catalog 无法自动修改这个白名单。

新增 postSession(operation, session, fields)：从同一学校会话配对 token/secret，拒绝外部 token 覆盖和不属于本人会话的教学项目。入口先通过 AcademicSessionService.require 获取有效会话；Client 本身不承担应用身份解析。现有课表/学期改为复用此能力，认证流程及 AcademicRequestSigner 未改。

参数必须匹配操作集合，非空且每值最多 4096 字符；原固定 HTTPS 学校域名、127.0.0.1 测试例外、TLS 校验、禁止重定向、5 秒连接/15 秒整体超时、2 MiB 响应上限保留。外层业务码、Base64 UTF-8 和 JSON 校验复用并加强解码结果类型/大小检查。日志不输出参数/完整响应/凭证，上游异常只映射稳定错误码。

每个 Client 实例增加固定窗口出站预算，默认每分钟 120 次，可通过 `aust.academic.max-requests-per-minute` 配置；超出返回 SCHOOL_RATE_LIMITED，无等待/重试。它是进程级限流，分布式部署需网关或共享配额；不是每个学生独立配额。

新增只读应用入口，均需 AUST AI Bearer，且学校会话须仍有效：

- `GET /api/v1/academic/projects`：返回会话中已验证的教学项目 ID 列表，不发送学校请求。
- `GET /api/v1/academic/semesters?bizTypeId=<本人的项目>`：项目唯一时参数可省略，复用 common/get-semester。新 AcademicSemesterAdapter 校验 cur_semester_id 在 semesters[].id 中，输出 currentSemesterId/semesterIds。不增加无证据的学期名称、日期或项目名称。

这些响应字段来自已有被测试的协议契约和历史分析记录，不是从接口名称猜测。学期 HTTP 401/403 时释放当前设备学校凭证；上游超时、参数错误、限流及无权项目有稳定错误分类。无新数据库结构。

```powershell
# $headers 使用已有登录取得的应用 Token，不是学校 Token
Invoke-RestMethod 'http://127.0.0.1:8080/api/v1/academic/projects' -Headers $headers
Invoke-RestMethod 'http://127.0.0.1:8080/api/v1/academic/semesters' -Headers $headers
```

## 草稿门槛

只有状态 VERIFIED/INTEGRATED、role=STUDENT、writeOperation=false、参数完整，且 responseEvidence 为 AUTHORIZED_SANITIZED_SAMPLE/OFFICIAL_RESPONSE_EXAMPLE、文件内容 SHA-256 一致时，才生成 RequestDraft、ResponseDraft、ClientDraft、AdapterDraft、AdapterDraftTest 和原脱敏样例副本。

单一样例不能证明完整 schema，因此 ResponseDraft 使用实际观察字段的 JsonNode，不猜测类型/可空/必填。敏感键 token/secret/password/student_id 等拒绝生成；非 Java 合法字段名要求人工映射。生成器只支持对象根，数组根需要人工适配。所有代码都在忽略目录中，无自动编译、注册、部署或学校调用。当前目录中的响应证据为空，因此只产生清单；Mock 夹具不被冒充为授权证据。

## 验证结果

- `npm test --prefix scripts/academic-api`：14 项通过，包括路径、方法、参数、条件/动态字段、作用域、表/参数变更、去重、签名候选、UNKNOWN、草稿门槛，以及 CLI 更新两种目录、清除旧发现、解析错误退出码。
- Java 21：`.\mvnw.cmd clean verify` BUILD SUCCESS，36 单元 + 35 集成 = 71 项，0 失败/错误/跳过。保留现有登录/课表/多用户/迁移回归，新增 5 项 Client/Adapter 单元测试和 1 项真实本机 HTTP 的上下文接口测试。
- Client Mock HTTP 检查固定 URL/白名单/参数/项目边界、同会话 token 与签名配对、错误脱敏、配额、Base64/JSON 信封、学期响应约束。原签名固定向量与登录参数测试全部通过。
- 格式检查和 git diff --check 通过；无真实学校账号测试，无真实学校请求，无数据库迁移或真实学生数据修改，无 Git 提交/推送。

## 文件清单与下一步

工具：scripts/academic-api/{extractor,cli,drafts,draft-cli}.mjs，三个 *.test.mjs，reviewed.json、package.json、package-lock.json。

Java 新增：AcademicOperation、AcademicSemesterAdapter、AcademicSemesterResponse、AcademicContextService、AcademicContextController；修改 AcademicHttpClient、AcademicScheduleClient、AcademicConfiguration、ApiExceptionHandler；新增 AcademicClientTest，扩展 AcademicLoginIT。所有 Java 仍按正常 4 空格格式。

下一步放入授权获得的原始 JS 后重建目录，检查 UNKNOWN；针对高优先级只读候选提供脱敏的真实响应证据与角色/权限依据，再人工审核加入白名单。正式面向其他学生提供服务前，仍须确认学校允许第三方认证与访问。当前不实现跨 chunk 全程序分析、动态 JS 执行、自动账号探测、自动化真实接口扫描或生产多节点限流。
