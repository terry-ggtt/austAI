# 第二课堂活动与组织查询拒绝：根因与修复

2026-11-18，用户报告活动列表、详情、组织均显示核对账号密码。此次有限只读排查使用本机唯一ACTIVE绑定，原始JWT仅在进程内解密并发往固定学校origin；未提交密码、未报名或修改学校数据，未保存原始个人响应。
自动化测试仍全部使用Mock，此处为单独授权故障排查，不混淆两类验证。

## 真实对照

| 请求 | 凭证/参数 | HTTP/业务code | 结果 |
|---|---|---|---|
| 活动列表、详情、组织 | 无JWT | HTTP200 / 10001 | 拒绝，信息属于认证类 |
| 活动详情 | 当前JWT，同一id=566950 | HTTP200 / 0 | 成功 |
| 组织 | 当前JWT，同一nature | HTTP200 / 0 | 成功，166项 |
| 活动列表 | 当前JWT，search/pageNum/pageSize | HTTP200 / 10000 | 仍拒绝 |
| 活动列表 | 上述参数+sortType=1 | HTTP200 / 10000 | 仍拒绝 |
| 活动列表 | 当前JWT，原抓包完整筛选组合，不含activityTime | HTTP200 / 0 | 成功，当前页10项 |
| 活动列表 | 同一组合，含原抓包日期 | HTTP200 / 0 | 成功，当前页10项 |

进一步直接运行修改后的Java SecondClassroomHttpClient和SecondClassroomAdapter，三个真实只读结果全部解析成功：活动10、详情1、组织166。仅输出类型/数量，不保存活动介绍、联系人或组织原始响应。
活动的日期省略在本次调用中有效，不代表已经确认页面如何动态生成日期。未做逐字段删减实验，因此不声称某一个筛选字段单独就是唯一必填字段。

## 根因

1. 初版Operation将三个接口标为匿名，Service明确传null，HttpClient不注入Authorization。即使用户已登录第二课堂，这三条路径也完全没有使用该会话。
2. 测试页面默认只传search/pageNum/pageSize，Service未补齐已抓包组合；即使修复JWT，列表仍被拒绝。
3. code非0统一转换BUSINESS，页面却将其误写成核对账号密码。该提示缺乏依据，且无安全的操作名/业务码诊断。

## 修改

- 三个Operation均使用原始JWT；Service沿用sessions.require/execute，按当前应用身份读取独立会话，无法由userId参数切换。
- 列表默认组合：search=""、pageNum=1、pageSize=10、sortType=1、classifyId=0、status="4,5,6,7"、level=0、organizationName=""、fieldType="activity_iseErollment"、keyWord="switch"。显式输入覆盖默认值；activityTime仍可选，无硬编码默认日期。
- 业务拒绝提示改为授权/查询条件排查，不将查询失败直接归因为密码。
- 仅记录固定操作名与有界整数业务code；不记录URI、JWT、密码、学校msg或响应内容。仍不擅自把10000/10001扩展成所有接口的通用枚举；HTTP401使用原有版本隔离失效机制。
- 新增/扩展Mock回归：三个请求头、未绑定拒绝、完整参数/显式覆盖/无日期、三个路径401失效，以及日志和页面提示脱敏。

## 用户复测

服务更新后刷新 http://127.0.0.1:8080/academic#second-section 。应用Bearer只在页面内存，刷新后先重新登录AUST AI；第二课堂JWT仍在加密数据库，可点击“读取个人信息 / 检查已有授权”复用。若学校已使其失效，再独立登录第二课堂。
依次查询活动列表；将列表ID填入详情；查询组织。失败时提供所点功能和时间，后台可按operation/code定位，不需要发送密码或JWT。

## 验证与部署结果

Maven verify：190项（125单元+65集成），失败/错误/跳过均0；浏览器11项通过；Java格式、JS语法和git diff检查通过。真实学校只读排查共12次GET（9次对照+3次实际Java传输/Adapter验证），无自动重试、密码登录或写操作。
修复版已恢复到8080，健康UP，并通过实际HTTP确认页面新错误提示已生效。数据库与加密会话保留；没有Git提交推送。
