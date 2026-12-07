# AUST AI Android

> Current project context: [local rules](AGENTS.md) | [module guide](../docs/modules/ANDROID.md) | [current state](../docs/CURRENT_STATE.md). Earlier sections below retain their original version scope.

V2.0 提供首页、课表、二课、AI 和我的。校园公告仍可从首页进入。接口、数据库迁移、授权步骤及本轮验收记录见 [V2 交付文档](../V2-DELIVERY.md)。使用 V2.0 本地包时把下文的安装路径替换为 `.\artifacts\AUST-AI-Android-V2.0-local.apk`，并启动 V2 Java 和 FastAPI。`tests/android/smoke.py` 参数加 `--v2` 验证新版导航，`tests/android/private_fixture.py` 验证明确标记的模拟私人数据流程。

## V1.3 基础说明

这是独立的 Expo SDK 57、React Native 和 TypeScript 应用。首页显示最新公告，AI 对话使用现有自然语言接口，公告列表查询 Java，详情通过数据库 ID 重新读取并在系统浏览器打开官网原文。正文以原生纯文本展示，附件交给系统能处理该链接的应用。

## 已核实的请求契约

| 页面 | 请求 | 处理 |
| --- | --- | --- |
| 首页、公告 | `GET /api/v1/notices?page=0&size=12&collegeId=...&keyword=...` | Java 的页码从 0 开始。学院和标题关键词可选。 |
| 选择学院 | `GET /api/v1/colleges` | 使用 Java ID 进行过滤。 |
| 公告覆盖 | `GET /api/v1/notices/coverage?collegeId=...` | 先查覆盖。返回 `NO_SOURCE` 时显示尚未接入，跳过公告列表请求。已接入且查不到时显示无匹配。 |
| 详情 | `GET /api/v1/notices/{id}` | 展示 `publishedAt`、`content`、`attachments` 和官方 `sourceUrl`。仅有附件的公告也可浏览。 |
| AI 对话 | `POST /api/v1/agent/chat` | 发送 `question` 和会话标识。校验 Agent 的蛇形字段及公告和引用的对应关系。对话历史保存在当前应用进程。 |

列表和详情处理加载、无匹配、超时、错误及重试。切换过滤条件会中断旧请求。AI 回答中的结构化公告可点击进入详情。没有数据来源、网络不可达和关键词查无结果分别呈现。

## 本地开发连接

保持 Java `127.0.0.1:8081` 和 Agent `127.0.0.1:8001` 在电脑本地运行。开发用应用有独立包名 `dev.austai.campus.local`。它仅允许模拟器转发地址或设备回环地址使用明文 HTTP。Java 的既有 HTTP 检查要求请求 Host 为回环地址，因此模拟器和 USB 真机都需要对 Java 执行 `adb reverse`。Android 生产配置默认禁用明文，API 地址必须是 HTTPS。环境变量会编译进应用，适合存放公开服务地址。网络策略由 Expo 原生预构建插件生成。

| 运行设备 | Java 与 Agent 地址 | 前提 |
| --- | --- | --- |
| Android Studio 模拟器 | Java `http://127.0.0.1:8081`，Agent `http://10.0.2.2:8001` | Java 使用 `adb reverse`，Agent 使用模拟器宿主机映射 |
| 真机 USB 调试 | `http://127.0.0.1:8081`、`http://127.0.0.1:8001` | 两个端口均通过 `adb reverse` 显式转到电脑 |

本轮交付的 `AUST-AI-Android-V2.0-current-local.apk` 构建时也将模拟器的 Agent 配置为 `http://127.0.0.1:8001`，便于切换真实服务和隔离模拟数据。使用该 APK 时，模拟器也同时转发 8081、8001。如需其它生产或本地服务地址，请重新构建对应配置。
| 生产安装 | 两个实际部署的 `https://` 地址 | 手机可访问，证书由 Android 信任 |

安装已构建的 V1.3 本地 APK 时，可直接把下面的安装路径替换为 `.\artifacts\AUST-AI-Android-V1.3-local.apk`。此包支持 ARM64 和 x86_64，连接同一台运行后端的电脑，首次安装后无需启动 Metro。

参考 [Android 模拟器地址](https://developer.android.com/studio/run/emulator-networking-address) 和 [Android 网络安全配置](https://developer.android.com/privacy-and-security/security-config)。

### PowerShell 构建和安装

需要 Node.js 22.13+ 或 24.3+ 的对应 LTS 版本、JDK 17、Android SDK 36、平台工具及 NDK 27.1.12297006。首次本地构建使用项目锁定的 npm 依赖。

```powershell
Set-Location D:\AustAI\android-app
$env:JAVA_HOME = "$env:USERPROFILE\.jdks\ms-17.0.19"
$env:ANDROID_HOME = 'D:\Android\Sdk'
Copy-Item .env.example .env.local
npm.cmd ci
npx.cmd expo prebuild --platform android --no-install
Push-Location android
try {
    .\gradlew.bat :app:assembleRelease '-PreactNativeArchitectures=arm64-v8a,x86_64'
} finally { Pop-Location }
```

本地构建会生成 `android/app/build/outputs/apk/release/app-release.apk`，APK 自带 JavaScript 包，运行无需 Metro。默认 Expo 本地签名只适用于开发验收。参考 [Expo APK 构建说明](https://docs.expo.dev/build-reference/apk/)。

```powershell
$adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
& $adb devices -l
# 示例模拟器。以 devices -l 输出为准。
& $adb -s emulator-5562 reverse tcp:8081 tcp:8081
& $adb -s emulator-5562 install -r .\android\app\build\outputs\apk\release\app-release.apk

# USB 连接并在手机上批准电脑调试后，替换下面的序列号。
$phone = '<手机序列号>'
& $adb -s $phone reverse tcp:8081 tcp:8081
& $adb -s $phone reverse tcp:8001 tcp:8001
& $adb -s $phone reverse --list
& $adb -s $phone install -r .\android\app\build\outputs\apk\release\app-release.apk
```

安装后打开 AUST AI。进入「AI 对话」，选择或输入「计算机学院最近有什么通知？」，点一条公告，再点「打开官网原文」。日常开发可运行 `npm.cmd run android`，Metro 使用 8082，和 Java 的 8081 分开。如果用真机连接开发服务器，额外执行 `adb reverse tcp:8082 tcp:8082`。

设备重连或 ADB 重启后，用所选设备的 `adb reverse --list` 检查映射。若映射存在但应用持续超时，先在对应设备执行 `adb reverse --remove tcp:8081`，再重新建立该端口映射。USB 真机的 Agent 端口也可按同样方式重建。

生产原生构建前设置 `AUST_ANDROID_PROFILE=production`，将 `EXPO_PUBLIC_JAVA_URL` 和 `EXPO_PUBLIC_AGENT_URL` 设为同一试用 HTTPS 网关。用该配置重新生成 Android 原生工程和 JavaScript 包，并使用正式签名。在源自开发构建的工作区切换时，确认生成目录为本项目的 `android`，再通过 Expo 的 `prebuild --clean --platform android` 重建，以应用新的包名和网络策略。启动生产 APK 后输入管理员发放的试用账号。账号在当前进程中使用，模型密钥仅保存在服务器。生产环境的访问和部署说明见 [`deployment/README.md`](../deployment/README.md)。

对话查询支持手动取消。切到后台时会取消在途请求，回来后可以对同一问题点重试，已完成的消息会保留到进程结束。Android 使用键盘弹出时调整窗口高度的配置。请求超时、登录失败、访问拒绝和限流分别提示。

USB 真机连上后，先在「AI 对话」查询计算机学院通知，再进入「公告」用学院和 `2026` 筛选、翻页。核对真实正文、附件和系统浏览器打开的官网地址。弹出输入法并输入长问题，确认输入框和发送按钮可见。发送后立即切后台或点取消，再回到应用重试。分别检查后台恢复与完全关闭后的冷启动。最后用生产签名包在断开 USB 的情况下登录试用 HTTPS 网关，并重复上述主流程。

## 测试命令

```powershell
Set-Location D:\AustAI\android-app
npm.cmd run typecheck
npm.cmd test
$env:AUST_ANDROID_LIVE = '1'
npm.cmd test
py -3.13 tests/android/smoke.py --adb "$env:ANDROID_HOME\platform-tools\adb.exe" --serial emulator-5562
py -3.13 tests/android/lifecycle.py --adb "$env:ANDROID_HOME\platform-tools\adb.exe" --serial emulator-5562
```

TypeScript 测试覆盖连接配置、HTTP 契约、安全链接、超时和取消、覆盖语义及分页。启用 `AUST_ANDROID_LIVE` 时会使用正在运行的 Java 和 Agent。ADB 脚本从真实 Android UI 点击并保留截图与结果记录，使用 `--expo-go` 可改为验证开发容器，需要先安装对应的 Expo Go，再用 `npx expo start --android --localhost --port 8082` 打开应用。

已通过 TypeScript 类型检查及 11 项测试（含真实 Java 和 Agent 契约），Java 原有 229 项、FastAPI 45 项和采集器 60 项回归测试。FastAPI 回归包含 5 项真实 Java 集成，本次使用现有 Agent 的模板模式。独立 APK 已通过 Android 构建和签名验证，生产部署需要实际 HTTPS 地址和发布签名。

Android 15 模拟器使用独立 APK、真实 Java 和真实 Agent 完成了 [端到端验证](artifacts/android-e2e/result.json)。对话返回计算机学院 4 条公告，第 183 条详情显示发布日期及 PDF 附件，Android 把学校原文交给了 Chrome。模拟器的 Chrome 处于首次使用引导，验收记录确认浏览器收到链接，官网正文另行访问核实。第 176 条的原生正文与 Java 内容一致。材料学院在公告列表和对话均显示来源尚未接入。选计算机学院并搜索 `2026` 得到 14 条，第 2 页成功追加第 155 条。截图和 Android 浏览器交接记录位于 `artifacts/android-e2e/`。尚无 USB 实体手机参与验收。

V1.3 APK 已通过签名校验和服务端密钥扫描。12 项 Android 接口与网络测试通过，其中真实接口用例可用 `AUST_ANDROID_AGENT_URL=http://127.0.0.1:8013` 指向并行启动的 V1.3 FastAPI 进程。[V1.3 功能记录](artifacts/android-v13-e2e/result.json)验证了问答、筛选分页、正文、附件和官网跳转。[V1.3 生命周期记录](artifacts/android-v13-lifecycle/result.json)验证了 720×1280 小屏、220 字符输入、键盘避让、手动与后台取消、超时后的重试恢复和冷启动。弱网测试通过仅模拟器可访问的本机临时代理延迟问答，恢复时转发到真实 V1.3。生产原生预构建验证了明文配置禁用。实体手机、生产域名和正式签名包的联合验收仍需相应设备和环境。

## 文件分布

| 文件 | 职责 |
| --- | --- |
| `App.tsx`、`index.ts` | Expo 原生入口、底部导航及详情返回 |
| `src/HomeScreen.tsx`、`ChatScreen.tsx`、`NoticesScreen.tsx`、`DetailScreen.tsx` | 四个原生页面 |
| `src/api.ts`、`contracts.ts`、`network.ts`、`useRemote.ts` | 两个服务的接口、协议校验、错误及取消处理 |
| `src/ui.tsx`、`assets/` | 原生共享组件、应用图标和示意校园插图 |
| `app.config.ts`、`plugins/withAustNetwork.cjs`、`.env.example` | 连接配置和 Android 原生网络策略 |
| `package.json`、`package-lock.json`、`tsconfig.json` | 依赖版本、脚本及编译配置 |
| `tests/mobile.test.ts`、`tests/android/smoke.py` | 移动端协议和 Android UI 测试 |
| `src/GatewaySignIn.tsx`、`tests/android/lifecycle.py` | 生产试用账号和小屏、键盘、生命周期及弱网测试 |

## 2026-11-26 校园 Agent 升级

活动详情新增报名预检与明确确认，“我的”新增记忆查看、修改、删除和清空。测试包为 `artifacts/AUST-AI-Agent-Upgrade-test.apk`，采用开发签名及仅HTTPS的production网络配置。已通过22项自动化测试（另1项可选在线测试跳过）、类型检查、构建和签名校验；按用户要求未进行真机安装或测试。接口需配套本轮Java/Agent及迁移，详见[交付文档](../AGENT-UPGRADE-DELIVERY.md)。

### 同热点安装包（2026-11-30）

`artifacts/AUST-AI-Schedule-Popup-Hotspot.apk` 包含仿图结构化手动加课（节次快捷下拉菜单）、跨节次课表完整覆盖、AI 聊天自动弹出式选项面板及同会话草稿恢复，连接电脑 `192.168.43.130:8787`，无需 USB、ADB 或 Metro。下载别名 `artifacts/AUST-AI-UI-Motion-Hotspot.apk` 指向同一新版。电脑与手机保持在同一热点网络。电脑端首次需要放行时，右键以管理员身份运行根目录 `Enable-Hotspot-Access.cmd`，仅允许 LocalSubnet 访问此地址的 TCP 8787。网关未运行时执行 `Start-Hotspot-Test.cmd` 并保持电脑运行。手机浏览器打开 `http://192.168.43.130:8787/download.apk` 下载，也可直接传输上述 APK 安装。

热点启动器复用原独立联调数据库、DPAPI 配置与双后端，网关仅绑定上述地址，按现有 Nginx 的路径/方法允许列表转发，不开放内部导入或管理接口。首次在应用内登录并分别连接教务与二课。当前公告初始化为 20 条公开样本，不代表最新全量公告。`Stop-Phone-Test.cmd` 可停止共享联调后端，数据保留；窗口方式启动热点网关时按 Ctrl+C 退出。

此包绑定当前电脑热点 IP。更换热点或 IP 后需用新地址重新构建；其他电脑不能直接作为此包的后端。构建使用 `AUST_ANDROID_PROFILE=local`、`AUST_LAN_HOST=<电脑私网IPv4>`，USB 与模拟器两组 EXPO_PUBLIC 地址均指向同一热点网关。JS 和原生网络策略仅增加这一明确的 RFC1918 地址，生产仍要求 HTTPS。
