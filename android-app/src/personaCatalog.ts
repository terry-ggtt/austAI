export type PersonaId = 'moe' | 'cartoon' | 'luxury' | 'senior_boy' | 'senior_girl' | 'robot';

export type PersonaMeta = {
  id: PersonaId;
  name: string;
  headerTitle: string;
  homeCallout: string;
  badge: string;
  subtitle: string;
  accent: string;
  wash: string;
  tips: readonly [string, string, string];
};

export const PERSONA_CATALOG: readonly PersonaMeta[] = [
  {
    id: 'moe',
    name: '星奈',
    headerTitle: '星奈 · AI 校园学伴',
    homeCallout: '问星奈',
    badge: '萌萌的',
    subtitle: '治愈星光软萌学妹',
    accent: '#2B5CE6',
    wash: '#EEF3FF',
    tips: [
      '嗨嗨～我是星奈！今天想查课表、找二课活动还是看校园通知呀？',
      '发课表截图给我也可以哦，星奈会帮你识别并生成加课草稿～',
      '想攒二课学时的话，直接问我「这周有哪些可报名的二课活动」吧！',
    ],
  },
  {
    id: 'cartoon',
    name: '芝士柴',
    headerTitle: '芝士柴 · 校园萌宠助手',
    homeCallout: '问芝士柴',
    badge: '卡通的',
    subtitle: '元气圆镜柴犬学伴',
    accent: '#C4761B',
    wash: '#FEF5E6',
    tips: [
      '汪！芝士柴随时待命～课表、空教室和学时活动包在我身上！',
      '拍张课程表照片发过来，本柴立刻帮你嗅出上课时间和教室！',
      '明天淮南校区要不要带伞？问我一句马上帮你查天气！',
    ],
  },
  {
    id: 'luxury',
    name: 'AURA',
    headerTitle: 'AURA · 极光智能中枢',
    homeCallout: '唤起 AURA',
    badge: '高级感',
    subtitle: '极光琉璃极简智核',
    accent: '#3E5278',
    wash: '#EFF3F9',
    tips: [
      'AURA 智能中枢已就绪。支持课表核验、二课检索、公告溯源与图像解析。',
      '上传课表或通知图片，系统将自动提取结构化字段并校验时间冲突。',
      '可直接输入自然语言组合查询校区天气、图书馆开放时间与部门通知。',
    ],
  },
  {
    id: 'senior_boy',
    name: '陆星河',
    headerTitle: '陆星河 · AI 校园学长',
    homeCallout: '问星河学长',
    badge: '女性向 · 清朗学长',
    subtitle: '银框眼镜沉稳学长',
    accent: '#2E4FA8',
    wash: '#EDF2FC',
    tips: [
      '今天辛苦了。需要查课表、核对二课学时，或者找间安静的空教室自习吗？',
      '如果手动排课觉得繁琐，把课表图片发给我，我帮你整理并检查冲突。',
      '各学院和研究生院的新通知我都整理好了，想看哪个部门直接告诉我。',
    ],
  },
  {
    id: 'senior_girl',
    name: '林知夏',
    headerTitle: '林知夏 · AI 校园学姐',
    homeCallout: '问知夏学姐',
    badge: '男性向 · 温柔学姐',
    subtitle: '知性治愈系温柔学姐',
    accent: '#9A5B3E',
    wash: '#FAF1EB',
    tips: [
      '你好呀，我是知夏。课表安排、二课报名或学院最新通知，随时问我就好。',
      '有需要添加的选修或实验课？把截图发给我，我来帮你核对周次和节次。',
      '想找符合报名条件的二课活动，直接问我就能看到核验后的学时信息。',
    ],
  },
  {
    id: 'robot',
    name: 'NOVA',
    headerTitle: 'NOVA · 灵动桌面机甲',
    homeCallout: '呼叫 NOVA',
    badge: '科技潮玩',
    subtitle: '灵动潮玩机甲伙伴',
    accent: '#0E7C96',
    wash: '#E7F6FA',
    tips: [
      '滴滴！NOVA 能量满格，随时为你扫描课表、二课活动与校园动态！',
      '启动视觉识别引擎：发送图片即可解析课程信息或提取关键内容。',
      '输入任意校园问题，NOVA 将同步检索官方公告库与实时服务数据。',
    ],
  },
];

export function resolvePersonaMeta(id?: string | null): PersonaMeta {
  return PERSONA_CATALOG.find(item => item.id === id) ?? PERSONA_CATALOG[0];
}
