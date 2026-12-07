# 配置、验证与知识维护

按需入口：[索引](../PROJECT_MAP.md) / [部署规则](../../deployment/AGENTS.md)。运行手册继续使用 [deployment/README](../../deployment/README.md)，这里只标明边界。

## 配置归属

|层|定义文件|需要核对的事项|
|---|---|---|
|Java|[application.properties](../../backend-java/backend-java/src/main/resources/application.properties)、[pom](../../backend-java/backend-java/pom.xml)|数据库、学校enable开关、学期和节次、认证参数；不读实际秘密|
|Agent|[config.py](../../ai-service/app/config.py)、[pyproject](../../ai-service/pyproject.toml)|模型provider/调用预算、Java URL、Redis/TTL；配置支持不代表已启用|
|Android|[app.config](../../android-app/app.config.ts)、[network](../../android-app/src/network.ts)|本地/production连接、HTTPS、网关会话头、签名来源|
|部署|[Compose](../../deployment/compose.yaml)、[校园覆盖配置](../../deployment/campus-integrations.yaml)、[Nginx](../../deployment/nginx.conf)|内部数据网络、共享网络命名空间、路由/方法、秘密挂载、学校集成默认开关|

Compose定义postgres/redis/java/agent/gateway；Agent和gateway共享Java网络命名空间。Redis无对外端口且无磁盘保存，当前定义128MB上限。具体是否启动、运行了哪个版本，必须另查运行环境，不能由配置推断。

## 验证选择

文档修改只需路径/符号/契约依据/敏感信息/大小检查，不自动跑业务集成或调用学校。业务变化按PROJECT_MAP选择对应测试；测试结果记录时间、命令/范围、证据及跳过条件。

[verify_agent_upgrade.py](../../deployment/verify_agent_upgrade.py)启动隔离Java/PostgreSQL/Agent，验证记忆和公告样本，模型Mock；不是生产监控工具，也不代替真实报名验收。按需使用，不能自动操作用户既有数据库。业务测试状态集中在 [CURRENT_STATE](../CURRENT_STATE.md)。

## 增量维护协议

|事实变化|只更新这些位置|
|---|---|
|新增/改名/删除入口、调用者或测试|PROJECT_MAP对应行及该模块说明中的受影响链路|
|开发/测试/验收状态变化|CURRENT_STATE对应行；标明未验证、跳过和证据日期|
|跨端路由/字段/错误/身份边界变化|API_CONTRACTS对应段，并核对源码/消费者/网关|
|重要设计取舍或替代方案落地|DECISIONS追加条目或标记旧条目被替代|
|模块特有规则变化|该模块AGENTS；全局规则才更新根AGENTS|
|任务中断或结束|CURRENT_STATE恢复区只保留下一步需要的信息；AI_CHANGELOG追加必要历史|

不重新生成全部文档。旧报告保留日期，不把大日志复制进知识页。新知识优先并入已有模块，避免“一次任务一套索引”。根AGENTS目标不超过2000 Token；模块AGENTS保持短小。PROJECT_MAP可按关键词检索行，若增长到难以检索再按领域拆索引，不预先铺设无内容层级。

## 一致性检查方法

1. 对本次修改文档的Markdown本地链接解析相对路径，检查存在性；指向日志的链接是证据导航，不代表永远保留。
2. 对PROJECT_MAP中每个符号，在指定文件用 `rg -n -F '符号' 文件`核验；改名后更新调用者和测试映射。
3. 对接口逐段对照Controller/schema/网关方法；不能只检查字符串存在。
4. 对状态读取指定报告汇总；证据删除或变旧则标为“历史记录/未复核”，不能续写“已通过”。
5. 仅检查本次文档是否含敏感值，不为检查而读取.env或秘密目录。
6. 抽一个功能沿根规则→索引→模块→目标源码→测试定位，记录读取范围和缺口。最新例子见 [CONTEXT_VALIDATION](../CONTEXT_VALIDATION.md)。


## 一键真机联调入口

[Start-Phone-Test.cmd](../../Start-Phone-Test.cmd)调用[phone_test.py](../../deployment/phone_test.py)，准备USB专用包、独立持久测试库/Redis、Java/Agent及手机端口映射；[Stop-Phone-Test.cmd](../../Stop-Phone-Test.cmd)仅停止归属核验通过的资源，数据保留。使用与排错见[真机启动说明](../../AUST-AI-启动与真机测试.md)。prepare只构建；start --services-only --offline用于关闭学校和模型的本机烟测。现有数据库不升级、不覆盖；首次在App重新登录。

## 同热点联调

根目录 `Start-Hotspot-Test.cmd` → `deployment/hotspot_test.py` → 现有 phone_test 独立后端/数据 → 绑定电脑热点 IP 的 8787 网关。路径和方法沿用 `deployment/nginx.conf` 允许列表；转发保持原认证，只将上游 Host 设为真实回环地址，不相信客户端转发头。网关提供固定 APK 下载与健康检查，不支持任意文件或上游地址。

`Enable-Hotspot-Access.cmd` 需用户以管理员身份运行，仅开放此热点地址的 TCP 8787 给 LocalSubnet；非管理员代理无法代为修改 Windows 防火墙。手机安装与访问步骤见 Android README 同热点段。双击启动器在现有健康网关已运行时直接报告可用，不重复启动后端。
