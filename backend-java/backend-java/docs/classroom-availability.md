# 单日教学楼占用与连续节次查询

## 实现及状态

调用链：当前应用用户 → AcademicSessionService → ClassroomService → AcademicClassroomClient → 原 AcademicHttpClient/AcademicRequestSigner → AcademicClassroomAdapter → ClassroomAvailabilityService → 标准化 JSON。

一次查询仅访问一次学校 `room/borrow/occupancy/search`，取该日该楼的返回批次后在内存筛选。`end_date` 严格为空字符串；公共 Client 只为此操作的此字段允许空值。未修改签名算法、认证流程或数据库。按需查询，没有跨用户缓存，也没有逐教室 HTTP 请求。

来源及用户确认规则见 [证据记录](classroom-daily-evidence.md)。此实现经过本地 Mock 验证，真实 Java 学校联调仍待本人主动进行。

## 本地使用

打开 `http://127.0.0.1:8080/academic`，登录本人账号，查询校区与教学楼后，在新增“教室占用与空闲节次”区域选择学校教学楼 ID 和日期。开始/结束节次均留空查看全天；仅填开始节次查看单节；填两项查看连续范围。可选楼层、最小容量、教室类型。

API 均使用现有 `Authorization: Bearer <应用登录凭证>`，不接收其他用户的身份作为会话来源：

```text
GET /api/v1/classrooms/occupancy?buildingId=<学校教学楼ID>&date=2026-11-17
GET /api/v1/classrooms/availability?buildingId=<学校教学楼ID>&date=2026-11-17&startUnit=5&endUnit=6
GET /api/v1/classrooms/availability?buildingId=<学校教学楼ID>&date=2026-11-17&startUnit=9
GET /api/v1/classrooms/availability?buildingId=<学校教学楼ID>&date=2026-11-17&floor=1&minCapacity=80&roomType=<URL编码后的类型>
```

`buildingId` 应来自已返回教学楼的 `id`，不是 `code`。旧 `/occupancy?start=...&end=...` 分页草稿及 `/available?start=...&end=...` 时间段草稿保留原契约门禁；新 API 不依赖这些未确认接口。

## 响应和计算

- 顶层：`date`、`buildingId`、`buildingName`、`maxUnit`、`startUnit/endUnit`、`queriedAt`（UTC ISO 时间）、`timezone`、`source`、`coverage`、`notice`、`dataStatus`、规则验证标记、学校返回条数及缺失筛选字段的排除数。
- `rooms[]`：指定节次范围时仅包含整个范围均为空闲的候选；全天时包含所有匹配筛选的已知状态教室（AVAILABLE / OCCUPIED / MIXED）。`unknownRooms[]` 独立列出匹配筛选但状态未知的教室。
- 每项的 `room` 保留 `id/code/name`、`buildingCode/buildingName`、`campusCode/campusName`、`floor/capacity/type`、`occupyUnits/encodingStatus`。`freeUnits` 返回全天空闲节次及各自上下课时间；`units` 返回全部 12 节的状态和时间。不把课间拼接成已确认开放的连续时间段。
- 判断包含开始和结束节次：从字符串下标 `startUnit - 1` 遍历到 `endUnit - 1`，全部为配置的空闲字符才进入候选列表。楼层/类型精确匹配，容量大于等于阈值；缺失相关筛选字段时排除并计数，绝不猜测。
- null、缺失、非字符串、长度不符、包含非 0/1 字符的编码 → UNKNOWN，无空闲节次。缺失日期、错误日期、重复日期/教室 ID、非数组结构、单位数量变化 → 502 CLASSROOM_RESPONSE_INVALID。单日查询只接受对应日期的一个批次。
- 空数组或空 rooms 是成功但无数据（`dataStatus=EMPTY`）；不同于没有候选，更不同于接口失败，不能推出整栋楼空闲。学校返回条数不是学校全量教室数的证明。
- 请求范围超出 1～12、颠倒、只给结束节次、日期非法 → 400。上游超时 → 504，HTTP 401/403 → 清除当前设备学校会话并返回 409 SCHOOL_REAUTHENTICATION_REQUIRED。没有已确认的学校特有过期业务码时，保留原统一业务错误分类，不猜测码值。
- 日期或教学楼改变会重新请求，没有占用缓存。结果只反映查询时学校系统占用，不保证物理开放，覆盖范围与变化限制始终随响应返回。

## 配置

`classroom-times.properties` 集中维护 12 个时间段、空闲字符、语义/时间确认标记和时区，可通过 Spring 配置覆盖并重启。非法时间或重叠时段会导致启动失败。`aust.classroom.semantics-verified=false` 时全部状态为 UNKNOWN；`times-verified=false` 时不输出未经确认的实际时间。当前契约固定 12 节，学校增减节数时会拒绝不一致数据，需重新审查协议并调整单位数量约束。

## 变更文件

- 新增 `classroom/config/ClassroomTimetable.java`、`classroom/model/UnitAvailabilityQuery.java`、`classroom/dto/RoomOccupancyResponse.java`、`academic/model/DailyRoomOccupancy.java` 及集中配置。
- 扩展原 `ClassroomController`、`ClassroomService`、`ClassroomAvailabilityService`、`AcademicClassroomAdapter`、`AcademicClassroomClient`、`AcademicOperation`、`AcademicHttpClient`；旧 Decoder 仅澄清适用范围。
- 新增用户单教室样例、`ClassroomFixtures`、`DailyClassroomTest`；扩展 `ClassroomTest`、`AcademicClientTest`、`AcademicLoginIT`。
- 更新本地 `login.html/app.js`、`scripts/academic-ui.test.mjs`、Catalog、本文及证据/变更记录。

所有自动化验证只使用本地样例、Mock HTTP 和测试数据库，不请求真实学校接口。没有获取完整真实 63 间响应，63 间/5 层验证为显式合成数据测试。

## 实际验收

- Java 21 执行 `.\mvnw.cmd clean verify`：64 项单元测试 + 40 项集成测试 = 104 项，0 失败、0 错误、0 跳过。
- `node --test scripts/academic-ui.test.mjs`：7 项浏览器 Mock 测试通过，含新教学楼 ID、单日查询、节次/容量筛选、未知状态展示及日期变更重新请求。
- `npm --prefix scripts/academic-api test`：15 项离线工具测试通过。应使用这个工作目录入口；直接从仓库根调用内部 CLI 测试会因相对路径不正确而失败。
- Java 格式检查和 `git diff --check` 通过；Catalog 重新生成：9 项人工审查契约、2 项仅发现的旧教室接口、0 项本地学校 JS 自动发现（原始前端文件仍缺失）。

登录、签名、课表同步、教学楼列表及用户会话隔离的原回归测试均保留并通过。没有自动提交或推送 Git。
