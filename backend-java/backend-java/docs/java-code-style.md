# Java 代码规范

## 格式化

所有 `src/main/java` 与 `src/test/java` 源码统一使用 UTF-8、4 空格缩进、8 空格续行。
使用固定版本 google-java-format 1.24.0 的 AOSP 风格（通常 100 列）；字符串、SQL 等存在合理例外。
不另加 Maven 格式化插件。`.editorconfig` 提供 IDE 基础约定，以下脚本是自动格式化的唯一基准：

```powershell
$env:JAVA_HOME = '你的 JDK 21 路径'
.\scripts\format-java.ps1
.\scripts\format-java.ps1 -Check
.\mvnw.cmd clean verify
```

首次执行从 Maven Central 下载格式化器到用户缓存，并验证固定 SHA-256。后续可离线复用。
IDEA 应启用 EditorConfig；IDE 自动重排若与脚本不同，以脚本检查结果为准。

- 独立语句独占一行；控制流必须使用大括号；多个变量分别声明。
- 长参数和调用链由格式化器换行，逻辑阶段之间保留空行。
- 使用显式 import；静态 import 在前，其余由格式化器排序；清除无用 import。
- 无冲突时使用 import，避免在表达式中重复书写全限定类名。
- 一个文件只放一个独立顶级类型；紧密关联的内部实现可保留嵌套类。
- 变量、方法名表达业务职责；循环下标允许 `i`，避免用 `c` 代表课程等业务对象。
- 注释解释约束、失败语义与设计理由，避免复述赋值；保持 JavaDoc 参数与签名一致。
- 方法拆分以独立职责为依据，不为缩短行数增加纯转发方法。

## 包与依赖

按业务模块组织，再在模块内按职责分层：controller → service → client/adapter/repository。
academic 的请求和响应对象位于 dto，凭证会话位于 model；Service 不依赖 Controller 类型。
schedule 保留现有 entity、model、repository、service、controller 边界。
common 仅包含跨模块异常处理和基础健康检查，不包含教务专用过滤器。

教务 adapter 只解析数据，不访问网络、凭证或数据库。
外部请求保持在数据库事务之外；事务继续由原有课表 Service 的 Spring 代理管理。
会话对象仅供服务器内部使用，禁止返回给客户端、记录 Token/Secret 或改为自动输出全部字段的 record。
历史会话键保留原字符串；类移动时不改变协议路径、JSON 字段、错误码和数据库结构。
