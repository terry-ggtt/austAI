# 青途 Beta 日常发布

适用范围为 Android 和 Python Agent 的常规代码更新。继续使用原包名、备案证书和公网更新通道。发布入口在 Windows 上运行，签名密码只在本机隐藏输入。无需在 GitHub 配置签名私钥或服务器口令。

## 正常使用

如需发布更新公告，提交前将 `android-app/beta-version.json` 中的版本递增一版，并在同一对象中添加可选的 `releaseNotes` 字符串（1–240 字）。公告随本版 APK 和更新清单发布，下载页与新版「关于青途」可查看。Beta 26 起的客户端在发现下一版本时也会显示该版本公告。脚本自动升版时不会沿用上一版公告。

仅发布 Android 时使用 `./Release-Beta.ps1 run -AppOnly`。升版前和上传前分别核验线上 Java 与 Agent 的健康状态、各自镜像提交、祖先关系和源码树。两端代码都与各自的部署版本一致时保留运行中的服务，仅执行 Android 构建、签名、GitHub 推送和 OTA 校验。已签名但还未发布时用 `./Release-Beta.ps1 ota -AppOnly` 续跑。已切换清单后仍使用 `verify`。

在已同步线上版本的发布仓库完成变更并提交审查过的文件。先确认本次改动都在这个仓库。不要把另一个旧工作区的整个目录复制过来。未跟踪文件、未提交修改、分支不对、版本跳号或远程分叉时先检查差异。

```powershell
.\Release-Beta.ps1 check
.\Release-Beta.ps1 run
```

`check` 只读版本。明确授权本批发布后执行 `run` 即可。流程读取线上清单、递增版本、执行 Agent 离线回归和 Android 类型检查与测试，生成原生工程并打包。终端提示时输入备案证书口令。密码不进入脚本参数、聊天、日志或服务器。

脚本将已核验提交快进推送至 GitHub main。服务器从当前 Agent 镜像继承固定依赖，替换整个应用源码，生成带提交号的镜像。先运行隔离导入测试和数据库备份，再加发布锁并保存旧配置。切换时只重建 Agent。健康检查、其他容器 ID、JSON、SSE 或网关检查失败时还原配置并恢复旧镜像。

最后校验签名、包名、版本及摘要，上传 APK，先核验服务器上的完整下载，再原子切换清单。旧 APK 和上一版清单保留。外部检查覆盖新旧版本判断、分段请求、完整下载大小与 SHA-256。客户端下次检查更新时获取新版本，安装由学生确认。

## 青途下载页

访问 [austai.top](https://austai.top/) 会保留路径并跳转到 [www.austai.top](https://www.austai.top/)，两个域名共用证书。首页提供页内播放、扫码和下载。页面从同域的 `/updates/beta/latest.json` 读取版本，下载按钮始终指向 [固定下载地址](https://www.austai.top/download)。生产 `beta-updates/latest.apk` 是同目录内已验签 APK 的相对符号链接。常规 OTA 在发布锁内依次切换清单和链接，并校验下载摘要。失败时恢复两者。手动回退时同时恢复旧清单和对应的相对链接，旧快照没有链接时根据清单版本码与 SHA-256 重建。

更新封面和视频时，在装有 FFmpeg 的 Windows 上运行 `deployment/beta/prepare-landing.ps1`。将生成的 `deployment/artifacts/landing/` 内容部署到生产 `beta-updates/site/`，保留上一版文件，先替换资源再切换首页。公网 Nginx 仅允许 [landing.conf](../deployment/beta/landing.conf) 指定的文件名。新增文件名需同步修改允许列表并通过 `nginx -t` 后平滑重载。

网关沿用现有只读挂载。共享页面路由安装在宿主机 `nginx/beta-ip/landing/routes.conf`。域名站点与原 IP 接口分开，80 端口保留 ACME 验证路径。宿主机 `beta/issue-www.sh` 使用 `beta/www.conf` 安装域名站点和证书，`qingtu-www.timer` 每天检查两次，证书剩余不足 20 天时申请续期。原 IP 证书继续使用独立的 `qingtu-acme.timer`。

## 断点与排障

| 已完成阶段 | 接下来执行 |
|---|---|
| 只想查看远程与本地版本 | ` .\Release-Beta.ps1 check ` |
| 已完成测试、构建和签名，尚未推送或 Agent 未切换 | ` .\Release-Beta.ps1 agent `，成功后执行 `ota` |
| Agent 已健康，清单仍是旧版本 | ` .\Release-Beta.ps1 ota ` |
| 清单已切换，外网下载中断 | ` .\Release-Beta.ps1 verify ` |

仅对同一份代码和已签名产物使用续跑命令。OTA 步骤会核对 GitHub、容器和本地提交。保留终端输出中的快照路径。若外网验证失败，先运行 `check` 和 `verify` 核对线上状态，不重复升版。必要时在发布锁内原子恢复上版清单，已安装新包的设备需使用更高版本修复。

- 长日志在 `android-app/artifacts/logs/`。脚本只打印阶段结果和失败日志路径，成功后只需记录提交号、版本、摘要和回滚位置。
- Java、数据库迁移、Agent 依赖、网关和生产配置变更需走[生产部署流程](DEPLOYMENT_RUNBOOK.md)。不要用 Agent 单服务更新代替这些操作。默认不触碰校园写入或设备安装。
- 依赖本机 Git、Node、Agent 测试环境、Android SDK 36、Java 17、已备案证书、已固定的 SSH 主机公钥及生产权限。切换环境时先核对 [Build-Beta.ps1](../android-app/Build-Beta.ps1) 和 [发布工具](../deployment/release_beta.py)。
