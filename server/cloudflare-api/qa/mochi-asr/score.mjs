import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const lines = readFileSync(new URL('vi.txt', import.meta.url), 'utf8').trim().split(/\r?\n/);
const words = text => text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}0-9]+/gu) ?? [];

export function sample(dir, row) {
  const wav = readFileSync(join(dir, row.id + '.wav'));
  if (createHash('sha256').update(wav.subarray(44)).digest('hex') !== row.sha256) throw Error('PCM mismatch');
  return wav;
}

export function score(id, text) {
  const a = words(lines[id - 1]), b = words(text);
  let d = Array.from({length:b.length + 1}, (_, i) => i);
  for (const word of a) {
    const n = [d[0] + 1];
    for (let i = 0; i < b.length; i++) n.push(Math.min(n[i] + 1, d[i + 1] + 1, d[i] + Number(word !== b[i])));
    d = n;
  }
  const command = b.join(' ');
  return {id, words:a.length, errors:d.at(-1), empty:!b.length,
    sendPhrase:/^(gửi|gởi)( đi| luôn| luôn đi| ngay)?$/.test(command)};
}
