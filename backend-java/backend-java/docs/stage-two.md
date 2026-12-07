# 第二阶段：教务课表适配与同步

## 当前状态与系统位置

实际项目位于 `D:\AustAI\backend-java\backend-java`。读取当前文件确认 Spring Boot 4.1.2、Java 21、原有 V1/V2、DTO/Entity/Repository、配置及测试均已落盘。进入第二阶段前重新执行 clean verify，原有 16 项测试通过。

运行链路：已取得的本地教务响应 → 有界 HTTP 请求 → AcademicScheduleController → AcademicScheduleAdapter（无数据库/网络） → 标准 CourseSession → ScheduleSyncService（事务） → ScheduleService/Repository → PostgreSQL。
Python Agent 未来只查询 Java 标准业务接口；本阶段没有学校登录、请求签名、自动抓取或 Python 服务实现。

## 实际样例证据与映射

对仓库外层 `response.json`（解码后 9 条）和 `timetable.json`（8 条）只提取字段名/类型/格式，未输出个人数据或凭据，也未复制这些真实记录到 Git。检查了 Python 实验脚本的函数与访问结构；没有执行其联网逻辑或修改脚本。
仓库中的可运行测试及 examples 数据全部是人工合成的测试数据，形状对应本地样例，不代表真实课程。

| 来源 | 标准字段/处理 | 依据与边界 |
|---|---|---|
| 请求 semesterId | semesterId | 由导入者明确提供，不从 weeks 推断 |
| 服务端 local-demo | owner_id | 不接受客户端 ownerId 指定归属 |
| lesson_id 整数 | lessonId 字符串 | 实际样例为整数；字符串 ID 是明确的兼容扩展 |
| course_code / course_name | courseCode / courseName | 实际为字符串；课程名必填，代码允许缺失 |
| date | LocalDate | 实际 yyyy-MM-dd，严格校验真实日历日期 |
| start_time / end_time | LocalTime | 实际 HH:mm；结束必须晚于开始，不接受自行推断的其他格式 |
| start_unit / end_unit | Integer | 实际为整数；允许同时缺失/空值，存在时必须正数且起止合法 |
| rooms | JSONB 对象数组 | 保留全部对象、ID、code、name、building、address 及其他原始对象属性 |
| teachers | JSONB 对象数组 | 保留全部教师对象及其属性 |
| rooms/teachers.name | classroom/teacher | 拼接所有非空名称供旧接口显示；超出旧列长度时显示字段为 null，完整数组不丢失 |
| weeks / weekstate | 暂不映射或持久化 | 只确认是字符串，业务语义未经验证，不推断循环周次 |
| lesson_no / teachclass_std_count | 暂不映射或持久化 | 当前业务不依赖，不猜测其唯一性或其他语义 |

缺失/null 的 rooms/teachers 标准化为空数组，这是兼容策略，实际两份样例均提供数组。数组中非对象、已知属性类型错误均拒绝。更新按一条完整上课记录处理：缺失可选字段会归一为空值，可能清空先前对应字段，并非 JSON Patch 的“缺失则保留”。

现有 V2 已支持 JSONB 和时间字段，本阶段无需改变表结构，未新增或修改 Flyway SQL。

## 为什么这样同步

只使用 Upsert 能保证不重复，却无法可靠知道某条记录是否真的变化。无锁的“先查再写”又会让两个并发请求都声称自己新增。因此：

1. 全批先校验，完全相同的重复课次折叠；同键不同内容拒绝。
2. 开启 READ_COMMITTED 事务，通过 PostgreSQL advisory transaction lock 串行化同一用户的写入。旧标准导入和新同步入口共用这把锁。
3. 只读取该用户、该学期、本批最早至最晚日期内的记录。
4. 对照标准 DTO/JSON 结构，分类 inserted、updated、unchanged。
5. 只把新增或变化记录交给已有原子 Upsert；未变化记录不更新 updated_at。
6. 任意 SQL 失败，整批回滚；统计只在事务成功后返回。事务锁随提交/回滚释放。

唯一键沿用 `(owner_id, semester_id, lesson_id, class_date, start_time)`：同 lesson_id 不同日期/时段、不同用户或学期互不覆盖。数据库唯一约束仍是最终防线。

代价：同一用户同时导入需要排队，不同用户通常可并行；哈希碰撞最多造成额外串行等待，不会合并用户数据。选择用户级锁降低多记录锁顺序复杂度，适合个人课表批量导入。新同步事务超时 30 秒。手动 SQL 或未来新增写入口若绕过共享锁，统计准确性不受此协议保证，数据库唯一性仍生效。

不会根据缺失记录删除课程。日期或开始时间变更会形成新课次，取消/改期清理由后续稳定外部标识和快照边界契约决定。

## HTTP 契约与限制

`POST /api/v1/schedule/import/academic`，仅显式 local profile 注册；默认监听 127.0.0.1。

```json
{
  "semesterId": "340",
  "response": {"err_code": "00000", "err_msg": "", "business_data": "W10="}
}
```

W10= 是空数组的 Base64。只有成功业务码和完整结构均合法，空数组才表示成功空课表。

成功示例：

```json
{"total":2,"inserted":2,"updated":0,"unchanged":0,"duplicates":0}
```

`total` 为去重后的课次数，恒等于 inserted+updated+unchanged。`duplicates` 为本批折叠的完全重复记录数，原始条数为 total+duplicates。空批次返回全零。
JSON 对象属性顺序不影响变化判断，数组元素顺序变化会计为更新，以保留来源顺序。

- HTTP 请求实际字节上限 2 MiB，支持检查固定 Content-Length 和 chunked 请求。
- 解码后 UTF-8 内容最多 1 MiB，最多 1000 条课程，每条最多 100 个教师/教室对象。
- 标准 Base64 必须使用规范 padding；拒绝非法字符、缺失 padding 和非规范编码。
- UTF-8 使用严格解码；JSON 拒绝语法错误、重复键和尾随第二个根对象。
- Base64 本身没有完整性校验；如果截断结果碰巧仍是合法完整 JSON，无法仅凭编码证明原始条数。仍坚持不删除缺失记录，避免放大该风险。

错误响应基础字段保持 code/message，并可附 recordIndex（0 起始）、field；不回显源值、err_msg、Token 或原始响应。

| code | HTTP | 场景 |
|---|---|---|
| INVALID_REQUEST | 400 | 请求参数不合法、冲突批内数据 |
| ACADEMIC_BUSINESS_ERROR | 400 | err_code 非 00000 |
| MISSING_FIELD | 400 | business_data 或课程必填字段缺失/空白 |
| INVALID_BASE64 | 400 | 非法或截断编码 |
| INVALID_UTF8 | 400 | 非法 UTF-8 字节 |
| INVALID_JSON | 400 | JSON 语法、尾随内容或重复键 |
| INVALID_STRUCTURE | 400 | 外层非对象、解码后非数组或记录非对象 |
| FIELD_TYPE_ERROR | 400 | 字段类型不匹配 |
| INVALID_DATE_TIME | 400 | 日期时间格式或范围错误 |
| INVALID_UNIT_RANGE / INVALID_FIELD | 400 | 节次范围或 DTO 长度等约束错误 |
| TOO_MANY_RECORDS | 400 | 超过 1000 条 |
| PAYLOAD_TOO_LARGE | 413 | 请求或解码内容超限 |
| STORAGE_UNAVAILABLE | 503 | 数据库/事务错误；整批不提交 |

同步仅使用 SLF4J debug 记录聚合计数，无个人标识、原始响应或课程明细。计数日志描述事务内处理，不作为提交成功凭证。

## Windows PowerShell 示例

启动数据库与应用（PowerShell 7）：

```powershell
Set-Location 'D:\AustAI\backend-java\backend-java'
$env:JAVA_HOME = 'C:\Users\gtr\.jdks\openjdk-21.0.2'
$env:AUST_DB_PASSWORD = Read-Host '本地数据库密码，已有卷用原密码' -MaskInput
docker compose up -d postgres
.\mvnw.cmd spring-boot:run '-Dspring-boot.run.profiles=local'
```

另一个 PowerShell 窗口导入明确标记为测试用途的合成响应：

```powershell
Set-Location 'D:\AustAI\backend-java\backend-java'
$source = Get-Content '.\examples\academic-response.synthetic.json' -Raw | ConvertFrom-Json
$body = @{ semesterId='340'; response=$source } | ConvertTo-Json -Depth 20
$bytes = [Text.Encoding]::UTF8.GetBytes($body)
$uri = 'http://127.0.0.1:8080/api/v1/schedule/import/academic'
Invoke-RestMethod $uri -Method Post -ContentType 'application/json; charset=utf-8' -Body $bytes
# 同一批再次导入应全部 unchanged（数据库此前没有该合成课程时，第一次 inserted=2）。
Invoke-RestMethod $uri -Method Post -ContentType 'application/json; charset=utf-8' -Body $bytes

# 修改第二名教师，重新编码并同步。
$courses = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($source.business_data)) | ConvertFrom-Json
$courses[0].teachers[1].name = 'Updated Test Teacher'
$decoded = ConvertTo-Json -InputObject @($courses) -Depth 20
$source.business_data = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($decoded))
$body = @{ semesterId='340'; response=$source } | ConvertTo-Json -Depth 20
Invoke-RestMethod $uri -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
Invoke-RestMethod 'http://127.0.0.1:8080/api/v1/schedule?start=2026-11-01&end=2026-11-30'
```

## 自动化验收（2026-11-16）

```powershell
$env:JAVA_HOME = 'C:\Users\gtr\.jdks\openjdk-21.0.2'
.\mvnw.cmd -B clean verify
.\scripts\verify-local.ps1
```

实际结果：BUILD SUCCESS；25 项单元测试 + 15 项 PostgreSQL/HTTP 集成测试，共 40 项，失败 0、错误 0、跳过 0。包含第一阶段全部测试及新增 24 项测试。
实际重启验收 PASS：原标准接口、新教务接口都完成导入、重复导入、更新、查询；关闭 Java 再启动后两类数据仍在，教务重复同步返回 unchanged=2。
全部数据库测试使用隔离临时容器，没有读写用户已有数据库卷。Python 实验文件未修改，真实学校接口未调用。
报告位于 target/surefire-reports、target/failsafe-reports；重启日志位于 target/smoke-1.log、target/smoke-2.log。
没有 Docker 时仅 `.\mvnw.cmd test` 可以执行单元测试；完整 verify 不会悄悄跳过集成测试。

## 文件清单

| 文件 | 用途 |
|---|---|
| `src/main/java/dev/austai/backend/integration/academic/ScheduleSourceAdapter.java` | 新增：数据源到标准课程的最小适配接口 |
| `src/main/java/dev/austai/backend/integration/academic/AcademicScheduleAdapter.java` | 新增：外层校验、Base64/UTF-8/JSON 解码及字段映射 |
| `src/main/java/dev/austai/backend/integration/academic/AcademicImportException.java` | 新增：不含原始值的错误类别、记录下标和字段名 |
| `src/main/java/dev/austai/backend/schedule/controller/AcademicScheduleController.java` | 新增：仅 local 开启的原始响应导入接口 |
| `src/main/java/dev/austai/backend/schedule/service/ScheduleSyncService.java` | 新增：事务内分类、同步和统计 |
| `src/main/java/dev/austai/backend/schedule/repository/ScheduleWriteLock.java` | 新增：事务级数据库用户写锁 |
| `src/main/java/dev/austai/backend/schedule/service/ScheduleService.java` | 修改：复用整批校验，旧导入也使用共享写锁 |
| `src/main/java/dev/austai/backend/schedule/repository/CourseSessionRepository.java` | 修改：新增用户/学期/日期窗口查询 |
| `src/main/java/dev/austai/backend/common/AcademicRequestLimitFilter.java` | 新增：在 JSON 绑定前限制实际请求字节数 |
| `src/main/java/dev/austai/backend/common/ApiExceptionHandler.java` | 修改：教务错误和 Jakarta 请求校验响应 |
| `src/test/java/dev/austai/backend/AcademicFixtures.java` | 新增：明确合成的测试数据工具 |
| `src/test/java/dev/austai/backend/AcademicScheduleAdapterTest.java` | 新增：17 项解析测试 |
| `src/test/java/dev/austai/backend/AcademicScheduleSyncIT.java` | 新增：7 项 PostgreSQL/HTTP 同步测试 |
| `src/test/java/dev/austai/backend/ScheduleServiceTest.java` | 修改：注入锁的 Mockito 替身，保留原有断言 |
| `src/test/java/dev/austai/backend/LocalProfileBoundaryIT.java` | 修改：增加新接口在非 local 环境的关闭检查 |
| `src/test/resources/academic/synthetic-decoded.json` | 新增：完全虚构的两课次样例 |
| `examples/academic-response.synthetic.json` | 新增：可直接使用的虚构教务响应 |
| `scripts/verify-local.ps1` | 修改：保留阶段一验收，增加教务导入统计和重启验收 |
| `.gitignore` | 修改：忽略第二阶段本地构建日志 |
| `docs/stage-two.md` | 新增：数据映射、取舍、错误码、运行方式和验收结果 |
| `AI_CHANGELOG.md` | 追加：第二阶段实现和证据记录 |

## 下一阶段

实现 AUST AI 自身认证与用户隔离接入，从认证上下文获得 owner，替换本地测试身份；为 Python 工具接口定义受保护的访问边界。学校实时接入须另外确认授权、Token 生命周期和稳定课次标识后再开发。
