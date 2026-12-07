-- Links verified against the official Teaching Units directory on 2026-11-20 (Asia/Shanghai).
INSERT INTO college(code, name, official_url, source_url, source_verified_at)
SELECT code, name, url, 'https://www.aust.edu.cn/jgsz/jxdw.htm', TIMESTAMPTZ '2026-11-20 10:41:23+08'
FROM (VALUES
    ('dhxy', '地球与环境学院', 'https://dhxy.aust.edu.cn/'),
    ('aqkxygc', '安全科学与工程学院', 'https://aqkxygc.aust.edu.cn/'),
    ('kygc', '矿业工程学院', 'https://kygc.aust.edu.cn/'),
    ('tmxy', '土木建筑学院', 'https://tmxy.aust.edu.cn/'),
    ('jxx', '机电工程学院', 'https://jxx.aust.edu.cn/'),
    ('dq', '电气与信息工程学院', 'https://dq.aust.edu.cn/'),
    ('clx', '材料科学与工程学院', 'https://clx.aust.edu.cn/'),
    ('ai', '人工智能学院', 'https://ai.aust.edu.cn/'),
    ('scbe', '化工与爆破学院', 'https://scbe.aust.edu.cn/'),
    ('jsj', '计算机科学与工程学院', 'https://jsj.aust.edu.cn/'),
    ('lxy', '力学与光电物理学院', 'https://lxy.aust.edu.cn/'),
    ('sxydsjxy', '数学与大数据学院', 'https://sxydsjxy.aust.edu.cn/'),
    ('sfl', '外国语学院', 'https://sfl.aust.edu.cn/'),
    ('yxy', '医学院', 'https://yxy.aust.edu.cn/'),
    ('jgxy', '经济与管理学院', 'https://jgxy.aust.edu.cn/'),
    ('chxy', '空间信息与测绘工程学院', 'https://chxy.aust.edu.cn/'),
    ('rwxy', '人文社会科学学院', 'https://rwxy.aust.edu.cn/'),
    ('szb', '马克思主义学院', 'https://szb.aust.edu.cn/'),
    ('tyb', '体育部', 'https://tyb.aust.edu.cn/'),
    ('ggaq', '公共安全与应急管理学院', 'https://ggaq.aust.edu.cn/'),
    ('qichexy', '新能源与智能网联汽车学院', 'https://qichexy.aust.edu.cn'),
    ('ggwsxy', '公共卫生学院', 'https://ggwsxy.aust.edu.cn'),
    ('tzhxy', '碳中和科学与工程学院', 'https://tzhxy.aust.edu.cn')
) AS teaching_units(code, name, url)
ON CONFLICT DO NOTHING;
