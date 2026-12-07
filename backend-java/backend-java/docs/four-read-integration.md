# 四个已抓包只读接口集成验收

2026-11-17；项目 `D:\AustAI\backend-java\backend-java`，Java 21 / Spring Boot 4.1.2。

## 状态与来源

最终范围按用户补充要求确定为校区/教学楼、培养方案、校历假期、个人成绩。本次没有调用真实学校接口。依据是用户在会话中提供的手动抓包字段说明，原始 HAR/响应文件未提供；已将说明写入 `four-read-capture-evidence.md`，不把合成测试样例称作真实抓包。

|学校路径（均 POST）|手动观察|Java 实现|Mock 验证|Java 真实联调|
|---|---|---|---|---|
|room/borrow/campus/building/search|用户报告成功，authorized=false|完成|通过|未执行|
|student/course/plan/my-plan|用户报告成功|完成|通过|未执行|
|school/calendar/holiday|用户报告成功，W10=|完成|通过|未执行|
|student/exam/grade/get-grades|用户报告成功|完成|通过|未执行|

Catalog 的新条目状态为 VERIFIED，依据是用户报告的手动观察；另列 `integrationStatus=IMPLEMENTED_MOCK_TESTED`、`javaMockVerification=PASSED`、`javaLiveVerification=NOT_RUN`、`originalCaptureArtifact=NOT_PROVIDED`。四个原有契约保留，另三个教室/占用请求仍为 DISCOVERED，不计入本次四接口完成范围。

## 调用链及边界

Bearer 认证 → 当前用户 AcademicSessionService → AcademicReadService → AcademicReadClient → 原 AcademicHttpClient/postSession → 原签名器 → Base64/JSON 信封解析 → 业务 Adapter → 最小化 DTO。

采用一个 AcademicReadClient 提供四个明确方法，避免为同一种传输复制四套代码。业务只传业务字段，统一层绑定同一次学校会话的 token/secret 并生成 timestamp/random/sign。没有复制旧 Token 或完整浏览器请求头，没有修改 AcademicAuthClient 和 AcademicRequestSigner。

所有数据按当前用户会话查询。bizTypeId 可省略；只有一个已授权教学项目时自动选择，否则需显式选择属于该会话的项目。studentId/ownerId 不参与请求构建；测试确认修改这些 URL 参数不能切换成绩所属用户。无业务数据缓存，无新增表，无完整成绩持久化；日志不打印原响应、成绩、Authorization、Token 或 Secret。敏感 DTO 的诊断字符串脱敏。

学校 HTTP 401/403 会释放当前设备的学校会话并返回 409 `SCHOOL_REAUTHENTICATION_REQUIRED`；不保存密码，不自动重新登录。应用会话与已有课表读取不受影响。已过期学校会话在外呼前拒绝。

统一 Client 继续执行固定 HTTPS 目标、表单 POST、白名单参数、限流、TLS 校验和响应体/超时限制。修正了 HttpTimeoutException 的分类，稳定映射为 SCHOOL_TIMEOUT。JSON 小数启用 BigDecimal 解析，避免先经过浮点数丢失精度。

## 映射规则

校区：根数组，每个校区保留 code/id/name，嵌套 buildings 保留独立 code/id/name 及内部 campusId。缺少/null buildings 时 `buildingsAvailable=false`，不能解释为确定没有教学楼；直接查询该校区教学楼返回 503 `SCHOOL_BUILDING_DATA_INCOMPLETE`。2 校区/18 栋只用于合成测试，不写死生产数量。只开放本次确认的 authorized=false 分支；真实学校上的 authorized=true 分支继续被证据门槛拦截。

培养方案：保留完整 `plan_course_groups` JSON 树，不扁平化、不猜测各层关联字段。plan_courses 转为明确 DTO；根 plan_type、plan_contexts、major_course_substitutions、std_course_substitutions 及不确定类型字段保留 JsonNode。未知根字段兼容但不无差别回传。不从计划学分推断已修学分或毕业资格。

校历：校验根数组并返回副本，W10= 解码为 [] 是成功；非空元素结构尚未确定，返回原数组而不编造 Holiday DTO。semesterId 必须来自请求，不固定340。

成绩：保留分学期课程和 exam_grades 嵌套数组；学分、绩点和学时使用 DecimalValue：`rawText`、`value`（BigDecimal 或 null）、`status`（PARSED/MISSING/UNPARSEABLE）。文本 passed 支持精确 true/false，其他值保留并标记，不能把未知当 false。scoreText 原样保留；numericScore 仅尝试解析，不代表学校计分公式。总学分/绩点直接表示学校字段，不自行求和或换算。exam_grades 子字段未知，保持原数组结构。数值长度/精度/指数有资源上限，超出也保留原文本并标为 UNPARSEABLE。

尚未确定：培养方案分组子字段与课程关联、plan_type 等字段完整类型/可空性、假期非空元素、exam_grades 子字段、未观察的可选参数及错误码。未凭名称推断这些字段。

## 对外 API

|GET 路径|参数|输出|
|---|---|---|
|/api/v1/classrooms/campuses|无|校区及嵌套教学楼|
|/api/v1/classrooms/buildings|campusId 可选，按 id 精确筛选|教学楼列表|
|/api/v1/academic/plan/me|bizTypeId 可选|当前用户培养方案|
|/api/v1/academic/calendar/holidays|semesterId 必填，bizTypeId 可选|校历原始数组|
|/api/v1/academic/grades/me|bizTypeId 可选|当前用户分学期成绩|

所有接口要求 Bearer；个人身份没有由客户端指定的入口。响应受已有 no-store 策略保护。

## 文件

新增生产文件：

- academic/client/AcademicReadClient.java：四个协议调用方法。
- academic/adapter/AcademicBuildingAdapter.java、AcademicTrainingPlanAdapter.java、AcademicCalendarAdapter.java、AcademicGradeAdapter.java：四个业务适配器。
- academic/adapter/AcademicValueReader.java：同模块内小数/布尔/文本保真工具。
- academic/dto/AcademicReadModels.java：校区、教学楼、方案、成绩及保真数值 DTO。
- academic/service/AcademicReadService.java：当前用户查询、项目选择和学校失效处理。
- academic/controller/AcademicReadController.java、classroom/controller/CampusController.java：五个业务 HTTP 入口。

修改：AcademicOperation、AcademicHttpClient、ApiExceptionHandler；移除先前草稿 Controller 中重复的 buildings 路由，交给已验证契约的 CampusController；API Catalog、reviewed/reported 登记与工具展示；AcademicLoginIT、AcademicClientTest、AppAuthenticationIT。新增 AcademicReadAdaptersTest 和 `src/test/resources/academic/read-contracts.synthetic.json`。

范围调整前已写入的 AcademicClassroomClient/Adapter、ClassroomResponseDecoder、内部教室模型、ClassroomService/AvailabilityService、ClassroomController、ClassroomTest 和 synthetic fixture 保留为未验证草稿与独立算法测试。rooms/occupancy/available 入口认证后仍返回 503 CLASSROOM_CONTRACT_UNVERIFIED；真实学校上的三个未验证路径被统一 Client 拦截。**本次没有完成真实空教室查询或占用计算业务接入，教学楼列表不是空教室列表。**

## 自动化与运行

最终 Java 21 `mvnw.cmd clean verify`：48 单元 + 38 集成 = 86 项，0 失败/错误/跳过；Node Catalog 工具 15 项通过。包含原登录/签名/课表/多用户回归、2 校区18栋及 code/id、缺失 buildings、递归分组、空课程、字符串数字/布尔、非数字成绩、嵌套成绩组成、空校历、业务拒绝、本地 HTTP 超时、用户隔离和日志脱敏。额外验证学校拒绝后不继续请求且不影响应用课表查询。格式检查与 git diff --check 通过。

```powershell
Set-Location 'D:\AustAI\backend-java\backend-java'
$env:JAVA_HOME = 'C:\Users\gtr\.jdks\openjdk-21.0.2'
.\mvnw.cmd clean verify
npm test --prefix scripts/academic-api
node scripts/academic-api/cli.mjs
```

本人手动联调可以直接使用本地页面 `http://127.0.0.1:8080/academic`：

1. 登录本人账号。登录成功但课表同步失败时，四项只读查询仍然可用；学校会话失效则需重新登录。
2. 点击“查询校区与教学楼”，再用校区下拉框筛选已返回的教学楼。ID 和编码独立展示，不代表空教室。
3. 点击“查询我的培养方案”。课程表与完整分组树分别显示，未知子结构保留为可展开的数据。
4. 校历区域先点击“读取可用学期”，或手动输入学期 ID，再点击“查询该学期假期”。当前学期不写死，空数组显示查询成功。
5. 点击“查询我的成绩”，按学期查看课程与成绩构成。无法转换的数值明确标记，原始成绩文字保留。
6. 多教学项目账号在页面上方填写自己有权访问的教学项目 ID；各查询只在点击时发起，不轮询、不批量调用。退出会话会立即清除页面数据，阻止未完成的查询重新写入页面。

页面只在内存保存应用凭证与结果，不使用 localStorage/sessionStorage。重启程序或学校会话过期后，请刷新并重新登录。

页面自动化验证使用本机 Edge 无头浏览器和独立静态 Mock 服务，拦截全部 API 请求，不连接真实应用或学校：

```powershell
npm install --prefix .local-runtime/ui-test --no-audit --no-fund playwright-core@1.65.1
node --test scripts/academic-ui.test.mjs
```

也可使用已有启动方式和数据库配置，显式启用 AUST_ACADEMIC_ENABLED，通过以下命令登录本人账号获取 AUST AI Token。下面命令不会自动执行；不要将 Token 或成绩响应写入仓库/日志。非本机必须使用 HTTPS，正式向其他学生提供服务前确认学校许可。

```powershell
$base = 'http://127.0.0.1:8080'
$credential = Get-Credential -Message '本人学号及教务密码'
$body = @{studentId=$credential.UserName; password=$credential.GetNetworkCredential().Password} | ConvertTo-Json
try {
    $login = Invoke-RestMethod "$base/api/v1/auth/login" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
} finally { Remove-Variable body,credential -ErrorAction SilentlyContinue }
$headers = @{Authorization="Bearer $($login.accessToken)"}
$campuses = Invoke-RestMethod "$base/api/v1/classrooms/campuses" -Headers $headers
$campusId = [Uri]::EscapeDataString($campuses[0].id)
$buildings = Invoke-RestMethod "$base/api/v1/classrooms/buildings?campusId=$campusId" -Headers $headers
$plan = Invoke-RestMethod "$base/api/v1/academic/plan/me" -Headers $headers
$semesterId = [Uri]::EscapeDataString((Read-Host '要查询的学期ID'))
$holidays = Invoke-RestMethod "$base/api/v1/academic/calendar/holidays?semesterId=$semesterId" -Headers $headers
$grades = Invoke-RestMethod "$base/api/v1/academic/grades/me" -Headers $headers
# 按需在本机查看变量；不要保存或转发完整成绩。
Invoke-RestMethod "$base/api/v1/auth/logout" -Method Post -Headers $headers
Remove-Variable login,headers,grades,plan -ErrorAction SilentlyContinue
```

多教学项目账号需在个人接口附带经 /api/v1/academic/projects 确认的 bizTypeId。手动请求失败时保留错误码，勿分享凭证。当前没有新数据库迁移，没有修改真实数据，没有自动提交或推送。
