> 本阶段扩展与最新边界请看 [第二课堂扩展交付与验收](second-classroom-completion.md)。下文保留上一阶段记录。

# 第二课堂接口证据目录

来源：用户于2026-11-18提供的完整开发任务和其中手动抓包描述。并未提供完整HAR/前端源码或全部原始响应。
初版实现与Mock测试使用该描述及明确合成样例；2026-11-18根据用户故障报告，对活动列表/详情/组织进行了有限只读真实对照和Java解析验证。仅这三项本次验证成功，其他接口不据此声称已真实联调。

学校固定10361；origin固定 `https://win.9xueqi.com/api/app/client/v1/`。

| 上游接口 | 方法 | params | Authorization 证据 | 实现状态 |
|---|---|---|---|---|
| /token | POST，无JSON Body | schoolCode=10361,code,password,openId="" | 登录不带JWT | 已实现 |
| /student/user/my-info | GET | 无 | 原始JWT | 已实现，学校/账号/姓名/外部ID验证 |
| /page/activity/list | GET | 已观察筛选及分页 | 原始JWT（真实对照确认） | 已实现并真实验证 |
| /activity/detail/non-member | GET | id | 原始JWT（真实对照确认） | 已实现并真实验证 |
| /organization/department | GET | nature | 原始JWT（真实对照确认） | 已实现并真实验证 |
| /student/user/transcript | GET | pageNum,pageSize,scoreStatus=0 | 原始JWT | 已实现 |
| /dict/school/system-para/list | GET | fieldType=school,keyWord=score_unit | 原始JWT | 已实现 |
| /decimal | GET | 无 | 原始JWT | 已实现 |
| /student/achievement/rank | GET | pageNum,pageSize,level=9/10 | 原始JWT | 已实现 |
| /student/achievement/self/rank | GET | level=9/10 | 原始JWT | 已实现 |

共10个上游操作、10个应用API（本地删除替代了上游的独立字典入口，config组合两次请求）。

## 编码证据与边界

两个精确回归样例：
```
params=%257B%2522id%2522:566950%257D
params=%257B%2522pageNum%2522:1,%2522pageSize%2522:10,%2522level%2522:10%257D
```
Codec 从原始业务值序列化JSON，按UTF-8字节构造唯一一次最终URI：花括号/引号等为双层百分号转义；保留抓包中的冒号/逗号。
&、+、%、空格、中文及查询分隔符均双层转义，Mock验证解码两次后完整还原字段，不截断。
这只能确认与已给片段一致及特殊字符的本地往返正确；特殊字符密码在真实客户端中的具体编码行为仍需完整抓包验证，不能据两条数字参数样例声称线上密码特殊字符已验证。

## 待确认事项

- 当前真实验证活动返回page对象、组织返回数组，Java Adapter均通过；后续新版本结构仍需重新确认。
- 活动、详情、组织已确认需要原始JWT；其他未知业务权限仍不能从一次成功推断。
- activityTime 页面生成/动态更新规则；当前只透传调用方明确传入值。
- fieldType/keyWord、activityStatus、nature4/7、scoreStatus其他值、type、waysConvert等枚举。
- schoolId/ID支持数字或字符串，其他字段按现有证据严格解析；出现新类型应通过脱敏抓包变更契约，不宽松吞错。
- JWT有效期、业务认证失效code、刷新协议、上游退出/撤销协议。
- 院系/全校排名level，非空复杂附件/负责人等结构。

## 未纳入

/wx/signature、/identity、/modules、/banners、/noPage、/un-read-count、/count，以及 fieldType=instructor/attachments/wzut_upgrade 的 /list。
活动报名、取消、签到、提交作业、学时审核和成绩修改均未实现，无未经验证写接口。


活动与组织认证/默认参数修复的真实证据、边界与复测方法见 [排查记录](second-classroom-read-auth-fix.md)。
