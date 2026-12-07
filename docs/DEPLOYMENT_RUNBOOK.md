# 云端部署运行手册

## 轻量服务器管理入口

上海轻量服务器的部署目录延续 `/opt/aust-ai`，现运行 `v1.0-20261127.1`。老 CVM 保留 `aust-ai` 别名。新机 SSH 使用腾讯云控制台核对的主机公钥和本机已有运维密钥。

```powershell
ssh -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$env:USERPROFILE/.ssh/known_hosts_aust_ai_lighthouse" -o IdentitiesOnly=yes -i "$env:USERPROFILE/.ssh/aust_ai_tencentos" ubuntu@43.143.94.32 'sudo -n /opt/aust-ai/scripts/monitor.sh'
```

使用同一 SSH 凭据，通过本地端口转发访问新机的 `127.0.0.1:443`。内部 HTTPS 证书和试用认证沿用 V1.0 配置。系统服务 `aust-ai-backup.timer` 每天北京时间 03:20 运行，手动执行入口为 `sudo systemctl start aust-ai-backup.service`。迁移证据见 [部署状态](DEPLOYMENT_STATUS.md)。

## V1.0 实际运维入口

当前发布位于 `/opt/aust-ai/releases/v1.0-20261127.1`，生产非秘密配置为 `/opt/aust-ai/config/production.env`。工作站构建 Java 与 Agent，校验归档后在 CVM 加载。Compose 使用加载的不可变镜像 ID。Agent 构建的 PyPI 直连收到空下载并触发哈希错误，切换腾讯云官方 PyPI 镜像后构建和 `pip check` 通过。[腾讯云软件源说明](https://cloud.tencent.com/document/product/213/8623)

```bash
ssh aust-ai '/opt/aust-ai/scripts/deploy.sh check /opt/aust-ai/config/production.env'
ssh aust-ai '/opt/aust-ai/scripts/monitor.sh'
ssh aust-ai 'systemctl list-timers aust-ai-backup.timer --all'
ssh aust-ai 'systemctl start aust-ai-backup.service'
```

数据库镜像固定在 PostgreSQL 17 与 Redis 7。挂载到 `/docker-entrypoint-initdb.d/10-aust.sh` 的初始化脚本需要容器 `postgres` 用户可读，CVM 上为 `0644`。PostgreSQL 健康检查用应用账号执行 SQL。Redis 秘密放在 root 专用目录和容器只读挂载中，临时 Redis 配置在 tmpfs，持久数据在专用卷。32 MiB Redis 数据上限使用 `noeviction`，每秒同步 AOF，容量不足时写入明确失败。AOF 重写前可能保留历史记录，按业务保留策略受控维护。云端备份服务已通过实际运行，异地备份另行配置。

独立恢复演练用 `scripts/restore-drill.sh config/production.env BACKUP_DIR aust_restore_NEW_NAME`。输入必须是已校验的归档，新库存在时会退出。现有演练库保留用于复查。受控回滚用于应用镜像，只有旧版本与现有 Schema 兼容时才可执行。

公网启用前先核对已备案域名、指向 CVM 的 DNS、正式证书链和安全组规则，并获得公网端口授权。Android 生产构建使用 `EXPO_PUBLIC_JAVA_URL` 和 `EXPO_PUBLIC_AGENT_URL`，两者填同一可信 HTTPS 地址。当前内部 TLS 只供回环和 SSH 转发验收。[腾讯云 ICP 备案要求](https://cloud.tencent.com/document/faq/243/19630)

V0.1 的历史操作和已复用的发布约定见下方。实际核验统一记录在 [部署状态](DEPLOYMENT_STATUS.md)。本项目沿用 `deployment/`，基础 Compose、Nginx、PostgreSQL 初始化脚本和应用 Dockerfile 均在此目录。

## 已执行的主机操作

Windows OpenSSH Agent 正常时用 `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes aust-ai "echo SSH_CONNECTION_SUCCESS"` 验证。若新电脑的 Agent 未启用，由操作者在管理员 PowerShell 运行 `Set-Service -Name ssh-agent -StartupType Automatic` 和 `Start-Service ssh-agent`，然后在自己的交互终端用 `ssh-add "$env:USERPROFILE\.ssh\aust_ai_tencentos"` 加载密钥。只在本地提示中输入口令。首次连接在可信渠道核对主机指纹。[Windows OpenSSH 密钥管理](https://learn.microsoft.com/en-us/windows-server/administration/openssh/openssh_keymanagement)

```bash
ssh aust-ai '/opt/aust-ai/scripts/bootstrap-server.sh'
ssh aust-ai '/opt/aust-ai/scripts/check-network.sh'
ssh aust-ai 'docker compose version'
ssh aust-ai 'systemctl is-active docker'
ssh aust-ai 'swapon --show'
ssh aust-ai '/opt/aust-ai/scripts/deploy.sh check /opt/aust-ai/config/production.env.example'
```

引导脚本先检查现有 Swap、fstab、sysctl 和 Compose，保留匹配的配置。缺少 Compose 时优先 TencentOS 已配置源，后备为固定的 Docker Compose v5.4.0 发行版，校验官方校验清单与二进制后安装至 Docker CLI 插件目录。[Docker Compose 安装说明](https://docs.docker.com/compose/install/linux/)

网络脚本报告 DNS、TCP、TLS、HTTP 与重定向，直连探测有网络失败时以非零状态退出。若 Docker Hub 继续超时，可用实例内验证过的腾讯云镜像辅助拉取公共源镜像。下列是本次成功的烟测路径。

```bash
docker pull mirror.ccs.tencentyun.com/library/hello-world@sha256:c567b231f65614688711a75f31518a064258a51d442117a3e771a3a8fdba78ef
docker run --rm --pull=never mirror.ccs.tencentyun.com/library/hello-world@sha256:c567b231f65614688711a75f31518a064258a51d442117a3e771a3a8fdba78ef
```

离线备选是在可访问官方仓库的环境拉取指定 `linux/amd64` 镜像并核对来源和摘要，`docker save` 后对传输包计算 SHA-256，使用 SCP 传输后重新核对文件摘要，再 `docker load` 并核对镜像 ID。发布记录同步保留原始仓库摘要、平台和加载后的镜像 ID。

## 生产配置和发布入口

服务器 `/opt/aust-ai` 保留同名 Compose、Nginx、数据库初始化和脚本文件。配置源为 `config/production.env.example`。将生产环境的非秘密设置放在 `config/production.env`。数据库口令、模型密钥、试用账号文件放在权限 0700 的 `config/secrets/`，TLS 私钥和证书链放在 `nginx/tls/`。文件权限既要限制宿主访问，也要允许相应容器运行 UID 读取被分配的文件。Java 和 Agent 使用 UID 10001。Nginx worker 需能读取试用密码散列文件。输入真实配置前先执行 `deploy.sh check` 核对样例。

以 Maven/JDK 21 构建 Java JAR，继续使用现有 [Dockerfile](../deployment/java/Dockerfile) 和 [Agent Dockerfile](../deployment/agent.Dockerfile) 构建 Linux/amd64 镜像。在工作站或 CI 先完成测试、构建、保存镜像 ID，并使用唯一发布标签或登记的 registry digest。GitHub Actions 可沿用同一检查入口，通过批准的 SSH 发布身份传输已签名或校验过的镜像包。不在 2 GiB CVM 上构建镜像。应用镜像的拉取策略为 `never`，正式发布前由操作者验证并导入实际制品。

默认仅在宿主 `127.0.0.1:443` 发布 TLS 网关，可用 SSH 本地端口转发测试。Android 生产包的两个 API 地址指向同一个经过审核的 HTTPS 域名。学校集成开关默认关闭，二课开启时自动挂载独立加密密钥。默认 DeepSeek 视觉模式复用模型授权。单独视觉供应商由兼容模式与文件密钥挂载启用。

以下属于后续阶段。启用公网 HTTPS、执行 Flyway 或操作真实数据库前须取得对应授权。预检查只解析 Compose 配置和显示镜像引用。

```bash
cd /opt/aust-ai
scripts/deploy.sh check config/production.env
scripts/deploy.sh apply config/production.env --allow-flyway
```

公网审查时，核对安全组 `sg-1o4j6njg` 的入站规则。建议把 TCP 22 缩到当前管理公网 IPv4 `/32` 或已授权 VPN 网段，先在另一窗口验证仍能建立 SSH，再收紧旧规则。TCP 443 待证书、域名和试用策略完成后独立批准。PostgreSQL 5432、Redis 6379、Qdrant 6333、Java 8081、Agent 8001 和 Docker API 2375/2376 保持内部边界。SELinux 和主机防火墙的变更应单独演练和验证，不在 V0.1 操作中处理。[腾讯云 CVM 安全组查询来源](https://cloud.tencent.com/document/api/213/15728)

## PostgreSQL、Redis 和资源检查

PostgreSQL 以 `data/postgresql` 绑定持久卷，首次空目录初始化非超级用户 `aust`。Java 已经批准执行至 Flyway V19。Redis 位于内部网络，使用 32 MiB 数据预算、TTL 和 AOF，重启恢复已经验证。Python 的业务数据访问经 Java API 完成。Java 的生产依赖包含 PostgreSQL，Redis 连接由 Agent 管理。

运行时使用 `free -h`、`swapon --show`、`vmstat 1 5`、`docker stats --no-stream` 和 `docker compose ps`。容器日志使用 10 MiB × 3 文件轮转。Java 堆 512 MiB，预算留给线程、metaspace、直接缓冲区和 JVM 本地内存，结合容器 RSS、OOM 记录和 JVM 正常退出的 NMT 摘要检查。先测空载和低并发，再确认峰值和持续 Swap 情况。

## 备份与应用回滚

`scripts/backup.sh config/production.env` 对运行的 `aust_ai` 生成 PostgreSQL custom archive。脚本检查归档目录、读取 `pg_restore --list`、校验 SHA-256，并在新目录一次发布备份和校验文件。将加密副本保存至已批准的独立位置。恢复先在独立 PostgreSQL 17 实例或独立测试库中演练，用 `pg_restore --exit-on-error --no-owner --no-privileges --single-transaction`，再核对记录数、迁移版本和业务抽样。真实写入和异地存储费用另行确认。

`scripts/rollback.sh check config/production.env PREVIOUS_JAVA_IMAGE PREVIOUS_AGENT_IMAGE` 验证先前的制品。确认它们兼容当前数据库后，可用 `--apply-compatible` 替代 `check`。脚本核对运行中的 PostgreSQL、Redis 和原 HTTPS 绑定，只替换 Java、Agent、Nginx，回滚启动临时关闭 Flyway。数据卷保留。成功后把生产配置中的应用镜像引用同步为实际回滚版本。涉及数据库恢复或迁移的回滚单独授权。
