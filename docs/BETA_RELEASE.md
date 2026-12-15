# 青途封闭内测交付与安装记录

核验日期 2026-12-05。发布状态 BLOCKED。包名 dev.austai.campus，Beta 方案版本 2.1.0-beta.1（4），沿用已有 2.0.0（3）的升级序列。Android 最低 API 24，配置包含 arm64-v8a、armeabi-v7a、x86_64、x86。Release 编译已完成。aapt 和 ZIP 检查确认包名、版本、最低版本及上述四种 ABI，未设置 debuggable，当前配置未启用 R8 混淆。包内 Expo 配置为 Beta，网关指向服务器 HTTPS IP，未在 JS 产物检出开发服务器 URL。正式签名成品位于 android-app/artifacts/QingTu-v2.1.0-beta.1-release.apk，81,903,737 字节。APK SHA-256 为 DB71E1638C2622F82BA75A5E891DFE1A53D396C4E7714B3A111C7E72845BF101；apksigner v2 验证通过，签名证书 SHA-256 与备案公开证书一致。

## 公网开发测试的边界

腾讯云《是否需要备案》明确提到域名未解析到境内云资源时，公网 IP 直连开发测试可暂不备案。工信部 APP 备案通知和腾讯云 APP FAQ 要求境内 APP 主办者完成备案再开展互联网信息服务。查阅的材料没有给出“将可查询真实校园数据的应用私发给受邀学生”属于前述开发测试的明确判定。向腾讯云备案团队说明上海轻量服务器、无域名解析、人数、邀请与撤销方式、真实教务数据、测试期限和当前审核状态，取得适用范围的书面答复。未获明确许可前仅局域网验证。没有提交工单或开放公网业务。

来源：[腾讯云开发测试说明](https://cloud.tencent.com/document/product/243/19630/) · [腾讯云 APP 备案说明](https://cloud.tencent.com/document/product/243/97691) · [工信部通知](https://www.miit.gov.cn/zwgk/zcwj/wjfb/tz/art/2023/art_920db564162e4312916a01bed6540ad8.html)。

## 公网 IP 方案（本地准备）

手机 → 内置 HTTPS 公网 IP → 现有 Nginx 校验独立试用账号 → Java / Agent。手机使用系统 CA。教务和二课业务请求继续携带独立应用会话。默认生产 Compose 仅监听回环。拟用同一服务器及数据库，不需 VPN、客户端证书或手动输入地址。公网业务变更需要另行授权。

- 获准后先依现有部署手册备份数据库和 Compose，记录 Flyway 与镜像 ID，确认回滚点。仅在副本上加入 compose.beta-ip.yaml：挑战服务只提供 ACME 文件，默认绑定本机 8089。经批准的 HTTP-01 校验需要公网 TCP 80。为 challenge 容器准备 /var/lib/qingtu-acme；按受控变更设置 AUST_ACME_BIND 和 AUST_ACME_PORT，再单独启动 acme-challenge。
- Certbot 5.4+ 支持 webroot 和 IP 证书。先用独立的 staging 配置目录测试签发。正式签发脚本为 beta/issue-or-renew.sh。在主机 /opt/aust-ai/beta 安装两个 shell 脚本并设为可执行，在 /etc/qingtu-acme.env 设置 ACME_EMAIL。安装 qingtu-acme.service 和 .timer。首次授权启动 service 申请证书，timer 每日两次检查。证书有效期约六天，监控 timer 最近成功记录和服务端实际证书的剩余时间，少于 48 小时告警。未申请真实证书。[Let’s Encrypt 官方说明](https://letsencrypt.org/2026/03/11/shorter-certs-certbot)
- 为 AUST_TLS_DIR 指定单独目录，内放名为 fullchain.pem、privkey.pem 的符号链接，目标分别是容器路径 /run/acme/live/qingtu-beta-ip/fullchain.pem 和 privkey.pem。保留现有内部 TLS 目录。Compose 覆盖只读挂载该证书的 live 与 archive 目录以支持续期时的链接切换。启用前核对新网关的 nginx -t、匿名 401、试用账号撤销、本人会话和手机实际信任链。签发后 deploy hook 验证 IP 并重载。只有在许可、验收、回滚准备齐全后，才考虑绑定获准网卡并开放 TCP 443。禁止直接映射业务和数据端口。
- 试用白名单沿用 Nginx pilot_htpasswd。新管理入口为 beta/pilot-account.sh grant 或 revoke 用户名，需主机安装 htpasswd。管理员对每位学生单独创建账号，在主机上用 htpasswd -B 交互设置口令；撤销使用 htpasswd -D。以实际 secret 源文件为准，文件替换后重启 gateway 使新 inode 挂载生效，复测新增账号能登录、撤销账号收到 401。紧急停测先收回公网入站规则。已建立的请求单独核查。
- 构建机单独 PowerShell 运行 android-app/Build-Beta.ps1，默认网关 https://43.143.94.32。私钥口令仅在本机隐藏输入。构建后以 apksigner 核对备案证书，再记录大小和摘要。备案完成后改用系统信任的正式域名，使用同一包名、签名及递增 versionCode。正式版本当前仍为 3，发布前必须提升到高于 Beta 的值。

## 学生安装与反馈

获得许可并开始邀请后，管理员私发 APK、SHA-256、版本和个人试用账号。核对来源和摘要后，在 Android 设置中临时允许接收文件的应用“安装未知应用”，使用系统安装器安装青途，随后关闭该权限。打开青途，阅读内测说明并以试用账号进入，在「我的」分别授权本人的教务和二课账号。使用管理员后续私发的更高版本同签 APK 覆盖安装。问题反馈包括操作时间、版本、页面及脱敏提示。退出授权或卸载应用后，可联系管理员撤销资格和清理服务端数据。备案审核期间，已有热点测试包仅供同一局域网开发联调。
## 验收

| 项目 | 状态 | 证据或缺口 |
|---|---|---|
| Android 单测、类型检查 | PASS | 46 项通过、1 项跳过；tsc 通过 |
| Java 单元与 PostgreSQL 集成 | PASS | 135 项单测，112 项集成测试通过（含定向补跑）；含合成双用户访问他人课表详情和草稿确认、修改、删除 |
| Agent 离线回归 | PASS | 307 项通过，另 4 项在专用 Redis 补跑通过，17 项外部依赖未选入 |
| 本地试用账号准入及撤销 | PASS | 采用合成账号与隔离 Nginx。两个有效账号均返回 200，未知账号 401；撤销一个账号并重新挂载 secret 后分别为 401、200。验证范围为网关。 |
| 云端五服务和备份计时器 | PASS | Docker 显示五服务 healthy，HTTPS 映射到回环，备份任务最近一次成功；Flyway V19，本地 V21 |
| 出站 TLS | PASS | 官网、教务和二课根地址返回 200；DeepSeek 未认证探测 401，均通过证书验证 |
| 手机无线访问、实名双账号并发、隔离和退出 | NOT TESTED | 需要两个授权账号及独立手机 |
| 教务登录、重认证、自动与手动同步、今日课、周课表、成绩绩点 | NOT TESTED | 本轮真实校园账号流程 |
| 教室日期、节次、时间、楼宇、别名、无结果 | NOT TESTED | 本轮云端业务与手机联合验收 |
| 二课登录、列表、详情、资格、学时、地点、本人记录 | NOT TESTED | 本轮真实账号回归，未操作真实报名或取消 |
| 公告列表、详情、分类、原文、附件、增量采集 | NOT TESTED | 本轮云端端到端 |
| AI 多轮、意图、校园工具、图片、确认取消、撤销、同步保留自建课 | NOT TESTED | 离线测试与云端真实模型/手机验收分别计数 |
| AI 实时 SSE 输出 | NOT IMPLEMENTED | 当前聊天接口返回完整 JSON；关闭代理缓冲仅是网关准备 |
| 断网恢复、维护、依赖异常、模型超时与取消、重复提交 | NOT TESTED | 最终安装包与受控云端的故障测试 |
| APK 签名、模拟器安装与冷启动 | PASS | apksigner 验证通过；模拟器安装成功，冷启动 Activity 返回 ok |
| 真机安装、重启、同签升级及数据保留 | NOT TESTED | 待独立设备验收 |
| 本地 AI 限流 | PASS | 同账号并发 10 个请求，1 个 200、9 个 429 |
| 云端容量压测 | NOT TESTED | 待目标环境测试 |

## 配置核验与变更记录

- Android app.config.ts、App.tsx 与原生 build.gradle 统一 Beta 网关、包名、版本和原签名校验。strings.xml、GatewaySignIn.tsx、AccountScreen.tsx 更新应用名、内测说明与版本展示；tests/hotspot.test.ts 覆盖 HTTPS、包名及版本规则。Build-Beta.ps1 从本地隐藏输入读取口令，按备案证书校验输出。
- deployment/nginx.conf 为聊天路由加入每个试用账号频率、账号和全局并发限制，并关闭代理响应缓冲。本地镜像通过 nginx -t 和 HTTPS 集成测试，云端运行旧配置。模型调用的限时、令牌统计与并发继续由 Agent 控制。两个不同学生账号的真实数据隔离、设备注销后凭据失效、日志脱敏及服务端密钥轮换仍需发布前复核。
- deployment/compose.beta-ip.yaml、beta/challenge.conf、issue-or-renew.sh、reload-ip-cert.sh、qingtu-acme.service、qingtu-acme.timer 为获准后的签发、续期与重载准备。Compose 三层合并检查通过，本机回环测试挑战内容 200 且内容一致，业务路径 404。真实 ACME 验证需要 CA 从公网连接，未执行。公开发行前须测试续期后服务端握手实际呈现新证书。
- 取消 WireGuard 时前一条仅准备命令已在服务器生成备份、安装 wireguard-tools、写入未启用的配置及私有测试证书。复查 wg-quick@qtbeta、qingtu-beta-relay 均 inactive，UDP 51820 无监听，两项 systemd 单元均 disabled，匿名 HTTPS 请求实测 401 且 TLS 验证成功。本轮未增设云防火墙或启用主机规则。保留备份；旧方案不属于当前部署流程。

## 阻塞与风险

- P0：签名容器与备案公开证书已定位，证书 MD5、RSA 模数匹配。正式 APK 验签通过。线上旧镜像、V19 数据库尚须与当前客户端做契约验证及受控迁移。未获公网学生内测的明确许可，手机端到端鉴权待验。
- P1：缺真机、两个授权账号、故障恢复与升级记录，新增准入、撤销及限流已在隔离网关实测，云端压力测试待执行。正式分发前应复核隐私说明与服务端人工清理流程。
- P2：沿用私下发布说明和手动更新。容量数字、自动更新检查暂缺。
- 应用升级前保留上一签名包。Android 通常拒绝降 versionCode，需同签名更高版本的修复包。后端回滚用现有 rollback.sh 并先核对迁移兼容性；涉及恢复数据时先恢复到隔离库核验并单独取得授权。
## 2026-12-05 发包前离线验收

### 1. 云端备份

上海轻量机在线 pg_dump、pg_restore 目录检查、SHA-256 校验均通过。数据库备份为 /opt/aust-ai/backups/aust-ai-20261205T025411Z-GEsEATBy。配置归档为 /opt/aust-ai/backups/config-beta-50bw3MaQ/deployment.tgz，已核对 SHA256SUMS 和归档目录。包含现用 Compose、覆盖层、Nginx 和内部 TLS、受保护的服务配置、脚本及 systemd 文件。备份留在服务器 root 专用目录。复查五容器均 healthy，宿主 HTTPS 映射仍为 127.0.0.1:443，备份 timer active。

### 2. 数据库差异

线上 Flyway 历史 V1–V19 成功，19 条 checksum 与本地 SQL 按 Flyway 算法计算的结果全部相同。V20 增加 8 个部门公告源，按 code 去重；V21 引入 AI 改课操作表、顺序序列及按归属查询的索引，在已有手动课程上增加默认 0 的非空 revision。

### 3. 隔离迁移

UserMigrationIT.upgradesBetaFromV19 在独立 Testcontainers PostgreSQL schema 先迁至 19、插入合成用户和课程，再应用两条增量迁移。验证历史课程归属及 revision、8 个公告源、Flyway validate 和再次执行的 0 条待迁移。生产库保留 V19。

### 4. 本地镜像

Docker Linux/amd64，三个标签分别为 qingtu-java:2.1.0-beta.1、qingtu-agent:2.1.0-beta.1、qingtu-gateway:2.1.0-beta.1。Java JAR 与当前 Maven 输出 SHA-256 一致，Agent 镜像内 pip check 成功，网关内 nginx -t 成功。

|镜像|本地不可变 ID|
|---|---|
|Java|sha256:c73187d9a630fab16b8eecc9088fb4a9b7212eabbbe31681e5ecc2ec8e723a59|
|Agent|sha256:3850bb37cf28e3e1891d1ad45e4c66dede700d6fb08d1c3a0c6de6b257d49518|
|Gateway|sha256:0ea211aa7dd2b26a801f7d3f1c8d127ddaa9b339cca39c6472ecfbb72cf3d6da|

镜像离线包在 [deployment/artifacts/qingtu-backend-2.1.0-beta.1-linux-amd64.tar](../deployment/artifacts/qingtu-backend-2.1.0-beta.1-linux-amd64.tar)，256,830,976 字节，SHA-256 为 6D99F7AF2EB1E22BDD904EF76EFD8CBD26B6DE4660E3B04FF2C94570CDAC2515。后续可使用 docker load 装载，核对三个 ID 后才切换。未向云端上传镜像。

### 5. APK 与 API 兼容性

已核对签名 APK 内 JS 与本机 Release bundle 的 SHA-256 一致。使用移动端 createApi、Zod 响应契约、真实 Nginx、Java、Agent、PostgreSQL、Redis 在独立 Docker 网络联调。仅传输层从本机测试进程转入隔离网络，HTTPS 验证测试证书。账号、校园数据及试用口令均为合成值。身份查询、学院、服务目录、集成状态、公告页与覆盖、加课历史、同步状态、记忆读写删除、AI 查询及登出收到可解析的响应。未绑定校园账号查询教室目录、项目、学期、成绩、二课资料及课表得到 409。已修复此前教务项目和学期被网关漏掉的问题。真实学校返回字段及模型供应商的线上表现待联合验收。

### 6. TLS 准备

沿用前文 Certbot 5.4+ IP webroot 签发、每日两次检查、deploy hook 和仅限挑战文件的 HTTP 服务。公网 CA 的可达性检查、正式签发、真实续期、重载后手机握手属于授权后的操作。

### 7. 白名单和限流

pilot-account.sh grant/revoke 修改白名单后重启现有 gateway，使文件挂载随 inode 切换并保留当前镜像、TLS 挂载和网络设置。单人撤销后其请求返回 401，另一个账号仍为 200。普通业务与 AI 分开限流，避免连续读写记忆耗尽 AI 限流额度。隔离网关向同一试用账号并发提交 10 次 AI 请求，得到 1 次 200 和 9 次 429。以上没有推算云服务器可承载人数。

### 8. 双账号隔离

两个合成用户通过不同试用账号、不同应用会话访问同一网关。双方的 /auth/me 分别返回本人的身份；B 的记忆列表为空，删除 A 的记录得到 deleted=false，A 可重新读取；A 注销后收到 401，B 继续收到 200。Java 集成测试另有课表详情、加课草稿归属、确认、删除和长期记忆隔离验证。真实教务凭据、报名与取消报名未用于此测试。

### 9. 本地回归

Java 135 项单元测试与 112 项 PostgreSQL 集成测试通过（合并全量和定向补跑，重复运行未重复计数）。此前默认跳过的跨服务用例已通过：文本发送确认只返回确认卡，写入前课表无记录；确认卡提交后核对文字/图片课程、同步后保留、删除及恢复。Android 类型检查通过，46 项测试通过，1 项跳过。采集器及部署脚本合计 77 项通过（另 5 项子测试）。Java 工程内 UI/启动器另有 13 项 Node 测试、5 个密钥帮助程序检查通过。Agent 离线套件 307 项通过，4 个 Redis 用例随后在专用 Redis 实例全部通过，合计 311 项。17 项需外部 Java/模型等条件的用例未选。未将合成数据测试计作真实校园服务成功。

### 10. 签名 APK

继续交付本日已用备案密钥构建的同一版本，81,903,737 字节；再次验证 v2 签名及备案证书 SHA-256。包文件与本报告开头的 SHA-256 一致。无需覆盖相同版本重签。

### 11. 真机验收单

|操作|通过条件|
|---|---|
|私下取得 APK 并校验 SHA-256，断开 USB，按前文说明安装|安装器显示青途，独立冷启动可读隐私和内测说明|
|未授权、有资格、已撤销三种账号分别登录|未授权和已撤销账号无法进入业务；正常账号能进入|
|两台手机分别登录教务和二课，并发查询课表、成绩、空教室和活动|与各自官方账号核对；退出 A 不影响 B|
|AI 对话、图片、草稿、确认、撤销、再次同步|提交前能核对本人目标；取消无写入，确认回执和刷新后的课表一致|
|断网、恢复、取消生成、服务维护、重新打开、重启手机|无白屏或持续加载；能重试；不报告虚假成功|
|覆盖安装下一份同签更高 versionCode 的包|版本递增、原会话按有效期恢复、自建课及个人数据保留|

每个用例记录版本、设备 Android 版本、时间、结果和脱敏错误码。校内真实写入需要独立测试账号和具体操作授权。

### 12. 开放、关闭与回滚

管理员在目标机运行 deployment/beta/switch-access.sh check ENV_FILE 渲染私网与公网配置；本机已在 Ubuntu 用示例 env 执行 check，并验证全网卡地址 0.0.0.0 被拒绝。挑战端口若打开，仅允许绑定同一获准的主机网卡与 TCP 80。先私下核验目标版本与数据库迁移，保存可恢复备份。公网获准且证书就绪后，设置 QINGTU_PUBLIC_BIND 为主机实际获准的网卡 IPv4（云公网 IP 经 NAT 时填主机网卡地址）、QINGTU_GATEWAY_IMAGE 为已验证的不可变 ID、QINGTU_IP_TLS_DIR 为独立证书链接目录，并显式设置 QINGTU_PUBLIC_APPROVED=yes，才可执行 open ENV_FILE。此步骤会重建应用容器，需维护窗口；脚本核对当前应用镜像、证书链、IP SAN、剩余期限和匿名 401。首次 HTTP-01 的挑战端口按第 6 项单独授权。关闭用 close ENV_FILE，先停止网关和挑战服务，再恢复回环 HTTPS，保留现用 Java、Agent 镜像及数据；若私网恢复失败，网关停止。应用镜像版本回退另走既有 rollback.sh 并先核对 schema 兼容性。脚本不写云防火墙。公网 open/close 实际演练留在授权后的维护窗口。

## 2026-12-05 已授权部署后的实测状态

- 实际使用归档校验匹配的三份 Beta 镜像。切换前数据库备份为 /opt/aust-ai/backups/aust-ai-20261205T064456Z-V1E4oUiU，配置快照为 /opt/aust-ai/backups/cutover-beta-zIW8ROpL/runtime.tgz。数据库现为 V21。
- 新版 Java、Agent、网关在回环地址健康后切换至 10.0.0.15:443（外部 IP 为 43.143.94.32）。PG 与 Redis 沿用原容器。80 的 Compose 挑战服务仅提供 ACME 文件，业务路径返回 404。
- Let's Encrypt 已签发 IP SAN 证书，到期 2026-12-11 21:47:28 UTC。Certbot 在 /opt/qingtu-certbot 中运行。qingtu-acme.timer 已启用，每日两次检查；首次 systemd 检查 Result=success。未配置 ACME 联系邮箱。
- 本机健康检查的完整 TLS 校验通过，临时受邀账号访问学院列表返回 200，未授权账号返回 401。外部 Windows 工作站直接连公网 IP 的 443 超时；同时段 eth0 的 TCP 443 捕获计数为 0。Android 已安装的签名包哈希吻合，在同一外部网络提交未授权账号时显示连接失败。当前不能据此通知学生使用。
- 控制台需检查轻量服务器入站 TCP 443 的放行范围和优先级，确认后重新验收。获准管理员关闭入口可在服务器执行 sudo bash /opt/aust-ai/beta/switch-access.sh close /opt/aust-ai/config/production.env。重开操作由管理员加载 /opt/aust-ai/config/beta-access.env 并按前文授权流程执行。
- Certbot 续期演练（--dry-run）通过。外网 TCP 443 复测仍超时。临时验证账号已撤销，原凭据经网关复测返回 401，五个业务与存储容器健康。

## 公网复测结果

2026-12-05 公网 443 放行后复测通过。外网 HTTPS 证书校验成功，受邀请求 200。Android 模拟器安装同一签名 Beta APK，无代理和 ADB 反向转发；受邀账号进入教务登录页，未授权账号收到凭据无效提示。临时账号撤销后外网返回 401。可通知受邀学生开始真机内测，独立手机蜂窝网络及真实校园绑定仍待验收。

## 2026-12-05 取消试用账号准入

公网 Beta 网关现允许匿名访问公开入口，个人成绩、记忆、身份接口匿名请求均返回 401。未登记的 Basic 凭据不授予校园身份。公网业务和 AI 限流按来源 IP 与全局容量执行。旧 beta.1 仍显示试用表单，可填写临时占位值；beta.2 源码直接进入校园登录。
旧签名包模拟器外网测试：首次试用表单填写 visitor / visitor 后进入教务登录页。公网 AI 调用额外经 Java auth/me 核验会话，匿名聊天复测 401。

## 2026-12-06 Beta 应用内更新

启动后通过试用网关验证，Android 自动检查是否有更高的版本。在「我的」也可手动检查。点击「立即更新」会下载同一网关的安装包并校验长度、SHA-256、包名、版本号和当前 App 的签名。首次需要在 Android 设置允许青途安装应用，授权后返回青途会继续打开系统安装界面。系统确认后覆盖安装，保留同应用的本地数据。

- 发布配置在 android-app/beta-version.json。首个支持版本为 2.1.0-beta.3，versionCode 6。已安装的 Beta 2 先用备案签名的 Beta 3 覆盖安装一次。
- 签名通过后，Build-Beta.ps1 在 android-app/artifacts/beta-updates 生成 latest.json 和按版本、摘要命名的 APK 文件。口令只在构建机的隐藏输入中使用。
- 网关通过 AUST_BETA_UPDATES_DIR（默认 deployment/beta-updates）挂载只读发布目录。GET /updates/beta/latest.json 和摘要对应的 APK 都使用已有邀请码鉴权。
- 获得部署授权后，先放入完整 APK，再原子替换 latest.json。保留已发布 APK 供正在更新的用户下载。发布修复版本时递增 versionCode。
- 现有已安装包的同签名覆盖与手机系统确认仍需使用正式签名包验收。自动检查在网关验证后、校内教务登录前即可进行。

TypeScript、51 项 Android 单测和 8 项隔离 Nginx HTTPS 检查通过，1 项联网 Android 契约跳过。Beta Release 构建和 lintVitalRelease 通过，已核对包名、版本号、四种 ABI、安装权限、文件提供器及包内更新逻辑。待签名 APK 为 android-app/artifacts/QingTu-v2.1.0-beta.3-unsigned.apk，SHA-256 为 C73C4EED5D612199E0C0053B44857BBB0CE68FBC52424F3A1368D3D5EE12D9AD。原生构建目录保留同一份未签名产物，可用 Build-Beta.ps1 的 PreparedSha256 参数签名并生成清单。


## 2026-12-06 Beta 4 教务考试上线

上海轻量服务器 43.143.94.32 已启用考试、学期课程和最大节数接口。公网 HTTPS 核验通过，匿名访问私人教务接口返回 401，公开学院查询返回 200。Java、Agent、网关、PostgreSQL 和 Redis 健康。Flyway 保持 V21，持久化容器沿用原实例。

切换前已验证逻辑备份 /opt/aust-ai/backups/aust-ai-20261206T023340Z-gwRyDPSe，原运行配置保存在 /opt/aust-ai/backups/cutover-beta4-cw9INAxK。公网更新目录采用只读挂载，仍沿用当前网关访问策略。

Android 版本 2.1.0-beta.4，versionCode 7，包名 dev.austai.campus。四种 ABI 的安装包已用原备案证书签名，大小为 82,403,617 字节，SHA-256 为 34da200c9db2c8149cba1c2fdc91fcf56f5ffb6a17cd61cfb775398d43746dde。已原子更新公网发布清单。公网下载入口返回 200，完整下载后重新计算的 SHA-256 与签名产物一致。学校账号查询和真机安装尚待验收。[Beta 4 公网下载安装](https://43.143.94.32/updates/beta/qingtu-7-34da200c9db2c8149cba1c2fdc91fcf56f5ffb6a17cd61cfb775398d43746dde.apk)


## 2026-12-06 Beta 5 长期登录和应用内更新

上海轻量服务器完成 Beta 5 Java 和 Agent 切换，Flyway V22 成功。原 PostgreSQL 与 Redis 容器继续运行。当前提供本学期官方考试，成绩支持紧凑学期代码，应用会话长期有效且可撤销。公网学院路由返回 200，匿名身份及考试路由返回 401。

数据备份 /opt/aust-ai/backups/aust-ai-20261206T070004Z-KpqmvvQu 已校验，上一版配置和更新清单保存在 /opt/aust-ai/backups/cutover-beta5-xrn2CKNo。

Java 136 项单元和 115 项集成测试通过，包含跨服务夹具。Android 类型检查和 54 项测试通过，1 项在线移动契约跳过。公网网关模式下的更新请求适配了无邀请码模式，继续校验固定 HTTPS 来源、APK 摘要与既有签名。


Beta 5 的备案签名 APK（versionCode 8，dev.austai.campus）已上传，公网完整下载验证 SHA-256 通过。新版与原包同证书。公网契约实测版本 7 可发现版本 8，版本 8 不重复提示，版本 7 的安装包仍可下载。本机清单替换已修复并用现有签名产物重新生成。真机系统安装确认待验收。[Beta 5 公网下载安装](https://43.143.94.32/updates/beta/qingtu-8-78a586405faf0b409a11e1822c2cb0604f07073e4034dc61f9ada739d1390f0a.apk)

## 2026-12-06 Beta 6 二课体验与学年绩点

学年绩点按课程逐门以学分作权重。优先取教务课程绩点，缺失时按百分制换算，最终结果保留两位小数。验收样本中绩点 4.0 的 1 学分课程和绩点 3.0 的 2 学分课程得到 3.33。上海轻量服务器已部署计算，Flyway 验证 V22，原数据库与 Redis 保持运行。公网公开学院请求返回 200，匿名成绩和二课个人参与接口返回 401。

Android Beta 6（versionCode 9）改用中文参与状态、单个报名/取消申请入口和组合时间区间。二课列表移除学时筛选，我的报名页使用独立的可折叠成绩单和状态筛选。类型检查通过，Android 55 项单测通过、1 项联网契约跳过，Java 137 项单元和 114 项集成通过、1 项集成跳过，Agent 体验回归 38 项通过。Android API 35 模拟器用合成数据验证报名按钮切换、跨日时间区间、成绩单表格及学年绩点界面。[模拟器结果](../android-app/artifacts/beta6-fixture/result.json)

Beta 6 APK 已用原备案证书签名，大小为 82,407,713 字节，SHA-256 为 `620fc33fdbe24a3669096c49334afc7f7a7d46edc4d6e21205f83981b2894520`。公网完整下载校验通过，更新清单已原子切换。应用更新客户端实测 Beta 5 可发现 Beta 6，Beta 6 不重复提示，Beta 5 APK 仍可下载。签名脚本已在 Windows PowerShell 5.1 加载 ZIP 程序集。真实学校账号和实体手机未验收。[Beta 6 公网下载安装](https://43.143.94.32/updates/beta/qingtu-9-620fc33fdbe24a3669096c49334afc7f7a7d46edc4d6e21205f83981b2894520.apk)

## 2026-12-07 Beta 7 二课接口与更新进度

二课 Java、Agent 和 Android Beta 7 已上线，安装包版本号为 10。已实测应用内更新发现，公网安装包完整下载通过摘要和原备案证书校验。实测接口、夹具范围及尚待验证的签到和材料协议见[二课升级验收](SECOND_CLASSROOM_UPGRADE.md)。

## 2026-12-07 Beta 8 今日校园请假与查寝

青途 2.1.0-beta.8（versionCode 11）已发布。首页新增本人今日校园授权、请假与审批详情、申请预览及确认、三通道查寝任务和月度历史。按校方配置显示不离校假条到期自动销假提示。手动定位销假与查寝签到通过今日校园 App 办理，定位报文的 H5 分支在安理工拒绝提交。见[接口契约](API_CONTRACTS.md#今日校园请假与查寝)。

安装包继续使用 `dev.austai.campus` 和原备案证书，大小 82,448,673 字节，SHA-256 为 `1204efc1ca48ec941f329520825e37926ff934648fa35f957eb97fcdcf09f5ce`。已从公网续传完整安装包并复核大小、摘要和 v2 签名。Beta 7 能发现更新，Beta 8 不重复提示，Beta 7 APK 仍可下载。[Beta 8 公网下载安装](https://43.143.94.32/updates/beta/qingtu-11-1204efc1ca48ec941f329520825e37926ff934648fa35f957eb97fcdcf09f5ce.apk)

已切换 Java 镜像和 Nginx 路由。Java 以上一线上制品为基底，只更新今日校园模块及其登录限流，生产数据容器及迁移文件保持一致。切换前配置保存在服务器 `/opt/aust-ai/backups/cutover-beta8-z8E9qUkW`。公开学院接口返回 200，匿名访问今日校园私有接口返回 401。Windows PowerShell 5.1 签名脚本通过 .NET 计算 APK 摘要，已用该环境完成验签与发布。真实学校授权、真实提交和实体手机安装待验收。

## 2026-12-07 Beta 9 AI 请假表单与销假协助

青途 2.1.0-beta.9（versionCode 12）已发布。Agent 可把请假需求变成可编辑表单，Android 在用户核对并确认后提交。销假入口展示本人已批准的假条，手动定位销假从青途打开已安装的今日校园 App 办理。详细流程见[接口契约](API_CONTRACTS.md#今日校园请假与查寝)。

安装包沿用 `dev.austai.campus` 和原备案证书，大小 82,452,769 字节，SHA-256 为 `5b54857ded106e0a87b3240b1f554047083a96469f99b79198dd459d35c756d7`。使用应用更新客户端连接公网，确认 Beta 8 可发现 Beta 9、Beta 9 无更新提示。已核对公网分段下载内容和网关提供的完整 APK 摘要。Beta 8 安装包仍可下载。[Beta 9 公网下载安装](https://43.143.94.32/updates/beta/qingtu-12-5b54857ded106e0a87b3240b1f554047083a96469f99b79198dd459d35c756d7.apk)

生产仅更新 Agent 与应用更新清单。切换前配置位于 `/opt/aust-ai/backups/cutover-beta9-YE1jZLU9`。生产内部合成请求收到 `REPORT` 操作卡，公网匿名聊天及今日校园私有接口继续返回 401。真实学校提交和实体手机安装待验收。


## 2026-12-07 Beta 10 今日校园完整表单与 AI 智能请假销假上线

上海轻量服务器 `43.143.94.32` 已完成 Beta 10 后端三服务（Java、Agent、Nginx 网关）上线切换，PostgreSQL 与 Redis 数据容器原实例保持运行（Flyway V1–V22 全部 22 项迁移摘要核对一致）。切换前已生成并验证数据库逻辑备份 `/opt/aust-ai/backups/aust-ai-20261207T130550Z-HDeiNaZ7` 与配置快照 `/opt/aust-ai/backups/cutover-beta10-YpZHEWe6`。

|服务|线上运行镜像摘要 / 状态|
|---|---|
|Java (`qingtu-java:2.1.0-beta.10`)|`sha256:109ad0305342c2fa60c70bc12991005df7e4ac65f7879ebbbe6a48c8ec5229c2`（healthy）|
|Agent (`qingtu-agent:2.1.0-beta.10`)|`sha256:28f55144f4d38d877e9ee3fa73d1f4ff68637da2a9dfcc6a3318db2689c32ecd`（healthy）|
|Gateway (`nginx-public.conf` / `nginx.conf`)|`sha256:0ea211aa7dd2b26a801f7d3f1c8d127ddaa9b339cca39c6472ecfbb72cf3d6da`（`nginx -t` 通过，healthy）|

- **公网与内部实测**：外部工作站经正式 TLS 证书直连 `https://43.143.94.32` 核验 `/api/v1/colleges` 与 `/updates/beta/latest.json` 返回 `200`；新增私有路由 `/api/v1/cpdaily/session`、`/api/v1/cpdaily/session/qrcode`、`/api/v1/cpdaily/leaves/unreported`、`/api/v1/cpdaily/cc-candidates`、`/api/v1/cpdaily/approve-flow` 与 `/api/v1/agent/chat` 匿名请求均返回 `401`。线上容器内验证「我要请假」（返回 3 项快捷原因 + 1 项自定义输入，向前兼容已安装的 Beta 9 客户端）、「帮我销假」（`REPORT`）及「今天有查寝吗」（`CHECKIN`）均返回预期结构且 `Cache-Control: no-store`。
- **Android Beta 10 安装包就绪**：已编译并校验 `dev.austai.campus` `2.1.0-beta.10`（`versionCode 13`，四种 ABI 齐全，非 debuggable，内置 `https://43.143.94.32`）。待签名产物为 `android-app/artifacts/QingTu-v2.1.0-beta.10-unsigned.apk`（82,442,578 字节，SHA-256 为 `a749b5afdb40a764646c3642eed5090dca63b1c5783b58dbd2503913b7193577`）。因备案证书 `austai-release.p12` 口令仅由持有者交互输入，在本机 PowerShell 执行 `.\android-app\Publish-Beta10.ps1` 输入口令即可秒级完成 v2 签名、校验备案证书并原子发布至公网 `/updates/beta/latest.json` 触发应用内自动更新。
## 2026-12-07 Beta 11 流式对话与离线课表

Beta 11 的 Java 和 Agent 已部署至现有 HTTPS 网关。服务器内已验证 SSE 和旧版 JSON，公网鉴权探测按现有规则返回 401。PostgreSQL 和 Redis 容器 ID 保持原值，Flyway 最高版本仍为 V22。切换前数据库备份为 `/opt/aust-ai/backups/aust-ai-20261207T155320Z-uago7ThH`，应用回滚配置快照为 `/opt/aust-ai/backups/cutover-beta11-dmwjtZ7u`。

Android 源码版本为 `2.1.0-beta.11`（versionCode 14）。原生更新器、今日校园和门户隐私桥接保留在 `android-app/plugins/android`，生成的外层原生工程仍排除在 Git 之外。设备交互、真实学校授权与真实写入待验收。

2026-12-08 已发布 Android Beta 11。包名 `dev.austai.campus`，版本号 14，四种 ABI 齐全，备案证书和 APK v2 签名校验通过。公网完整下载为 79,999,265 字节，复算 SHA-256 为 `08ea797ca99525f4b29d8d3c744b276c035502049fdf667ee8f7e28db789509b`。更新清单已指向新版，Beta 10 安装包仍返回 HTTP 200。上一版清单快照保存在 `/opt/aust-ai/backups/ota-beta11-vucjPX5s`。[Beta 11 公网安装包](https://43.143.94.32/updates/beta/qingtu-14-08ea797ca99525f4b29d8d3c744b276c035502049fdf667ee8f7e28db789509b.apk)

## 2026-12-08 Beta 12 今日校园和图片链路修复

Java、Agent 和现有 HTTPS 网关于上海轻量机部署完成。Java 镜像为 `sha256:7073d4c6bad0de7509e991050ed053f84304ed67b369f445f44054adc4d02dd9`，Agent 镜像为 `sha256:54c4d0a485f41940edfe59de7aa4236e8e5df30e61f1348d2bc44a04a32d5db3`。PostgreSQL 和 Redis 沿用原容器，22 个 Flyway 文件与上一线上镜像逐一匹配。

切换前数据库备份已验证，路径为 `/opt/aust-ai/backups/aust-ai-20261208T013415Z-s9UccbsP`。应用回滚快照为 `/opt/aust-ai/backups/cutover-beta12-nJyyqMOq`。内部 JSON 与 SSE 烟测通过。公网学院接口返回 200，未登录的表单规则入口返回 401。实体设备、真实请假提交和真实学校附件仍待验收。

Android Beta 12（versionCode 15）已发布。APK 沿用 `dev.austai.campus` 和原备案证书，v2 验签通过。大小为 80,151,158 字节，SHA-256 为 `0955269026e7cee1df3b63a1dbe15a74e3b9a9d99a850f6050cc4300c4604d5c`。Beta 11 可发现更新且旧 APK 仍可下载，Beta 12 无待安装更新。已从服务器 HTTPS 网关完整读取新版并复算摘要，公网分段请求返回 206。上一版清单保存在 `/opt/aust-ai/backups/ota-beta12-MPj0FFSn`。[Beta 12 公网安装包](https://43.143.94.32/updates/beta/qingtu-15-0955269026e7cee1df3b63a1dbe15a74e3b9a9d99a850f6050cc4300c4604d5c.apk)

## 2026-12-08 Beta 13 草稿与二课扫码

Agent 从 GitHub 提交 `ac5190c` 构建，现用 Linux amd64 镜像为 `sha256:7ff067239555ef8860d3b39d76b11b3723130a1d952256068969fbd0103c5d4f`。部署仅替换 Agent 容器，Java、网关、PostgreSQL 和 Redis 容器 ID 保持原值。数据库备份 `/opt/aust-ai/backups/aust-ai-20261208T115908Z-vqERQ0TH` 已通过摘要和目录校验，回滚配置快照为 `/opt/aust-ai/backups/cutover-beta13-EY8xXFeY`。

容器健康检查、规则改名、请假草稿 TTL、JSON 与 SSE 烟测通过。公网学院接口返回 200，匿名 Agent 聊天和请假表单规则返回 401。真实校园写入和实体设备扫码待验收。

Android Beta 13（2.1.0-beta.13，versionCode 16）已发布。APK 沿用 `dev.austai.campus` 和原备案证书，v2 验签通过，大小为 104,893,076 字节，SHA-256 为 `31d3ce6c5bc9a1735f2868e5a67876ac367f169ad8f9acd3321b79bd435561d1`。应用更新客户端可从 Beta 12 发现 Beta 13，Beta 13 无待安装更新。新旧 APK 的公网分段请求均返回 206，Beta 13 公网完整下载的大小和摘要与清单一致。上一版清单保存在 `/opt/aust-ai/backups/ota-beta13-IcdXGnjY`。[Beta 13 公网安装包](https://43.143.94.32/updates/beta/qingtu-16-31d3ce6c5bc9a1735f2868e5a67876ac367f169ad8f9acd3321b79bd435561d1.apk)

## 2026-12-09 Beta 14 图片问答、加课和请假表单

Java 和 Agent 从提交 `f2c5610` 构建并于 12 月 8 日切换。Java 镜像为 `sha256:2455cd236e39ff5727b45e2ca000ece775188044ba99a2b40a6d5fae183b5886`，Agent 镜像为 `sha256:b423a9b56167d8f5058570be3a167fbacb91673fcb834afcbe23c3d540febdd6`。网关随 Java 重建以共享新容器的网络，PostgreSQL、Redis 和 ACME 容器 ID 保持原值。数据库备份 `/opt/aust-ai/backups/aust-ai-20261208T130735Z-CUqsLwi7` 校验通过，配置回滚快照为 `/opt/aust-ai/backups/cutover-beta14-5poaTvQD`。

Java、Agent 和网关健康检查通过。Agent 的草稿必填项、JSON 与 SSE 烟测通过。公网学院接口返回 200，匿名访问请假表单规则和审批流返回 401。真机安装、图片问答、今日校园重新授权以及真实请假提交待验收。

Android Beta 14（2.1.0-beta.14，versionCode 17）已发布。备案 v2 签名、包名 `dev.austai.campus`、APK 大小 104,893,076 字节和 SHA-256 `d8a44c98ec66a014cbb9ba250364c5631f931dc6cfcee0fce76e42ef8ce0d553` 均已核对。Beta 13 可发现新版，Beta 14 无待安装更新，新旧 APK 的公网分段请求均返回 206。已通过服务器 HTTPS 网关完整下载并校验摘要。上版清单保存在 `/opt/aust-ai/backups/ota-beta14-2OISHZT8`。[Beta 14 公网安装包](https://43.143.94.32/updates/beta/qingtu-17-d8a44c98ec66a014cbb9ba250364c5631f931dc6cfcee0fce76e42ef8ce0d553.apk)

## 2026-12-09 Beta 15 首页日程与今日校园授权

生产 Java 和 Agent 从 `5dc22b1` 构建。Java 镜像为 `sha256:f30297878c8276ea2aba3d746a3c965b97e0e7d594b863d4e553f51ab426983d`，Agent 镜像为 `sha256:84b51ae2bd019409e944a08a48d92aa13c42ae44510cc72192d93a53b90b4273`。Java、Agent 和网关健康，已核对 Flyway V23 与授权表。公网学院接口返回 200，匿名撤回和扫码授权返回 401，内部撤回意图的 JSON 与 SSE 验证通过。数据库备份为 `/opt/aust-ai/backups/aust-ai-20261209T092343Z-dzRSMudB`，生产应用回滚快照为 `/opt/aust-ai/backups/cutover-beta15-HSgzZ3Ko`。

## 2026-12-09 Beta 16 官方假条与撤回入口

生产 Java 从 `258d8bc` 构建并切换到 `sha256:50a79ba23c353bcd9d9d42cab45947bbce6bc2dac87e23e72310584c0973c536`。已批准或已完成的本人假条可返回官方转发链接。Agent 镜像保持原版本，Agent 和网关随 Java 切换重新接入容器网络。三服务健康，数据库与 Flyway V23 保持可读。数据库备份为 `/opt/aust-ai/backups/aust-ai-20261209T121040Z-UKRwu48h`，应用回滚快照为 `/opt/aust-ai/backups/cutover-beta16-AnY7djVw`。

Android Beta 16（`2.1.0-beta.16`，`versionCode 19`）已发布。应用显示待审假条的撤回入口，审批通过后提供官方假条网页和今日校园 App 两个入口。沿用包名 `dev.austai.campus` 与原备案证书。APK 大小 104,901,268 字节，SHA-256 `024073927260c16ceff68c3c8fb0a61636a0f5cafe935421b8927d1b16960a38`。新旧安装包分段请求均返回 206，新版公网完整下载及摘要复核通过。旧更新清单保存在 `/opt/aust-ai/backups/ota-beta16-OdP0aDJl`。真实校园假条打开、真实撤回和真机安装待验收。[Beta 16 公网安装包](https://43.143.94.32/updates/beta/qingtu-19-024073927260c16ceff68c3c8fb0a61636a0f5cafe935421b8927d1b16960a38.apk)

### 2026-12-09 Beta 16 撤回权限热修复

Java 按今日校园的字段语义处理待审批假条，`condition.allowWithdraw=0` 允许撤回，`1` 保留拦截。使用 Beta 16 发布源码加补丁构建，生产镜像为 `sha256:769dec4073bfe477984732ad8fa42b1f6750c20fc1c997b5ce2e82466ea2374a`。请假专项 22 项通过，线上 Java、Agent 和网关健康，运行 JAR 摘要与发布包一致。公网匿名请假详情返回 401，OTA 仍为 versionCode 19。真实假条撤回待验收。

切换回滚快照位于 `/opt/aust-ai/backups/cutover-withdraw-6Gu9Kyid`，已校验数据库备份位于 `/opt/aust-ai/backups/aust-ai-20261209T124250Z-v42RCw2R`。


### 2026-12-09 Beta 16 今日校园授权过期热修复

今日校园以 HTTP 200、`code=0` 和 `datas.WEC-HASLOGIN=false` 返回未登录状态。Java 现在将该状态转换为 `409 CPDAILY_SESSION_REQUIRED`，按现有流程失效旧会话并让青途显示授权入口。

生产 Java 镜像为 `sha256:80cbe0a31452c057efd79c6f27fd6977e92f214817f224b3910cad9e6ec4d061`。Java 专项 24 项和 Android 请假专项 10 项通过。Java、Agent 和网关健康，公网学院接口返回 200，匿名请假列表返回 401。OTA 清单仍为 versionCode 19。真实账号重新授权及列表读取待验收。

回滚快照位于 `/opt/aust-ai/backups/cutover-cpdaily-session-x0SIYxFP`，已校验数据库备份位于 `/opt/aust-ai/backups/aust-ai-20261210T041909Z-Bvs9VSBc`。


### 2026-12-09 聊天考试与请假理由 Agent 热修复

生产 Agent 镜像为 `sha256:e51d8214011b06e016cece145c7682642bf497190796642fffbce16f0ff2c530`。有匹配结果的教务考试查询返回 Android 已支持的教务结果卡。请假助手在草稿中补全简短理由，同类措辞随机选择，保留具体事由。Agent 健康，生产镜像在隔离网络中通过合成教务数据的 JSON、SSE 和请假草稿验证。公网学院接口返回 200，匿名 Agent 接口返回 401。真实账号和真机待验收。

Agent 回滚快照位于 `/opt/aust-ai/backups/cutover-agent-exams-870A1t7a`，已校验数据库备份位于 `/opt/aust-ai/backups/aust-ai-20261210T043321Z-ZDjfoAZ6`。

Android Beta 17（`2.1.0-beta.17`，`versionCode 20`）已完成备案签名并切换 OTA。包名为 `dev.austai.campus`，包含四种 ABI，大小为 105,065,449 字节，SHA-256 为 `ee58addbc181d59555923ed815b6015bd9e232c287f25692a3978374b97d5693`。公网新旧 APK 均支持分段下载。Beta 17 完整断点续传下载的 SHA-256 与签名包一致。更新客户端验证 Beta 16 可发现 Beta 17，Beta 17 不重复提示。上一版清单保存在 `/opt/aust-ai/backups/ota-beta17-id0YVx9f/latest.json`。实体设备安装待验收。[Beta 17 安装包](https://43.143.94.32/updates/beta/qingtu-20-ee58addbc181d59555923ed815b6015bd9e232c287f25692a3978374b97d5693.apk)

### 2026-12-12 青途 Beta 18

- [实现提交 7fc90f8](https://github.com/terry-ggtt/austAI/commit/7fc90f85a2266b96f69e0615a469d21abbf12bea) 已包含 Beta 17 的线上修复。版本 `2.1.0-beta.18`，versionCode 21，沿用 `dev.austai.campus` 和备案证书。聊天处理日期改口、倒序指代、操作咨询和拒绝请求。移动端更新聊天输入、课程、考试、成绩和请假等界面。
- 生产仅切换 Agent。镜像 `sha256:16e000811d5b3e328827ec3fe549c464a67eb05b949eb8d31bcf7624c9bfa8be`，容器内 Python 源码与发布仓库一致。原有 Java、网关、数据库、Redis 和证书挑战服务实例均保留。JSON 与 SSE 检查通过，公网学院接口 200，匿名对话 401。
- [签名 APK](https://43.143.94.32/updates/beta/qingtu-21-e0cb46f433e9e339bd66d13728188a0414669287066af66caa69171fe2bf4d48.apk) 共 105,081,833 字节。v2 签名有效，公网完整下载 SHA-256 为 `e0cb46f433e9e339bd66d13728188a0414669287066af66caa69171fe2bf4d48`，与本地一致。新旧包 Range 均为 206。使用 App 的版本判断逻辑和实际清单验证 Beta 17 会发现更新、Beta 18 无重复提示。
- 服务器回滚点均在 `/opt/aust-ai/backups/`，包括数据库备份 `aust-ai-20261213T014504Z-ahSIJgWj`、Agent 配置 `cutover-agent-hDREMW7B` 和上一版清单 `ota-hnd1e5B9/latest.json`。
- Agent 最终离线回归 452 通过、5 项 Redis 跳过、17 项在线测试未选择。Android 类型检查通过，95 项测试通过，1 项联网契约跳过。未验收真机安装、真实登录或校园写入。
- 本轮使用 [常规发布脚本](RELEASE_WORKFLOW.md) 的 `agent` 和 `ota` 命令。自动递增下一版本和拒绝重复发布已在隔离模拟中验证。

### 2026-12-15 青途 Beta 23

- Java `eda35b4` 已上线，Flyway V24 成功。Agent 和 Android 对应 [e9a32ec](https://github.com/terry-ggtt/austAI/commit/e9a32ecd8a2776718c41363411420e16d1795bba)。修复三平台授权恢复，支持更新包后台下载。Java、Agent、网关、PostgreSQL 和 Redis 健康检查通过。
- [Beta 23 签名 APK](https://43.143.94.32/updates/beta/qingtu-26-fdd715f461a06499933ac6709939c125155032704cbb76d0c6b39818b9439b86.apk) 版本码 26，大小 105,106,409 字节。公网 IP 和 [域名下载](https://www.austai.top/download) 均完整下载，SHA-256 为 `fdd715f461a06499933ac6709939c125155032704cbb76d0c6b39818b9439b86`，v2 签名与原证书一致。Windows 多行脚本进入交互模式后，改由 Node 直接加载 tsx，单独续跑 `verify` 通过。Beta 22 能发现更新，Beta 23 无重复提示。
- [下载页](https://www.austai.top/) 已启用 HTTPS 和自动续期。Chrome 在 320、390、820、1440 像素宽度下检查布局，验证二维码、播放、拖动和下载。网页提供 720p 宣传片，GitHub 保留 1080p 原片。隔离测试覆盖后续 OTA 的下载链接切换、失败恢复及未部署站点的旧环境。
- 服务器恢复点在 `/opt/aust-ai/backups/`。Java 使用 `cutover-beta23-7zsTD7xM` 和 `aust-ai-20261215T080015Z-YaEhlAI5`，Agent 使用 `cutover-agent-x8EZqXnD` 和 `aust-ai-20261215T083236Z-74dX9vm8`，上版清单为 `ota-DjDNHFIy/latest.json`，站点变更前的网关配置为 `web-9torjyxo`。
- Agent 离线测试 466 通过、5 跳过、17 未选，Android 类型检查通过，106 项测试通过、1 项跳过。另行选跑的跨服务图片加课场景只返回识别结果，未形成草稿。真实校园账号、实体机覆盖安装及后台下载未验收。
