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
