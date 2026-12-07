# 四个只读接口：用户手动抓包契约说明

证据来源：2026-11-17 用户在当前会话中提供的手动抓包请求/响应字段说明。原始 HAR、完整响应文件及前端方法文件未提供；本次没有调用学校验证。示例数量和取值均为用户报告，不是运行时常量。

A. POST room/borrow/campus/building/search：authorized=false；外层 err_code="00000"、err_msg=""、business_data 为 Base64 JSON。解码为校区数组，校区 code/id/name 为 String，buildings 为教学楼数组，教学楼 code/id/name 为 String。报告为两个校区、18 栋教学楼；code 和 id 不必相同。只有 authorized=false 分支有本次手动响应证据。

B. POST student/course/plan/my-plan：biz_type_id=1。根字段 name、plan_type、plan_course_groups、plan_courses、plan_contexts、major_course_substitutions、std_course_substitutions。分组递归嵌套；课程字段 id、course_code、course_name、credits、period、compulsory、remark。未给出分组节点完整子字段、课程关联方式和所有字段类型/可空性，保持原树及未知结构，不推断毕业资格。

C. POST school/calendar/holiday：biz_type_id=1、semester_id=340。成功 business_data="W10="，解码为 []。非空元素 schema UNKNOWN；semester_id 来自请求，不能固定340。

D. POST student/exam/grade/get-grades：biz_type_id=1、kind=all。根字段 semester_lessons[]、total_credits、total_gp。学期字段 code、id、lessons[]、semester_credits、semester_gp。课程字段 course_code、course_name、course_credit、course_gp、score_text、passed、exam_grades[]。数字可能为字符串，passed 可能为字符串 true/false，score_text 可能非数字。exam_grades 的元素字段 UNKNOWN；不得推断绩点公式。

公共协议复用现有表单 POST、当前学校会话 token/secret、签名、超时及信封解码。不复用抓包时的 Token/签名/时间戳。用户手动观察、合成数据 Mock 回归、Java 真实联调分开记录。

本说明更新之前 classroom-request-evidence.md 中教学楼分支的证据状态；其他三个教室/占用路径仍只有请求字段证据。
