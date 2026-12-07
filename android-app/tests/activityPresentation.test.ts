import assert from 'node:assert/strict';
import test from 'node:test';
import { canEnroll, creditLabels, detectActivityCampus, formatCampusLocation, visibleCampusCards } from '../src/activityPresentation';
import { activity, campusCard, chat } from '../src/contracts';

const eligible = { qualification: 'ELIGIBLE', enrollmentWindow: 'OPEN', canEnroll: true, excluded: false, reasons: [] };
const unavailable = { qualification: 'UNKNOWN', enrollmentWindow: 'OPEN', canEnroll: false,
  excluded: false, reasons: ['DETAIL_UNVERIFIED'] };
const base = { answer: '已核验', request_id: 'synthetic', coverage: { status: 'NOT_CHECKED' },
  outcome: 'MATCHES', warnings: [], error_code: null, citations: [], notices: [] };

test('preserves every credit category and fractional hours across Java and Agent contracts', () => {
  const credits = [{ categoryId: 'practice', category: '创新实践', hours: 2.5 },
    { categoryId: null, category: '志愿服务', hours: 1 }];
  const detail = activity.parse({ id: '1', name: '活动', fields: {}, credits, creditStatus: 'AVAILABLE' });
  const card = campusCard.parse({ id: '1', kind: 'ACTIVITY', title: '活动',
    credits: detail.credits, creditStatus: detail.creditStatus, eligibility: eligible, activityMode: 'ELIGIBLE',
    enrollmentDeadline: '2026-11-27T18:00:00+08:00' });
  assert.deepEqual(creditLabels(card), ['创新实践 · 2.5 学时', '志愿服务 · 1 学时']);
  assert.equal(card.credits?.[0].categoryId, 'practice');
  assert.equal(card.enrollmentDeadline, '2026-11-27T18:00:00+08:00');
});

test('missing credit information never appears as zero hours', () => {
  assert.deepEqual(creditLabels({ creditStatus: 'NOT_PUBLISHED', credits: [] }), ['平台未公布可获学时']);
  assert.deepEqual(creditLabels({ creditStatus: 'UNAVAILABLE', credits: [] }), ['学时数据暂未获取']);
  assert.deepEqual(creditLabels({}), ['学时数据暂未获取']);
});

test('a default activity card must have consistent eligibility while explicit views disable signup', () => {
  const result = chat.parse({ ...base,
    activity_queries: [{ sourceTotal: 2, totalCount: 2, eligibleCount: 1, excludedCount: 0, unknownCount: 1,
      exclusionSummary: { DETAIL_UNVERIFIED: 1 }, queryStatus: 'PARTIAL',
      evaluatedAt: '2026-11-26T18:00:00+08:00', mode: 'ALL', issues: ['DETAIL_UNAVAILABLE'] }],
    campus_cards: [
      { id: '1', kind: 'ACTIVITY', title: '确认可报名', activityMode: 'ELIGIBLE', eligibility: eligible },
      { id: '2', kind: 'ACTIVITY', title: '核验失败', activityMode: 'ELIGIBLE', eligibility: unavailable },
      { id: '3', kind: 'ACTIVITY', title: '明确查看', activityMode: 'ALL', eligibility: unavailable },
      { id: '4', kind: 'ACTIVITY', title: '缺少判定', activityMode: 'ELIGIBLE' },
      { id: '5', kind: 'ACTIVITY', title: '本人参与记录', activityMode: 'ENROLLED' },
    ],
  });
  assert.deepEqual(visibleCampusCards(result).map(card => [card.id, canEnroll(card)]),
    [['1', true], ['3', false], ['5', false]]);
});

test('distinguishes Huainan campus, Hefei campus, online, and unspecified second-classroom venues', () => {
  const huainan = { name: '光影润心', fields: { address: '明理南202' } };
  const hefei = { name: '产教融合沙龙', fields: { address: '101报告厅', campusList: [{ name: '合肥校区' }] } };
  const online = { name: '兴趣赛', fields: { address: '线上' } };
  const unknown = { name: '座谈会', fields: { address: '学院会议室' } };
  assert.equal(detectActivityCampus(huainan), '淮南校区');
  assert.equal(formatCampusLocation('明理南202', detectActivityCampus(huainan)), '淮南校区 · 明理南202');
  assert.equal(detectActivityCampus(hefei), '合肥校区');
  assert.equal(formatCampusLocation('101报告厅', detectActivityCampus(hefei)), '合肥校区 · 101报告厅');
  assert.equal(detectActivityCampus(online), '线上');
  assert.equal(formatCampusLocation('线上', detectActivityCampus(online)), '线上');
  assert.equal(detectActivityCampus(unknown), '校区未注明');
  assert.equal(formatCampusLocation('学院会议室', detectActivityCampus(unknown)), '学院会议室（校区未注明）');
});
