> 本阶段扩展与最新边界请看 [第二课堂扩展交付与验收](second-classroom-completion.md)。下文保留上一阶段记录。

# 第二课堂 API

实现位置：`backend-java/backend-java`。Java 21 / Spring Boot 4.1.2 / Jackson 3。

## 身份与通用约定

所有接口要求已有 AUST AI `Authorization: Bearer <APP_TOKEN>`，沿用原应用认证及 HTTPS/本地回环限制。
APP_TOKEN 来自已有 `/api/v1/auth/login`。它不是第二课堂 JWT。
成功响应沿用项目直接返回业务 DTO 的规范；失败返回 `{"code":"SECOND_CLASSROOM_...","message":"..."}`。
用户身份只来自 Spring Security，不接受 userId/ownerId/studentId 来切换数据。绑定学号必须同时匹配应用已验证学号和学校 my-info。

第二课堂上游的 Authorization 是原始 JWT，无 Bearer；该 JWT 不返回客户端，不写日志。
退出只删除当前内部用户的本地第二课堂绑定；不声称撤销学校 JWT。同一个内部用户的设备共享此模块绑定，应用会话仍各自独立。

## 调用示例

以下 curl 使用 Bash 环境变量；Windows PowerShell 请用 `curl.exe` 并调整变量与 JSON 引号，或在 IDEA HTTP Client 中使用私密环境变量。占位值均为合成值，不把真实密码保存到 `.http`、终端历史或版本库。
基础地址 `http://127.0.0.1:8080` 仅用于本地；远程部署必须 HTTPS。

```bash
# 已有应用登录得到 APP_TOKEN 后，另行授权第二课堂；不能复用教务 Token/Secret
curl -X POST "$BASE/api/v1/second-classroom/auth/login"   -H "Authorization: Bearer $APP_TOKEN" -H 'Content-Type: application/json'   --data '{"studentCode":"SYNTHETIC-STUDENT","password":"SYNTHETIC-PASSWORD"}'

curl -X DELETE "$BASE/api/v1/second-classroom/auth/session" -H "Authorization: Bearer $APP_TOKEN"
curl "$BASE/api/v1/second-classroom/me" -H "Authorization: Bearer $APP_TOKEN"
curl "$BASE/api/v1/second-classroom/activities?pageNum=1&pageSize=10&search=" -H "Authorization: Bearer $APP_TOKEN"
curl "$BASE/api/v1/second-classroom/activities/566950" -H "Authorization: Bearer $APP_TOKEN"
curl "$BASE/api/v1/second-classroom/organizations?nature=1,2,3,4,7,19" -H "Authorization: Bearer $APP_TOKEN"
curl "$BASE/api/v1/second-classroom/transcript?pageNum=1&pageSize=10&scoreStatus=0" -H "Authorization: Bearer $APP_TOKEN"
curl "$BASE/api/v1/second-classroom/rankings?pageNum=1&pageSize=10&level=10" -H "Authorization: Bearer $APP_TOKEN"
curl "$BASE/api/v1/second-classroom/rankings/self?level=9" -H "Authorization: Bearer $APP_TOKEN"
curl "$BASE/api/v1/second-classroom/config" -H "Authorization: Bearer $APP_TOKEN"
```

## 参数与返回

| 路由（前缀 /api/v1/second-classroom） | 参数 | 成功返回 |
|---|---|---|
| POST /auth/login | studentCode 非空≤64；password 非空≤512 | `{user:{studentCode,name,collegeName,majorName,className,grade},authenticated:true}` |
| DELETE /auth/session | 无 | 204，无响应体 |
| GET /me | 无 | Profile；每次实时验证 my-info |
| GET /activities | pageNum≥1，pageSize 1..100，默认1/10；其他见下文 | Page<Activity> |
| GET /activities/{id} | 正整数 ID | Activity |
| GET /organizations | nature 默认 `1,2,3,4,7,19`，仅这些已观察数值 | Organization[]，同名不同 ID 不合并 |
| GET /transcript | pageNum/pageSize；scoreStatus 仅0 | Page<TranscriptCategory> |
| GET /rankings | pageNum/pageSize；level 默认10，仅9/10 | Page<Rank> |
| GET /rankings/self | level 默认10，仅9/10 | Rank（单对象） |
| GET /config | 无 | `{settings:{...},scoreUnits:[{des,name,id}]}` |

活动筛选白名单：`search,pageNum,pageSize,sortType,activityTime,classifyId,status,level,organizationName,fieldType,keyWord`。
page/sortType/classifyId/level 转成整数，activityTime 是非负 long 毫秒；其他值保留字符串，最长512字符。
默认补齐已抓包且于2026-11-18真实验证成功的组合：search=""、sortType=1、classifyId=0、status="4,5,6,7"、level=0、organizationName=""、fieldType="activity_iseErollment"、keyWord="switch"。调用方显式值可覆盖默认值。activityTime 不设置默认值，省略日期已验证成功，不推断 fieldType/keyWord 的业务含义。未知筛选名拒绝。
活动、详情、组织均要求当前用户已绑定第二课堂会话，并携带原始JWT。真实对照显示匿名调用均返回code=10001，带JWT后详情/组织成功；活动列表还需上述完整参数组合。

Page：`{total,pageNum,pageSize,list}`。分页元数据采用学校返回值，不假设响应 pageSize 等于请求值。

Activity：`{id,name,introduce,hours,credit,activityStatus,fields,unmappedFields}`。
- id 统一字符串，introduce 完整保留；客户端必须按不可信 HTML 处理，禁止直接未过滤插入网页。
- hours/credit 分开采用 BigDecimal；activityStatus 保留原始 JSON 值。
- fields 只投影已知业务字段：logo、分类、组织、地址、所有活动/报名时间、人数、限制、附件、联系/负责人、签到/作业配置、位置及换算原始字段等，完整 allowlist 见 Adapter。
- 时间保留原始毫秒，不改时区。未知字段仅保存字段名到 unmappedFields，避免无审查泄露未知字段值；接入新字段需补充契约和测试。
- 不把 credit 当已获得学分，不凭经纬度判断线下活动，不据 isAbleEnroll 或空余人数保证能报名。

TranscriptCategory：`{minHours,minScore,name,rtScore,isQualified,type,classifyName,rtHours}`。
minHours/minScore 为 BigDecimal；rtScore/rtHours 是 `{raw,value,status}`，status 为本地解析状态 PARSED/EMPTY/MISSING/INVALID。
空字符串保留 raw，value=null；非数字原文保留而不是变成0。isQualified 保留 Integer，包括未知值；type 保留原值。
不自行计算总学分或是否达标，空 list 是成功。

Rank：`{rownum,score,hours,studentCode,name,className,majorName}`。三个数值为 BigDecimal。
他人学号默认仅保留首尾两位，中间 `****`；短学号完全遮蔽。去掉外部 id、性别、校区等非展示必需信息；不落库、无共享缓存。
self/rank 额外核对返回学号是当前已绑定学号。

## 错误

| code 后缀（均带 SECOND_CLASSROOM_ 前缀） | HTTP | 行为 |
|---|---|---|
| DISABLED / KEY_UNAVAILABLE | 503 | 运维检查启用开关/密钥；无默认密钥 |
| NETWORK / TIMEOUT | 503 / 504 | 网络失败/完整响应超时；无自动重试 |
| UNAUTHORIZED | 409 | 上游HTTP401，清理对应版本密文并标记INVALID；重新授权 |
| FORBIDDEN | 403 | 上游HTTP403；不猜测为JWT过期 |
| RATE_LIMITED | 429 | 本地预算或上游429 |
| UPSTREAM | 502 | 其他非2xx（含5xx），不跟随重定向 |
| BUSINESS | 502 | code非0，业务过期码未知，暂不将所有业务错误视为过期 |
| JSON_INVALID / FIELD_INVALID / TOO_LARGE | 502 | JSON、结构类型或2MiB限制 |
| SCHOOL_MISMATCH / ACCOUNT_MISMATCH / NOT_BOUND | 409 | 身份不符或未绑定 |
| INVALID_INPUT | 400 | 业务参数拒绝 |

已有通用参数校验错误沿用 INVALID_REQUEST，应用未登录沿用 AUTHENTICATION_REQUIRED。
错误不包含上游 msg、URI、JWT、密码、原始响应或异常 cause。

## 本机图形测试

打开 `http://127.0.0.1:8080/academic#second-section`。启动方式与密钥保护见架构文档的“本地测试界面”。全部10个API均有对应操作按钮，DELETE的204成功无需JSON响应体。


活动与组织认证/默认参数修复的真实证据、边界与复测方法见 [排查记录](second-classroom-read-auth-fix.md)。

## 2026-11-26 报名契约更新

本次代码开放已认证用户的报名预检与提交，取消报名继续禁止。预检返回供确认提交使用的requestId；提交必须携带confirmed=true。当前参与记录、已受理操作以及PENDING/UNKNOWN操作均参与防重复校验；更换requestId不会绕过同活动阻断。学校已受理不等于审核成功，未知结果不得自动重试。新增ALREADY_PARTICIPATING、ENROLLMENT_STATUS_UNVERIFIED错误；完整请求/响应及本次239项Java回归证据见[交付文档](../../../AGENT-UPGRADE-DELIVERY.md)。本次尚未部署，也未执行真实学生报名；旧文档的运行环境状态不代表本次代码已上线。
