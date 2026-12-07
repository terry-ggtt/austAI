'use strict';

let accessToken = null;
let generation = 0;
let pending = null;
let campuses = [];
const form = document.querySelector('#login');
const status = document.querySelector('#status');
const sections = ['campus', 'plan', 'holiday', 'grade', 'availability', 'second'];
const errors = {
    SECOND_CLASSROOM_DUPLICATE_OPERATION: '已有相同或待核实操作，请先查看参与状态；结果不明需管理员核对。',
    SECOND_CLASSROOM_MATERIAL_UNVERIFIED: '该活动的报名材料要求缺失或非空，请在学校官方平台提交。',
    SECOND_CLASSROOM_ACTIVITY_FULL: '活动人数已满。',
    SECOND_CLASSROOM_ENROLLMENT_CLOSED: '当前不在报名时间内或不允许报名。',
    SECOND_CLASSROOM_CONFIRMATION_REQUIRED: '请先确认操作。',
    SECOND_CLASSROOM_DISABLED: '第二课堂访问未启用，请使用“Start-SecondClassroom.cmd”启动测试服务。',
    SECOND_CLASSROOM_KEY_UNAVAILABLE: '第二课堂加密密钥未配置或无法解密，请用专用测试启动器启动。',
    SECOND_CLASSROOM_NOT_BOUND: '尚未授权第二课堂，请输入第二课堂密码登录。',
    SECOND_CLASSROOM_UNAUTHORIZED: '第二课堂授权已失效，请重新登录第二课堂；应用登录仍有效。',
    SECOND_CLASSROOM_FORBIDDEN: '学校拒绝访问此功能，请在官方平台核对当前账号的访问权限。',
    SECOND_CLASSROOM_ACCOUNT_MISMATCH: '第二课堂返回学号与当前账号不一致，已拒绝绑定。',
    SECOND_CLASSROOM_SCHOOL_MISMATCH: '第二课堂账号不属于安徽理工大学，已拒绝绑定。',
    SECOND_CLASSROOM_BUSINESS: '第二课堂平台拒绝本次请求。这不一定是密码错误，请检查授权和查询条件；仍失败时请反馈所点功能及时间。',
    SECOND_CLASSROOM_FIELD_INVALID: '第二课堂返回结构与已确认契约不一致，请保留错误代码用于排查。',
    SECOND_CLASSROOM_JSON_INVALID: '第二课堂返回的内容无法解析，请稍后手动重试。',
    SECOND_CLASSROOM_TIMEOUT: '第二课堂响应超时，请稍后手动重试。',
    SECOND_CLASSROOM_NETWORK: '无法连接第二课堂平台，请检查网络。',
    SECOND_CLASSROOM_UPSTREAM: '第二课堂平台暂时不可用。',
    SECOND_CLASSROOM_RATE_LIMITED: '第二课堂查询过于频繁，请稍后手动重试。',
    SECOND_CLASSROOM_INVALID_INPUT: '请检查页码、每页条数、活动 ID 或排名范围。',
    SECOND_CLASSROOM_TOO_LARGE: '第二课堂返回的数据过大，已停止读取。',

    LIVE_ACCESS_DISABLED: '真实学校访问尚未开启，请检查启动配置。',
    ADDITIONAL_VERIFICATION_REQUIRED: '学校要求验证码或额外认证，请使用学校官方入口。',
    AUTHENTICATION_REJECTED: '学校未接受登录，请核对账号密码。',
    SCHOOL_BUSINESS_REJECTED: '学校拒绝了本次请求，请在官方入口核对；本页不会自动重试。',
    IDENTITY_MISMATCH: '学校返回的账号与输入不一致，已拒绝绑定。',
    SESSION_EXPIRED: '登录会话已过期，请重新登录。',
    AUTHENTICATION_REQUIRED: '请先登录。',
    SCHOOL_REAUTHENTICATION_REQUIRED: '学校会话已过期或失效，请重新登录后再查询。',
    SCHOOL_SESSION_REJECTED: '学校会话被拒绝，请重新登录。',
    PROJECT_SELECTION_REQUIRED: '请在上方填写你有权访问的教学项目 ID。',
    SEMESTER_SELECTION_REQUIRED: '请填写有效的学期 ID。',
    SCHOOL_TIMEOUT: '学校服务响应超时，请稍后手动重试。',
    SCHOOL_RATE_LIMITED: '查询过于频繁，请稍后手动重试。',
    SCHOOL_READ_RESPONSE_INVALID: '学校返回的数据与已确认结构不一致，无法安全展示。',
    SCHOOL_BUILDING_DATA_INCOMPLETE: '学校没有返回完整的教学楼数据。',
    CLASSROOM_RESPONSE_INVALID: '学校返回的教室日期、节次数或数据结构不符合已确认规则，无法安全判断空闲。',
    INVALID_REQUEST: '请检查学期和教学项目等输入参数。',
    INVALID_ACADEMIC_PARAMETERS: '请检查学期和教学项目等输入参数。',
    SCHOOL_UNAVAILABLE: '学校服务暂时不可用。'
};

/** Creates text-only elements without interpreting school data as HTML.
 * @param {string} tag element type
 * @param {unknown} text displayed value
 * @returns {HTMLElement} safe DOM element
 */
function element(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text === null ? '未知' : String(text);
    return node;
}

/** Updates controls from the memory-only login and active request.
 * @returns {void} mutates control state
 */
function controls() {
    document.querySelector('#submit').disabled = Boolean(pending);
    for (const node of document.querySelectorAll('[data-auth]')) node.disabled = !accessToken || Boolean(pending);
    const activityId = document.querySelector('#second-activity-id');
    document.querySelector('#second-detail').disabled = !accessToken || Boolean(pending) || !activityId.value || !activityId.checkValidity();
    document.querySelector('#logout').disabled = !accessToken;
    document.querySelector('#campus-filter').disabled = !accessToken || Boolean(pending) || !campuses.length;
}

/** Invalidates pending rendering and clears all previous-account results.
 * @returns {void} aborts requests and clears credentials and visible personal data
 */
function clearSession() {
    generation += 1;
    if (pending) pending.abort();
    pending = null;
    accessToken = null;
    document.querySelector('#second-login').reset();
    document.querySelector('#second-student').value = '';
    document.querySelector('#second-activity-id').value = '';
    campuses = [];
    document.querySelector('#courses').replaceChildren();
    document.querySelector('#campus-filter').replaceChildren(new Option('全部校区', ''));
    document.querySelector('#semester-options').replaceChildren();
    document.querySelector('#building-options').replaceChildren();
    for (const id of ['building', 'date', 'start', 'end', 'floor', 'capacity', 'type']) document.querySelector('#availability-' + id).value = '';
    document.querySelector('#holiday-semester').value = '';
    for (const section of sections) {
        document.querySelector('#' + section + '-result').replaceChildren();
        document.querySelector('#' + section + '-status').textContent = '登录后可查询。';
    }
    controls();
}

/** Builds an optional project query without an account selector.
 * @returns {URLSearchParams} validated query
 * @throws {Error} on invalid project input
 */
function projectQuery() {
    const query = new URLSearchParams();
    const project = document.querySelector('#project').value.trim();
    if (project && !/^[A-Za-z0-9_-]{1,32}$/.test(project)) throw new Error('教学项目 ID 格式不正确。');
    if (project) query.set('bizTypeId', project);
    return query;
}

/** Performs one same-origin request with the current in-memory bearer.
 * @param {string} path fixed local API path
 * @param {AbortSignal} signal cancellation on logout/account change
 * @param {object} options optional fetch method/body
 * @returns {Promise<unknown>} decoded response
 * @throws {Error} safe failure with status and code; no original response is exposed
 */
async function request(path, signal, options = {}) {
    const response = await fetch(path, {
        ...options, signal, cache: 'no-store', credentials: 'omit',
        headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) }
    });
    if (response.status === 204 && response.ok) return null;
    let data;
    try {
        data = await response.json();
    } catch {
        throw new Error('本地服务返回了无法解析的响应，请检查服务状态。');
    }
    if (!response.ok) {
        const schoolReason = options.method === 'POST' && /\/(enroll|cancel)$/.test(path) && data.code === 'SECOND_CLASSROOM_BUSINESS' && data.message && data.message !== 'Second classroom request unavailable or rejected' ? data.message : null;
        const error = new Error(schoolReason || errors[data.code] || '请求失败（HTTP ' + response.status + '），请稍后手动重试。');
        error.code = data.code;
        error.httpStatus = response.status;
        throw error;
    }
    return data;
}

/** Serializes explicit actions and ignores late errors after session changes.
 * @param {HTMLElement} target status area
 * @param {function(AbortSignal): Promise<void>} action explicit user-triggered work
 * @returns {Promise<void>} updates status/controls; expired sessions clear private results
 */
async function perform(target, action) {
    if (pending) return;
    const version = generation;
    const controller = new AbortController();
    pending = controller;
    controls();
    target.textContent = '正在查询，请稍候…';
    try {
        await action(controller.signal);
    } catch (error) {
        if (version !== generation || error.name === 'AbortError') return;
        const message = error.message && !(error instanceof TypeError) ? error.message : '本地服务暂时不可用，请检查启动状态。';
        if (error.httpStatus === 401 || ['SCHOOL_REAUTHENTICATION_REQUIRED', 'SCHOOL_SESSION_REJECTED'].includes(error.code)) {
            clearSession();
            status.textContent = message;
        }
        target.textContent = message;
    } finally {
        if (pending === controller) pending = null;
        controls();
    }
}

/** Renders a scrollable table from mapped values.
 * @param {HTMLElement} parent output area
 * @param {string[]} headings column labels
 * @param {Array<Array<unknown>>} rows text-only cells
 * @returns {void} appends a table
 */
function renderTable(parent, headings, rows) {
    const table = element('table');
    const head = element('tr');
    for (const heading of headings) head.append(element('th', heading));
    const thead = element('thead');
    thead.append(head);
    table.append(thead);
    const body = element('tbody');
    for (const values of rows) {
        const row = element('tr');
        for (const value of values) row.append(element('td', value));
        body.append(row);
    }
    table.append(body);
    const scroll = element('div');
    scroll.className = 'scroll';
    scroll.append(table);
    parent.append(scroll);
}

/** Preserves opaque nested structures without guessing school field meanings.
 * @param {HTMLElement} parent output area
 * @param {string} title label
 * @param {unknown} data original mapped JSON
 * @param {boolean} open whether initially expanded
 * @returns {void} appends safe formatted JSON preserving hierarchy
 */
function details(parent, title, data, open = false) {
    const node = element('details');
    node.open = open;
    node.append(element('summary', title), element('pre', JSON.stringify(data ?? null, null, 2)));
    parent.append(node);
}

/** Shows backend conversion evidence without coercing unknowns to zero or false.
 * @param {object|null} value mapped decimal/boolean
 * @returns {string} original text with conversion status
 */
function scalar(value) {
    if (!value || value.status === 'MISSING') return '未知（未返回）';
    if (value.status !== 'PARSED') return (value.rawText ?? '未知') + '（无法转换，保留原文）';
    if (typeof value.value === 'boolean') return value.value ? '是' : '否';
    return value.rawText ?? String(value.value);
}

/** Renders IDs and codes independently, filtering already loaded campuses.
 * @returns {void} updates the view without school requests
 */
function renderCampuses() {
    const result = document.querySelector('#campus-result');
    result.replaceChildren();
    const selected = document.querySelector('#campus-filter').value;
    for (const campus of campuses) {
        if (selected && campus.id !== selected) continue;
        result.append(element('h3', campus.name), element('p', '校区 ID：' + campus.id + ' · 编码：' + campus.code));
        if (!campus.buildingsAvailable) result.append(element('p', '学校未返回教学楼列表，数据完整性未知。'));
        else if (!campus.buildings.length) result.append(element('p', '学校返回的教学楼列表为空。'));
        else renderTable(result, ['教学楼', 'ID', '编码'], campus.buildings.map(buildingRow));
    }
}

/** @param {object} building mapped building @returns {unknown[]} table row */
function buildingRow(building) {
    return [building.name, building.id, building.code];
}

/** @param {object} course mapped plan course @returns {unknown[]} table row */
function planRow(course) {
    return [course.courseCode, course.courseName, scalar(course.credits), scalar(course.period), scalar(course.compulsory), typeof course.remark === 'string' ? course.remark : JSON.stringify(course.remark)];
}

/** @param {object} lesson mapped grade @returns {unknown[]} table row */
function gradeRow(lesson) {
    return [lesson.courseCode, lesson.courseName, scalar(lesson.credits), scalar(lesson.gp), lesson.scoreText, scalar(lesson.numericScore), scalar(lesson.passed)];
}

/** Loads one selected feature, never bulk-fetching or polling.
 * @param {string} kind page-bound feature name
 * @returns {Promise<void>} renders only the selected result or error
 */
async function loadFeature(kind) {
    if (!accessToken || pending) return;
    const section = { campuses: 'campus', plan: 'plan', semesters: 'holiday', holidays: 'holiday', grades: 'grade' }[kind];
    const target = document.querySelector('#' + section + '-status');
    const result = document.querySelector('#' + section + '-result');
    result.replaceChildren();
    if (kind === 'campuses') {
        campuses = [];
        document.querySelector('#campus-filter').replaceChildren(new Option('全部校区', ''));
    }
    /** @param {AbortSignal} signal cancellation token @returns {Promise<void>} renders only the active session */
    async function load(signal) {
        const version = generation;
        const query = kind === 'campuses' ? new URLSearchParams() : projectQuery();
        if (kind === 'holidays') {
            const semester = document.querySelector('#holiday-semester').value.trim();
            if (!/^[A-Za-z0-9_-]{1,32}$/.test(semester)) throw new Error('请先读取可用学期，或填写有效的假期查询学期 ID。');
            query.set('semesterId', semester);
        }
        const paths = { campuses: '/api/v1/classrooms/campuses', plan: '/api/v1/academic/plan/me', semesters: '/api/v1/academic/semesters', holidays: '/api/v1/academic/calendar/holidays', grades: '/api/v1/academic/grades/me' };
        const data = await request(paths[kind] + (query.size ? '?' + query : ''), signal);
        if (version !== generation) return;
        if (kind === 'campuses') {
            campuses = data;
            const buildings = document.querySelector('#building-options');
            buildings.replaceChildren();
            for (const campus of data) for (const building of campus.buildings) buildings.append(new Option(campus.name + ' / ' + building.name, building.id));
            for (const campus of data) document.querySelector('#campus-filter').append(new Option(campus.name + '（' + campus.id + '）', campus.id));
            renderCampuses();
            target.textContent = data.length ? '已读取 ' + data.length + ' 个校区。' : '学校返回的校区列表为空。';
        } else if (kind === 'plan') {
            result.append(element('h3', data.name ?? '未返回方案名称'));
            result.append(element('p', '方案类型：' + (data.planType ?? '未知') + '。课程的必修标记与备注需一起查看；不累计父子分组学分。'));
            if (data.courseTree) renderPlanGroups(result, data.courseTree);
            details(result, '课程分组树（保留学校字段与层级）', data.courseGroups, !data.courseTree);
            if (data.courses.length) renderTable(result, ['课程编码', '课程', '计划学分', '学时', '必修', '备注'], data.courses.map(planRow));
            else result.append(element('p', '课程数组为空；请同时查看上方分组树。'));
            renderCourseLinks(result, data.courses);
            result.append(element('h3', '替代课程'));
            if (Array.isArray(data.majorCourseSubstitutions) && Array.isArray(data.studentCourseSubstitutions)
                    && !data.majorCourseSubstitutions.length && !data.studentCourseSubstitutions.length) result.append(element('p', '暂无替代课程'));
            else details(result, '替代课程返回数据（关系字段尚未确认）', { major: data.majorCourseSubstitutions, student: data.studentCourseSubstitutions });
            details(result, '方案类型及其他结构（字段含义尚未全部确认）', { planType: data.planType, contexts: data.contexts, majorCourseSubstitutions: data.majorCourseSubstitutions, studentCourseSubstitutions: data.studentCourseSubstitutions });
            const detail = element('div');
            detail.id = 'course-detail-result';
            result.append(detail);
            target.textContent = '培养方案读取成功。';
        } else if (kind === 'semesters') {
            const options = document.querySelector('#semester-options');
            options.replaceChildren();
            for (const id of data.semesterIds) options.append(new Option(id, id));
            document.querySelector('#holiday-semester').value = data.currentSemesterId ?? '';
            target.textContent = '已读取 ' + data.semesterIds.length + ' 个学期 ID。' + (data.currentSemesterId ? '已填入当前学期，可修改后查询假期。' : '未返回当前学期，请手动选择。');
        } else if (kind === 'holidays') {
            target.textContent = data.length ? '学校返回 ' + data.length + ' 项数据；非空字段契约尚待确认。' : '查询成功：学校返回空数组 []，没有返回假期记录。';
            details(result, '学校返回的假期数据', data, true);
        } else if (kind === 'grades') {
            result.append(element('p', '学校返回总学分：' + scalar(data.totalCredits) + ' · 总绩点字段：' + scalar(data.totalGp) + '（不自行推算）'));
            for (const semester of data.semesters) {
                result.append(element('h3', '学期 ' + (semester.code ?? '未知') + '（ID：' + (semester.id ?? '未知') + '）'));
                result.append(element('p', '学期学分：' + scalar(semester.credits) + ' · 学期绩点字段：' + scalar(semester.gp)));
                if (semester.lessons.length) renderTable(result, ['课程编码', '课程', '学分', '绩点', '成绩原文', '数值解析', '通过'], semester.lessons.map(gradeRow));
                else result.append(element('p', '该学期课程成绩为空。'));
                for (const lesson of semester.lessons) details(result, (lesson.courseName ?? lesson.courseCode ?? '课程') + '：成绩构成（学校原始结构）', lesson.examGrades);
            }
            target.textContent = data.semesters.length ? '已读取 ' + data.semesters.length + ' 个学期的成绩。' : '查询成功：学校未返回学期成绩记录。';
        }
    }
    await perform(target, load);
}

/** Logs in or resyncs once, immediately clearing the password field.
 * @param {SubmitEvent|null} event login submission if any
 * @param {boolean} reuse whether to reuse the school session
 * @returns {Promise<void>} shows sync status; sync-only failure does not disable reads
 */
async function send(event, reuse = false) {
    if (event) event.preventDefault();
    if (pending) return;
    if (!reuse) clearSession();
    document.querySelector('#courses').replaceChildren();
    const payload = reuse ? {} : { studentId: document.querySelector('#student').value, password: document.querySelector('#password').value };
    for (const [id, key] of [['start', 'startDate'], ['end', 'endDate'], ['semester', 'semesterId'], ['project', 'bizTypeId']]) {
        const value = document.querySelector('#' + id).value.trim();
        if (value) payload[key] = value;
    }
    const body = JSON.stringify(payload);
    if (!reuse) payload.password = '';
    document.querySelector('#password').value = '';
    /** @param {AbortSignal} signal cancellation token @returns {Promise<void>} updates active login and sync */
    async function authenticate(signal) {
        const version = generation;
        const envelope = await request(reuse ? '/api/v1/schedule/sync' : '/api/v1/auth/login', signal, { method: 'POST', body });
        if (version !== generation) return;
        if (!reuse && envelope.accessToken) {
            accessToken = envelope.accessToken;
            document.querySelector('#second-student').value = payload.studentId;
            document.querySelector('#second-status').textContent = '应用登录成功。可登录第二课堂，或检查已有授权。';
        }
        const data = envelope.scheduleSync || envelope;
        if (!data.synced) {
            if (['SCHOOL_REAUTHENTICATION_REQUIRED', 'SCHOOL_SESSION_REJECTED', 'SESSION_EXPIRED'].includes(data.code)) clearSession();
            status.textContent = (accessToken ? '登录成功，可使用下方查询。课表同步未完成：' : '登录未完成：') + (errors[data.code] || '请检查输入与学校服务状态。');
            return;
        }
        status.textContent = '登录有效。课表同步完成：新增 ' + data.sync.inserted + '，更新 ' + data.sync.updated + '，未变化 ' + data.sync.unchanged + '。可使用下方教务查询。';
        for (const course of data.courses) {
            const row = element('tr');
            for (const value of [course.date, course.startTime + '–' + course.endTime, course.courseName, (course.rooms || []).map(placeName).join(' / '), (course.teachers || []).map(placeName).join(' / ')]) row.append(element('td', value));
            document.querySelector('#courses').append(row);
        }
    }
    await perform(status, authenticate);
}

/** @param {object} item room or teacher @returns {string} observed display name */
function placeName(item) {
    return item.name || '';
}

/** @param {HTMLElement} parent output @param {object[]} groups typed tree @returns {void} renders groups without summing credits */
function renderPlanGroups(parent, groups) {
    for (const group of groups) {
        const node = element('details');
        node.open = true;
        node.append(element('summary', (group.name ?? '未命名类别') + ' · 计划学分 ' + scalar(group.credits)));
        node.append(element('p', '类别：' + (group.courseTypeName ?? '未知') + ' · 备注：' + (group.remark ?? '未提供')));
        if (group.courses.length) renderTable(node, ['课程编码', '课程', '计划学分', '学时', '必修标记', '备注'], group.courses.map(planRow));
        renderCourseLinks(node, group.courses);
        renderPlanGroups(node, group.groups);
        parent.append(node);
    }
}

/** @param {HTMLElement} parent output @param {object[]} courses own mapped courses @returns {void} adds explicit detail buttons */
function renderCourseLinks(parent, courses) {
    for (const course of courses) {
        if (course.id == null) continue;
        const button = element('button', (course.courseName ?? '课程') + ' · 详情（ID ' + course.id + '）');
        button.type = 'button';
        button.dataset.auth = '';
        /** @returns {void} requests only the explicitly selected course */
        button.addEventListener('click', function onDetail() { void loadCourseDetail(String(course.id)); });
        parent.append(button);
    }
}

/** @param {string} id plan-course identifier @returns {Promise<void>} requests server-authorized detail with no client-supplied plan type */
async function loadCourseDetail(id) {
    if (!accessToken || pending) return;
    const result = document.querySelector('#course-detail-result');
    const target = document.querySelector('#plan-status');
    result.replaceChildren();
    /** @param {AbortSignal} signal session cancellation @returns {Promise<void>} renders only the current session */
    async function load(signal) {
        const version = generation;
        const query = projectQuery();
        const data = await request('/api/v1/academic/plan/courses/' + encodeURIComponent(id) + '/detail' + (query.size ? '?' + query : ''), signal);
        if (version !== generation) return;
        result.append(element('h3', '课程详情 · ID ' + id));
        renderDetailNodes(result, data);
        target.textContent = data.length ? '课程详情读取成功。' : '学校返回的课程详情为空。';
    }
    await perform(target, load);
}

/** @param {HTMLElement} parent output @param {object[]} nodes recursive detail nodes @returns {void} renders text and preserves unknown content safely */
function renderDetailNodes(parent, nodes) {
    for (const node of nodes) {
        const item = element('details');
        item.open = true;
        item.append(element('summary', node.title ?? '未命名详情'));
        if (node.type === 'list' && Array.isArray(node.content)) renderDetailNodes(item, node.children);
        else if (!node.contentPresent) item.append(element('p', '未提供内容'));
        else if (typeof node.content === 'string') item.append(element('p', node.content));
        else details(item, '返回内容（类型：' + (node.type ?? '未知') + '）', node.content, true);
        parent.append(item);
    }
}

/** Queries one building/day on explicit action, preserving unknown occupancy separately.
 * @returns {Promise<void>} renders free candidates or all-day states with freshness information
 */
async function loadAvailability() {
    if (!accessToken || pending) return;
    const target = document.querySelector('#availability-status');
    const result = document.querySelector('#availability-result');
    result.replaceChildren();
    /** @param {AbortSignal} signal logout cancellation @returns {Promise<void>} loads one selected building/day */
    async function load(signal) {
        const version = generation;
        const query = new URLSearchParams();
        for (const [id, field] of [['building', 'buildingId'], ['date', 'date'], ['start', 'startUnit'], ['end', 'endUnit'], ['floor', 'floor'], ['capacity', 'minCapacity'], ['type', 'roomType']]) {
            const input = document.querySelector('#availability-' + id);
            if (!input.checkValidity()) throw new Error('请检查节次范围、日期和容量输入。');
            if (input.value.trim()) query.set(field, input.value.trim());
        }
        if (!query.has('buildingId') || !query.has('date')) throw new Error('请选择教学楼 ID 和查询日期。');
        if (query.has('endUnit') && (!query.has('startUnit') || Number(query.get('endUnit')) < Number(query.get('startUnit')))) throw new Error('结束节次必须大于或等于开始节次。');
        const data = await request('/api/v1/classrooms/availability?' + query, signal);
        if (version !== generation) return;
        const labels = { AVAILABLE: '空闲', OCCUPIED: '非空闲', MIXED: '部分节次空闲', UNKNOWN: '未知' };
        result.append(element('p', data.notice));
        result.append(element('p', '日期：' + data.date + ' · 教学楼 ID：' + data.buildingId + ' · 查询时间：' + new Date(data.queriedAt).toLocaleString('zh-CN', { timeZone: data.timezone }) + '（' + data.timezone + '）'));
        if (!data.semanticsVerified) result.append(element('p', '占用编码语义未确认，所有状态按未知展示。'));
        if (!data.timeMappingVerified) result.append(element('p', '节次时间映射未确认，仅展示节次编号。'));
        const rows = [];
        for (const entry of [...data.rooms, ...data.unknownRooms]) {
            const free = [];
            for (const unit of entry.freeUnits) free.push('第 ' + unit.unit + ' 节' + (unit.start && unit.end ? ' ' + unit.start.slice(0, 5) + '–' + unit.end.slice(0, 5) : ''));
            rows.push([entry.room.name, entry.room.floor, entry.room.capacity, entry.room.type, labels[entry.status] || '未知', free.join('；') || (entry.status === 'UNKNOWN' ? '无法判定' : '无'), entry.room.occupyUnits]);
        }
        if (rows.length) renderTable(result, ['教室', '楼层', '容量', '类型', '查询范围状态', '全天空闲节次与时间', '原始编码'], rows);
        target.textContent = data.dataStatus === 'EMPTY' ? '学校未返回教室数据，无法判断空闲。'
            : (data.startUnit == null ? '全天状态已读取。' : '指定范围候选空闲教室：' + data.rooms.length + ' 间。')
                + '学校返回 ' + data.observedRoomCount + ' 间；筛选范围内状态未知 ' + data.unknownRooms.length + ' 间；因筛选字段缺失排除 ' + data.excludedUnknownMetadata + ' 间。';
    }
    await perform(target, load);
}

/** Clears local data immediately, then revokes the captured server session.
 * @returns {Promise<void>} reports logout failure without restoring private data
 */
async function logout() {
    const token = accessToken;
    clearSession();
    form.reset();
    const version = generation;
    status.textContent = '页面数据已清除，正在退出会话…';
    try {
        const response = await fetch('/api/v1/auth/logout', { method: 'POST', cache: 'no-store', credentials: 'omit', headers: { Authorization: 'Bearer ' + token } });
        if (!response.ok && response.status !== 401) throw new Error('logout failed');
        if (version === generation) status.textContent = '已退出会话，页面个人数据已清除。';
    } catch {
        if (version === generation) status.textContent = '页面数据已清除，但服务端退出未确认。请关闭页面并检查本地服务。';
    }
}

/** @param {SubmitEvent} event explicit login @returns {void} starts one login */
form.addEventListener('submit', function onLogin(event) { void send(event); });
/** @returns {void} starts one explicit sync */
document.querySelector('#resync').addEventListener('click', function onSync() { void send(null, true); });
/** @returns {void} clears and revokes the session */
document.querySelector('#logout').addEventListener('click', function onLogout() { void logout(); });
document.querySelector('#campus-filter').addEventListener('change', renderCampuses);
document.querySelector('#load-availability').addEventListener('click', loadAvailability);
for (const kind of ['campuses', 'plan', 'semesters', 'holidays', 'grades']) {
    /** @returns {void} queries only the explicitly selected feature */
    document.querySelector('#load-' + kind).addEventListener('click', function onRead() { void loadFeature(kind); });
}

/** Displays a second-classroom decimal without replacing missing values with zero.
 * @param {object|null} value mapped decimal with raw/value/status
 * @returns {string} human-readable original value
 */
function secondDecimal(value) {
    return value?.raw == null || value.raw === '' ? '未提供' : value.raw;
}

/** Displays only text and safe tables; rich school content never becomes active HTML.
 * @param {string} kind selected feature
 * @param {object|Array|null} data mapped backend DTO
 * @param {HTMLElement} result output container
 * @returns {void} replaces the current feature result
 */
function renderSecond(kind, data, result) {
    const titles = { login: '授权成功', me: '个人信息', activities: '活动列表', detail: '活动详情', organizations: '组织机构', transcript: '我的成绩单', rankings: '排行榜', self: '我的排名', config: '学校配置' };
    result.append(element('h3', titles[kind] || '查询结果'));
    if (data && Array.isArray(data.list)) {
        result.append(element('p', '第 ' + data.pageNum + ' 页 · 返回 ' + data.list.length + ' 条 · 总计 ' + data.total + ' 条'));
        if (!data.list.length) result.append(element('p', '暂无记录。'));
    }
    const rows = [];
    if (kind === 'activities' || kind === 'my-activities') {
        for (const item of data.list) rows.push([item.id, item.name, item.fields?.organizationName ?? item.organizationName, item.hours, JSON.stringify(item.activityStatus ?? item.status)]);
        renderTable(result, ['活动 ID', '名称', '组织', '学时字段', '学校状态原值', '操作'], rows);
        const tableRows = result.querySelectorAll('tbody tr');
        for (let index = 0; index < data.list.length; index += 1) {
            const item = data.list[index];
            const cell = element('td');
            const button = element('button', '查看详情');
            button.type = 'button';
            button.dataset.auth = '';
            button.setAttribute('aria-label', '查看详情：' + item.name);
            /** @returns {void} opens exactly the activity ID returned by this list row */
            button.addEventListener('click', function openActivityDetail() {
                if (!accessToken || pending) return;
                document.querySelector('#second-activity-id').value = String(item.id);
                void secondAction(kind === 'my-activities' ? 'participant' : 'detail');
            });
            cell.append(button);
            tableRows[index].append(cell);
        }
    } else if (kind === 'transcript') {
        for (const item of data.list) rows.push([item.classifyName, item.name, item.minHours, secondDecimal(item.rtHours), item.minScore, secondDecimal(item.rtScore), item.isQualified === 1 ? '达标' : item.isQualified === 0 ? '未达标' : '未知']);
        renderTable(result, ['分类', '要求', '最低学时', '当前学时', '最低成绩', '当前成绩', '平台达标标志'], rows);
    } else if (kind === 'rankings' || kind === 'self') {
        for (const item of kind === 'self' ? [data] : data.list) rows.push([item.rownum, item.name, item.studentCode, item.score, item.hours, item.className, item.majorName]);
        renderTable(result, ['排名', '姓名', '学号', '成绩', '学时', '班级', '专业'], rows);
    } else if (kind === 'organizations') {
        for (const item of data) rows.push([item.id, item.name, item.natureName, JSON.stringify(item.nature), JSON.stringify(item.level)]);
        renderTable(result, ['组织 ID', '名称', '类别名称', '类别原值', '层级原值'], rows);
        if (!data.length) result.append(element('p', '暂无组织记录。'));
    } else if (kind === 'login' || kind === 'me') {
        const user = data.user || data;
        renderTable(result, ['学号', '姓名', '学院', '专业', '班级', '年级'], [[user.studentCode, user.name, user.collegeName, user.majorName, user.className, user.grade]]);
    } else if (kind === 'detail') {
        result.append(element('h4', data.name), element('p', data.introduce ?? '未提供活动介绍。'));
        result.append(element('p', '学时字段：' + (data.hours ?? '未提供') + '；credit 字段：' + (data.credit ?? '未提供') + '（不代表已获得学分）'));
    }
    if (kind === 'notices') {
        renderTable(result, ['通知', '时间（上海）', '已读原值', '关联标识'], data.list.map(item => [item.content, secondTime(item.ctime), item.isRead, item.extras?.jumpInfo]));
        result.append(element('p', '关联标识已保留；jumpInfo 对应的业务类型尚未确认，暂不猜测跳转地址。'));
    }
    if (kind === 'unread') result.append(element('p', '未读通知：' + data.unReadCount));
    if (kind === 'integrity') {
        result.append(element('p', '当前诚信值：' + (data.profile.credit ?? '未提供') + '；黑名单状态：学校尚未提供可验证的状态字段。'));
        renderTable(result, ['等级','最低值','最高值','最少违规','最多违规'], data.rules.map(item => [item.grade,item.minScore,item.maxScore,item.minViolateNumber,item.maxViolateNumber]));
    }
    if (kind === 'participant') result.append(element('p', '报名状态原值：' + JSON.stringify(data.applyStatus) + '；取消状态原值：' + JSON.stringify(data.cancelStatus) + '（不推断审核完成）'));
    if (kind === 'detail') {
        const f=data.fields || {};
        renderTable(result,['组织','地点','开始','结束','报名截止','人数限制'],[[f.organizationName,f.address,secondTime(f.startTime),secondTime(f.endTime),secondTime(f.enrollEndTime),f.peopleLimit]]);
        for (const item of Array.isArray(f.attachment) ? f.attachment : []) {
            // Attachment object schema is unverified; only literal URL strings can safely be opened.
            if (typeof item !== 'string') continue;
            try { const url=new URL(item); if (!['https:','http:'].includes(url.protocol)) continue;
                const link=element('a','打开附件'); link.href=url.href; link.target='_blank'; link.rel='noopener noreferrer'; result.append(link);
            } catch { /* Raw attachment remains visible below. */ }
        }
    }
    details(result, '查看完整业务响应' , data, kind === 'config');
}

/** Issues one explicit read/login/disconnect action using existing application authentication.
 * @param {string} kind fixed UI action
 * @returns {Promise<void>} updates only the current account; clears password immediately
 */
async function secondAction(kind) {
    if (!accessToken || pending) return;
    if (kind === 'enroll' || kind === 'cancel') { await secondMutation(kind); return; }
    const target = document.querySelector('#second-status');
    const result = document.querySelector('#second-result');
    let loginBody;
    if (kind === 'login') {
        if (!document.querySelector('#second-login').reportValidity()) return;
        loginBody = JSON.stringify({ studentCode: document.querySelector('#second-student').value, password: document.querySelector('#second-password').value });
        document.querySelector('#second-password').value = '';
    }
    result.replaceChildren();
    /** @param {AbortSignal} signal application logout cancellation @returns {Promise<void>} makes one bounded request and renders DTO */
    async function run(signal) {
        const version = generation;
        const query = new URLSearchParams();
        let path = { login: 'auth/login', disconnect: 'auth/session', self: 'rankings/self', unread: 'notices/unread' }[kind] || kind;
        if (['activities', 'transcript', 'rankings', 'my-activities', 'notices', 'appeals'].includes(kind)) {
            for (const [id, name] of [['page', 'pageNum'], ['size', 'pageSize']]) {
                const input = document.querySelector('#second-' + id);
                if (!input.value || !input.checkValidity()) throw new Error('请填写有效页码和每页条数（1–100）。');
                query.set(name, input.value);
            }
        }
        if (kind === 'activities') {
            query.set('search', document.querySelector('#second-search').value.trim());
            const classify=document.querySelector('#second-classify').value;
            const organization=document.querySelector('#second-organization').value.trim();
            const date=document.querySelector('#second-date').value;
            if(classify) query.set('classifyId', classify);
            if(organization) query.set('organizationName', organization);
            if(date) query.set('activityTime', String(Date.parse(date+'T00:00:00+08:00')));
        }
        if(kind === 'my-activities') query.set('category', document.querySelector('#second-category').value);
        if (kind === 'transcript') query.set('scoreStatus', '0');
        if (kind === 'rankings' || kind === 'self') query.set('level', document.querySelector('#second-level').value);
        if (['detail','participant','preflight'].includes(kind)) {
            const id = document.querySelector('#second-activity-id');
            if (!id.value || !id.checkValidity()) throw new Error('请先填写活动列表中的活动 ID。');
            path = 'activities/' + encodeURIComponent(id.value) + (kind === 'detail' ? '' : '/' + kind);
        }
        const options = kind === 'login' ? { method: 'POST', body: loginBody } : kind === 'disconnect' ? { method: 'DELETE' } : {};
        let data;
        try {
            data = await request('/api/v1/second-classroom/' + path + (query.size ? '?' + query : ''), AbortSignal.any([signal, AbortSignal.timeout(20000)]), options);
        } catch (error) {
            if (error.name === 'TimeoutError') throw new Error('第二课堂查询超时，请稍后手动重试。');
            throw error;
        } finally { loginBody = null; }
        if (version !== generation) return;
        if (kind === 'disconnect') {
            document.querySelector('#second-password').value = '';
            target.textContent = '已删除本地第二课堂授权。学校端 JWT 未撤销；应用登录仍有效。';
            return;
        }
        renderSecond(kind, data, result);
        target.textContent = kind === 'login' ? '第二课堂授权成功，可以查询个人成绩和排名。' : '查询完成。数据来自本次学校响应。';
    }
    await perform(target, run);
}

/** @param {SubmitEvent} event explicit second classroom login @returns {void} prevents browser form navigation */
document.querySelector('#second-login').addEventListener('submit', function secondLogin(event) {
    event.preventDefault();
    void secondAction('login');
});
for (const button of document.querySelectorAll('[data-second]')) {
    /** @returns {void} dispatches a fixed action without arbitrary URLs */
    button.addEventListener('click', function secondRead() { void secondAction(button.dataset.second); });
}

/** @returns {void} enables manual detail lookup only when an activity ID is valid */
document.querySelector('#second-activity-id').addEventListener('input', controls);

/** @param {unknown} value millisecond epoch @returns {string} Asia/Shanghai display preserving unknown values */
function secondTime(value) {
    if(typeof value !== 'number' || !Number.isFinite(value)) return value == null ? '未提供' : String(value);
    return new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
}
/** @param {string} kind enroll or cancel @returns {Promise<void>} confirmed single POST then state/list refresh, never automatic retry */
async function secondMutation(kind) {
    const target=document.querySelector('#second-status'), result=document.querySelector('#second-result');
    const input=document.querySelector('#second-activity-id');
    if(!input.value || !input.checkValidity()) { target.textContent='请先选择有效活动 ID。'; return; }
    const id=input.value, version=generation;
    /** @param {AbortSignal} signal logout cancellation @returns {Promise<void>} performs one explicitly confirmed mutation */
    async function run(signal) {
        const base='/api/v1/second-classroom/activities/'+encodeURIComponent(id);
        result.replaceChildren();
        if(kind==='enroll') {
            const conditions=await request(base+'/preflight',signal);
            if(version!==generation) return;
            renderSecond('preflight',conditions,result);
            if(!window.confirm('报名活动：'+conditions.activity.name+'\n本人信息：'+JSON.stringify(conditions.student)+'\n报名条件：'+JSON.stringify(conditions.activity.fields)+'\n最终资格由学校校验。确认提交报名？')) return;
        } else if(!window.confirm('确认申请取消活动 '+id+' 的报名？申请受理不等于审核完成。')) return;
        const reason=kind==='cancel'?window.prompt('取消原因（可留空）',''):'';
        if(reason===null || version!==generation) return;
        let data;
        try { data=await request(base+'/'+kind,AbortSignal.any([signal,AbortSignal.timeout(65000)]),{method:'POST',body:JSON.stringify({requestId:crypto.randomUUID(),confirmed:true,personMaterial:[],applyInfo:reason})}); }
        catch(error) { if(['TimeoutError','TypeError'].includes(error.name)) throw new Error('提交结果未知，请查询参与状态；不要重复提交。'); throw error; }
        if(version!==generation) return;
        result.replaceChildren(); details(result,'学校操作结果和参与状态',data,true);
        target.textContent=data.submission==='UNKNOWN'?'提交结果未知，请先核实参与状态。':data.refreshError?'学校已受理，但状态刷新失败，请稍后查询参与状态。':'学校已受理申请；请以返回的参与状态为准，取消审核结果尚不能推断。';
        try {
            const mine=await request('/api/v1/second-classroom/my-activities?pageNum=1&pageSize=10&category=all',signal);
            if(version===generation) renderSecond('my-activities',mine,result);
        } catch { if(version===generation) result.append(element('p','我的活动刷新失败，请手动查询；不会重复提交操作。')); }
    }
    await perform(target,run);
}
