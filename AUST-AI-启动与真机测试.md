# AUST AI 一键真机联调

## 日常使用

1. 用数据线连接 Android 手机，开启开发者选项和 USB 调试，解锁后允许电脑调试。
2. 双击项目根目录 **Start-Phone-Test.cmd**。首次构建较慢；看到手机安装提示时允许安装。
3. 脚本自动准备匹配当前源码的 Java 与 USB 本地 APK、启动独立数据库/Redis/Java/Agent、检查健康、映射端口并打开 App。
4. 在 App「我的」登录，并分别授权教务、二课。该环境使用独立新数据库，旧测试库保持原样；已有账号需要在新环境首次登录。
5. 结束时双击 **Stop-Phone-Test.cmd**。它只停止此启动器拥有的服务，保留测试数据、手机应用和密钥，不关闭 Docker Desktop 或其他项目服务。

启动时及安装前会等待手机连接与授权，默认各等 25 秒。USB 断线时可在窗口内重新插线、解锁并确认调试。多台连接时通过 --serial 明确指定目标。启动窗口可关闭，后台服务继续运行；必须用停止入口结束服务。

## USB 一直识别不到时

在项目根目录运行 `.\Start-Phone-Test.cmd --check-device --wait-seconds 0` 可快速检查手机调试连接，无需构建。Windows 能传输手机文件时，USB 调试仍可能无法建立。若重插并确认调试后依然无法连接，可按 [荣耀官方步骤](https://www.honor.com/cn/support/content/zh-cn15808494/) 检查厂商 USB 驱动。

使用荣耀手机助理安装驱动后，启动真机测试前请从 Windows 任务栏托盘退出手机助理。实测其连接进程会占用 Android 调试端口，表现为 ADB 版本不匹配或手机离线。若 Windows 报「设备描述符请求失败」，请先直连电脑并用已确认可以传输文件的数据线重新连接。

手机支持无线调试时，可让手机和电脑连接同一个 Wi-Fi，并在开发者选项中开启无线调试。先用 Android Studio 的「Pair Devices Using Wi-Fi」或 SDK 的 `adb pair` 完成配对。如果设备未自动出现在 `adb devices -l` 中，用 `adb connect` 连接无线调试主页显示的 IP 和调试端口。配对弹窗的端口只用于配对。连通后可运行 `.\Start-Phone-Test.cmd --serial 手机IP:调试端口`；脚本仍使用开发签名本地包和回环端口映射。[Android 官方无线调试说明](https://developer.android.com/studio/run/device#wireless)

## 首次环境与数据

需要已有 Java 21、Android构建用JDK17、Node.js及项目node_modules、Android SDK、Docker Desktop，以及ai-service的Python环境。脚本使用已有的Agent配置读取DeepSeek Key，不显示或写入密钥到命令行；缺失/无效配置会失败，不冒充模型已接通。

容器按项目路径与Windows用户隔离命名，数据库/Redis端口仅绑定127.0.0.1。数据库密码与二课加密密钥用Windows DPAPI保存到当前用户LOCALAPPDATA/AustAI/phone-launcher目录，不覆盖原工作库或旧测试库。不要删除该目录或数据库卷，否则可能失去本地授权数据。

新数据库启动时应用现有Flyway迁移。公开公告来自已捕获的20份官方样本，重复启动按原导入逻辑去重；样本不是最新完整公告库。不会复制旧库的学生记录，不自动登录学校或报名。

USB包为android-app/artifacts/AUST-AI-Phone-Test-local.apk，包名dev.austai.campus.local，开发签名，可与正式包并存。若手机已有同包名本地测试版，install -r原位更新且不清除其数据；签名不匹配时停止，不自动卸载。仅本地回环地址允许HTTP，不需要Metro常驻。

源码变化时重新构建，否则按源文件和产物哈希复用。Java 在启动器的临时目录打包，即使原工程的 JAR 正被另一套本地服务使用，仍可并行构建。Android 构建使用本机依赖缓存，在 android-app/.phone-build 下生成独立的本地原生工程。缺少 Gradle 依赖时请查看构建日志。

## 排错与可选命令

日志路径由启动窗口显示，位于当前用户LOCALAPPDATA/AustAI/phone-launcher下：build-java.log、build-prebuild.log、build-android.log、java.log、agent.log。不要直接公开完整日志或DPAPI文件。

在D:/AustAI的PowerShell执行：

```powershell
# 只构建，不接触设备、不启动服务
.\ai-service\.venv\Scripts\python.exe -X utf8 deployment\phone_test.py prepare
# 多台设备时明确选择（替换占位值）
.\ai-service\.venv\Scripts\python.exe -X utf8 deployment\phone_test.py start --serial YOUR_DEVICE_SERIAL
# 仅做本机服务烟测，关闭学校与模型访问，不安装手机
.\ai-service\.venv\Scripts\python.exe -X utf8 deployment\phone_test.py start --services-only --offline
# 停止本启动器服务，保留数据库
.\ai-service\.venv\Scripts\python.exe -X utf8 deployment\phone_test.py stop
```

手机授权失败：解锁手机、允许USB调试、确认数据线支持数据传输后重试。安装失败：检查手机安装确认或签名冲突，脚本不会替你卸载。模型配置检查通过只说明配置可读取，健康检查通过也不证明学校或模型上游可用，需在App内实际查询验证。

这是启动联调工具，不自动执行个人业务验收。报名、加课确认和记忆修改仍由用户在App中明确操作。
