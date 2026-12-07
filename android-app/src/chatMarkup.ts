export type ChatInline = { kind: 'plain' | 'bold' | 'code' | 'link'; text: string; url?: string };
export type ChatBlock = { kind: 'paragraph' | 'heading' | 'list' | 'code'; text: string; marker?: string };

/** Parses the chat's Markdown subset into blocks. Code fences preserve whitespace. */
export function chatBlocks(value: string): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  let paragraph: string[] = [];
  let code: string[] | undefined;

  /** Ends the open paragraph before inserting a different block. */
  function flush() {
    if (paragraph.length) blocks.push({ kind: 'paragraph', text: paragraph.join('\n') });
    paragraph = [];
  }

  for (const line of value.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (code) {
      if (/^```\s*$/.test(trimmed)) {
        blocks.push({ kind: 'code', text: code.join('\n') });
        code = undefined;
      } else code.push(line);
      continue;
    }
    if (/^```[\w+-]*\s*$/.test(trimmed)) {
      flush();
      code = [];
      continue;
    }
    const row = /^(?:([-+*])|(\d{1,3})[.)、])\s+(.+)$/.exec(trimmed);
    if (row || !trimmed || /^#{1,6}\s/.test(trimmed)) {
      flush();
      if (row) blocks.push({ kind: 'list', marker: row[2] ? row[2] + '.' : '•', text: row[3] });
      else if (trimmed) blocks.push({ kind: 'heading', text: trimmed.replace(/^#{1,6}\s+/, '') });
    } else paragraph.push(trimmed);
  }
  if (code) blocks.push({ kind: 'code', text: code.join('\n') });
  flush();
  return blocks;
}

/** Splits inline markup into text spans. Only server-verified destination strings are actionable. */
export function chatInline(value: string, official: ReadonlySet<string>): ChatInline[] {
  const parts: ChatInline[] = [];
  const expression = /\[([^\]\n]+)\]\(([^\s)]+)\)|\*\*([^*\n]+)\*\*|`([^`\n]+)`|<(https?:\/\/[^\s>]+)>/g;
  let previous = 0;
  for (const match of value.matchAll(expression)) {
    const position = match.index ?? 0;
    if (position > previous) parts.push({ kind: 'plain', text: value.slice(previous, position) });
    const url = match[2] ?? match[5];
    if (url) {
      const label = match[1] ?? url;
      parts.push(official.has(url) ? { kind: 'link', text: label, url } : { kind: 'plain', text: label });
    } else if (match[3]) parts.push({ kind: 'bold', text: match[3] });
    else parts.push({ kind: 'code', text: match[4] ?? '' });
    previous = position + match[0].length;
  }
  if (previous < value.length) parts.push({ kind: 'plain', text: value.slice(previous) });
  return parts;
}
