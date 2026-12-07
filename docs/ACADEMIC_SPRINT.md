# AUST AI 学业专项交付

2026-11-27 · 使用 Android、Python Agent 和 Java 两个后端的现有部署边界。

## 根因与改动

- 旧加课工具要求本轮原文同时包含课程名称、地点和确定时间。新一轮只说“帮我加课”无法通过旧工具的原文取证。“9–12 周、周五、下午、A307”会因为没有确定节次而停在澄清。本地复现两种请求都未发出 Java 草稿调用。
- 旧工具一次接收一门课，周期输入只覆盖起止周及奇偶周。确认存在独立 Java 接口，但 AI 未产生草稿时无法进入确认。旧确认组件也没有逐条回查新增记录。新版将课程信息作为会话任务保留，确认后逐课次读取对应的日期窗口。Java 单次课表读取跨度最多 30 天，回查会把跨长周期的记录分为多个窗口。
- Python 已有结构化意图判定，后续工具规划仍曾提供广泛工具定义。现在通过 IntentResult 及域白名单约束工具定义和返回计划。已验证的活动、竞赛、成绩和课程请求优先走域流程。
- 教务成绩请求已经使用 kind=all，并有分学期和官方累计字段。旧 Agent 把课程明细转成逐课卡片，合成时又限制证据条数，用户缺少累计 GPA 入口，也看不到完整列表。成绩中心读取 Java 的完整规范化响应。本轮以既有捕获契约和隔离测试复核了这些字段，真实账号的教务完整性仍待验证。

## 数据流与职责

|功能|主要文件及链路|
|---|---|
|识别与工具调度|Python main.py 恢复带应用身份和会话 ID 的上下文 → intent.py 提供结构化输出及工具白名单 → deepseek.py 路由、执行、核对并组装结果。明确查询与结构化课程输入可绕过模型规划。|
|课程草稿|Python course_workflow.py 提取精确周次、日期、节次和地点，将文本和 VisionProvider 的输出转为同类草稿。Conversations 使用已有内存或 Redis 保存有时效的草稿及失败状态。模糊时段请用户补足，节次钟点由 Java 学校作息映射。|
|课程写入|Android CourseBatchCard → api.ts → Java ManualCourseController / ManualCourseService → 本人学期、重复及冲突复查 → ScheduleWriteLock 和同一 PostgreSQL 事务 → Android 回读所有日期窗口 → TimetableScreen 显示来源并定位首个日期。|
|成绩读取|Java AcademicReadController → AcademicReadService → AcademicReadClient（kind=all）→ AcademicGradeAdapter → GradeCenter。Python grades.py 从官方汇总生成一句答复和导航入口。Android GradeCenter.tsx 实现总览、趋势、学年和学期列表、课程搜索及排序。|
|图片|Android ChatScreen → 相册或相机、预览及 JSON 进度上传 → Python vision.py 正确解码、限像素、去元数据 → 独立视觉模型返回校验后的课程安排 → 同一课程工作流。|

首次登录及主动教务同步仍使用原入口。教务逐周刷新只管理教务记录。AI 文字、AI 图片及手动课次使用独立来源，沿用所有权外键。

## API 与迁移

- [API_CONTRACTS](API_CONTRACTS.md) 记录批量预检与确认、成绩总览与学期和课程详情，以及图片上传契约。
- Flyway V18 新增 manual_course_batch_drafts，给 course_sessions 增加可为空的 assistant_source。旧课表无需重导入，现有手动课保留。预检有效 15 分钟；已确认 ID 在清理窗口内返回同一回执。应用批量课默认原子写入，冲突事项必须由用户额外确认。
- 图片默认使用 AUST_AGENT_VISION_PROVIDER=auto。官方 DeepSeek 的 deepseek-flash 在当前测试环境通过真实图像调用。compatible 模式配置 AUST_AGENT_VISION_BASE_URL、AUST_AGENT_VISION_MODEL、AUST_AGENT_VISION_API_KEY；disabled 可关闭。AUST_AGENT_VISION_TIMEOUT 默认 20 秒。配置示例见 [ai-service/.env.example](../ai-service/.env.example)。
- 读取成绩时沿用官方 DecimalValue。在响应没有提供学年 GPA、入学年份或课程性质时，对应字段保持未知。按“大二下”定位需要可核实的学年及入学年份，当前可在问题里明确给出入学年份。课程数量表示返回的成绩记录数，重修合并和正式毕业学分仍以教务为准。

## 验证记录

- Java 135 项单元、106 项集成测试通过。使用 Testcontainers PostgreSQL 和本地教务响应，覆盖跨用户隔离、事务内故障回滚、同 ID 重试、重复检测、同步保留与成绩接口。可选 bridge 从 Python FastAPI 连接真实 Java HTTP，完成文字、图像识别替身后修改、确认及数据库课表回读。[Java 验证日志](../backend-java/backend-java/target/academic-sprint-verify.log)
- Python 离线 129 项通过、1 项跳过。实际 DeepSeek 5 项通过。见 [离线回归](../ai-service/logs/academic-sprint-offline.xml) 和 [真实 DeepSeek 回归](../ai-service/logs/academic-sprint-deepseek.xml)。合成四组课程表实际送视觉模型，得到 17 次安排，包括离散第 4、7、9、11 周及其星期。
- Android 构建签名的 [USB 联调 APK](../android-app/artifacts/AUST-AI-Phone-Test-local.apk)。本地模拟器用显式合成数据验证成绩总览、学期详情、加课确认和课表回读，并通过原生相册选择、图片预览、实际上传、草稿确认及回查。类型检查通过，31 项测试通过、1 项可选在线用例跳过。APK v2 验签通过，SHA-256 为 BD9558DFCF3A5FC170DF758B1AE6C7D45FEA6258482F0F2293C14AB8BD04CE7B。[模拟器记录](../android-app/artifacts/academic-sprint-emulator/result.json)。
- 未取得用户所述手写原图，未验证其空间插注识别。实体手机目前未连接，未完成真机安装和真机相机验收。未访问真实个人成绩，也未写入真实用户或生产数据库。
