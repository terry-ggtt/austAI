# 公告采集局部规则

遵循 [根AGENTS](../AGENTS.md)，按需读 [公告说明](../docs/modules/NOTICES.md)。

- 采集器独立于Agent，CLI从项目根按 `python -m notice_crawler.<模块>` 调用；不能用模型生成公告内容。
- 遵守robots、同源/官方链接和现有重试上限；拒绝访问记为失败，不绕过。列表入口需实际验证详情样本。
- 日期必须来自可验证字段；详情补日期不可猜年份。增量、去重、失败恢复与source锁要保留。
- 通过Java内部导入接口写库；服务导入凭据不等于用户会话。测试只能用合成数据或公开样本和隔离库。
- 从项目根用 `.venv/Scripts/python.exe -m pytest notice_crawler/tests`。大规模HTML/JSON证据只按失败样本读取，禁止默认加载全部。

