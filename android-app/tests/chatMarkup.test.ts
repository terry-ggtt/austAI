import assert from 'node:assert/strict';
import test from 'node:test';
import { chatBlocks, chatInline } from '../src/chatMarkup';
import { chat, classroomAvailability } from '../src/contracts';

test('chat Markdown separates prose, lists and fenced code without losing whitespace', () => {
  const prose = ['### 重点', '**两条**', '', '1. 第一项', '- 第二项', '', '```python', '  print(1)', '```'].join('\n');
  const blocks = chatBlocks(prose);
  assert.deepEqual(blocks.map(block => block.kind), ['heading', 'paragraph', 'list', 'list', 'code']);
  assert.equal(blocks[4].text, '  print(1)');
  assert.deepEqual(chatInline(blocks[1].text, new Set()), [{ kind: 'bold', text: '两条' }]);
});

test('Markdown only makes structured-source URLs clickable', () => {
  const official = 'https://www.aust.edu.cn/info/1001/123.htm';
  const links = chatInline('[原文](' + official + ') [其他](https://example.com) [恶意](javascript:alert)', new Set([official]));
  assert.deepEqual(links.filter(part => part.kind === 'link'), [{ kind: 'link', text: '原文', url: official }]);
  assert.equal(links.filter(part => part.kind === 'plain').map(part => part.text).join(''), ' 其他 恶意');
});

test('classroom details preserve all period statuses as structured fields', () => {
  const slot = { unit: 4, start: '10:55:00', end: '11:40:00', status: 'AVAILABLE' };
  const row = { room: { id: '102', name: '明德楼102', floor: '1' }, freeUnits: [slot], units: [slot] };
  const daily = classroomAvailability.parse({ dataStatus: 'DATA', notice: '测试', semanticsVerified: true, rooms: [row] });
  assert.equal(daily.rooms[0].units?.[0].status, 'AVAILABLE');
  const reply = chat.parse({ answer: '测试', notices: [], citations: [], coverage: { status: 'NOT_CHECKED' },
    warnings: [], request_id: 'id', outcome: 'MATCHES', error_code: null, campus_cards: [
      { kind: 'CLASSROOM', id: '10-102', title: '明德楼102', classroom: { building: '明德楼', floor: '1',
        room_number: '明德楼102', current_period: 4, periods: [slot], total_free_periods: 1,
        continuous_free_periods: 1, free_runs: [{ periods: [4], start: slot.start, end: slot.end }] } },
    ] });
  assert.equal(reply.campus_cards[0].classroom?.periods[0].end, '11:40:00');
});
