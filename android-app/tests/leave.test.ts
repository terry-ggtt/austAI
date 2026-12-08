import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api';
import { chat, integrations } from '../src/contracts';
import { formatLeaveDuration } from '../src/cpdailyPresentation';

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
  assert.equal(chat.parse({ ...response, leave_action: { kind: 'CHECKIN' } }).leave_action?.kind, 'CHECKIN');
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
    if (path === '/api/v1/cpdaily/leave-preview') {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.reason, action.reason);
      assert.equal(body.cc.length, 1);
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
          leave: { id: 'lv_1', type: '校内请假', status: '3', start: '12-08 14:00', end: '12-08 16:00', reason: '合成请假原因不少于十个字' },
          out: false, autoReport: true, reportPlaces: ['安徽理工大学'],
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
  const preview = await api.cpdailyLeavePreview({
    type: 14, start: action.start.replace(' ', 'T'), end: action.end.replace(' ', 'T'),
    reason: action.reason, out: false, phone: '', destination: '',
    cc: [{ id: 'cc_1', userId: '1001', name: '李老师', label: '李老师(1001)', personType: 0 }],
  });
  assert.equal(preview.defaultApproverId, 'counselor-1');
  assert.deepEqual(await api.cpdailyLeaveConfirm(preview.id, preview.approvers[0].id, undefined, true),
    { id: 'test-receipt', verification: 'PENDING', detail: null });

  const unreported = await api.cpdailyUnreportedLeaves();
  assert.equal(unreported.items.length, 1);
  const reportRes = await api.cpdailyReportLeave('lv_1', {
    longitude: '10.1234567', latitude: '20.1234567', coordSystem: 'WGS84',
    accuracyMeters: 12, capturedAt: '2030-12-08T06:00:00.000Z',
  });
  assert.equal(reportRes.status, 'REPORTED');
  assert.equal(paths.length, 4);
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
