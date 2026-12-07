# AUST AI V2.0 试用部署

> Current project context: [local rules](AGENTS.md) | [module guide](../docs/modules/OPERATIONS.md) | [current state](../docs/CURRENT_STATE.md). Earlier sections below retain their original version scope.

腾讯云 2 GiB 主机使用 [生产覆盖配置](compose.production.yaml) 和 [生产样例](.env.production.example)。当前实测结果、发布规格和回滚路径见 [V0.1 验收](../docs/DEPLOYMENT_STATUS.md) 与 [部署运行手册](../docs/DEPLOYMENT_RUNBOOK.md)。以下保留原试用部署说明。

```text
Android 试用账号 → HTTPS :443 → Nginx → Java 127.0.0.1:8081 → 私有 PostgreSQL
                                  └──→ FastAPI 127.0.0.1:8001 → Java / 模型供应商
```

这是一套单主机、单 Agent worker 的受控试用配置。Nginx、Java 和 Agent 共享一个网络命名空间，Java 继续应用回环 Host 和连接检查。外部只发布 Nginx 的 TLS 端口。数据库使用独立内部网络，应用以非超级用户访问。首次启动应用 Flyway 迁移和学院目录种子。采集结果应通过受控数据库恢复导入，已有采集器仍按原运行方式管理。

## 启动前配置

1. 准备 Linux 主机、Docker Compose v2.33.1 或更新版本、域名及可信 TLS 证书。将完整证书链和私钥放到 `tls/fullchain.pem`、`tls/privkey.pem`。只需为试用域名开放 TCP 443。域名解析、证书签发与续期由部署方管理，续期后运行 `docker compose exec -T gateway nginx -s reload`。
2. 将 `.env.example` 复制为 `.env`。试用环境选择真实供应商、模型和与密钥匹配的 Base URL。仅本机验收时将 `AUST_BIND_ADDRESS` 设为 `127.0.0.1`。生产 Android 构建将 `EXPO_PUBLIC_JAVA_URL` 和 `EXPO_PUBLIC_AGENT_URL` 设置为**同一个试用 HTTPS 域名**。
3. 将服务器凭据通过密钥管理系统写入 `secrets/db_admin_password`、`secrets/db_password`、`secrets/model_key`。三个文件分别用于数据库管理员、Java 应用角色、模型供应商。密钥目录只允许部署用户访问，容器内的指定服务用户需要对应文件的读权限。单机 Compose 使用只读挂载，Linux 上可使用部署用户私有目录加容器可读的文件权限，或以部署平台的密钥挂载权限为准。
4. 用 `htpasswd -cB secrets/pilot.htpasswd <账号>` 交互生成第一位试用用户。追加账号时省略 `-c`。为每位用户发放独立密码，限制试用对象。Nginx worker 需要读取此文件。凭据仅通过 HTTPS 传给 Nginx，并在 Android 当前进程内使用。回收试用账号时更新密码文件并重载网关。

V2 网关允许公告与 Agent、应用登录、本人当前学期课表及同步、手动课程草稿与确认、本人手动课程的修改与删除、二课只读查询与授权解绑。未公开旧教务学期选择、历史课表与二课报名、取消、签到。部署时确认 `AUST_ACADEMIC_TERM_*` 与学校校历一致，数据库先备份，再由 Flyway 应用 V12/V13。按客户端 IP 限制查询和连接数，问答另设全局限流。超过限额返回 `429`。如果前方增加负载均衡器，应按平台配置可信真实 IP，当前模板基于直接连接的地址限流。试用来源可进一步用主机防火墙或 VPN 约束。多副本场景需要中心化限流、用户身份与持久预算。

参考 [Nginx Basic Auth](https://nginx.org/en/docs/http/ngx_http_auth_basic_module.html) 和 [Nginx 请求限流](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html)。

## 构建和启动

在当前 Windows 工作区用 JDK 21 打包 Java，部署时把 JAR 放在 `deployment/java/aust-production.jar`。

```powershell
Set-Location D:\AustAI\backend-java\backend-java
.\mvnw.cmd '-Daust.artifact-name=aust-production' package -DskipTests
Copy-Item .\target\aust-production.jar D:\AustAI\deployment\java\aust-production.jar
Set-Location D:\AustAI\deployment
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
docker compose logs --tail=80 gateway java agent postgres
```

健康检查分别验证 PostgreSQL 可连接、Java `/actuator/health`、FastAPI `/health` 和 Nginx TLS 监听。网关不公开健康详情。`llm_usage` 日志记录请求 ID 和供应商 Token 统计，`llm_failure` 记录安全的分类码。常规网关访问日志包含请求路径、状态码和耗时，省略查询字符串、账号口令和正文。模型健康必须另行运行真实模型验收，服务启动和 `/health` 只验证进程可响应。

本机部署自动化 `py -3.13 smoke.py` 需要 Docker、OpenSSL 和已打包的 Java JAR。测试生成一次性证书及测试凭据，仅在随机本机端口启动隔离 Compose 项目，验证后清除该测试栈和数据库。V1.3 已跑通四个容器健康检查、TLS 证书校验、401、路由白名单、429、拒绝明文、非超级用户数据库角色和 `NO_SOURCE` 请求。临时证书仅供测试。

## 备份和恢复演练

先创建权限受限的 `backups` 目录。使用 `pg_dump -Fc` 生成逻辑备份。下面的例子通过容器文件复制二进制，适用于 Windows PowerShell 和 Bash。备份应加密保管、按策略留存，并独立于数据库卷保存。

```text
docker compose exec -T postgres pg_dump -U aust -d aust_ai -Fc -f /tmp/aust_ai.dump
docker compose cp postgres:/tmp/aust_ai.dump ./backups/aust_ai.dump
docker compose cp ./backups/aust_ai.dump postgres:/tmp/aust_restore.dump
docker compose exec -T postgres createdb -U postgres -O aust -T template0 aust_restore_drill
docker compose exec -T postgres pg_restore -U aust --exit-on-error --no-owner --no-privileges --single-transaction -d aust_restore_drill /tmp/aust_restore.dump
docker compose exec -T postgres psql -U aust -d aust_restore_drill -c "select count(*) from college;"
```

将恢复目标保留在独立数据库，核对表、公告及附件数量，再安排正式切换。角色、凭据和证书应单独备份。正式恢复前冻结写入、保存最新备份并确认数据卷范围。
