# Android 局部规则

遵循 [根AGENTS](../AGENTS.md)，按需读 [Android说明](../docs/modules/ANDROID.md)。

- 这是Expo/React Native工程；页面逻辑在src与App.tsx，原生android目录用于构建。不要从生成目录开始找业务实现。
- 接口请求集中在api.ts，Zod响应契约在contracts.ts；变更同时检查Java DTO/Python schemas和网关路由。
- App会话切换应清理私有视图；校园授权入口在AccountScreen。界面不得暴露凭据、错误堆栈或把UNKNOWN显示为成功。
- 报名需预检后明确确认，写请求不自动重试；记忆写/删也须用户明确操作。
- 常规验证为 `npm test` 与 `npm run typecheck`。构建/验签不等于UI或真机验收；设备安装与测试须符合当前任务授权。USB启动入口为根目录Start-Phone-Test.cmd，不能用production包代替本地测试包。

