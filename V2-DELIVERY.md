# AUST AI 2.0 交付与运行

Android → Java 应用身份 → 教务或独立二课会话 → 有证据的学校读接口。Android → FastAPI 的私人问答携带应用会话，由 Java 对相同用户做权限检查。公告继续使用公开查询。私人结果只由 LangGraph 和 Java 编排，界面会标注规则查询。

## API 与同步

| 能力 | 实际 Java 路由 | 数据边界 |
| --- | --- | --- |
| 应用登录、身份与退出 | `POST /api/v1/auth/login`、`GET /api/v1/auth/me`、`POST /api/v1/auth/logout` | 教务登录签发独立应用 Bearer，学校会话留在 Java |
| 双平台连接状态 | `GET /api/v1/integrations/status` | 当前设备教务状态、最近成功同步，二课本地会话状态和授权核验时间 |
| 学期、教学项目 | `GET /api/v1/academic/projects`、`GET /api/v1/academic/semesters?bizTypeId=…` | 学校已返回的 ID，没有可验证教学周起点时以日历日期选择 |
| 学期内指定日期同步 | `POST /api/v1/schedule/sync` | 复用已验证课表路径、项目及学期选择、日期参数和学校签名实现。App 提供本周及自选起止日期 |
| 课表和当天课程 | `GET /api/v1/academic/timetable?start=…&end=…&semesterId=…` | 日期闭区间，当天首尾同日。`READY`、`SYNC_STALE`、`NO_DATA` 分开 |
| 课程详情、教务解绑 | `GET /api/v1/academic/timetable/{id}`、`DELETE /api/v1/academic/session` | 从应用会话确定归属，解绑清理本设备的教务凭据 |
| 二课独立授权 | `POST /api/v1/second-classroom/auth/login`、`GET .../auth/status`、`DELETE .../auth/session` | 原系统账号校验、用户隔离、数据库加密会话 |
| 二课活动、详情与本人参与 | `GET .../activities`、`GET .../activities/{id}`、`GET .../activities/{id}/participant` | 复用已验证列表筛选与详情参数，参与状态来自独立接口 |
| 我的活动和成绩单 | `GET .../my-activities`、`GET .../transcript` | 本人的平台分页记录和平台返回的积分、学时，不跨分类累计 |

已有真实平台证据包括二课 `/page/activity/list`、`/activity/detail/non-member`、`/organization/department` 的授权读取。历史核验了分页、关键词、完整筛选组合和日期毫秒参数。当前 Java DTO 已从已有抓包和回归保留活动 ID、标题、地址、组织、分类、活动与报名时间、原始状态、发放学时和成绩单字段。`activity/enroll/person` 是旧模块已有写操作，本轮 App、Agent 和部署路由采用只读范围。官方活动 Web 跳转需要核验后在构建环境配置 `EXPO_PUBLIC_SECOND_CLASS_PORTAL`，目前只接受 HTTPS 且域名属于 `9xueqi.com` 的运营方配置。参见 [二课真实读取记录](backend-java/backend-java/docs/second-classroom-read-auth-fix.md) 和 [二课 API 契约](backend-java/backend-java/docs/second-classroom-api.md)。

V11 迁移新增本人每日同步覆盖记录，以及课程行的快照版本字段。上游成功返回空批次时也记覆盖。较新的成功返回遮住已移出的旧课次，现有课程行保留，旧课表 API 仍可读取原存储。失败只返回错误，不推进覆盖。读接口按所有者及有效快照查详情。48 小时未完整核验的窗口提示可能过期。单双周和调课按学校给出的实际课次日期呈现，时间重叠原样保留并标注。

## 本地运行与生产配置

在 Java 根目录使用 JDK 21 和项目现有 PostgreSQL 配置。只有得到平台使用授权且配置校方连接后，才为服务设置 `AUST_ACADEMIC_ENABLED=true`、`AUST_SECOND_CLASSROOM_ENABLED=true` 和受控的二课加密密钥。参见既有 Java 本地启动器说明。应用启动时 Flyway 应用 V11。

```powershell
Set-Location D:\AustAI\backend-java\backend-java
$env:JAVA_HOME = "$env:USERPROFILE\.jdks\openjdk-21.0.2"
.\mvnw.cmd '-Daust.artifact-name=aust-v2' verify
$env:AUST_PORT = '8081'
& "$env:JAVA_HOME\bin\java.exe" -jar .\target\aust-v2.jar
```

```powershell
Set-Location D:\AustAI\ai-service
$env:AUST_AGENT_JAVA_BASE_URL = 'http://127.0.0.1:8081'
$env:AUST_AGENT_ENVIRONMENT = 'development'
$env:AUST_AGENT_LLM_PROVIDER = 'disabled'
.\.venv\Scripts\python.exe -m uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8001
```

如果上述端口仍运行上一版，按现有启动器流程切换版本，或使用独立测试端口并对应配置 APK 环境地址。模拟器、USB 转发及生产 HTTPS 构建方法见 [Android README](android-app/README.md)。生产继续使用同源 HTTPS 网关，试用认证用 `Authorization`，应用身份通过独立 `X-Aust-Session` 送到网关，由网关验证格式并转成内网 Bearer。二课 Cipher Key 由 `campus-integrations.yaml` 单独挂载。

```powershell
Set-Location D:\AustAI\deployment
Copy-Item ..\backend-java\backend-java\target\aust-v2.jar .\java\aust-production.jar
docker compose -f compose.yaml -f campus-integrations.yaml config --quiet
docker compose -f compose.yaml -f campus-integrations.yaml up -d --build --wait
```

## Android 页面

首页、课表、二课、AI、我的固定五栏。首页保留校园资讯和公告入口。二级页包括授权、课程详情、活动详情、我的二课、校园公告及原公告详情。组件包含 `TimetableGrid`、`ActivityCard`、`Panel`、`LinkCard`、`StatusBadge`、`Chip`、`Field`、`StatusBox` 和原 `NoticeRow`。界面使用蓝白、青绿、Android 安全区及原有的键盘避让。空教室展示明确的即将开放状态。

## 验收与已知边界

- JDK 21 Maven `verify` 共 230 项通过，其中 92 项 PostgreSQL 集成测试，验证了 V11、用户隔离、课程快照替换和原有服务。FastAPI 非 LLM 回归 63 项，含 5 项真实 Java 公告测试和私人工具 Mock。爬虫回归 60 项，Android 接口与状态测试 14 项及类型检查均通过。
- [Android 模拟器真实公告与游客流程](android-app/artifacts/android-v2-e2e/result.json)覆盖五栏、授权页、真实公告和官网跳转。[Android 模拟器 Fixture 验证](android-app/artifacts/android-v2-fixture/result.json)覆盖今日课表、切换周、课程详细、二课连接、详情、本人参与和我的活动。`[Fixture]` 记录仅由测试临时服务提供，调试 APK 仍默认调用既有端口。
- 隔离 Compose 验证了 TLS、未认证拒绝、私人查询鉴权、二课写操作未通过网关、限流、健康检查和私有数据库。Agent 的干净镜像构建遇到依赖下载截断，隔离验收使用上版已验证的相同运行时依赖和 V2 应用源码。`docker compose build` 仍可在正常依赖网络下按原 Dockerfile 重建。
- 当前生产型真实 OpenAI 验收的两条用例均被 401 拒绝。私人课表和二课工具始终走确定性流程。
- 本轮学校账号实测与 USB 实体机仍待验收。由学生本人通过「我的」输入授权凭据，先查实际课表日期范围，再核对活动详情、本人参与、成绩单、解绑和跨工具结果。凭据请仅在应用中提交。
