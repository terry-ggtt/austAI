# 日常双击启动

在资源管理器打开 `D:\AustAI`：

- 双击 `Start-AustAI.cmd`：自动检查 Docker、启动 PostgreSQL、准备 Java 21、后台启动应用，健康检查成功后打开本地登录页面。
- 双击 `Stop-AustAI.cmd`：停止本启动器启动的 Java 应用。保留数据库容器和课程数据。

入口也在 Maven 项目根目录保存了一份，实际逻辑位于 scripts/local-app.ps1。启动器使用 Windows 自带 PowerShell 5.1，不要求用户手动配置终端。

## 从当前手动启动切换

当前 8080 服务是用户手动启动的。启动器发现它健康时直接复用并打开页面；停止按钮不会终止没有由本启动器创建的进程。
首次切换可在原终端按 Ctrl+C（若由 IDEA 启动，点 Stop），然后双击 Start-AustAI.cmd。之后日常只使用两个文件即可。

## 密码与配置

已有的本地数据库密码可从当前进程环境或名为 aust-ai-postgres 的本地容器配置读取，不会显示出来。启动器将密码用当前 Windows 用户的 DPAPI 加密保存到 `%LOCALAPPDATA%\AustAI\<项目标识>\database-password.dpapi`，该文件不在 Git 仓库内。

如果没有可用密码，首次启动才会要求输入 PostgreSQL 密码。它不会更改数据库角色密码，也不会清空数据库；已有卷必须使用原密码。容器环境记录的是初始化密码，若你之后执行过 ALTER ROLE，需用下面命令重新填写真实密码：

```powershell
Set-Location 'D:\AustAI\backend-java\backend-java'
# 先停止当前应用，再运行：
.\scripts\local-app.ps1 -ResetPassword
```

这里保存的是数据库密码。教务密码仍由用户在页面输入，不会被启动器保存。学校访问在常规启动时开启，只有用户点击登录/同步才触发学校请求；调试时可用 `-DisableLive` 关闭。

## 启动速度与日志

第一次会打包程序。之后检查源码与 pom.xml 内容指纹，代码没变就复用已有 jar；Maven 可重复构建的 jar 时间戳为固定值，不能只靠文件时间判断。日常打包使用 `-DskipTests package`，不是重复执行完整测试。代码验收仍使用 `.\mvnw.cmd clean verify`。

Java 以隐藏后台进程运行，启动窗口关闭后程序继续运行。程序日志、打包日志、内容指纹及受管理进程记录在项目 `.local-runtime`，已加入 Git 忽略规则。

停止前检查 PID 对应 Java 进程的随机启动标识，避免误杀其他程序或 PID 重用后的进程。同一项目同一端口的启动操作互斥。重复启动健康应用只打开页面。

其他可选命令：

```powershell
.\scripts\local-app.ps1 -NoBrowser
.\scripts\local-app.ps1 -Action Stop
# 停止应用后，下一次启动强制重新打包：
.\scripts\local-app.ps1 -Rebuild
```

## 本次验证（2026-11-16）

在 Windows PowerShell 5.1 下使用 18081 独立端口实际验证：后台启动、现有数据库连接、健康检查、重复启动复用、停止、新进程读取加密密码，以及源码未变时跳过打包。全部通过。

确认对原有手动启动的 8080 服务只复用/提示，不执行终止，原服务仍 UP。测试启动禁用了真实学校访问，没有提交学校账号或读取个人课表。测试进程已停止，数据库与原服务继续运行。

开发中修复了 Windows PowerShell 原生命令 stderr 行为、JSON 数组展开、加密文件尾部换行和 Maven 固定时间戳带来的兼容问题。Docker Desktop 从完全停止状态自动启动的分支未实际测试，以免中断用户其他容器。

本次没有修改 Java 业务代码，没有重新执行全部 55 项业务测试；执行了实际启动器生命周期验收、必要的 Maven 打包和 git diff --check。
