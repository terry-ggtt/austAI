# AUST AI 云端部署验收

## 轻量服务器迁移 · 2026-11-28

目标是上海二区新购 Ubuntu 26.04 x86_64 轻量应用服务器 `43.143.94.32`，2 核 4 GB，Docker 29.1.3、Compose 2.40.3。应用沿用原 CVM 发布 `v1.0-20261127.1` 的五个不可变镜像。仓库中的新版本会话联网代码待后续发布。

- 从旧机生成 PostgreSQL 逻辑备份 `aust-ai-20261128T095830Z-GcAz6ptl`，通过验证新机身份后的加密 SSH 连接传输。新机校验两份应用镜像归档和数据库备份，再将备份恢复到空库。旧机 Redis 零项，新机 Redis 从空卷启动。
- 新机 Flyway V19 验证通过。源库和目标库逐表数据摘要一致，均有 18 张表、49 个索引、19 项迁移、8 条公告、23 个学院及 23 个公告来源。
- 新机五个容器健康。内网 HTTPS 确认证书可用、匿名请求返回 401、试用身份读到 8 条公告和 23 个学院，DeepSeek 闲聊返回 CHAT/MODEL。工作站经 SSH 转发验证 HTTPS。新机对学校官网和 Open-Meteo 天气接口都收到 HTTP 200。
- 新机每日北京时间 03:20 的备份计时器已启用，手动触发通过。原 CVM 保留。新机仅监听宿主 127.0.0.1:443，域名、公网 HTTPS 和正式 Android APK 留在上线阶段。

新机的管理方式见 [部署手册](DEPLOYMENT_RUNBOOK.md#轻量服务器管理入口)。

## V1.0 内部部署 · 2026-11-27

发布号 `v1.0-20261127.1`，腾讯云 `aust-ai`。Nginx 由宿主 `127.0.0.1:443` 接入。Android 公网试用等待开放条件。V0.1 记录见下方。

| 服务 | 实际版本 | 生产摘要 |
|---|---|---|
| Java | Spring Boot 4.1.2 / Java 21 | `sha256:dc1a2b355febbd282835efa70fce86181e0ce5ab5dd6c4308595fabb561e507d` |
| Agent | AUST AI Agent 2.0.0 / Python 3.12 / FastAPI 0.165.0 | `sha256:31f2453cad2f77d995a3ecafe43e6ef75b693509d3ac5df5c09c081b54b7d0bc` |
| PostgreSQL | 17.11 | `sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24` |
| Redis | 7.4.12 | `sha256:8da19c7399dca900c6822a1cf30f9d2285585e2c4b457ff4095b0f4500054d3f` |
| Nginx | 1.28.3 | `sha256:a8b39bd9cf0f83869a2162827a0caf6137ddf759d50a171451b335cecc87d236` |

| 验收 | 状态 | 实测范围 |
|---|---|---|
| 容器启动 | PASS | 五个容器通过健康检查。Java/Agent 通过经 SHA-256 校验的归档从工作站加载，Compose 按镜像摘要启动 |
| PostgreSQL 初始化与重启 | PASS | 用应用账号连接，在隔离库建表、写入及重启后查询成功。修正初始化脚本权限，将健康检查改为应用账号认证查询 |
| Flyway | PASS | 用户批准后核验业务库 0 张表，再运行 V1–V19。共 19 项成功迁移、18 张 public 表、49 个 public 索引 |
| Redis 认证和恢复 | PASS | 未认证拒绝。认证写入、读取、AOF 恢复均成功。修正重启时临时配置权限问题后复验 |
| PostgreSQL 备份恢复 | PASS | 校验归档后恢复到 `aust_restore_cloud_v1`。恢复库与源库均为 18 张表、49 个索引、19 项迁移、8 条公告。每日北京时间 03:20 计时器已启用，手动触发同一服务成功 |
| 公告与 Java HTTP | PASS | 经内部接口导入 8 条已核验公开公告的标题及来源元数据。列表和详情返回 200。匿名访问受保护接口为 401，空登录请求为 400。生产库学校应用账号数为 0 |
| Agent 与 DeepSeek | PASS | 云主机模型直连返回 200。Nginx 后的闲聊返回 `CHAT/MODEL`，约 1.28 秒。竞赛公告检索返回 `MATCHES`、2 条公告和 2 条引用，约 2.15 秒，覆盖状态为 `NEVER_SYNCED` |
| Agent 异常与授权 | PASS | 匿名课表和加课请求返回 `AUTH_REQUIRED`。突发请求触发 429，等待后无效输入返回 422 |
| 内部 Nginx TLS | PASS | 私有证书校验通过，匿名网关请求为 401，内部导入路径经网关为 404。公网发布使用另行签发的正式证书 |
| 有身份的学校业务 | BLOCKED | 缺经授权的测试账号，无法实测登录、本人课表、二课与报名状态、真实记忆或加课写入 |
| Android 公网接入、APK 与真机 | BLOCKED | 公网域名、备案条件、DNS、正式证书和公网端口授权待落实。Android 类型检查通过，33 项测试通过、1 项跳过 |
| SSE | BLOCKED | 当前聊天路由及 Android 消费契约是 `application/json`，仓库缺少 SSE 实现 |
| 网络隔离与密钥检查 | PASS | 数据、应用端口留在受限网络，443 绑定宿主回环。外部仅 22 可连。抽检容器日志及环境未发现已知密钥值 |
| 公网安全审核 | BLOCKED | 安全组规则读权限、管理来源白名单及 SELinux/防火墙变更待落实。SELinux 当前 disabled |
| 应用回滚脚本 | PASS | 用同一制品执行回滚演练，确认 Flyway 暂停和 19 项迁移记录一致，再恢复正式配置。恢复后 5 个容器健康，公告和 Agent 再验通过 |
| 跨版本回滚 | NOT TESTED | 这是此栈首个应用发布，没有已部署且经 Schema 兼容性验证的上一个版本 |
| 异地备份 | BLOCKED | 当前备份路径为本机 `/opt/aust-ai/backups`，待提供经批准的异地存储 |

低并发抽样时主机可用内存约 939–957 MiB、Swap 使用 5.3–5.5 MiB、磁盘可用约 42 GiB。容器占用 Java 304.2 MiB、Agent 78.8 MiB、PostgreSQL 55.85 MiB、Redis 4.53 MiB、Nginx 4.74 MiB，抽检 0 个 OOM。并发 3 的 12 个公告请求全部成功，p50 44.1 ms，p95 58.9 ms。恢复后同规模测试再次 12/12，CPU 短时抽样峰值 44.6%。Java 退出时 NMT 已提交约 277 MiB，其中堆约 96 MiB，其他 JVM 跟踪项约 181 MiB。此结果覆盖低负载，持续高峰容量尚未验证。

软件验证另有 Agent 132 项通过、16 项按条件跳过，以及 Java `AuthBoundaryTest` 2 项通过。[部署与恢复命令](DEPLOYMENT_RUNBOOK.md)

## V0.1 历史快照

实测日期 2026-11-27，腾讯云上海二区，SSH 别名 `aust-ai`。当前阶段验收主机、容器工具和出站网络。运行命令见 [部署手册](DEPLOYMENT_RUNBOOK.md)，业务状态见 [项目状态](PROJECT_STATUS.md)。

## 主机与安全

| 检查 | 状态 | 实测结果 |
|---|---|---|
| Windows OpenSSH Agent | PASS | 服务 Running、Automatic，Agent 内的 ED25519 公钥指纹与 SSH 配置中指定密钥的公钥文件匹配 |
| SSH 无交互 | PASS | `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes aust-ai` 返回 `SSH_CONNECTION_SUCCESS` |
| 实例与系统 | PASS | 元数据 `ap-shanghai-2`，TencentOS Server 4 Update 6，内核 `6.6.117-45.19.1.tl4.x86_64`，2 vCPU |
| 资源基线 | PASS | 物理内存 1.9 GiB，最终复查使用 464 MiB、可用 1.5 GiB。XFS 根盘 50 GiB，已用约 6.4 GiB、可用报告约 44 GiB。CPU、内存、I/O 的 PSI `avg10` 均为 0.00 |
| Swap 与启动配置 | PASS | 原有 `/swapfile` 2 GiB、已用 0、权限 0600，`vm.swappiness=10`。fstab 解析无错误，systemd 已生成并激活 swap 单元，重复引导未改动 swap 或配置 |
| 实机重启回归 | NOT TESTED | 未重启服务器 |
| Docker | PASS | Moby 29.7.0、containerd 1.7.29-3.tl4，cgroup v2、overlayfs。Docker `enabled` / `active`，使用 Unix socket |
| Compose | PASS | 现有 5.4.0 由 EPOL `docker-compose-plugin-5.4.0-1.oc9.x86_64` 安装，`rpm -V` 通过 |
| 部署目录与配置 | PASS | `/opt/aust-ai` 目录创建并复验。配置、备份及 TLS 目录权限 0700。14 个无密钥模板和脚本经 SHA-256 校验上传，云端 Compose 配置渲染通过 |
| 公网端口实测 | PASS | Windows 到公网 IP 的 TCP 22 成功，80、443、2375、2376、5432、6379、6333、8081、8001 未建立连接。云主机仅有 SSH 对外监听 |
| 安全组关联 | PASS | CVM 元数据返回 `sg-1o4j6njg` |
| 安全组规则 | BLOCKED | 实例元数据只提供 ID 和名称。SSH 可达性无法确认源站 CIDR 策略，当前没有可用的已授权云控制台或只读 API 会话 |
| SELinux | FAIL | 初检时已经是 `Disabled`，系统配置为 `SELINUX=disabled` |
| 主机防火墙 | FAIL | firewalld、nftables 均不活跃。IPv4 和 IPv6 INPUT 默认 ACCEPT，云安全代理有单一源地址拒绝规则。主机层未配置管理来源白名单 |
| SSH 当前策略 | PASS | 核对到公钥、root 与密码登录均启用，符合本阶段保留策略。变更前须核实安全组并保留回退登录通道 |
| 防误部署与隔离 | PASS | 云端验证拒绝缺少迁移确认、示例发布镜像和未经确认的公网绑定。可选密钥挂载、回滚预检查和数据库缺席时的备份清理已验证。工作站用固定 Nginx 镜像和临时证书通过 `nginx -t`。最终业务容器和生产 PostgreSQL 卷的数量均为 0 |
| 业务启动、数据备份恢复、回滚执行 | NOT TESTED | V0.1 保留在配置准备阶段 |

## 云主机出站网络

使用独立 HTTPS 请求，从云主机直连，系统代理环境和 Docker HTTP/HTTPS 代理均未配置。TCP、TLS 和总耗时单位为秒，所有成功 HTTPS 响应均验证证书并且未重定向。

| 目标 | 状态 | DNS / 实际远端 IPv4 | TCP / TLS / 总耗时 | HTTP |
|---|---|---|---|---|
| 学校官网 `www.aust.edu.cn` | PASS | A `60.175.65.100`、AAAA `2001:250:540c:10::10`，实际 IPv4 `60.175.65.100` | 0.023 / 0.175 / 0.193 | 200 |
| 双创公告 `cxcy.aust.edu.cn` | PASS | A `60.175.65.100`、同官网 AAAA，实际 IPv4 `60.175.65.100` | 0.015 / 0.165 / 0.177 | 200 |
| 教务 `jwglyd.aust.edu.cn` | PASS | A `210.45.144.172`、同官网 AAAA，实际 IPv4 `210.45.144.172` | 0.037 / 0.181 / 0.284 | 业务服务基路径 HEAD 返回 404，证明域名可达。认证交易未验证 |
| 二课 `win.9xueqi.com` | PASS | A `47.99.149.108`，实际 IPv4 相同 | 0.019 / 0.084 / 0.097 | 200 |
| DeepSeek `api.deepseek.com` | PASS | 解析得七个 A 记录，实际 IPv4 `61.241.148.62` | 0.013 / 0.157 / 0.229 | 匿名访问 401，模型鉴权未验证 |
| GitHub `github.com` | PASS | 单独解析 `57.155.223.240`，TLS 请求使用 `20.247.166.64` | 0.091 / 0.190 / 0.283 | 200 |
| Docker Registry API | FAIL | DNS 有 A/AAAA，复测返回的地址有变化 | TCP 超时，未完成 TLS | 000 |
| Docker Hub OAuth，包括匿名 token 路径 | FAIL | DNS 有 A/AAAA | TCP 超时，未完成 TLS | 000 |
| 腾讯云官方内网镜像 | PASS | A `169.254.0.51`，实际 IPv4 相同 | 0.007 / 0.057 / 0.160 | 200 |
| Amazon ECR Public | PASS | A `75.2.101.78`、`99.83.145.10`，实际 `75.2.101.78` | 0.069 / 0.415 / 0.650 | 匿名 Registry 探针 401 |

Docker Hub 直拉 `hello-world` 在约 30 秒后返回 TCP timeout。腾讯云内网镜像成功拉取 Docker Official Image `hello-world`，摘要 `sha256:c567b231f65614688711a75f31518a064258a51d442117a3e771a3a8fdba78ef`。核对镜像 ID 后为本地烟测添加 `hello-world:latest` 别名，`docker run --rm hello-world` 输出 `Hello from Docker!`。生产 PostgreSQL、Redis、Nginx 的固定摘要均在 CVM 检出 Linux/amd64 manifest。Docker Daemon 无需修改镜像代理配置。[腾讯云镜像加速说明](https://cloud.tencent.com/document/product/457/51237)

## 进入下一阶段的条件

- 主机具备基础设施部署条件。Docker Hub 直连失败已有实证可用的备用镜像路径。公网业务启用仍需审核安全组、TLS 域名、宿主防火墙与 SELinux，并按明确授权实施变更。
- 初期预算为 Java 704 MiB、Agent 320 MiB、PostgreSQL 240 MiB、Redis 64 MiB、Nginx 64 MiB，共 1,392 MiB 容器上限。现有主机空载约 470 MiB，适合分阶段启动和低并发验证。全栈实测容量及持续 Swap 使用尚无证据。
- V0.2 先用 PostgreSQL 17 的新持久化目录和内部 Redis 7，完成数据库健康、备份与独立库恢复演练。学校授权、模型调用、真实数据迁移和 Flyway 启动各按实际授权推进。
