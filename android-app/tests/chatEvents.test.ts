import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api';
import { ChatEvents } from '../src/chatEvents';

const addresses = { java: 'http://localhost:8081', agent: 'http://localhost:8001' };
const response = { answer: '课表已核对', notices: [], citations: [], outcome: 'ACTION',
  request_id: 'fixture', error_code: null, coverage: { status: 'NOT_CHECKED' }, warnings: [] };
const event = (kind: string, data: object) => 'event: ' + kind + '\ndata: ' + JSON.stringify(data) + '\n\n';

test('events are delivered across chunk boundaries and require a terminal response', () => {
  const received: string[] = [];
  const events = new ChatEvents(message => received.push(message.type));
  const frames = event('status', { stage: 'campus_read' }) + ': ping\n\n'
    + event('delta', { text: '已核验' }) + event('done', { status: 200, response });
  for (let index = 0; index < frames.length; index += 7) events.push(frames.slice(index, index + 7));
  assert.deepEqual(received, ['status', 'delta']);
  assert.deepEqual(events.finish().response, response);
  assert.throws(() => new ChatEvents(() => {}).finish());
});

test('a legacy JSON response or an interrupted stream is handled without another POST', async () => {
  for (const legacy of [false, true]) {
    let requests = 0;
    const api = createApi(addresses, async (_url, init) => {
      requests++;
      assert.match(new Headers(init?.headers).get('Accept') ?? '', /text\/event-stream/);
      return legacy ? Response.json(response) : new Response(event('status', { stage: 'campus_write' }),
        { headers: { 'Content-Type': 'text/event-stream' } });
    });
    const request = api.ask('操作', 'fixture', undefined, undefined, undefined, undefined, undefined,
      { receive: () => {} });
    if (legacy) assert.equal((await request).answer, response.answer);
    else await assert.rejects(request, { kind: 'chat_interrupted' });
    assert.equal(requests, 1);
  }
});

test('AI image upload reads the JSON course draft and reports uploaded bytes', async () => {
  const original = globalThis.XMLHttpRequest;
  const uploaded: number[] = [];
  const revision = 'e2c29577-9faa-486e-8e09-378ac4b1eb15';
  const item = { draft_item_id: '3d54e103-d32f-4140-a887-80323c5ae14d', course_name: null,
    source: 'AI_IMAGE', weeks: [4, 6], parity: 'EVEN', day_of_week: 3,
    start_section: 9, end_section: 12, missing_fields: ['course_name'], uncertain_fields: [] };
  const draft = { ...response, outcome: 'CLARIFY', answer: '请补充课程名称。',
    course_task: { revision, active: true, groups: [item] } };
  const headers = new Headers();
  let sends = 0;
  class UploadRequest {
    upload: { onprogress?: (progress: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
    onload?: () => void;
    onloadend?: () => void;
    status = 200;
    responseType = '';
    responseText = JSON.stringify(draft);

    open(method: string, url: string) {
      assert.equal(method, 'POST');
      assert.equal(url, addresses.agent + '/api/v1/agent/chat/image');
    }
    setRequestHeader(key: string, value: string) { headers.set(key, value); }
    send(body: string) {
      sends++;
      assert.equal(headers.get('Accept'), 'application/json');
      assert.equal(headers.get('Authorization'), 'Bearer synthetic-session');
      assert.equal(this.responseType, 'text');
      assert.deepEqual(JSON.parse(body), { question: '识别课表', session_id: 'fixture', image: 'synthetic-image' });
      this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 });
      this.upload.onprogress?.({ lengthComputable: true, loaded: 10, total: 10 });
      this.onload?.();
      this.onloadend?.();
    }
  }
  globalThis.XMLHttpRequest = UploadRequest as unknown as typeof XMLHttpRequest;
  try {
    const api = createApi(addresses);
    api.setSession('synthetic-session');
    const result = await api.ask('识别课表', 'fixture', undefined, 'synthetic-image', p => uploaded.push(p),
      undefined, undefined, { receive: () => assert.fail('Image responses use JSON') });
    assert.equal(result.outcome, 'CLARIFY');
    assert.equal(result.course_task?.revision, revision);
    assert.deepEqual(result.course_task?.groups, [item]);
    assert.deepEqual(uploaded, [50, 100]);
    assert.equal(sends, 1);
  } finally {
    globalThis.XMLHttpRequest = original;
  }
});
