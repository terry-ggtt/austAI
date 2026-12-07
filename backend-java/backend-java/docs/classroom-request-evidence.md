# Classroom request evidence — user report, 2026-11-17

来源：用户本次消息中转述的学校前端调用证据。没有附带完整方法源码或响应样例；未独立复核。

|POST 相对路径|观察字段|已知条件|
|---|---|---|
|room/borrow/campus/building/search|token, authorized, biz_type_id|仅 authorized=true 时加入 biz_type_id|
|room/borrow/room/search|token, room_name|UNKNOWN|
|room/borrow/occupancy/page-search|token, start_date, end_date, room_id, room_name, page_no, page_size|UNKNOWN|
|room/borrow/occupancy/search|token, start_date, end_date, building_id|UNKNOWN|

必填/可空/省略规则、authorized 的线上编码、日期/时间格式、分页起点、页码含义、学生权限、读写语义、所有响应字段及覆盖范围：UNKNOWN。

请求草稿中的 true/false、ISO 日期、one-based 页码只是 Mock 用编码，不作为学校已验证契约。后续接入须逐一替换/确认。

不将上述接口标为 VERIFIED 或 INTEGRATED。测试能验证本地实现，不能验证真实学校权限与响应。
