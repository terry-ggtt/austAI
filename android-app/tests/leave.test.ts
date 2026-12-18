import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api';
import { chat, cpdailyLeaveDetail, cpdailyUnreported, integrations, restoreLeaveForm, type LeaveDraftAction } from '../src/contracts';
import { chooseLeaveReason, expandLeaveReason, formatLeaveDuration, leaveApproverId,
  leaveReasonShortcuts, leaveReportRule, leaveStatus, selectLeaveType } from '../src/cpdailyPresentation';

test('separates campus approval, actual leave progress and the server permission to report', () => {
  const detail = {
    leave: { id: 'sample-1', type: '校内请假', status: '2', actStatus: '7', start: '', end: '', reason: '' },
    reportStatus: '', reportHint: '', reportPlaces: [], approvalSteps: [], canReport: true, out: false,
    reportScope: 'REQUIRED', reportRule: 'SELF',
  };
  const parsed = cpdailyLeaveDetail.parse(detail);
  assert.equal(leaveStatus(parsed.leave).text, '销假逾期');
  assert.ok(leaveStatus(parsed.leave).overdue);
  assert.equal(parsed.leave.actualPeriod, '');
  assert.equal(leaveReportRule(parsed), '离校、非离校请假需要销假');
  assert.equal(parsed.canReport, true);
  assert.equal(cpdailyLeaveDetail.parse({ ...detail, canReport: undefined }).canReport, false);
  assert.equal(leaveReportRule({ ...parsed, reportScope: 'OUT_ONLY' }), '仅离校请假需要销假');
  assert.equal(leaveReportRule({ ...parsed, reportScope: 'UNKNOWN', reportRule: 'AUTO', autoReport: true }), '学校暂未提供');
  for (const [status, actStatus, text] of [
    ['2', '', '审批通过'], ['7', '', '销假逾期'], ['2', '6', '正在休假中'], ['2', '8', '已完成'],
    ['1', '7', '审批中'], ['3', '7', '已驳回'], ['4', '7', '已完成'], ['10', '7', '逾期自动驳回'],
    ['2', '4', '已驳回'], ['2', '100', '已过期'], ['unknown', '', '状态待核实'],
  ]) assert.equal(leaveStatus({ status, actStatus }).text, text);
  assert.equal(cpdailyUnreported.parse({ items: [], partial: true }).partial, true);
});

test('keeps the selected school approver only while the approval flow still includes them', () => {
  const counselor = { id: 'counselor', name: '测试辅导员', role: '辅导员', counselor: true };
  const other = { id: 'other', name: '测试审批人', role: '审批人', counselor: false };
  const flow = { approvers: [counselor, other], defaultApproverId: '' };
  assert.equal(leaveApproverId(flow), '');
  assert.equal(leaveApproverId(flow, 'other'), 'other');
  assert.equal(leaveApproverId({ ...flow, approvers: [counselor] }, 'other'), 'counselor');
  assert.equal(leaveApproverId({ ...flow, approvers: [] }, 'other'), '');
});

test('reopens the same leave form with new AI fields and preserves its local attachments and CC', () => {
  const source: LeaveDraftAction = { kind: 'DRAFT', active: true, matched_courses: [],
    task_id: '65e1de85-36a3-4ce2-8733-03a634e54511', task_revision: '65e1de85-36a3-4ce2-8733-03a634e54512',
    expires_at: '2099-12-08T16:00:00Z', leave_type: 'IN_CAMPUS', reason: '原始原因' };
  const cc = [{ id: 'teacher1', userId: '1', name: '合成老师', label: '合成老师', personType: 0 }];
  const attachments = ['https://example.test/file.jpg'];
  assert.equal(restoreLeaveForm().includePosition, false);
  assert.equal(restoreLeaveForm(source).includePosition, true);
  const form = { ...restoreLeaveForm(source), includePosition: false, reason: '手动改的原因', type: 85, cc, attachments };
  const saved = { source, form };
  assert.equal(restoreLeaveForm(source, saved), form);
  const update = { ...source, task_revision: '65e1de85-36a3-4ce2-8733-03a634e54513', start: '2030-12-08 14:00' };
  assert.deepEqual(restoreLeaveForm(update, saved), { ...form, start: '2030-12-08 14:00' });
  assert.equal(restoreLeaveForm({ ...update, reason: null }, saved).reason, '');
  const restarted = restoreLeaveForm({ ...update, task_id: '65e1de85-36a3-4ce2-8733-03a634e54514' }, saved);
  assert.deepEqual(restarted.cc, []);
  assert.deepEqual(restarted.attachments, []);
  assert.equal(restarted.includePosition, true);
});

test('uses the assistant draft with counselor, CC people, preview and explicitly confirmed campus submission', async () => {
  const response = {
    answer: '核对表单后确认。', coverage: { status: 'NOT_CHECKED' }, request_id: 'fixture',
    notices: [], citations: [], warnings: [], outcome: 'ACTION', error_code: null,
    authorization_required: null,
    clarification_options: [],
    leave_action: {
      kind: 'DRAFT', leave_type: 'IN_CAMPUS', start: '2030-12-08 14:00', end: '2030-12-08 16:00',
      reason: '测试请假事由，仅用于合成验证', step: 'CONFIRM',
      matched_courses: ['计算机网络（14:00–15:40）'],
    },
  };
  const parsedChat = chat.parse(response);
  assert.equal(parsedChat.authorization_required, null);
  assert.equal(parsedChat.clarification_options.length, 0);
  const action = parsedChat.leave_action;
  assert.equal(chat.parse({ ...response, leave_action: { kind: 'REPORT' } }).leave_action?.kind, 'REPORT');
  const report = chat.parse({ ...response, leave_action: {
    kind: 'REPORT', partial: true, leaves: [{ id: 'lv_1', act_status: '7' }],
  } }).leave_action;
  assert.ok(report?.kind === 'REPORT' && report.partial && report.leaves[0]?.act_status === '7');
  assert.equal(chat.parse({ ...response, leave_action: { kind: 'CHECKIN' } }).leave_action?.kind, 'CHECKIN');
  assert.deepEqual(chat.parse({ ...response, leave_action: { kind: 'RECORDS', pending_withdraw: true } }).leave_action,
    { kind: 'RECORDS', pending_withdraw: true });
  assert.ok(action?.kind === 'DRAFT' && action.start && action.end && action.reason);
  assert.equal('approver_id' in action, false);

  // Verify integrations contract accepts cpdaily status
  const parsedIntegrations = integrations.parse({
    academic: { status: 'CONNECTED' },
    secondClassroom: { status: 'NOT_BOUND' },
    cpdaily: { status: 'CONNECTED', verifiedAt: '2030-12-07T08:00:00Z' },
  });
  assert.equal(parsedIntegrations.cpdaily?.status, 'CONNECTED');

  const paths: string[] = [];
  const review = '65e1de85-36a3-4ce2-8733-03a634e54513';
  const api = createApi({ java: 'https://java.test', agent: 'https://agent.test' }, async (url, init) => {
    const path = new URL(String(url)).pathname;
    paths.push(path);
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic-session');
    if (path === '/api/v1/cpdaily/leave-types') {
      return Response.json([
        { code: 72, name: '离校请假', mustOut: true, reasonMin: 10 },
        { code: 85, name: '校内请假', mustOut: false, reasonMin: 10, maxAttachments: 2 },
      ]);
    }
    if (path === '/api/v1/cpdaily/leave-form-rules') {
      assert.equal(new URL(String(url)).searchParams.get('type'), '85');
      return Response.json({ maxAttachments: 2, attachmentRequired: false, chooseAttendance: false, officialReason: '' });
    }
    if (path === '/api/v1/cpdaily/leave-preview') {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.reason, action.reason);
      assert.equal(body.type, 85);
      assert.equal(body.out, false);
      assert.deepEqual(body.cc.map(({ id, personType }: { id: string; personType: number }) => [id, personType]),
        [['cc_1', 0], ['cc_2', 1]]);
      return Response.json({
        id: review, disclaimer: '', defaultApproverId: 'counselor-1',
        approvers: [{ id: 'counselor-1', name: '张导员', role: '辅导员', counselor: true }],
      });
    }
    if (path === '/api/v1/cpdaily/leave-confirm') {
      assert.deepEqual(JSON.parse(String(init?.body)), { id: review, approverId: 'counselor-1', confirmed: true, disclaimerAccepted: true });
      return Response.json({ id: 'test-receipt', verification: 'PENDING', detail: null });
    }
    if (path === '/api/v1/cpdaily/leaves/unreported') {
      return Response.json({
        items: [{
          leave: { id: 'lv_1', type: '校内请假', status: '2', actStatus: '7', start: '12-08 14:00', end: '12-08 16:00', reason: '合成请假原因不少于十个字' },
          out: false, autoReport: false, reportPlaces: ['安徽理工大学'],
          suggestedLocation: '安徽省淮南市田家庵区泰丰大街168号', suggestedLongitude: '117.033910', suggestedLatitude: '32.559055',
        }],
        presetPlaces: [{ id: 'huainan-east', address: '安徽省淮南市田家庵区泰丰大街168号', longitude: '117.033910', latitude: '32.559055', radius: 800 }],
        ipHint: '已根据当前网络 IP（10.20.30.*）匹配校内销假围栏地址',
      });
    }
    if (path === '/api/v1/cpdaily/leaves/lv_1/report') {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.confirmed, true);
      assert.equal(body.longitude, '10.1234567');
      assert.equal(body.coordSystem, 'WGS84');
      assert.equal(body.accuracyMeters, 12);
      assert.equal(body.capturedAt, '2030-12-08T06:00:00.000Z');
      return Response.json({ id: 'lv_1', status: 'REPORTED' });
    }
    throw new Error('Unexpected path: ' + path);
  });
  api.setSession('synthetic-session');
  const selected = selectLeaveType(await api.cpdailyLeaveTypes(), null, action.leave_type);
  assert.ok(selected);
  assert.equal((await api.cpdailyLeaveFormRules(selected.code)).maxAttachments, 2);
  const preview = await api.cpdailyLeavePreview({
    type: selected.code, start: action.start.replace(' ', 'T'), end: action.end.replace(' ', 'T'),
    reason: action.reason, out: false, phone: '', destination: '',
    cc: [
      { id: 'cc_1', userId: '1001', name: '李老师', label: '李老师(1001)', personType: 0 },
      { id: 'cc_2', userId: '1002', name: '陈同学', label: '陈同学(1002)', personType: 1 },
    ],
  });
  assert.equal(preview.defaultApproverId, 'counselor-1');
  assert.deepEqual(await api.cpdailyLeaveConfirm(preview.id, preview.approvers[0].id, undefined, true),
    { id: 'test-receipt', verification: 'PENDING', detail: null });

  const unreported = await api.cpdailyUnreportedLeaves();
  assert.equal(unreported.items.length, 1);
  assert.equal(leaveStatus(unreported.items[0].leave).overdue, true);
  const reportRes = await api.cpdailyReportLeave('lv_1', {
    longitude: '10.1234567', latitude: '20.1234567', coordSystem: 'WGS84',
    accuracyMeters: 12, capturedAt: '2030-12-08T06:00:00.000Z',
  });
  assert.equal(reportRes.status, 'REPORTED');
  assert.equal(paths.length, 6);
});

test('withdraws the selected leave through a single confirmed request', async () => {
  let requests = 0;
  const api = createApi({ java: 'https://java.test', agent: 'https://agent.test' }, async (url, init) => {
    requests += 1;
    assert.equal(new URL(String(url)).pathname, '/api/v1/cpdaily/leaves/sample-1/withdraw');
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic-session');
    assert.deepEqual(JSON.parse(String(init?.body)), { confirmed: true });
    return Response.json({ id: 'sample-1', status: 'WITHDRAWN' });
  });
  api.setSession('synthetic-session');
  assert.equal((await api.cpdailyWithdrawLeave('sample-1')).status, 'WITHDRAWN');
  assert.equal(requests, 1);
});

test('a withdrawal receipt must confirm the selected leave and its final state', async () => {
  for (const receipt of [{ id: 'other-leave', status: 'WITHDRAWN' }, { id: 'sample-1', status: 'PENDING' }]) {
    let requests = 0;
    const api = createApi({ java: 'https://java.test', agent: 'https://agent.test' }, async () => {
      requests += 1;
      return Response.json(receipt);
    });
    api.setSession('synthetic-session');
    await assert.rejects(api.cpdailyWithdrawLeave('sample-1'), { code: 'CPDAILY_WRITE_UNKNOWN' });
    assert.equal(requests, 1);
  }
});

test('leave detail accepts the official share path and remains readable without a valid link', () => {
  const detail = {
    leave: { id: 'sample-1', type: '校内请假', status: '2', start: '', end: '', reason: '' },
    reportStatus: '', reportHint: '', reportPlaces: [], approvalSteps: [],
  };
  const link = 'https://aust.campusphere.net/wec-counselor-leave-apps/leave/share/index.html?id=sample-1&needApproval=1';
  assert.equal(cpdailyLeaveDetail.parse({ ...detail, shareUrl: link }).shareUrl, link);
  assert.equal(cpdailyLeaveDetail.parse(detail).shareUrl, undefined);
  assert.equal(cpdailyLeaveDetail.parse({ ...detail, shareUrl: link.replace('aust.campusphere.net', 'example.test') }).shareUrl, null);
});

test('selects school-provided leave types by intent and preserves a manual choice', () => {
  const type = (code: number, name: string, mustOut: boolean) => ({ code, name, mustOut, reasonMin: 10, maxAttachments: 2 });
  const required = type(31, '离校请假（不离市）', true);
  const optional = type(32, '普通请假', false);
  const campus = type(33, '请假（无需离校）', false);
  const away = type(34, '跨市请假', true);
  const types = [required, optional, campus, away];

  assert.equal(selectLeaveType(types, null, undefined), campus);
  assert.equal(selectLeaveType(types, null, 'IN_CAMPUS'), campus);
  assert.equal(selectLeaveType(types, null, 'OUT_OF_CITY'), away);
  assert.equal(selectLeaveType(types, optional.code, 'OUT_OF_CITY'), optional);
  assert.equal(selectLeaveType([required, optional], null, undefined), optional);
  assert.equal(selectLeaveType([type(35, '离校请假', true)], null, 'OUT_OF_CITY')?.code, 35);
  assert.equal(selectLeaveType([required], null, 'OUT_OF_CITY'), undefined);
  assert.equal(selectLeaveType([away], null, undefined), undefined);
  assert.equal(selectLeaveType([away], null, 'IN_CAMPUS'), undefined);
  assert.equal(selectLeaveType([away], campus.code, 'OUT_OF_CITY'), undefined);
  assert.equal(selectLeaveType([], null, undefined), undefined);
});

test('calculates cross-day Shanghai leave duration and rejects invalid calendar values', () => {
  assert.equal(formatLeaveDuration('2030-12-08 23:59', '2030-12-09 00:11'), '12分钟');
  assert.equal(formatLeaveDuration('2030-12-08 14:00', '2030-12-09 17:40'), '1天3小时40分钟');
  assert.equal(formatLeaveDuration('2030-02-30 14:00', '2030-03-03 14:00'), null);
  assert.equal(formatLeaveDuration('2030-12-09 17:40', '2030-12-08 14:00'), null);
});

test('leave confirmation reports a disconnected write once and does not infer success from the receipt ID', async () => {
  let sends = 0;
  const api = createApi({ java: 'https://java.test', agent: 'https://agent.test' }, async () => {
    sends++;
    throw new TypeError('simulated connection loss');
  });
  api.setSession('synthetic-session');
  await assert.rejects(api.cpdailyLeaveConfirm('65e1de85-36a3-4ce2-8733-03a634e54513', 'approved'),
    { name: 'AppError', kind: 'network' });
  assert.equal(sends, 1);
});

test('attachment JSON uses authenticated XHR and reports the actual bytes sent', async () => {
  const original = globalThis.XMLHttpRequest;
  const reported: number[] = [];
  class UploadRequest {
    upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
    onload?: () => void;
    onloadend?: () => void;
    status = 200;
    responseText = '{"url":"https://wecres.campusphere.net/synthetic.jpg"}';
    headers = new Map();
    open(method: string, url: string) {
      assert.equal(method, 'POST');
      assert.equal(url, 'https://java.test/api/v1/cpdaily/attachments');
    }
    setRequestHeader(name: string, value: string) { this.headers.set(name, value); }
    send(body: string) {
      assert.equal(this.headers.get('Authorization'), 'Bearer synthetic-session');
      assert.deepEqual(JSON.parse(body), { base64: 'c3ludGhldGlj', mimeType: 'image/jpeg', target: 'leave' });
      this.upload.onprogress?.({ lengthComputable: true, loaded: 3, total: 10 });
      this.upload.onprogress?.({ lengthComputable: true, loaded: 10, total: 10 });
      this.onload?.();
      this.onloadend?.();
    }
  }
  globalThis.XMLHttpRequest = UploadRequest as unknown as typeof XMLHttpRequest;
  try {
    const api = createApi({ java: 'https://java.test', agent: 'https://agent.test' });
    api.setSession('synthetic-session');
    const attachment = await api.cpdailyUploadAttachment('c3ludGhldGlj', 'image/jpeg', 'leave', undefined, value => reported.push(value));
    assert.equal(attachment.url, 'https://wecres.campusphere.net/synthetic.jpg');
    assert.deepEqual(reported, [30, 100]);
  } finally {
    globalThis.XMLHttpRequest = original;
  }
});


test('leave reasons vary within the selected category without repeating the existing suggestion', () => {
  for (const { reasons } of leaveReasonShortcuts) {
    assert.ok(new Set(reasons).size >= 4);
    assert.ok(reasons.every(reason => Array.from(reason).length >= 10));
    const result = chooseLeaveReason(reasons, reasons[0], 10);
    assert.ok(result && reasons.some(reason => reason === result));
    assert.notEqual(result, reasons[0]);
    assert.equal(chooseLeaveReason(reasons, '', 300), undefined);
  }
  assert.deepEqual(expandLeaveReason('   '), []);
  for (const reason of expandLeaveReason('牙疼')) {
    assert.match(reason, /牙疼/);
    assert.doesNotMatch(reason, /医生|医院|诊断/);
  }
});
