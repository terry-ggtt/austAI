import type { Activity, BrowseStatus, CampusCard, Chat } from './contracts';

export const emptyActivityFilters = { search: '', organization: '', start: '', end: '', categoryId: '', sortType: '' };

export function activityBrowseKey(revision: number, status: BrowseStatus, page: number, filters: typeof emptyActivityFilters) {
  return JSON.stringify([revision, status, page, filters.search, filters.organization,
    filters.start, filters.end, filters.categoryId, filters.sortType]);
}

export type ActivityCampus = '淮南校区' | '合肥校区' | '线上' | '淮南/合肥校区' | '校区未注明' | null;

const ONLINE_RE = /^(?:线上|网络|云端|线上活动|线上开展|无需到场)$|腾讯会议|钉钉会议|飞书会议|线上直播/;
const HEFEI_RE = /合肥|高研院|高等研究院|长丰|双凤|产教融合/;
const HUAINAN_RE = /淮南|山南|校本部|本部|明理|博学|厚德|秉心|宁远|润德|崇礼|求本|至诚|笃行|弘毅|慎思|明德|义苑|仁苑|礼苑|智苑|信苑|舜耕|信勇/;

/** Identify whether an activity takes place at Huainan campus, Hefei campus, online, or an unspecified venue. */
export function detectActivityCampus(source: Pick<Activity, 'name' | 'fields'> | CampusCard): ActivityCampus {
  if ('kind' in source) {
    const loc = (source.location ?? '').trim();
    const text = `${loc} ${source.title} ${source.summary ?? ''}`;
    if (loc.startsWith('线上') || ONLINE_RE.test(loc)) return '线上';
    if (loc.startsWith('淮南/合肥校区')) return '淮南/合肥校区';
    if (loc.startsWith('合肥校区')) return '合肥校区';
    if (loc.startsWith('淮南校区')) return '淮南校区';
    const hefei = HEFEI_RE.test(text);
    const huainan = HUAINAN_RE.test(`${loc} ${source.title}`);
    if (hefei && huainan) return '淮南/合肥校区';
    if (hefei) return '合肥校区';
    if (huainan) return '淮南校区';
    return loc ? '校区未注明' : null;
  }
  const fields = source.fields ?? {};
  const address = typeof fields.address === 'string' ? fields.address.trim() : '';
  const org = typeof fields.organizationName === 'string' ? fields.organizationName.trim() : '';
  const campusList = Array.isArray(fields.campusList)
    ? fields.campusList.map(item => (item && typeof item === 'object' && 'name' in item ? String((item as { name?: unknown }).name ?? '') : String(item ?? ''))).join(' ')
    : '';
  if (campusList.includes('合肥') && /淮南|山南|本部/.test(campusList)) return '淮南/合肥校区';
  if (address && ONLINE_RE.test(address)) return '线上';
  const hefei = HEFEI_RE.test(`${campusList} ${address} ${source.name} ${org}`);
  const huainan = HUAINAN_RE.test(`${campusList} ${address} ${source.name}`);
  if (hefei && huainan) return '淮南/合肥校区';
  if (hefei) return '合肥校区';
  if (huainan) return '淮南校区';
  return address ? '校区未注明' : null;
}

/** Combine raw venue text with the detected campus label without duplicating prefixes. */
export function formatCampusLocation(rawAddress: string | null | undefined, campus: ActivityCampus): string {
  const clean = (rawAddress ?? '').trim();
  if (!clean && !campus) return '';
  if (campus === '线上') return clean.includes('线上') ? clean : (clean ? `线上 · ${clean}` : '线上');
  if (campus === '淮南校区' || campus === '合肥校区' || campus === '淮南/合肥校区') {
    if (!clean) return campus;
    return clean.includes(campus) ? clean : `${campus} · ${clean}`;
  }
  if (campus === '校区未注明' && clean) {
    return clean.includes('校区未注明') ? clean : `${clean}（校区未注明）`;
  }
  return clean || (campus ?? '');
}

/** Show all earned-hour categories provided by the activity source, or the actual missing-data state. */
export function creditLabels(activity: Pick<Activity | CampusCard, 'credits' | 'creditStatus'>) {
  if (activity.creditStatus === 'AVAILABLE' && activity.credits?.length)
    return activity.credits.map(credit => `${credit.category} · ${credit.hours} 学时`);
  return [activity.creditStatus === 'NOT_PUBLISHED' ? '平台未公布可获学时' : '学时数据暂未获取'];
}

/** Enable an enrollment entry only for a consistent server-confirmed decision. */
export function canEnroll(card: CampusCard) {
  const decision = card.eligibility;
  return card.activityMode !== 'EXCLUDED' && card.activityMode !== 'ENROLLED'
    && decision?.canEnroll === true && decision.qualification === 'ELIGIBLE'
    && decision.enrollmentWindow === 'OPEN' && !decision.excluded && decision.reasons.length === 0;
}

/** Hide cards that do not belong to an authorized disclosure mode or default eligible list. */
export function visibleCampusCards(chat: Chat) {
  return chat.campus_cards.filter(card => {
    if (card.kind !== 'ACTIVITY') return true;
    if (card.activityMode === 'DETAIL' || card.activityMode === 'ENROLLED') return true;
    if (card.activityMode === 'ELIGIBLE') return canEnroll(card);
    if (card.activityMode === 'ALL' || card.activityMode === 'EXCLUDED')
      return chat.activity_queries.some(query => query.mode === card.activityMode && query.queryStatus !== 'FAILED');
    return false;
  });
}

/** Prefer actionable statuses and distinguish unverified conditions from a confirmed exclusion. */
export function activityStatus(card: CampusCard) {
  if (canEnroll(card)) return '可报名';
  if (card.activityMode === 'ENROLLED' || card.eligibility?.reasons.includes('ALREADY_ENROLLED')) return '已有参与记录';
  if (card.eligibility?.reasons.includes('FULL')) return '名额已满';
  if (card.eligibility?.enrollmentWindow === 'CLOSED') return '报名已截止';
  if (card.eligibility?.enrollmentWindow === 'NOT_STARTED') return '尚未开始报名';
  if (card.eligibility?.excluded) return '当前不可报名';
  return '资格或报名条件待核验';
}
