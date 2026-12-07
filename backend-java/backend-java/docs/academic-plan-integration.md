# 培养方案、课程详情与替代课程

## 检查与实施

原项目已有 AcademicReadClient / AcademicReadService / AcademicReadController、AcademicTrainingPlanAdapter 和 TrainingPlan DTO。原实现保留原始 courseGroups，但只转换顶层课程。本次扩展这些组件，不另建同义的 Client/Service，不修改学校认证、签名、公共解码或数据库。

调用链：当前认证用户 → 当前设备学校会话 → 已授权教学项目 → my-plan → 原信封 Base64/JSON 解码 → 递归 Adapter → 课程树、方案内容、替代信息。同一页面只请求一次 my-plan。详情点击时，后端重新查询当前用户方案，检查课程 ID 属于该方案，再取响应中的 plan_type 请求 course-detail。这增加一次方案请求，换取无跨用户缓存、无过期授权判断；不信任客户端传入的 plan_type、ownerId 或 studentId。

## 证据与状态

- `POST student/course/plan/my-plan`：用户提供手动抓包字段契约，递归节点字段已确认；当前实现与本地 Mock 已验证，真实 Java 联调未执行。
- `POST student/course/plan/course-detail`：用户提供 `plan_course_id=133777, plan_type=major` 和数组节点契约；当前实现与本地 Mock 已验证，真实 Java 联调未执行。值 133777/major 仅为用户示例，生产请求从路径 ID 和当前方案类型生成。
- 完整原始抓包文件未提供。`plan-tree.synthetic.json`、`course-detail.synthetic.json` 是基于用户字段说明构造的合成夹具，不称为真实响应文件。
- 替代课程仅观察到两个空数组，非空关系字段未知；不执行自动替代、成绩推断或毕业判断。

## 对外接口与 DTO

```text
GET /api/v1/academic/plan/me
GET /api/v1/academic/plan/courses/133777/detail
Authorization: Bearer <当前用户应用凭证>
```

多项目账号可附带 `bizTypeId`，必须属于当前学校会话。详情课程不在当前方案返回 403 PLAN_COURSE_FORBIDDEN，且不会发出学校详情请求；学校 HTTP 401/403 清除当前学校凭证并返回 409 SCHOOL_REAUTHENTICATION_REQUIRED，超时沿用 504 SCHOOL_TIMEOUT。未知的学校特有业务码保持原分类，不猜测。

保留原 TrainingPlan 字段 `name/planType/courseGroups/courses/contexts/majorCourseSubstitutions/studentCourseSubstitutions`，新增 `courseTree`。`courseGroups` 为原始结构，`courseTree` 为标准化树，不应同时累加统计。示意（合成数据，省略其他字段）：

```json
{
  "name": "Synthetic training plan",
  "planType": "major",
  "courses": [],
  "courseTree": [{
    "id": "group-root", "name": "基础类别", "courseTypeName": "基础",
    "credits": {"rawText": "20.00", "value": 20.00, "status": "PARSED"},
    "remark": "分组要求", "courses": [],
    "groups": [{
      "id": "group-child", "name": "专业类别", "groups": [],
      "courses": [{"id": 133777, "courseCode": "CODE-DIFFERENT", "courseName": "合成课程",
        "credits": {"rawText": "2.125", "value": 2.125, "status": "PARSED"},
        "compulsory": {"rawText": "false", "value": false, "status": "PARSED"}, "remark": "必选"}]
    }]
  }],
  "majorCourseSubstitutions": [], "studentCourseSubstitutions": []
}
```

详情节点保留 `title/type/contentPresent/content/children`。list 数组递归转换 children，未知类型原始 content 保留，不因新 type 拒绝整份响应；缺失 content 与显式 null 可通过 contentPresent 区分。例如：

```json
[
  {"title":"说明","type":"text","contentPresent":true,"content":"合成文本","children":[]},
  {"title":"备注","type":"textarea","contentPresent":false,"content":null,"children":[]},
  {"title":"未来节点","type":"future-kind","contentPresent":true,"content":{"unverified":"preserved"},"children":[]}
]
```

学分沿用 BigDecimal 和原始文本/解析状态。父分组和子分组不求和；compulsory 与 remark 同时展示。递归深度和节点预算限制异常响应，避免无限嵌套。

## 文件与本地操作

- 修改 academic 下 AcademicReadModels、AcademicTrainingPlanAdapter、AcademicReadClient/Service/Controller、AcademicOperation；ApiExceptionHandler 增加课程拒绝访问分类。
- 新增 AcademicPlanTest、两个合成 Fixture；扩展 AcademicClientTest、AcademicLoginIT、浏览器测试。
- 修改 academic-ui/app.js 展示递归课程、详情按钮及“暂无替代课程”；更新 Catalog 与本文件、AI_CHANGELOG。

打开 `http://127.0.0.1:8080/academic`，刷新并登录，点击“查询我的培养方案”，展开课程类别，再点击课程详情按钮。查看方案、课程和替代信息不会触发三个独立学校 API。退出或重新登录会清除页面个人数据。

所有测试使用本地 Mock 与合成样例，不自动请求真实学校接口。不保存教务密码，不缓存混用个人方案，不提交或推送 Git。
