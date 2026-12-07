# 单日教学楼占用契约及规则来源

来源：2026-11-17 本次会话用户提供的请求/响应示例，以及随后明确选择“以前一条已确认的编码规则和时间表为准”。这是用户报告的手动学校页面/抓包观察；未独立读取学校原始页面，也未执行真实学校联调。

- POST `room/borrow/occupancy/search`，表单字段 `building_id`、`start_date=YYYY-MM-DD`、`end_date=""`，学校会话 Token 和动态签名由原组件补充。
- 外层 `err_code="00000"`，`business_data` 为 Base64 JSON；解码为日期数组，包含 `date`、整数 `max_unit=12`、`rooms[]`。
- 教室字段：字符串 `room_id`、`room_code`、`room_name`、`building_code`、`building_name`、`campus_code`、`campus_name`、`floor`、`room_type`、`occupy_units`；整数 `room_capacity`。响应没有提供 building_id，因此从请求保存，绝不以 building_code 替代。
- 用户给出的一间教室示例保存在 `src/test/resources/classroom/occupancy.user-example.json`。用户报告完整响应为 63 间、5 层；完整文件未提供。`ClassroomFixtures.syntheticBatch()` 仅从样例生成 63 条唯一 ID、5 层的合成测试数据，不能作为完整真实响应证据。
- 编码规则已由用户确认：0 空闲、1 非空闲，左起第 1～12 节。`111100110111` 的空闲节次是 5、6、9；5～7 不连续空闲。
- 时间已独立确认并集中存入 `src/main/resources/classroom-times.properties`：08:00–08:45、08:55–09:40、10:00–10:45、10:55–11:40、14:00–14:45、14:55–15:40、16:00–16:45、16:55–17:40、17:50–18:35、19:20–20:05、20:15–21:00、21:10–21:55，时区 Asia/Shanghai。

仍未知：完整原始响应/前端方法、未出现字段的可选性、全部业务错误码、学校对第三方服务的授权条件、教室总目录覆盖、临时调课/考试/特殊预约是否全部进入占用数据、物理开门情况。程序只表达学校此次返回的状态，不把上述未知事项当成已验证。
