const tones = [
  ['#302441', '#dac6fa'], ['#193936', '#a9e2d9'],
  ['#3d2934', '#f4bed5'], ['#26334a', '#c1d8ff'],
  ['#3d3026', '#f4d1ac'], ['#303827', '#d6e7ae'],
] as const;

export function channelTone(id: string) {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  const [backgroundColor, color] = tones[(hash >>> 0) % tones.length];
  return { backgroundColor, color };
}

export function duplicateChannelCodes(channels: readonly { id: string; name: string }[]) {
  const groups = new Map<string, string[]>();
  for (const { id, name } of channels) {
    const key = name.trim().normalize('NFC').toLocaleLowerCase('vi');
    const group = groups.get(key);
    if (group) group.push(id);
    else groups.set(key, [id]);
  }
  const codes = new Map<string, string>();
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    let length = 6;
    while (new Set(ids.map(id => id.slice(-length))).size !== ids.length) length++;
    for (const id of ids) codes.set(id, `#${id.slice(-length)}`);
  }
  return codes;
}