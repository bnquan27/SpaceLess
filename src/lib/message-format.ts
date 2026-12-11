import type { DmLastMessage } from './api';

export const DM_CONTENT_LIMIT = 4000;
export const dmContentLength = (text: string) => Array.from(text).length;
export const escapeMessageText = (text: string) => text.replace(/[\\*`[\]()`]/g, '\\$&');
const unescapeText = (text: string) => text.replace(/\\([\\*`[\]()])/g, '$1');

export function messageUrl(value: string) {
  const input = value.trim();
  if (!/^https?:\/\//i.test(input) || /[\s\\\u0000-\u001f\u007f]/.test(input)) return null;
  try {
    const url = new URL(input);
    return !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export type MessageToken = { kind: 'text' | 'bold' | 'italic' | 'code'; text: string } | { kind: 'link'; text: string; url: string };

export function autoMessageLinks(text: string) {
  return [...text.matchAll(/(?<![\p{L}\p{N}_])https?:\/\/[^\s<>"`]+/giu)].flatMap(match => {
    let label = match[0].replace(/[.,!?;:…]+$/u, '');
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
      while (label.endsWith(close) && label.split(close).length > label.split(open).length) label = label.slice(0, -1);
    }
    const url = messageUrl(label);
    return url ? [{ start: match.index, end: match.index + label.length, label, url }] : [];
  });
}

export function firstMessageLink(content: string) {
  for (const token of parseMessage(content)) {
    if (token.kind === 'link') return token.url;
    if (token.kind !== 'code') {
      const url = autoMessageLinks(token.text)[0]?.url;
      if (url) return url;
    }
  }
}

export function serializeMessage(tokens: MessageToken[]) {
  return tokens.map(token => {
    if (token.kind === 'text') return escapeMessageText(token.text);
    const url = token.kind === 'link' ? messageUrl(token.url) : null;
    return token.text.split('\n').map(line => {
      if (!line) return '';
      const text = escapeMessageText(line);
      switch (token.kind) {
        case 'bold': return `**${text}**`;
        case 'italic': return `*${text}*`;
        case 'code': return '`' + line.replace(/[\\`]/g, '\\$&') + '`';
        case 'link': return url ? `[${text}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})` : text;
      }
    }).join('\n');
  }).join('');
}

// Inline only: no nesting, images, HTML or implicit links. Code takes precedence.
export function parseMessage(text: string): MessageToken[] {
  const special = /\\([\\*`[\]()])|`((?:\\[\\`]|[^`\n\\]|\\(?![\\`]))+)`|\[((?:\\[\\*`[\]()]|[^\]\\\n])+)\]\(([^)\s]+)\)|\*\*((?:\\[\\*`[\]()]|[^*\\\n])+)\*\*|\*((?:\\[\\*`[\]()]|[^*\\\n])+)\*/g;
  const tokens: MessageToken[] = [];
  let end = 0;
  for (const match of text.matchAll(special)) {
    if (match.index > end) tokens.push({ kind: 'text', text: text.slice(end, match.index) });
    const [raw, escaped, code, label, target, bold, italic] = match;
    if (escaped) tokens.push({ kind: 'text', text: escaped });
    else if (code) tokens.push({ kind: 'code', text: code.replace(/\\([\\`])/g, '$1') });
    else if (label) {
      const url = messageUrl(target);
      tokens.push(url ? { kind: 'link', text: unescapeText(label), url } : { kind: 'text', text: raw });
    } else if (bold) tokens.push({ kind: 'bold', text: unescapeText(bold) });
    else tokens.push({ kind: 'italic', text: unescapeText(italic) });
    end = match.index + raw.length;
  }
  if (end < text.length) tokens.push({ kind: 'text', text: text.slice(end) });
  const joined: MessageToken[] = [];
  for (const token of tokens) {
    const last = joined.at(-1);
    if (token.kind === 'text' && last?.kind === 'text') last.text += token.text;
    else joined.push(token);
  }
  return joined;
}

export const visibleMessageText = (text: string) => parseMessage(text).map(token => token.text).join('');

export function formatDmPreview(last: DmLastMessage | null | undefined, sender: string, lastMessageSequence: string): string {
  if (!last) return last === null || lastMessageSequence === '0' ? 'Chưa có tin nhắn' : '';
  const text = typeof last.content === 'string' ? visibleMessageText(last.content).replace(/\s+/g, ' ').trim() : '';
  if (text) return `${sender}: ${text}`;
  if (last.has_attachments) return `${sender} đã gửi tệp đính kèm`;
  if (last.is_forwarded) return `${sender} đã chuyển tiếp một tin nhắn`;
  return `${sender} đã gửi một tin nhắn`;
}