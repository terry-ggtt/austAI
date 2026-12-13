import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerNarrative, createApi, initialNotices, mergeNotices } from '../src/api';
import { AppError, connectionUrls, externalUrl, gatewayAuthorization } from '../src/network';
import { courseAccent, swipeWeek, timetableLayout, timetableRows } from '../src/timetableGrid';
import { COURSE_TIME_PRESETS, matchTimePreset, termMaxWeeks } from '../src/coursePresets';
import type { BatchDraft, CourseOccurrence } from '../src/contracts';

const testAddresses = { java: 'http://localhost:8081', agent: 'http://localhost:8001' };
const jsj = { id: 10, name: '计算机科学与工程学院', shortName: null };
const first = {
  id: 183, title: '示例公告', publishedAt: '2026-11-06', sourceName: jsj.name,
  collegeId: jsj.id, sourceUrl: 'https://jsj.aust.edu.cn/info/1130/9372.htm',
};
const javaConfigured = {
  college: jsj, configurationStatus: 'CONFIGURED',
  sources: [{ recentScan: 'FRESH', fullScan: 'FRESH', source: {
    code: 'aust_jsj', name: jsj.name, lastSuccessAt: null, lastRunStatus: 'SUCCESS',
  } }],
};

test('weekly grid has seven fixed day columns, stable empty sections and custom times', () => {
  const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'];
  const course = { semesterId: 'current', courseName: '示例课程', date: days[0], startTime: '10:00:00',
    endTime: '11:40:00', startUnit: 3, endUnit: 4, courseCode: 'A-001' };
  const items: CourseOccurrence[] = [
    { id: 11, course, source: 'ACADEMIC', conflict: true },
    { id: 12, course: { ...course, date: days[6] }, source: 'ACADEMIC', conflict: false },
    { id: 13, course: { ...course, startTime: '12:00', endTime: '13:00', startUnit: null, endUnit: null }, source: 'MANUAL', conflict: false },
    { id: 14, course: { ...course, date: '2026-11-23' }, source: 'ACADEMIC', conflict: false },
  ];
  const rows = timetableRows(days, items);
  assert.deepEqual(rows.map(row => row.label), ['1–2', '3–4', '自定', '5–6', '7–8', '9', '10–11', '12']);
  assert.ok(rows.every(row => row.cells.length === 7));
  assert.deepEqual(rows[0].cells.flat(), []);
  assert.deepEqual(rows[1].cells.map(cell => cell.map(item => item.id)), [[11], [], [], [], [], [], [12]]);
  assert.equal(rows[2].cells[0][0].id, 13);
  for (const available of [350, 510, 740]) {
    const layout = timetableLayout(rows, available);
    assert.equal(Math.round(layout.reduce((sum, row) => sum + row.height, 0)), available);
    assert.ok(layout[1].height > layout[0].height && layout[2].height > layout.at(-1)!.height);
  }
  assert.equal(courseAccent(items[0].course), courseAccent(items[1].course));
});

test('multi-period clock and section courses populate every overlapping timetable band', () => {
  const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'];
  const items: CourseOccurrence[] = [
    {
      id: 201,
      source: 'AI_TEXT',
      conflict: false,
      course: { semesterId: 'current', courseName: '操作系统', date: days[1], startTime: '18:00:00', endTime: '21:00:00', startUnit: null, endUnit: null },
    },
    {
      id: 202,
      source: 'MANUAL',
      conflict: false,
      course: { semesterId: 'current', courseName: '综合课设', date: days[2], startTime: '08:00:00', endTime: '11:40:00', startUnit: 1, endUnit: 4 },
    },
    {
      id: 203,
      source: 'AI_IMAGE',
      conflict: false,
      course: { semesterId: 'current', courseName: 'Python实验', date: days[3], startTime: '17:50:00', endTime: '21:55:00', startUnit: 9, endUnit: 12 },
    },
  ];
  const byLabel = new Map(timetableRows(days, items).map(row => [row.label, row]));
  // 18:00–21:00 must cover BOTH band 9 (17:50–18:35) and band 10–11 (19:20–21:00), not band 12
  assert.deepEqual(byLabel.get('9')!.cells[1].map(item => item.id), [201]);
  assert.deepEqual(byLabel.get('10–11')!.cells[1].map(item => item.id), [201]);
  assert.deepEqual(byLabel.get('12')!.cells[1], []);
  // Units 1–4 ("一上午") must cover BOTH 1–2 and 3–4
  assert.deepEqual(byLabel.get('1–2')!.cells[2].map(item => item.id), [202]);
  assert.deepEqual(byLabel.get('3–4')!.cells[2].map(item => item.id), [202]);
  // Units 9–12 must cover 9, 10–11, and 12
  assert.deepEqual(byLabel.get('9')!.cells[3].map(item => item.id), [203]);
  assert.deepEqual(byLabel.get('10–11')!.cells[3].map(item => item.id), [203]);
  assert.deepEqual(byLabel.get('12')!.cells[3].map(item => item.id), [203]);

  assert.equal(matchTimePreset(1, 4)?.label, '一上午 (1-4节)');
  assert.equal(matchTimePreset(null, null, '14:00:00', '17:40:00')?.id, '5-8');
  assert.equal(COURSE_TIME_PRESETS.some(item => item.label === '一整天 (不包括晚上)'), true);
  assert.equal(termMaxWeeks({ startsOn: '2026-09-07', endsOn: '2026-11-09' }), 9);
});

test('horizontal swipes move one week without treating vertical scroll or taps as swipes', () => {
  assert.equal(swipeWeek(-120, 12), 1);
  assert.equal(swipeWeek(120, -12), -1);
  assert.equal(swipeWeek(25, 0), 0);
  assert.equal(swipeWeek(70, 80), 0);
});

test('second-classroom authorization distinguishes rejection, identity and server connection', async () => {
  for (const [code, status, text] of [
    ['SECOND_CLASSROOM_BUSINESS', 502, '官方二课'],
    ['SECOND_CLASSROOM_ACCOUNT_MISMATCH', 409, '当前登录学号'],
    ['SECOND_CLASSROOM_NETWORK', 503, '无法连接二课'],
  ] as const) {
    const api = createApi(testAddresses, async () => json({ code, message: 'UNTRUSTED' }, status));
    await assert.rejects(() => api.linkSecond('synthetic', 'synthetic'), error =>
      error instanceof AppError && error.message.includes(text) && !error.message.includes('UNTRUSTED'));
  }
});

/** Encode JSON in a standard Fetch response for an offline transport. */
function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

/** Match a safe user-visible error category rather than raw transport text. */
function hasKind(kind: AppError['kind']) {
  return (error: unknown) => error instanceof AppError && error.kind === kind;
}

test('emulator and USB use different explicitly configured development addresses', () => {
  const common = {
    profile: 'local' as const, emulatorJava: 'http://127.0.0.1:8081', emulatorAgent: 'http://10.0.2.2:8001',
    usbJava: 'http://127.0.0.1:8081', usbAgent: 'http://127.0.0.1:8001',
  };
  assert.equal(connectionUrls({ ...common, isDevice: false }).java, 'http://127.0.0.1:8081');
  assert.equal(connectionUrls({ ...common, isDevice: false }).agent, 'http://10.0.2.2:8001');
  assert.equal(connectionUrls({ ...common, isDevice: true }).agent, 'http://127.0.0.1:8001');
  assert.throws(() => connectionUrls({ ...common, isDevice: false, emulatorJava: "http://192.168.1.22:8081" }), hasKind('config'));
});

test('production requires HTTPS and rejects ambiguous or credential-bearing origins', () => {
  assert.deepEqual(connectionUrls({ profile: 'production', isDevice: true, java: 'https://example.org/', agent: 'https://example.net/api/' }),
    { java: 'https://example.org', agent: 'https://example.net/api' });
  for (const java of ['http://127.0.0.1:8081', 'https://user:pass@example.org', 'https://example.org/?secret=1']) {
    assert.throws(() => connectionUrls({ profile: 'production', isDevice: true, java, agent: 'https://example.net' }), hasKind('config'));
  }
});

test('pilot credentials only reach the same HTTPS gateway and never become URL parameters', async () => {
  const authorization = gatewayAuthorization('pilot.user', 'synthetic:password');
  assert.equal(authorization, 'Basic ' + Buffer.from('pilot.user:synthetic:password').toString('base64'));
  assert.throws(() => gatewayAuthorization('bad:user', 'password'), hasKind('authentication'));
  assert.throws(() => createApi(testAddresses, undefined, undefined, authorization), hasKind('config'));
  assert.throws(() => createApi({ java: 'https://a.test', agent: 'https://b.test' }, undefined, undefined, authorization), hasKind('config'));
  const gateway = { java: 'https://a.test', agent: 'https://a.test' };
  const transport: typeof fetch = async (address, init) => {
    assert.equal(String(address), 'https://a.test/api/v1/colleges');
    assert.equal(new Headers(init?.headers).get('Authorization'), authorization);
    return json([jsj]);
  };
  assert.deepEqual(await createApi(gateway, transport, undefined, authorization).colleges(), [jsj]);
});

test('the private timetable request uses an app session and leaves public college requests anonymous locally', async () => {
  const token = 'x'.repeat(43);
  const calls: {url: string; headers: Headers}[] = [];
  const transport: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers) });
    return String(url).includes('timetable') ? json({ status: 'SYNC_STALE', courses: [] }) : json([jsj]);
  };
  const local = createApi(testAddresses, transport);
  local.setSession(token);
  assert.equal((await local.timetable('2026-11-16', '2026-11-22', '340')).status, 'SYNC_STALE');
  assert.equal(calls[0].headers.get('Authorization'), `Bearer ${token}`);
  assert.equal(calls[0].headers.get('X-Aust-Session'), null);
  assert.match(calls[0].url, /semesterId=340/);
  await local.colleges();
  assert.equal(calls[1].headers.get('Authorization'), null);
  local.setSession(null);
  await local.timetable('2026-11-16', '2026-11-22');
  assert.equal(calls[2].headers.get('Authorization'), null);
  const https = { java: 'https://pilot.test', agent: 'https://pilot.test' };
  const prod = createApi(https, transport, undefined, 'Basic test');
  prod.setSession(token);
  await prod.timetable('2026-11-16', '2026-11-22');
  assert.equal(calls[3].headers.get('Authorization'), 'Basic test');
  assert.equal(calls[3].headers.get('X-Aust-Session'), token);
});

test('official browser links are domain-bound and attachment links reject executable schemes', () => {
  assert.equal(externalUrl(first.sourceUrl, true), first.sourceUrl);
  assert.equal(externalUrl('https://download.example.org/notice.pdf'), 'https://download.example.org/notice.pdf');
  for (const invalid of ['https://jsj.aust.edu.cn.evil.test/', 'https://aust.edu.cn@evil.test/', 'https://aust.edu.cn:8473/', 'javascript:alert(1)']) {
    assert.equal(externalUrl(invalid, true), null);
  }
});

test('NO_SOURCE short-circuits the Java list request', async () => {
  const requests: string[] = [];
  const api = createApi(testAddresses, async url => {
    requests.push(String(url));
    return json({ college: { id: 7, name: '材料科学与工程学院', shortName: null }, configurationStatus: 'NO_SOURCE', sources: [] });
  });
  const result = await initialNotices(api, { collegeId: 7, keyword: '' }, 12, new AbortController().signal);
  assert.equal(result.coverage.configurationStatus, 'NO_SOURCE');
  assert.equal(result.page, null);
  assert.deepEqual(requests, [testAddresses.java + '/api/v1/notices/coverage?collegeId=7']);
});

test('page, college and literal Unicode keyword use the Java query wire contract', async () => {
  const seen: URL[] = [];
  const api = createApi(testAddresses, async input => {
    const url = new URL(String(input));
    seen.push(url);
    if (url.pathname.endsWith('/coverage')) return json(javaConfigured);
    return json({ items: [{ ...first, title: '竞赛 & 报名通知' }], page: Number(url.searchParams.get('page')), size: 1, total: 2 });
  });
  const filters = { collegeId: 10, keyword: '竞赛 & 报名' };
  const initial = await initialNotices(api, filters, 1, new AbortController().signal);
  assert.equal(initial.page?.page, 0);
  assert.equal((await api.notices(filters, 1, 1)).page, 1);
  assert.equal(seen[2].searchParams.get('keyword'), '竞赛 & 报名');
  assert.equal(seen[2].searchParams.get('collegeId'), '10');
  assert.deepEqual(mergeNotices(initial.page!.items, [first, { ...first, id: 184 }]).map(item => item.id), [183, 184]);
});

test('Java detail provides original body, attachments, date and matching ID', async () => {
  const value = { ...first, content: '<b>原始文本</b>\n第二段', attachments: [{ name: '附件', url: first.sourceUrl }] };
  const api = createApi(testAddresses, async url => {
    assert.equal(String(url), testAddresses.java + '/api/v1/notices/183');
    return json(value);
  });
  assert.deepEqual(await api.detail(183), value);
  await assert.rejects(api.detail(-1), hasKind('missing'));
});

test('model results use Agent snake_case and exact provenance, preserving scoped NO_SOURCE', async () => {
  const response = {
    answer: '目前尚未接入材料学院。',
    notices: [], citations: [], outcome: 'NO_SOURCE', request_id: 'test', error_code: null,
    coverage: { status: 'NO_SOURCE' }, warnings: [],
  };
  const api = createApi(testAddresses, async (url, init) => {
    assert.equal(url, testAddresses.agent + '/api/v1/agent/chat');
    assert.equal(init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(init?.body)), { question: '材料学院有什么通知？', session_id: 'android-dev' });
    return json(response);
  });
  assert.equal((await api.ask('材料学院有什么通知？', 'android-dev')).outcome, 'NO_SOURCE');
  const bad = createApi(testAddresses, async () => json({
    ...response, outcome: 'MATCHES', coverage: { status: 'FRESH' },
    notices: [{ id: first.id, title: first.title, published_at: first.publishedAt, source_name: first.sourceName, source_url: first.sourceUrl }],
    citations: [{ notice_id: first.id, title: first.title, source_url: 'https://evil.test/' }],
  }));
  await assert.rejects(bad.ask('公告', 'test'), hasKind('response'));
});

test('verified campus tool cards are accepted independently of notice citations', async () => {
  const campusCard = { kind: 'COURSE', id: '31', title: 'Fixture course', when: '2026-11-20 10:00–11:00', location: null };
  const api = createApi(testAddresses, async () => json({ answer: '已从教务返回课程。', notices: [], citations: [],
    outcome: 'MATCHES', request_id: 'fixture', error_code: null, coverage: { status: 'NOT_CHECKED' }, warnings: [],
    campus_cards: [campusCard], composition: 'DATA_ONLY' }));
  const result = await api.ask('我今天有什么课？', 'fixture');
  assert.deepEqual(result.campus_cards, [campusCard]);
  assert.equal(result.composition, 'DATA_ONLY');
});

test('course draft buttons submit an explicit action, preview ID and revision once', async () => {
  const action = {
    action: 'CONFIRM' as const,
    draft_id: 'c760a885-e647-4eff-8477-751244a6b2ed',
    revision: '1e2bdf0f-cbc4-4f0c-afff-f410fb2d9faf',
    allow_conflict: false,
  };
  let requests = 0;
  const api = createApi(testAddresses, async (url, init) => {
    requests++;
    assert.equal(url, testAddresses.agent + '/api/v1/agent/chat');
    assert.deepEqual(JSON.parse(String(init?.body)), {
      question: '确认添加课程', session_id: 'fixture', draft_action: action,
    });
    return json({ answer: '课程已添加，并已核对课表记录。', notices: [], citations: [],
      outcome: 'ACTION', request_id: 'fixture', error_code: null, coverage: { status: 'NOT_CHECKED' }, warnings: [] });
  });
  assert.equal((await api.ask('确认添加课程', 'fixture', undefined, undefined, undefined, undefined, action)).outcome, 'ACTION');
  assert.equal(requests, 1);
});

test('clarification options keep reply actions separate from the final editable choice', async () => {
  const response = {
    answer: '前两组的时间需要确认。', notices: [], citations: [], outcome: 'CLARIFY',
    request_id: 'choices', error_code: null, coverage: { status: 'NOT_CHECKED' }, warnings: [],
  };
  const options = [
    { kind: 'REPLY', label: '晚上 18:00–21:00', message: '第1、2组时间改成18:00–21:00' },
    { kind: 'REPLY', label: '上午 06:00–09:00', message: '第1、2组时间改成06:00–09:00' },
    { kind: 'EDIT', label: '自己补充', message: '第1、2组时间改成 ' },
  ];
  const current = createApi(testAddresses, async () => json({ ...response, clarification_options: options }));
  assert.deepEqual((await current.ask('前两组 6-9 点', 'fixture')).clarification_options, options);
  const older = createApi(testAddresses, async () => json(response));
  assert.deepEqual((await older.ask('前两组 6-9 点', 'fixture')).clarification_options, []);
  const malformed = createApi(testAddresses, async () => json({ ...response,
    clarification_options: [{ ...options[0], message: ' ' }],
  }));
  await assert.rejects(malformed.ask('前两组 6-9 点', 'fixture'), hasKind('response'));
});

test('error statuses distinguish invalid payload, service failure and timeout', async () => {
  for (const [status, kind] of [[401, 'authentication'], [403, 'forbidden'], [429, 'rate_limited'],
    [404, 'missing'], [503, 'server'], [504, 'timeout'], [200, 'response']] as const) {
    const api = createApi(testAddresses, async () => json({ private: 'private upstream body' }, status));
    await assert.rejects(api.detail(183), (error: unknown) =>
      hasKind(kind)(error) && error instanceof Error && !error.message.includes('private'));
  }
  const offline = createApi(testAddresses, async () => { throw new TypeError('sensitive network context'); });
  await assert.rejects(offline.colleges(), hasKind('network'));
});

test('network source cards can establish a match independently of Java notice citations', async () => {
  const response = { answer: '已查到学校公开信息。', notices: [], citations: [], outcome: 'MATCHES',
    request_id: 'fixture', error_code: null, coverage: { status: 'NOT_CHECKED' }, warnings: [] };
  const source = { kind: 'OFFICIAL_WEB', title: '学校地图', url: 'https://www.aust.edu.cn/xxgk/xxdt.htm',
    published_on: null, excerpt: null };
  const api = createApi(testAddresses, async () => json({ ...response, public_sources: [source] }));
  assert.deepEqual((await api.ask('校园地图在哪？', 'fixture')).public_sources, [source]);
  const bad = createApi(testAddresses, async () => json({
    ...response, public_sources: [{ ...source, url: 'https://foreign.example/' }],
  }));
  await assert.rejects(bad.ask('校园地图在哪？', 'fixture'), hasKind('response'));
});

test('network deadline and deliberate cancellation map to different errors', async () => {
  const hanging: typeof fetch = async (_url, init) => new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
  await assert.rejects(createApi(testAddresses, hanging, { java: 15, agent: 20 }).colleges(), hasKind('timeout'));
  const controller = new AbortController();
  const request = createApi(testAddresses, hanging).colleges(controller.signal);
  controller.abort();
  await assert.rejects(request, hasKind('cancelled'));
});

test('verified native cards replace duplicate presentation rows without hiding narrative', () => {
  const answer = '检索到以下公告。\n\n- 2026-11-06 · [示例](<https://jsj.aust.edu.cn/info/a.htm>)（公告 ID 183）\n\n仍需留意同步范围。';
  assert.equal(answerNarrative(answer, new Set([183])), '检索到以下公告。\n\n仍需留意同步范围。');
  assert.equal(answerNarrative(answer, new Set()), answer);
});

test('real Java and Agent selection can be enabled for mobile contracts', {
  skip: process.env.AUST_ANDROID_LIVE !== '1',
}, async () => {
  const api = createApi({ java: process.env.AUST_ANDROID_JAVA_URL ?? testAddresses.java,
    agent: process.env.AUST_ANDROID_AGENT_URL ?? testAddresses.agent });
  const units = await api.colleges();
  const computer = units.find(unit => unit.name === jsj.name);
  const materials = units.find(unit => unit.name === '材料科学与工程学院');
  assert.ok(computer && materials);
  assert.equal((await api.coverage(materials.id)).configurationStatus, 'NO_SOURCE');
  const result = await api.ask('计算机学院最近有什么通知？', 'android-contract-live');
  assert.equal(result.outcome, 'MATCHES');
  assert.ok(result.notices.length);
  const row = await api.detail(result.notices[0].id);
  assert.equal(row.collegeId, computer.id);
  assert.equal(row.sourceUrl, result.citations[0].source_url);
  assert.ok(row.content || row.attachments.length > 0);
});

test('confirmed batches spanning over 30 days read separate timetable windows before reporting success', async () => {
  const id = '622beb36-b566-4487-81df-7ad01171ad03';
  const saved = 'e8965a5d-4e23-4617-8355-31e99505edda';
  const dates = ['2026-09-04', '2026-09-11', '2026-11-20'];
  const course = { name: '演示实验', location: 'A307', startTime: '14:00', endTime: '15:00' };
  const draft: BatchDraft = { id, semesterId: 'fixture', expiresAt: '2026-11-27T10:30:00Z',
    groups: [{ source: 'AI_TEXT', course, dates, conflicts: [] }] };
  const ranges: string[] = [];
  let confirmationCount = 0;
  /** Exchanges the synthetic receipt and serves only occurrences inside each requested read window. */
  const transport: typeof fetch = async (input, init) => {
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + 'a'.repeat(43));
    const url = new URL(String(input));
    if (url.pathname.endsWith('/confirm')) {
      assert.equal(init?.method, 'POST');
      confirmationCount++;
      return Response.json({ id, semesterId: 'fixture', courseIds: [saved] });
    }
    const start = url.searchParams.get('start')!;
    const end = url.searchParams.get('end')!;
    assert.ok(Date.parse(end) - Date.parse(start) <= 30 * 86_400_000);
    ranges.push(start + '/' + end);
    return Response.json({ status: 'READY', semesterId: 'fixture', courses: dates.filter(date => start <= date && date <= end)
      .map((date, index) => ({ id: index + 1, source: 'AI_TEXT', manualCourseId: saved,
        course: { semesterId: 'fixture', courseName: course.name, date, startTime: '14:00', endTime: '15:00' } })) });
  };
  const api = createApi(testAddresses, transport);
  api.setSession('a'.repeat(43));
  assert.equal(await api.confirmBatch(draft, false), dates[0]);
  assert.equal(confirmationCount, 1);
  assert.deepEqual(ranges, ['2026-09-04/2026-09-11', '2026-11-20/2026-11-20']);
});

test('activity browse uses wire filters and one current app credential', async () => {
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/api/v1/second-classroom/activities/browse');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + 'a'.repeat(43));
    assert.deepEqual(Object.fromEntries(url.searchParams), { page: '2', status: 'INELIGIBLE',
      search: '竞赛', organization: '实验中心', start: '2026-11-25', end: '2026-12-01', category: '真实分类名' });
    return Response.json({ query: { queryStatus: 'PARTIAL', issues: ['PAGE_LIMIT'] },
      items: [], categories: ['真实分类名'], page: 2, hasNext: true });
  };
  const api = createApi(testAddresses, transport);
  api.setSession('a'.repeat(43));
  const result = await api.browseActivities({ page: 2, status: 'INELIGIBLE', search: '竞赛', organization: '实验中心',
    start: '2026-11-25', end: '2026-12-01', category: '真实分类名' });
  assert.equal(result.hasNext, true);
  assert.deepEqual(result.items, []);
});

test('revocation verifies that the receipt is reflected in the persisted AI history', async () => {
  const id = '2837f14d-239a-4eba-b91d-aa75c2888599';
  const timestamp = '2026-11-27T12:00:00Z';
  let count = 0;
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    count++;
    if (count === 1) {
      assert.equal(init?.method, 'POST');
      assert.ok(url.pathname.endsWith('/assistant/' + id + '/revoke'));
      return Response.json({ id, semesterId: 'fixture', revokedAt: timestamp });
    }
    assert.equal(url.searchParams.get('includeRevoked'), 'true');
    return Response.json([{ id, semesterId: 'fixture', name: '实验课', location: 'A307', startTime: '14:00',
      endTime: '15:00', dates: [], source: 'AI_TEXT', createdAt: timestamp, revokedAt: timestamp }]);
  };
  const api = createApi(testAddresses, transport);
  api.setSession('a'.repeat(43));
  assert.equal(await api.revokeAssistant(id, ['2026-11-27']), '2026-11-27');
  assert.equal(count, 2);
});

test('course operations confirm the reviewed ID once and reject an unrelated receipt', async () => {
  const id = '64d0c6f9-68e7-4132-80a8-634bd12594e4';
  const operation = { id, kind: 'REMOVE', expiresAt: '2026-11-23T04:00:00Z', courses: [{
    id: '81121585-bb3c-4518-b1a8-aa433ec4aa06', name: '操作系统', semesterId: '340',
    location: 'A101', startTime: '08:00', endTime: '08:45', dates: ['2026-11-25'],
  }] } as const;
  const mutableOperation = { ...operation, courses: operation.courses.map(row => ({ ...row, dates: [...row.dates] })) };
  let attempts = 0;
  const api = createApi(testAddresses, async (url, init) => {
    attempts++;
    assert.match(String(url), new RegExp('/assistant/operations/' + id + '/confirm$'));
    assert.equal(init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(init?.body)), {});
    if (attempts === 1) return json({ code: 'COURSE_OPERATION_CHANGED' }, 409);
    return json({ id, kind: attempts === 2 ? 'UPDATE' : 'REMOVE', changedOn: '2026-11-25', appliedAt: '2026-11-23T03:55:00Z' });
  });
  await assert.rejects(api.confirmCourseOperation(mutableOperation), /课程已变化/);
  assert.equal(attempts, 1);
  await assert.rejects(api.confirmCourseOperation(mutableOperation), hasKind('response'));
  assert.equal((await api.confirmCourseOperation(mutableOperation)).changedOn, '2026-11-25');
});
