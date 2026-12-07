# Academic API Catalog

本次本地 JS 发现：0；独立登记的已审核契约：10。

无源码时发现数为 0；测试夹具不计入学校接口。POST 不等于写操作；模块和优先级仅为候选分类。

## 本次 AST 发现

|名称|路径|HTTP|请求字段|模块|角色|写操作|优先级|状态|来源|
|---|---|---|---|---|---|---|---|---|---|

## 已审核契约与集成记录（非本次发现）

|名称|路径|HTTP|请求字段|模块|角色|写操作|优先级|状态|来源|
|---|---|---|---|---|---|---|---|---|---|
|verify-code|verify-code|POST||authentication|ANONYMOUS|false|EXISTING|INTEGRATED|src/main/java/dev/austai/backend/academic/client/AcademicAuthClient.java:42, docs/stage-three.md:9|
|login|login|POST|user_code, passwd|authentication|STUDENT|true|EXISTING|INTEGRATED|src/main/java/dev/austai/backend/academic/client/AcademicAuthClient.java:52, docs/stage-three.md:9|
|get-semester|common/get-semester|POST|token, biz_type_id|academic-context|STUDENT|false|HIGH|INTEGRATED|src/main/java/dev/austai/backend/academic/client/AcademicScheduleClient.java:65, docs/stage-three.md:9|
|get-course-tables|student/course/schedule/get-course-tables|POST|token, biz_type_id, semester_id, start_date, end_date|schedule|STUDENT|false|EXISTING|INTEGRATED|src/main/java/dev/austai/backend/academic/client/AcademicScheduleClient.java:83, docs/stage-three.md:9|
|campus-buildings|room/borrow/campus/building/search|POST|token, authorized|classroom|CURRENT_AUTHENTICATED_STUDENT|false|HIGH|VERIFIED|docs/four-read-capture-evidence.md:1, src/main/java/dev/austai/backend/academic/adapter/AcademicBuildingAdapter.java:1|
|my-training-plan|student/course/plan/my-plan|POST|token, biz_type_id|training-plan|CURRENT_AUTHENTICATED_STUDENT|false|HIGH|VERIFIED|docs/academic-plan-integration.md:1, src/main/java/dev/austai/backend/academic/adapter/AcademicTrainingPlanAdapter.java:1, docs/academic-plan-real-regression.md:1, tests/fixtures/academic/aust_my_plan_decoded.json:1|
|calendar-holidays|school/calendar/holiday|POST|token, biz_type_id, semester_id|calendar|CURRENT_AUTHENTICATED_STUDENT|false|HIGH|VERIFIED|docs/four-read-capture-evidence.md:1, src/main/java/dev/austai/backend/academic/adapter/AcademicCalendarAdapter.java:1|
|my-grades|student/exam/grade/get-grades|POST|token, biz_type_id, kind|grades|CURRENT_AUTHENTICATED_STUDENT|false|HIGH|VERIFIED|docs/four-read-capture-evidence.md:1, src/main/java/dev/austai/backend/academic/adapter/AcademicGradeAdapter.java:1|
|classroom-occupancy-search|room/borrow/occupancy/search|POST|token, start_date, end_date, building_id|classroom|CURRENT_AUTHENTICATED_STUDENT|false|HIGH|VERIFIED|docs/classroom-daily-evidence.md:1, src/test/resources/classroom/occupancy.user-example.json:1, src/main/java/dev/austai/backend/academic/adapter/AcademicClassroomAdapter.java:1, src/main/resources/classroom-times.properties:1|
|plan-course-detail|student/course/plan/course-detail|POST|token, plan_course_id, plan_type|training-plan|CURRENT_AUTHENTICATED_STUDENT|false|HIGH|VERIFIED|docs/academic-plan-integration.md:1, src/main/java/dev/austai/backend/academic/adapter/AcademicTrainingPlanAdapter.java:1, docs/academic-plan-real-regression.md:1, tests/fixtures/academic/aust_course_detail_decoded.json:1|

## 用户报告的待核实请求证据

|名称|路径|HTTP|请求字段|模块|角色|写操作|优先级|状态|来源|
|---|---|---|---|---|---|---|---|---|---|
|classroom-rooms|room/borrow/room/search|POST|token, room_name + UNKNOWN|classroom|UNKNOWN|UNKNOWN|HIGH|DISCOVERED|docs/classroom-request-evidence.md:5|
|classroom-occupancy-page|room/borrow/occupancy/page-search|POST|token, start_date, end_date, room_id, room_name, page_no, page_size + UNKNOWN|classroom|UNKNOWN|UNKNOWN|HIGH|DISCOVERED|docs/classroom-request-evidence.md:5|

完整条件字段、动态路径、源码哈希、签名候选与解析诊断见同名 JSON。四个只读接口已有用户手动抓包契约说明，Java Mock 状态与真实联调状态见 JSON；其余教室/占用请求仍待核实。不能将 Mock 测试视为 Java 真实学校联调。
