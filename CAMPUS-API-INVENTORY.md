# AUST AI 校园接口盘点与接入设计

2026-11-22。当前工作副本位于 `D:/AustAI`，实际 Spring Boot 仓库为 `backend-java/backend-java`。原目录为空。Java 仓库包含现有未提交修改。

## 证据与状态

- **线上证据**指历史交付已记录的真实访问，或本次报告中另有复测记录。
- **样本**指真实解码文件、用户抓包转述或单条观察。合成夹具仅验证本地契约。
- **待验证**指缺少真实成功响应、请求细节或可用授权。保留原门禁。

下表教务路径基于 `https://jwglyd.aust.edu.cn/app-ws/ws/app-service/`，采用 POST 表单及现有动态签名，会话业务请求附学校 Token。二课路径基于 `https://win.9xueqi.com/api/app/client/v1/`，读操作使用当前用户原始平台 JWT，`params` 按现有协议编码。应用侧私有路由使用 AUST AI Bearer，由 Java 解析本人身份。

| 模块 | 上游路径与参数（省略通用认证） | 返回和证据 | 原有接入 / 本次方案 |
|---|---|---|---|
| 教务登录 | POST `verify-code`、`login`，`user_code/passwd` | 校验与学校会话，线上 | Java/App 已接入，Agent 不接触学校认证 |
| 教务学期 | POST `common/get-semester`，`biz_type_id` | 学期及 ID，线上 | Java 已接入，按本人项目与现有校历查询 |
| 教务课表 | POST `student/course/schedule/get-course-tables`，`biz_type_id,semester_id,start_date,end_date` | 课次与时段，线上逐周同步已验证 | 保留 Java 同步；Agent 加学期、详情追问与条件查询 |
| 自定义课 | Java POST `academic/schedule/manual-courses/drafts`、`drafts/{id}/confirm` | 草稿、冲突、确认响应 | 仅 App 确认写入，Agent 仅草稿 |
| 校区与教学楼 | POST `room/borrow/campus/building/search`，`authorized`，授权模式才带 `biz_type_id` | 校区嵌套教学楼及 ID；历史抓包转述 | Java 已有归一化目录；复用 |
| 单日楼占用 | POST `room/borrow/occupancy/search`，`building_id,start_date,end_date=""` | 日期、12 节 bitmap、教室楼层/容量，用户单室样例 | Java 已有单楼节次计算；接入时段/教学楼/容量；需真实复验 |
| 其他房间查询 | POST `room/borrow/room/search`、`room/borrow/occupancy/page-search` | 有路径与部分请求字段；覆盖和响应缺失 | 待验证，原门禁保留 |
| 培养方案 | POST `student/course/plan/my-plan`，`biz_type_id` | 真实解码文件 4 个一级类别、95 门课 | Java 递归 DTO 已有；Agent 查询分类/课程/要求 |
| 培养方案课程详情 | POST `student/course/plan/course-detail`，`plan_course_id,plan_type` | 真实解码文件含递归 list/text/textarea | Java 校验课程归属后请求；Agent/Android 详情 |
| 替代课程 | 同 my-plan 的两个替代数组 | 仅见空数组，非空关联语义待确认 | 可报告返回状态；待核非空映射与推断 |
| 校历假期 | POST `school/calendar/holiday`，`biz_type_id,semester_id` | 用户抓包转述，Java 有路由 | 可接只读，实时复验 |
| 本人成绩 | POST `student/exam/grade/get-grades`，`biz_type_id,kind` | 用户抓包转述，Java 成绩 DTO | 本人鉴权，模型不接收分数 |
| 教务个人信息 | 登录响应、Java `auth/me`、`academic/projects` | 本人基础资料与可用教学项目 | 按已有白名单；独立学籍/考试安排无证据 |
| 二课登录及身份 | POST `token`，`schoolCode,code,password,openId`；GET `student/user/my-info` | 授权与本人资料 | Java 独立授权，`identity` 缺成功响应；不另猜接口 |
| 二课列表、分类、组织 | GET `page/activity/list`，`pageNum,pageSize,search,classifyId` 等；`organization/department`，`nature` | 活动分页、部门数组；线上 | Agent 分页与分类；独立 `choice-sort` 待原始请求/响应 |
| 二课详情 | GET `activity/detail/non-member`、`activity/detail/participant`，`id` | 活动详情、本人当前参与状态 | 原有 Java，加入针对本人参与状态的工具 |
| 二课本人记录 | GET `activity/my-list`，`pageNum,pageSize` 与分类条件 | 本人活动分页，线上 | Java 维持分类映射，Agent 报名与记录分开 |
| 二课学分 | GET `student/user/transcript`，`pageNum,pageSize,scoreStatus`；`decimal`；`dict/school/system-para/list`，`fieldType,keyWord` | 成绩单分类、学时原值与单位配置 | 复用 Java，不由报名推断积分 |
| 二课排名 | GET `student/achievement/rank` 与 `student/achievement/self/rank`，`level=9/10`，公开排名另带分页 | 脱敏排行榜和本人排名 | Java 已实现；线上成功样本待确认 |
| 二课站内通知 | GET `message/notice/list`，`pageNum,pageSize`；`message/notice/un-read-count` | 消息分页、未读计数 | 复用现有 Java，只读 |
| 二课开关/模板 | GET `is/module`、`flow-template/list` | 模块开关、模板数组 | Java 已实现；模块开关仅表示配置，不推断用户权限 |
| 二课诚信/申诉 | GET `dict/school/system-para/credit/list`、`credit/user/appeal-list`（分页） | 规则及空页证据 | 原 Java 保留；非空申诉语义待验证 |
| 其他二课记录 | `identity`、`choice-sort`、`banners`、`noPage`、`count`、`wx/signature`、未确认字典 `list` | 缺完整成功请求/响应与消费行为 | 待验证；历史报名/取消实现的入口保持关闭 |
| 校园公告 | 采集器 HTTPS GET，来源登记与选择器见 Java `docs/campus-data-v1.1.md` | 官方列表、详情正文、附件，历史导入现有数据库 | 保留写入和持久化链；复用查询并扩展类别/来源 |
| 校园服务 | [公共服务](https://www.aust.edu.cn/index/ggfw.htm)、[网上办事大厅](https://service.aust.edu.cn/EIP/nonlogin/serviceHandleCenter/handleCenter.htm)、[校园无线网说明](https://metc.aust.edu.cn/info/1010/2639.htm) | 官方网页目录和指南；独立网络诊断 API 无契约 | Java 配置官方入口，Agent 和 Android 展示链接 |

接口参数和字段原始出处见 Java 仓库的 `docs/academic-api-catalog.json`、`docs/four-read-capture-evidence.md`、`docs/classroom-daily-evidence.md`、`docs/academic-plan-real-regression.md`、`docs/second-classroom-api-catalog.md`、`docs/second-classroom-completion.md`，以及 `tests/fixtures/academic`。公告采集证据保存在 `crawler_evidence` 与 `crawler_output`。根目录历史脚本、响应和时刻表仅用于佐证旧教务流程，其中原始私人认证及响应不纳入交付。

## 业务差距和设计

1. Java 已有身份隔离和模块 DTO，优先复用。教室组合查询复用现有节次计算，限制扫描楼栋数量并同时返回覆盖及失败；公告查询扩展原查询条件，保持采集事务和现有数据；校园服务以配置资源提供。
2. FastAPI 的 DeepSeek 入口原先只进行工具选路，最终业务回答主要来自固定短句。注册表按校园领域组织；独立同轮调用并行，有依赖的条件查询在工具内部按证据顺序执行。工具结果的结构化卡片由服务器生成，模型据受限证据组织中文回答。
3. 多轮保留请求可复用的结构化实体引用，由服务端按应用会话绑定、限时保存；Android 发送同一聊天标识。个人详情仍由 Java 重新授权。
4. Android 复用现有聊天、公告、课程与活动详情，补校园能力入口和官方链接。接入网关仅放行明确的读路径。保留已验证的二课只读部署与草稿确认保护。

上线判定遵循线上证据、样本验证、缺失契约三个级别。真实联调与真机结果记录于交付报告。
