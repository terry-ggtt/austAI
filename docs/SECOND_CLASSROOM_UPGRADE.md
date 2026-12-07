# 第二课堂接口升级验收

核验日期 2026-12-07。客户端继续经 Java 访问学校服务，Agent 使用 Java 的结构化结果。依据为当前实现、用户粘贴的接口清单和官方公开的只读响应。工作区及附件中未找到原始 HAR。

## 接口对照

| 功能 | 现有调用与本次改动 | 验证范围 |
|---|---|---|
| 学校与学生资料 | 保留已接入的配置、模块、本人资料和组织查询。资格评估复用本次已核对身份的个人资料，增加组织名称和诚信分判断 | Java 夹具。清单中的其他资料路径尚无原始响应 |
| 活动列表 | 保留 `/activities` 和 `/activities/browse`。增加动态分类、排序和高级筛选入口，关键词、组织和日期沿用现有读取契约 | 自动化测试。真实学校分类字典形状待复核 |
| 活动补充详情 | 同一活动详情路径新增 `section=notices` 或 `section=materials`。Java 固定转发 `activity/noticeListNew` 或 `activity/material/list`，仅公开界面需要的字段 | 通知路径来自附件的抓包描述，材料路径只有前端调用证据。本轮无真实业务响应样本 |
| 本人参与详情 | `/activities/{id}/participant` 先通过本人报名列表核验归属，之后才读参与详情。增加归属、报名状态、取消状态和独立参与阶段。旧客户端仍使用同一路由 | 模拟器及自动化夹具。本轮无真实账号验收 |
| 报名和取消 | 继续使用现有本人预检、显式确认、幂等和结果回查。App 展示材料列表，填写及上传走官方网页 | 既有无材料流程与回执契约夹具。原生文本及文件报名提交待协议验证 |
| 签到签退 | 可查询本人参与记录中的签到签退次数。Agent 引导打开官方入口 | 匿名 `wx/signature` 实查 HTTP 200、业务码 0，返回 `appId`、`nonceStr`、`signature`、`timestamp` 和 `url`。官方前端资源存在扫码桥接与加解密相关标记。原生相机提交、微信 SDK 初始化、完整二维码协议和实际签到签退仍待验证 |
| 原网页 | App 并行启动空白 WebView 和 Java 身份校验，向官方 origin 发出预连接提示。分开展示授权衔接和网页加载，并提供失败重试 | 官方首页公开 HTTPS 返回 200。未测真实账号从点击到网页可操作的时延 |

## 状态与权限

Java [SecondClassroomStatus](../backend-java/backend-java/src/main/java/dev/austai/backend/secondclassroom/service/SecondClassroomStatus.java) 分别解释活动生命周期、参与阶段、报名申请和取消状态。活动详情的默认报名代码不能作为本人归属证据。名单完整且没有目标活动才确认无报名记录。Java 继续负责资格、容量、时间窗口、身份和最终写入保护。对仅有数字限制且缺少可比对字段的条件保留未知。未新增数据库表，未引入二维码原文或校园凭据日志。

## 主要修改位置

- Java 的二课适配器、状态解析、本人查询、活动读取、推荐评估和两个只读控制器。
- Android 的 [活动页](../android-app/src/ActivitiesScreen.tsx)、[报名状态](../android-app/src/enrollment.ts)、[网页入口](../android-app/src/SecondClassPortal.tsx)、请求和响应契约。
- Agent 的 [确定性查询路由与结果解释](../ai-service/app/agent/deepseek.py) 和 [官方签到入口](../ai-service/app/agent/runtime.py)。

## 尚待验证

需要脱敏后的 HAR、已核实的扫码桥接协议、上传接口和合法测试活动，才能验证原生报名材料提交及签到签退。取消记录删除、管理写入、评论投票和提醒没有作为学生端核心流程开放。没有执行真实报名、取消、签到或签退操作。

## 核验与发布

- Java 全套验证 139 项单元和 114 项集成通过，1 项跳过。随后二课专项 6 项单元和 43 项集成通过，覆盖无本人归属时忽略默认状态码、以本人列表状态为准、通知和材料字段投影。
- Agent 离线 316 项通过、4 项跳过，17 项真实服务标记用例未运行。Android 类型检查通过，60 项单测通过，1 项联网契约跳过。
- Android API 35 模拟器以合成会话验证 WebView 在登录衔接返回之前已挂载，随后进入网页加载和关闭流程。该夹具主动阻断学校 HTTPS，真实账号登录与真实首屏耗时未验收。[模拟器结果](../android-app/artifacts/beta7-portal-focused/result.json)
- Java 和 Agent 已部署，公网公开接口和私有接口鉴权核验通过。PostgreSQL 与 Redis 沿用原实例。
- Android Beta 7（versionCode 10）已采用原备案证书签名并发布。完整 APK 82,420,001 字节，SHA-256 为 `1de1f9489d6fafe0d7f9833c013c2d03304c83c14d03ad921c685daa8ed5a7e2`。Beta 6 能发现 Beta 7，Beta 7 返回无更新，Beta 6 安装包仍可下载。[Beta 7 公网下载安装](https://43.143.94.32/updates/beta/qingtu-10-1de1f9489d6fafe0d7f9833c013c2d03304c83c14d03ad921c685daa8ed5a7e2.apk)
