# 学院公告来源清单

交付日期：2026-11-26。区分工作库历史数据、官方网页样本和待发布迁移。V15/V17仅在隔离库验证，未修改原测试库。最近采集成功时间及错误按审计时的工作库：既有学院来源均为NULL，不能推断实时采集健康。

|学院|官网|公告入口|接入状态|工作库历史条数|本次列表样本条数|最近采集时间/错误|
|---|---|---|---|---:|---:|---|
|地球与环境学院|https://dhxy.aust.edu.cn/|https://dhxy.aust.edu.cn/index/tzgg.htm|已核验，迁移待发布|0|18|未知 / 未记录|
|安全科学与工程学院|https://aqkxygc.aust.edu.cn/|https://aqkxygc.aust.edu.cn/index/tzgg.htm|已核验，迁移待发布|0|20|未知 / 未记录|
|矿业工程学院|https://kygc.aust.edu.cn/|https://kygc.aust.edu.cn/index/tzgg.htm|已核验，迁移待发布|0|15|未知 / 未记录|
|土木建筑学院|https://tmxy.aust.edu.cn/|https://tmxy.aust.edu.cn/tzgg.htm|已核验，迁移待发布|0|18|未知 / 未记录|
|机电工程学院|https://jxx.aust.edu.cn/|https://jxx.aust.edu.cn/index/tzgg.htm|已核验，迁移待发布|0|22|未知 / 未记录|
|电气与信息工程学院|https://dq.aust.edu.cn/|https://dq.aust.edu.cn/index/tzgg.htm|既有配置保留|7|7|未知 / 未记录|
|材料科学与工程学院|https://clx.aust.edu.cn/|https://clx.aust.edu.cn/index/tzgg.htm|已核验，迁移待发布|0|18|未知 / 未记录|
|人工智能学院|https://ai.aust.edu.cn/|https://ai.aust.edu.cn/tzgg.htm|既有配置保留|23|未复测|未知 / 未记录|
|化工与爆破学院|https://scbe.aust.edu.cn/|https://scbe.aust.edu.cn/tzgg.htm|已核验，迁移待发布|0|17|未知 / 未记录|
|计算机科学与工程学院|https://jsj.aust.edu.cn/|https://jsj.aust.edu.cn/index/tzgg.htm|既有配置保留|30|未复测|未知 / 未记录|
|力学与光电物理学院|https://lxy.aust.edu.cn/|https://lxy.aust.edu.cn/section.jsp?urltype=tree.TreeTempUrl&wbtreeid=1058|已核验，迁移待发布|0|29|未知 / 未记录|
|数学与大数据学院|https://sxydsjxy.aust.edu.cn/|https://sxydsjxy.aust.edu.cn/index/tzgg.htm|已核验，迁移待发布|0|20|未知 / 未记录|
|外国语学院|https://sfl.aust.edu.cn/|https://sfl.aust.edu.cn/index/tzgg.htm|已核验，迁移待发布|0|11|未知 / 未记录|
|医学院|https://yxy.aust.edu.cn/|https://yxy.aust.edu.cn/tzgg.htm|已核验，迁移待发布|0|29|未知 / 未记录|
|经济与管理学院|https://jgxy.aust.edu.cn/|https://jgxy.aust.edu.cn/tzgg/tz.htm|已核验，迁移待发布|0|4|未知 / 未记录|
|空间信息与测绘工程学院|https://chxy.aust.edu.cn/|https://chxy.aust.edu.cn/list.jsp?urltype=tree.TreeTempUrl&wbtreeid=1012|已核验，迁移待发布|0|5|未知 / 未记录|
|人文社会科学学院|https://rwxy.aust.edu.cn/|https://rwxy.aust.edu.cn/index/tzgg.htm|已核验，迁移待发布|0|12|未知 / 未记录|
|马克思主义学院|https://szb.aust.edu.cn/|https://szb.aust.edu.cn/tzgg.htm|已核验，迁移待发布|0|28|未知 / 未记录|
|体育部|https://tyb.aust.edu.cn/|待确认|待处理：未确认独立列表入口|0|未复测|未知 / 未记录|
|公共安全与应急管理学院|https://ggaq.aust.edu.cn/|https://ggaq.aust.edu.cn/xywgg.htm|已核验，迁移待发布|0|2|未知 / 未记录|
|新能源与智能网联汽车学院|https://qichexy.aust.edu.cn|https://qichexy.aust.edu.cn/tzgg.htm|已核验，迁移待发布|0|12|未知 / 未记录|
|公共卫生学院|https://ggwsxy.aust.edu.cn|https://ggwsxy.aust.edu.cn/index/tzgg.htm|已核验，迁移待发布|0|16|未知 / 未记录|
|碳中和科学与工程学院|https://tzhxy.aust.edu.cn|https://tzhxy.aust.edu.cn/tzgg.htm|已核验，迁移待发布|0|10|未知 / 未记录|

另有创新创业来源 aust_cxcy（https://cxcy.aust.edu.cn/jstz.htm），保留既有133条记录；不属于现有23个学院/单位目录。

体育部首页有公告文章，但未确认稳定独立的通知列表入口，未猜测或新增来源。经济与管理学院采用官网实际链接的通知子栏目，覆盖范围不包含其他栏目。地球与环境学院部分详情页显示无权访问，该页保留失败证据，没有绕过限制；其他可公开访问的文章已验证。碳中和学院列表缺年份，使用详情页明确标注的发布时间，禁止推算年份。

每个新增来源的列表、详情、独立规则和网络状态保存在 crawler_evidence/agent-upgrade；19个新增来源加既有电气来源共20份详情样本在隔离Java数据库完成导入和重放去重验证。这不是全站历史采集完成声明。
