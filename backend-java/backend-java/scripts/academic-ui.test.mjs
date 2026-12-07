import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Isolated tooling only; tests never connect to the application or school server.
const require = createRequire(new URL('../.local-runtime/ui-test/package.json', import.meta.url));
const { chromium } = require('playwright-core');
const root = new URL('../src/main/resources/academic-ui/', import.meta.url);
let browser;
let server;
let base;

/** @returns {Promise<void>} starts a static local fixture host and headless browser */
before(async function setup() {
    const html = await readFile(new URL('login.html', root));
    const script = await readFile(new URL('app.js', root));
    /** @param {import('node:http').IncomingMessage} req local request @param {import('node:http').ServerResponse} res static response @returns {void} serves only fixtures */
    server = createServer(function serve(req, res) {
        const js = new URL(req.url, 'http://localhost').pathname === '/academic/app.js';
        if (!js && req.url !== '/academic') {
            res.writeHead(404).end();
            return;
        }
        res.writeHead(200, {
            'Content-Type': js ? 'application/javascript;charset=UTF-8' : 'text/html;charset=UTF-8',
            'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'"
        });
        res.end(js ? script : html);
    });
    /** @param {function():void} resolve listening callback @returns {void} binds loopback */
    await new Promise(function listen(resolve) { server.listen(0, '127.0.0.1', resolve); });
    base = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ channel: process.env.AUST_UI_BROWSER || 'msedge', headless: true });
});

/** @returns {Promise<void>} closes isolated browser and fixture server */
after(async function cleanup() {
    if (browser) await browser.close();
    if (server) server.close();
});

/** @param {string} rawText synthetic numeric text @returns {object} backend decimal DTO */
function decimal(rawText) { return { rawText, value: Number(rawText), status: 'PARSED' }; }

/** @returns {object} synthetic mapped responses, never real student data */
function fixtures() {
    return {
        '/api/v1/auth/login': { accessToken: 'synthetic-bearer', scheduleSync: { authenticated: true, synced: true, sync: { inserted: 0, updated: 0, unchanged: 0 }, courses: [] } },
        '/api/v1/auth/logout': {},
        '/api/v1/classrooms/campuses': [
            { id: 'campus-a', code: 'CODE-A', name: '模拟校区 A', buildingsAvailable: true, buildings: [{ id: 'building-a', code: 'BUILD-CODE', name: '<img src=x onerror=alert(1)>', campusId: 'campus-a' }] },
            { id: 'campus-b', code: 'CODE-B', name: '模拟校区 B', buildingsAvailable: false, buildings: [] }
        ],
        '/api/v1/academic/plan/me': { name: '模拟方案', planType: 'sample', courseGroups: [{ name: '合成分组', children: [{ name: '合成子分组' }] }], courses: [{ courseCode: 'C1', courseName: '模拟课程', credits: decimal('2.50'), period: decimal('32'), compulsory: { status: 'PARSED', rawText: 'false', value: false }, remark: null }], contexts: [], majorCourseSubstitutions: [], studentCourseSubstitutions: [] },
        '/api/v1/academic/semesters': { currentSemesterId: '999', semesterIds: ['998', '999'] },
        '/api/v1/academic/calendar/holidays': [],
        '/api/v1/academic/grades/me': { totalCredits: decimal('2.50'), totalGp: decimal('3.20'), semesters: [{ id: '999', code: 'TEST', credits: decimal('2.50'), gp: decimal('3.20'), lessons: [{ courseCode: 'C1', courseName: '模拟成绩课程', credits: decimal('2.50'), gp: decimal('3.20'), scoreText: '优秀', numericScore: { rawText: '优秀', value: null, status: 'UNPARSEABLE' }, passed: { rawText: 'true', value: true, status: 'PARSED' }, examGrades: [{ sample_component: '合成分项' }] }] }] }
    };
}

/** @param {object} options per-test fixture overrides @returns {Promise<object>} isolated page, calls and mutable responses */
async function pageFor(options = {}) {
    const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });
    const page = await context.newPage();
    const calls = [];
    const data = { ...fixtures(), ...options };
    const failures = [];
    /** @param {Error} error browser runtime error @returns {void} collects failures */
    page.on('pageerror', function capture(error) { failures.push(error.message); });
    /** @param {import('playwright-core').Route} route request interception @returns {Promise<void>} all network restricted to local static host and synthetic APIs */
    await page.route('**/*', async function mock(route) {
        const url = new URL(route.request().url());
        if (url.origin !== base) return route.abort();
        if (!url.pathname.startsWith('/api/')) return route.continue();
        calls.push({ path: url.pathname, query: url.searchParams, authorization: route.request().headers().authorization });
        const value = data[url.pathname];
        if (typeof value === 'function') return value(route);
        await route.fulfill({ status: value === undefined ? 404 : 200, contentType: 'application/json', body: JSON.stringify(value ?? { code: 'UNMOCKED_PATH' }) });
    });
    await page.goto(base + '/academic');
    return { page, context, calls, data, failures };
}

/** @param {import('playwright-core').Page} page isolated page @returns {Promise<void>} submits synthetic credentials only */
async function login(page) {
    await page.locator('#student').fill('synthetic-student');
    await page.locator('#password').fill('synthetic-password');
    await page.locator('#submit').click();
    await page.locator('#load-grades:enabled').waitFor();
}

/** @param {import('playwright-core').Page} page test page @param {string} kind feature @returns {Promise<void>} clicks and waits for request completion */
async function read(page, kind) {
    await page.locator('#load-' + kind).click();
    await page.locator('#load-' + kind + ':enabled').waitFor();
}

/** @returns {Promise<void>} verifies no automatic requests, disabled actions and mobile layout */
test('logged out: no API requests; controls gated; mobile layout fits', async function loggedOut() {
    const { page, context, calls, failures } = await pageFor();
    try {
        assert.equal(calls.length, 0);
        assert.equal(await page.locator('[data-auth]:enabled').count(), 0);
        await page.setViewportSize({ width: 390, height: 844 });
        /** @returns {boolean} document fits viewport */
        assert.equal(await page.evaluate(function fits() { return document.documentElement.scrollWidth <= innerWidth; }), true);
        assert.deepEqual(failures, []);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} verifies four features, exact queries, safe rendering and logout cleanup */
test('four explicit reads render mapped contracts, safe text, dynamic semester and clear on logout', async function features() {
    const { page, context, calls, failures } = await pageFor();
    try {
        await login(page);
        assert.equal(calls.length, 1);
        assert.equal(await page.locator('#password').inputValue(), '');
        await read(page, 'campuses');
        assert.match(await page.locator('#campus-result').innerText(), /BUILD-CODE/);
        assert.equal(await page.locator('#campus-result img').count(), 0);
        await page.locator('#campus-filter').selectOption('campus-b');
        assert.match(await page.locator('#campus-result').innerText(), /数据完整性未知/);
        assert.equal(calls.length, 2);
        await page.locator('#project').fill('7');
        await read(page, 'plan');
        assert.match(await page.locator('#plan-result').innerText(), /合成子分组/);
        assert.match(await page.locator('#plan-result').innerText(), /2\.50/);
        await read(page, 'semesters');
        assert.equal(await page.locator('#holiday-semester').inputValue(), '999');
        await page.locator('#holiday-semester').fill('998');
        await read(page, 'holidays');
        assert.match(await page.locator('#holiday-status').innerText(), /查询成功.*空数组/);
        await read(page, 'grades');
        assert.match(await page.locator('#grade-result').innerText(), /优秀.*无法转换/s);
        await page.locator('#grade-result summary').click();
        assert.match(await page.locator('#grade-result pre').innerText(), /合成分项/);
        /** @param {object} call recorded request @returns {boolean} holiday endpoint match */
        const holiday = calls.find(function isHoliday(call) { return call.path.endsWith('/holidays'); });
        assert.equal(holiday.query.get('semesterId'), '998');
        assert.equal(holiday.query.get('bizTypeId'), '7');
        for (const call of calls.slice(1)) assert.equal(call.authorization, 'Bearer synthetic-bearer');
        /** @returns {number} browser storage entry count */
        assert.equal(await page.evaluate(function storage() { return localStorage.length + sessionStorage.length; }), 0);
        await page.screenshot({ path: fileURLToPath(new URL('../.local-runtime/academic-ui-desktop.png', import.meta.url)), fullPage: true });
        await page.locator('#logout').click();
        await page.locator('#logout:disabled').waitFor();
        assert.equal(await page.locator('.result:not(:empty)').count(), 0);
        assert.equal(await page.locator('[data-auth]:enabled').count(), 0);
        assert.deepEqual(failures, []);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} validates sync-only failure preserves successful login */
test('login succeeds while schedule fails: new reads remain available', async function partialLogin() {
    const { page, context } = await pageFor({ '/api/v1/auth/login': { accessToken: 'synthetic-bearer', scheduleSync: { authenticated: true, synced: false, code: 'SCHOOL_TIMEOUT' } } });
    try {
        await login(page);
        assert.match(await page.locator('#status').innerText(), /登录成功/);
        await read(page, 'grades');
        assert.match(await page.locator('#grade-status').innerText(), /已读取 1/);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} checks input validation and manual-only error recovery */
test('invalid semester sends nothing; timeout is shown without retries', async function validation() {
    const { page, context, calls, data } = await pageFor();
    try {
        await login(page);
        await read(page, 'holidays');
        assert.equal(calls.length, 1);
        assert.match(await page.locator('#holiday-status').innerText(), /填写有效/);
        /** @param {import('playwright-core').Route} route intercepted query @returns {Promise<void>} synthetic timeout */
        data['/api/v1/academic/grades/me'] = async function timeout(route) {
            await route.fulfill({ status: 504, contentType: 'application/json', body: '{"code":"SCHOOL_TIMEOUT"}' });
        };
        await read(page, 'grades');
        assert.match(await page.locator('#grade-status').innerText(), /响应超时/);
        assert.equal(calls.length, 2);
        assert.equal(await page.locator('#load-plan').isEnabled(), true);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} checks protected data removal on explicit school expiration */
test('expired school session clears all displayed personal data', async function expiration() {
    const { page, context, data } = await pageFor();
    try {
        await login(page);
        await read(page, 'grades');
        /** @param {import('playwright-core').Route} route intercepted query @returns {Promise<void>} synthetic expiration */
        data['/api/v1/academic/plan/me'] = async function expire(route) {
            await route.fulfill({ status: 409, contentType: 'application/json', body: '{"code":"SCHOOL_REAUTHENTICATION_REQUIRED"}' });
        };
        await page.locator('#load-plan').click();
        await page.locator('#logout:disabled').waitFor();
        assert.equal(await page.locator('.result:not(:empty)').count(), 0);
        assert.match(await page.locator('#status').innerText(), /重新登录/);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} checks pending personal responses cannot repopulate a logged-out page */
test('logout during pending read prevents late personal data rendering', async function logoutRace() {
    const { page, context, data } = await pageFor();
    let release;
    /** @param {function():void} resolve manual response release @returns {void} captures barrier */
    const barrier = new Promise(function defer(resolve) { release = resolve; });
    /** @param {import('playwright-core').Route} route delayed synthetic query @returns {Promise<void>} releases response after logout */
    data['/api/v1/academic/grades/me'] = async function delayed(route) {
        await barrier;
        try { await route.fulfill({ contentType: 'application/json', body: JSON.stringify(fixtures()['/api/v1/academic/grades/me']) }); } catch { /* Browser may already have cancelled the request. */ }
    };
    try {
        await login(page);
        /** @param {import('playwright-core').Request} req outgoing request @returns {boolean} grade request match */
        const outgoing = page.waitForRequest(function gradeRequest(req) { return req.url().includes('/grades/me'); });
        await page.locator('#load-grades').click();
        await outgoing;
        await page.locator('#logout').click();
        release();
        await page.locator('#logout:disabled').waitFor();
        await login(page);
        assert.equal(await page.locator('#grade-result').innerText(), '');
    } finally { release(); await context.close(); }
});

/** @returns {Promise<void>} verifies building ID selection, daily filters, unknowns and fresh date requests */
test('classroom UI queries exact building ID/date/range and displays unknowns separately', async function classroomUi() {
    const { page, context, calls, data, failures } = await pageFor();
    const source = {
        date: '2026-11-17', buildingId: 'building-a', queriedAt: '2026-11-17T05:00:00Z', timezone: 'Asia/Shanghai',
        semanticsVerified: true, timeMappingVerified: true, dataStatus: 'DATA', startUnit: 5, endUnit: 6,
        observedRoomCount: 2, excludedUnknownMetadata: 0, notice: '仅反映学校系统状态，不保证教室开放。',
        rooms: [{ room: { id: 'R1', name: '模拟教室', floor: '1', capacity: 89, type: '多媒体教室', occupyUnits: '111100110111' }, status: 'AVAILABLE', freeUnits: [{ unit: 5, start: '14:00:00', end: '14:45:00' }, { unit: 6, start: '14:55:00', end: '15:40:00' }] }],
        unknownRooms: [{ room: { id: 'R2', name: '未知编码教室', floor: '1', capacity: 89, type: '多媒体教室', occupyUnits: null }, status: 'UNKNOWN', freeUnits: [] }]
    };
    data['/api/v1/classrooms/availability'] = source;
    try {
        await login(page);
        await read(page, 'campuses');
        assert.equal(await page.locator('#building-options option').getAttribute('value'), 'building-a');
        await read(page, 'availability');
        assert.equal(calls.length, 2);
        await page.locator('#availability-building').fill('building-a');
        await page.locator('#availability-date').fill('2026-11-17');
        await page.locator('#availability-start').fill('5');
        await page.locator('#availability-end').fill('6');
        await page.locator('#availability-floor').fill('1');
        await page.locator('#availability-capacity').fill('80');
        await read(page, 'availability');
        assert.equal(calls.at(-1).query.get('buildingId'), 'building-a');
        assert.equal(calls.at(-1).query.get('startUnit'), '5');
        assert.equal(calls.at(-1).query.get('endUnit'), '6');
        assert.equal(calls.at(-1).query.get('minCapacity'), '80');
        assert.match(await page.locator('#availability-status').innerText(), /候选空闲教室：1/);
        assert.match(await page.locator('#availability-result').innerText(), /14:00–14:45/);
        assert.match(await page.locator('#availability-result').innerText(), /未知编码教室.*无法判定/s);
        source.date = '2026-11-18';
        source.dataStatus = 'EMPTY';
        source.rooms = [];
        source.unknownRooms = [];
        await page.locator('#availability-date').fill('2026-11-18');
        await read(page, 'availability');
        assert.equal(calls.at(-1).query.get('date'), '2026-11-18');
        assert.match(await page.locator('#availability-status').innerText(), /无法判断空闲/);
        assert.doesNotMatch(await page.locator('#availability-result').innerText(), /模拟教室/);
        assert.deepEqual(failures, []);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} verifies nested courses, empty substitutions and explicit details without type overrides */
test('plan tree, substitutions and recursive detail share one initial plan read', async function planDetails() {
    const { page, context, calls, data, failures } = await pageFor();
    const plan = data['/api/v1/academic/plan/me'];
    const course = { ...plan.courses[0], id: 133777, remark: '必选' };
    plan.courses = [];
    plan.courseTree = [{ name: '专业类别', credits: decimal('20'), groups: [], courses: [course], remark: '类别说明' }];
    data['/api/v1/academic/plan/courses/133777/detail'] = [{ title: '说明', type: 'list', contentPresent: true, content: [], children: [{ title: '正文', type: 'text', contentPresent: true, content: '合成课程详情', children: [] }] }, { title: '备注', type: 'textarea', contentPresent: false, content: null, children: [] }];
    try {
        await login(page);
        await read(page, 'plan');
        assert.match(await page.locator('#plan-result').innerText(), /专业类别/);
        assert.match(await page.locator('#plan-result').innerText(), /必选/);
        assert.match(await page.locator('#plan-result').innerText(), /暂无替代课程/);
        assert.equal(calls.length, 2);
        await page.getByRole('button', { name: /详情（ID 133777）/ }).click();
        await page.locator('#load-plan:enabled').waitFor();
        assert.match(await page.locator('#course-detail-result').innerText(), /合成课程详情/);
        assert.match(await page.locator('#course-detail-result').innerText(), /未提供内容/);
        assert.equal(calls.at(-1).query.has('plan_type'), false);
        assert.deepEqual(failures, []);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} exercises all second-classroom actions with synthetic responses only */
test('second classroom login, reads and disconnect remain separate from application login', async function secondClassroom() {
    const prefix = '/api/v1/second-classroom/';
    const profile = { studentCode: 'synthetic-student', name: '模拟同学', collegeName: '模拟学院' };
    const rank = { studentCode: '20****01', name: '模拟同学', rownum: 1, score: 2.2, hours: 90 };
    const activity = { id: '566950', name: '模拟活动', introduce: '<img src=x onerror=alert(1)>', hours: 2, credit: 0.05, activityStatus: 999, fields: {} };
    const { page, context, calls, data, failures } = await pageFor({
        [prefix + 'auth/login']: { authenticated: true, user: profile }, [prefix + 'me']: profile,
        [prefix + 'activities']: { pageNum: 1, pageSize: 10, total: 1, list: [activity] },
        [prefix + 'activities/566950']: activity, [prefix + 'organizations']: [{ id: '1', name: '同名组织', nature: 4 }, { id: '2', name: '同名组织', nature: 7 }],
        [prefix + 'transcript']: { pageNum: 1, pageSize: 10, total: 1, list: [{ classifyName: '模拟分类', minHours: 40, rtHours: { raw: '90' }, rtScore: { raw: '' }, isQualified: 0 }] },
        [prefix + 'rankings']: { pageNum: 1, pageSize: 10, total: 1, list: [rank] },
        [prefix + 'rankings/self']: rank, [prefix + 'config']: { settings: { hourUnit: '学时' }, scoreUnits: [{ name: '学分' }] },
        /** @param {import('playwright-core').Route} route local mock @returns {Promise<void>} simulates successful no-content deletion */
        [prefix + 'auth/session']: async function removed(route) { await route.fulfill({ status: 204 }); }
    });
    try {
        assert.equal(await page.locator('#second-authorize').isDisabled(), true);
        await login(page);
        assert.equal(await page.locator('#second-student').inputValue(), 'synthetic-student');
        await page.locator('#second-password').fill('second-synthetic-password');
        await page.locator('#second-authorize').click();
        await page.locator('#second-authorize:enabled').waitFor();
        assert.equal(await page.locator('#second-password').inputValue(), '');
        assert.match(await page.locator('#second-result').innerText(), /模拟同学/);
        await page.locator('#second-activity-id').fill('566950');
        await page.locator('#second-level').selectOption('9');
        for (const kind of ['me','activities','detail','organizations','transcript','rankings','self','config']) {
            await page.locator('#second-' + kind).click();
            await page.locator('#second-' + kind + ':enabled').waitFor();
            assert.match(await page.locator('#second-status').innerText(), /查询完成/);
            if (kind === 'detail') assert.equal(await page.locator('#second-result img').count(), 0);
            if (kind === 'transcript') assert.match(await page.locator('#second-result').innerText(), /未提供/);
            if (kind === 'self') assert.equal(calls.at(-1).query.get('level'), '9');
        }
        await page.locator('#second-section').screenshot({ path: fileURLToPath(new URL('../target/second-classroom-ui.png', import.meta.url)) });
        await page.locator('#second-disconnect').click();
        await page.locator('#second-disconnect:enabled').waitFor();
        assert.match(await page.locator('#second-status').innerText(), /已删除本地/);
        assert.equal(await page.locator('#second-result').innerText(), '');
        assert.equal(await page.locator('#load-grades').isEnabled(), true);
        await page.locator('#logout').click();
        assert.equal(await page.locator('#second-student').inputValue(), '');
        assert.equal(await page.locator('#second-authorize').isDisabled(), true);
        assert.deepEqual(failures, []);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} school expiry never clears app authentication or displays raw upstream errors */
test('second classroom expiry, validation and application logout isolation', async function secondExpiry() {
    const { page, context, calls, data, failures } = await pageFor({
        /** @param {import('playwright-core').Route} route mock @returns {Promise<void>} returns safe classified expiry */
        '/api/v1/second-classroom/me': async function expired(route) { await route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({code:'SECOND_CLASSROOM_UNAUTHORIZED',message:'DO-NOT-DISPLAY'})}); }
    });
    try {
        await login(page);
        await page.locator('#second-me').click(); await page.locator('#second-me:enabled').waitFor();
        assert.match(await page.locator('#second-status').innerText(), /重新登录第二课堂/);
        assert.doesNotMatch(await page.locator('#second-status').innerText(), /DO-NOT-DISPLAY/);
        assert.equal(await page.locator('#load-grades').isEnabled(), true);
        const before = calls.length;
        await page.locator('#second-size').fill('101');
        await page.locator('#second-activities').click(); await page.locator('#second-activities:enabled').waitFor();
        assert.equal(calls.length, before);
        assert.match(await page.locator('#second-status').innerText(), /有效页码/);
        assert.deepEqual(failures, []);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} business refusal on a read never alleges an incorrect password */
test('second classroom business refusal uses neutral diagnosis', async function secondBusinessError() {
    const { page, context, failures } = await pageFor({
        /** @param {import('playwright-core').Route} route local mock @returns {Promise<void>} simulates a business rejection */
        '/api/v1/second-classroom/activities': async function rejected(route) {
            await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({code:'SECOND_CLASSROOM_BUSINESS',message:'PRIVATE-UPSTREAM-MESSAGE'}) });
        }
    });
    try {
        await login(page);
        await page.locator('#second-activities').click();
        await page.locator('#second-activities:enabled').waitFor();
        const message=await page.locator('#second-status').innerText();
        assert.match(message, /不一定是密码错误/);
        assert.doesNotMatch(message, /请核对该平台的账号密码|PRIVATE-UPSTREAM-MESSAGE/);
        assert.equal(await page.locator('#load-grades').isEnabled(), true);
        assert.deepEqual(failures, []);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} empty detail ID sends no request; list selection supplies its exact ID */
test('activity detail requires an ID and opens directly from its list row', async function selectedActivityDetail() {
    const prefix = '/api/v1/second-classroom/';
    const activity = { id: '566950', name: '模拟活动', introduce: '详情正文', fields: {} };
    const { page, context, calls, failures } = await pageFor({
        [prefix + 'activities']: { total: 1, pageNum: 1, pageSize: 10, list: [activity] },
        [prefix + 'activities/566950']: activity
    });
    try {
        await login(page);
        assert.equal(await page.locator('#second-detail').isDisabled(), true);
        const before = calls.length;
        await page.locator('#second-activity-id').fill('');
        assert.equal(await page.locator('#second-detail').isDisabled(), true);
        assert.equal(calls.length, before);
        await page.locator('#second-activities').click();
        await page.locator('#second-activities:enabled').waitFor();
        await page.getByRole('button', { name: '查看详情：模拟活动', exact: true }).click();
        await page.locator('#second-detail:enabled').waitFor();
        assert.equal(calls.at(-1).path, prefix + 'activities/566950');
        assert.equal(await page.locator('#second-activity-id').inputValue(), '566950');
        assert.match(await page.locator('#second-result').innerText(), /详情正文/);
        await page.locator('#second-activity-id').fill('');
        assert.equal(await page.locator('#second-detail').isDisabled(), true);
        assert.deepEqual(failures, []);
    } finally { await context.close(); }
});

/** @returns {Promise<void>} cancelled confirmation sends zero writes; approved action refreshes both state and list */
test('second classroom explicit confirmation and cancellation state', async function confirmedMutation() {
    const prefix='/api/v1/second-classroom/';
    let writes=0;
    const {page,context,calls,failures}=await pageFor({
        [prefix+'activities/123/preflight']:{activity:{id:'123',name:'Synthetic'},qualification:'SCHOOL_VALIDATION_REQUIRED'},
        [prefix+'activities/123/enroll']:async function submit(route) {
            writes++; const body=route.request().postDataJSON();
            assert.equal(body.confirmed,true); assert.deepEqual(body.personMaterial,[]); assert.match(body.requestId,/^[0-9a-f-]{36}$/);
            await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({submission:'ACKNOWLEDGED',participant:{applyStatus:2,cancelStatus:1}})});
        },
        [prefix+'my-activities']:{pageNum:1,pageSize:10,total:0,list:[]}
    });
    try {
        await login(page); await page.locator('#second-activity-id').fill('123');
        page.once('dialog',async function refuse(dialog) { await dialog.dismiss(); });
        await page.locator('[data-second="enroll"]').click(); await page.locator('[data-second="enroll"]:enabled').waitFor();
        assert.equal(writes,0);
        page.once('dialog',async function accept(dialog) { await dialog.accept(); });
        await page.locator('[data-second="enroll"]').click(); await page.locator('[data-second="enroll"]:enabled').waitFor();
        assert.equal(writes,1); assert.match(await page.locator('#second-status').innerText(),/不.*推断|不能推断/);
        assert.ok(calls.some(call=>call.path===prefix+'my-activities'));
        assert.deepEqual(failures,[]);
    } finally { await context.close(); }
});
