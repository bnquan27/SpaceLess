const tokens = text => text.normalize('NFC').match(/[\p{L}\p{M}0-9]+/gu) ?? [];
const words = text => tokens(text.toLowerCase());

function distance(a, b) {
  let d = Array.from({length:b.length + 1}, (_, i) => i);
  for (const word of a) {
    const n = [d[0] + 1];
    for (let i = 0; i < b.length; i++) n.push(Math.min(n[i] + 1, d[i + 1] + 1, d[i] + Number(word !== b[i])));
    d = n;
  }
  return d.at(-1);
}

function span(reference, target) {
  if (typeof target === 'string') {
    const phrase = words(target);
    const positions = reference.flatMap((_, i) => phrase.every((w,j) => reference[i+j] === w) ? [i] : []);
    if (positions.length !== 1) throw Error('Target must occur exactly once or use indices');
    target = {start:positions[0], end:positions[0]+phrase.length};
  }
  const {start, end, aliases = [], brand = false} = target;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= end || end > reference.length ||
      !Array.isArray(aliases) || aliases.some(a => typeof a !== 'string' || !words(a).length) ||
      typeof brand !== 'boolean') throw Error('Invalid target');
  return {start, end, aliases, brand};
}

export function pairedScore(row, raw, display = raw) {
  const a = words(row.reference);
  if (!a.length) throw Error('Empty reference');
  const chars = [...a.join(' ')];
  const target = row.target === null ? null : span(a, row.target);
  function score(text) {
    const b = words(text);
    const errors = distance(a,b);
    const result = {words:a.length, errors, chars:chars.length, charErrors:distance(chars,[...b.join(' ')]),
      empty:!b.length, targets:Number(!!target), hits:0, caseErrors:0};
    if (!target) return result;
    const {start, end, aliases, brand} = target;
    const before = a.slice(0,start), after = a.slice(end);
    for (const spelling of [tokens(row.reference).slice(start,end).join(' '), ...aliases]) {
      const phrase = words(spelling);
      const cost = distance([...before,...phrase,...after], b);
      if (cost > errors) continue;
      for (let i = 0; i <= b.length-phrase.length; i++) {
        if (!phrase.every((word,j) => b[i+j] === word)) continue;
        if (distance(before,b.slice(0,i)) + distance(after,b.slice(i+phrase.length)) !== cost) continue;
        result.hits = 1;
        result.caseErrors = Number(brand && tokens(text).slice(i,i+phrase.length).join(' ') !== tokens(spelling).join(' '));
        if (!result.caseErrors) return result;
      }
    }
    return result;
  }
  const original = score(raw), shown = display === raw ? original : score(display);
  return {original, display:shown, eligible:Number(!original.errors),
    harmed:Number(!original.errors && !!shown.errors), fixed:Math.max(0,shown.hits-original.hits),
    lost:Math.max(0,original.hits-shown.hits)};
}
