import { z } from 'zod';
import { campusCard, type CampusCard } from './contracts';
import { AppError } from './network';

const status = z.object({
  stage: z.enum(['accepted', 'model', 'composing', 'vision', 'public_read', 'campus_read', 'campus_write']),
});
const delta = z.object({ text: z.string() });
const failure = z.object({ code: z.string(), message: z.string() });
const done = z.object({ status: z.number().int().min(200).max(599), response: z.unknown() });

export type ChatEvent =
  | { type: 'status'; stage: z.infer<typeof status>['stage'] }
  | { type: 'delta'; text: string }
  | { type: 'card'; card: CampusCard }
  | { type: 'error'; code: string; message: string };

/** Interprets the negotiated stream once, across arbitrary transport chunk boundaries. */
export class ChatEvents {
  private pending = '';
  private result?: z.infer<typeof done>;

  constructor(private readonly receive: (event: ChatEvent) => void) {}

  push(chunk: string) {
    this.pending += chunk;
    let boundary = /\r?\n\r?\n/.exec(this.pending);
    while (boundary) {
      this.frame(this.pending.slice(0, boundary.index));
      this.pending = this.pending.slice(boundary.index + boundary[0].length);
      boundary = /\r?\n\r?\n/.exec(this.pending);
    }
    if (this.pending.length > 2_000_000) throw new AppError('chat_interrupted');
  }

  finish() {
    if (!this.result || this.pending.trim()) throw new AppError('chat_interrupted');
    return this.result;
  }

  private frame(frame: string) {
    const lines = frame.split(/\r?\n/);
    const kind = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
    if (!kind) return;
    if (this.result) throw new AppError('chat_interrupted');
    const payload: unknown = JSON.parse(lines.filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart()).join('\n'));
    switch (kind) {
      case 'status': this.receive({ type: kind, ...status.parse(payload) }); break;
      case 'delta': this.receive({ type: kind, ...delta.parse(payload) }); break;
      case 'card': this.receive({ type: kind, card: campusCard.parse(payload) }); break;
      case 'error': this.receive({ type: kind, ...failure.parse(payload) }); break;
      case 'done': this.result = done.parse(payload); break;
    }
  }
}

export const isChatStream = (contentType: string | null) =>
  contentType?.split(';', 1)[0].trim().toLowerCase() === 'text/event-stream';

export async function readChatEvents(response: Response, receive: (event: ChatEvent) => void) {
  const events = new ChatEvents(receive);
  const reader = response.body?.getReader();
  if (!reader) events.push(await response.text());
  else {
    // Agent emits ASCII JSON on the wire, including escaped Unicode.
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        events.push(decoder.decode(chunk.value));
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  return events.finish().response;
}
