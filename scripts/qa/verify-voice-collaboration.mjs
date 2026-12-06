import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import ts from 'typescript';

const moduleUrl = async (path, resolveImports = source => source) => {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(resolveImports(source), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
  return 'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64');
};
const imagesModule = await moduleUrl('../../src/lib/voice-board-images.ts');
const resolveImages = source => source.replace('./voice-board-images', imagesModule);
const sceneModule = await moduleUrl('../../src/lib/voice-board-scene.ts', resolveImages);
const controllerModule = await moduleUrl('../../src/lib/voice-collaboration.ts', source => resolveImages(source).replace('./voice-board-scene', sceneModule));
const { VoiceRoomCollaboration } = await import(controllerModule);
const { addVoiceBoardImage, voiceBoardImageMaxBytes } = await import(imagesModule);

const { mergeVoiceScene } = await import(sceneModule);
const rectangle = { id: "shape", type: "rectangle", version: 1, versionNonce: 20, x: 0, y: 0, width: 50, height: 40, isDeleted: false };
const firstEdit = { ...rectangle, version: 2, versionNonce: 10, x: -50 };
const secondEdit = { ...rectangle, version: 2, versionNonce: 11, x: 50 };
const deleted = { ...firstEdit, version: 3, versionNonce: 50, isDeleted: true };
assert.deepEqual(mergeVoiceScene([], [rectangle, firstEdit, secondEdit]).elements, [firstEdit]);
assert.deepEqual(mergeVoiceScene([], [secondEdit, rectangle, firstEdit]).elements, [firstEdit]);
assert.deepEqual(mergeVoiceScene([firstEdit], [secondEdit, deleted]).elements, [deleted]);
assert.equal(mergeVoiceScene([deleted], [rectangle, firstEdit]), undefined);
assert.equal(mergeVoiceScene([], [{ ...rectangle, type: "embeddable" }, { ...rectangle, x: Infinity }]), undefined);

const peers = [];
const checks = ['Versioned Excalidraw scenes converge and preserve deletions across stale snapshots'];
function room() {
  const members = new Map();
  const queue = [];
  const sent = [];
  const deliver = event => {
    const targets = event.destination ? [members.get(event.destination)].filter(Boolean) : [...members.values()].filter(peer => peer.id !== event.sender.id);
    for (const target of targets) {
      if (event.snapshot) target.controller.receiveSnapshot(event.data);
      else target.controller.receive(event.data, event.sender);
    }
  };
  return {
    members, queue, sent, deliver,
    peer(id, name) {
      const sender = { id, name };
      const controller = new VoiceRoomCollaboration(name, {
        async send(data, reliable) { const event = { data, reliable, sender }; queue.push(event); sent.push(event); },
        async sendSnapshot(data, destination) { queue.push({ data, destination, sender, snapshot: true }); },
      });
      const peer = { ...sender, controller };
      peers.push(peer);
      members.set(id, peer);
      return controller;
    },
    async flush({ reverse = false, duplicates = false } = {}) {
      for (let pass = 0; pass < 50; pass++) {
        await Promise.resolve();
        if (!queue.length) return;
        const batch = queue.splice(0);
        if (reverse) batch.reverse();
        for (const event of batch) {
          deliver(event);
          if (duplicates) deliver(event);
        }
      }
      throw new Error('Room delivery did not settle');
    },
  };
}
const durable = controller => {
  const { messages, strokes } = controller.getSnapshot();
  return { messages: messages.map(({ isLocal, ...message }) => message), strokes };
};
const stroke = (color, offset = 0) => ({ color, width: 8, opacity: 0.45, points: [[1000 + offset, 2000], [3000 + offset, 4000]] });

try {
  const shared = room();
  const alice = shared.peer('alice', 'An');
  const bob = shared.peer('bob', 'Bình');
  const separate = room();
  const outsider = separate.peer('outside', 'An');
  assert.equal(alice.sendMessage('   '), false, 'Empty voice chat messages are rejected');
  assert.equal(alice.sendMessage('Tin chỉ trong phòng thoại'), true);
  await shared.flush({ duplicates: true });
  assert.equal(bob.getSnapshot().messages.length, 1, 'Duplicate delivery renders one voice message');
  assert.equal(bob.getSnapshot().messages[0].text, 'Tin chỉ trong phòng thoại');
  assert.equal(alice.getSnapshot().messages[0].isLocal, true);
  assert.equal(bob.getSnapshot().messages[0].isLocal, false);
  assert.deepEqual(outsider.getSnapshot().messages, [], 'A different room receives no voice chat');
  assert.deepEqual(durable(alice), durable(bob));
  checks.push('Independent room chat, local authorship and duplicate message delivery');

  alice.openBoard();
  await shared.flush({ duplicates: true });
  assert.equal(alice.getSnapshot().boardOpen, true);
  assert.equal(bob.getSnapshot().invitation, 'An', 'Opening a board invites other room participants');
  assert.equal(bob.getSnapshot().boardOpen, true, 'A board invitation announces the shared board');
  bob.dismissInvitation();
  assert.equal(bob.getSnapshot().invitation, undefined);
  bob.openBoard();
  await shared.flush();
  assert.equal(bob.getSnapshot().boardOpen, true);
  assert.equal(outsider.getSnapshot().invitation, undefined, 'Board invitations stay within a room');
  checks.push('Shared board availability, invitation dismissal and room isolation');

  const realNow = Date.now;
  Date.now = () => 1_800_000_000_000;
  try {
    assert.equal(alice.addStroke(stroke('#de4f93')), true);
    assert.equal(bob.addStroke(stroke('#3b82f6', 100)), true);
    alice.sendMessage('Cùng một thời điểm A');
    bob.sendMessage('Cùng một thời điểm B');
  } finally { Date.now = realNow; }
  await shared.flush({ reverse: true, duplicates: true });
  assert.equal(alice.getSnapshot().strokes.length, 2, 'Concurrent same-time strokes both survive');
  assert.equal(bob.getSnapshot().messages.length, 3, 'Concurrent same-time messages both survive');
  assert.deepEqual(durable(alice), durable(bob), 'Peers converge after out-of-order duplicate delivery');
  assert.deepEqual(alice.getSnapshot().strokes.map(({ color, width, opacity }) => ({ color, width, opacity })).sort((a, b) => a.color.localeCompare(b.color)), [
    { color: '#3b82f6', width: 8, opacity: 0.45 },
    { color: '#de4f93', width: 8, opacity: 0.45 },
  ]);
  checks.push('Concurrent strokes/messages converge with preserved pen color, width and opacity');

  const liveInk = { color: '#de4f93', width: 8, opacity: 0.45, points: [[2000, 3000], [2500, 3500]] };
  alice.moveCursor([2500, 3500], liveInk);
  await shared.flush();
  assert.equal(bob.getSnapshot().cursors.length, 1);
  assert.equal(bob.getSnapshot().cursors[0].id, 'alice');
  assert.equal(bob.getSnapshot().cursors[0].name, 'An');
  assert.equal(typeof bob.getSnapshot().cursors[0].color, 'string');
  assert(bob.getSnapshot().cursors[0].color.length > 0, 'Remote cursor has a display color');
  assert.deepEqual(bob.getSnapshot().cursors[0].point, [2500, 3500]);
  assert.deepEqual(bob.getSnapshot().cursors[0].ink, liveInk);
  const aliceCursorColor = bob.getSnapshot().cursors[0].color;
  const oldCursor = shared.sent.at(-1);
  bob.moveCursor([1500, 2500]);
  await shared.flush();
  assert.notEqual(alice.getSnapshot().cursors[0].color, aliceCursorColor, 'Different participants have different cursor colors');
  assert(shared.sent.some(event => event.reliable === false), 'Cursors use transient delivery');
  assert(shared.sent.some(event => event.reliable === true), 'Chat and board content use reliable delivery');

  const late = shared.peer('late', 'Chi');
  late.requestSync();
  const requests = shared.queue.splice(0);
  requests.forEach(shared.deliver);
  await Promise.resolve();
  assert(shared.queue.some(event => event.destination === 'late'), 'An existing participant responds to a late peer');
  late.sendMessage('Tin mới trong lúc đồng bộ');
  late.openBoard();
  late.addStroke(stroke('#16a34a', 200));
  await shared.flush({ reverse: true, duplicates: true });
  assert.equal(late.getSnapshot().messages.length, 4, 'A late snapshot merges with new local messages');
  assert.equal(late.getSnapshot().strokes.length, 3, 'A late snapshot merges with new local strokes');
  assert.deepEqual(durable(late), durable(alice));
  assert.deepEqual(durable(bob), durable(alice));
  assert.deepEqual(late.getSnapshot().cursors, [], 'Transient cursors do not enter history snapshots');
  checks.push('Late joins merge durable history with edits made during synchronization');

  const file = {
    id: 'shared-image', mimeType: 'image/png', created: 1,
    dataURL: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lP4AAAAASUVORK5CYII=',
  };
  const image = { ...rectangle, id: 'image-element', type: 'image', fileId: file.id };
  const oversized = { ...file, dataURL: 'data:image/png;base64,iVBORw0KGgoA' + 'AAAA'.repeat(Math.ceil(voiceBoardImageMaxBytes / 3)) };
  assert.equal(addVoiceBoardImage(new Map(), oversized), undefined);
  assert.equal(addVoiceBoardImage(new Map(), { ...file, mimeType: 'image/svg+xml' }), undefined);
  alice.updateScene([image], { [file.id]: file });
  await delay(125);
  assert.deepEqual(shared.queue.map(({ data }) => Object.keys(JSON.parse(data))[0]), ['image', 'scene']);
  await shared.flush({ reverse: true, duplicates: true });
  bob.receiveSnapshot(JSON.stringify({ image: { ...file, created: 2 } }));
  assert.deepEqual(bob.getSnapshot().files.get(file.id), file);
  assert.deepEqual(bob.getSnapshot().scene, [image]);
  assert.equal(outsider.getSnapshot().files.size, 0);
  const newPeer = shared.peer('new', 'Dũng');
  newPeer.requestSync();
  await shared.flush({ reverse: true, duplicates: true });
  assert.deepEqual(newPeer.getSnapshot().files.get(file.id), file);
  assert.deepEqual(newPeer.getSnapshot().scene, [image]);
  checks.push('Image bytes stay in the room and converge with reordered, repeated and late delivery');

  alice.moveCursor(null);
  await shared.flush();
  assert.deepEqual(bob.getSnapshot().cursors, [], 'Pointer leave removes a remote cursor');
  shared.deliver(oldCursor);
  assert.deepEqual(bob.getSnapshot().cursors, [], 'A reordered old cursor cannot reappear after pointer leave');
  alice.moveCursor([100, 200]);
  await shared.flush();
  bob.removeCursor('alice');
  assert.deepEqual(bob.getSnapshot().cursors, [], 'Participant disconnect removes its cursor');
  const before = durable(bob);
  bob.receive('not-json', { id: 'alice', name: 'An' });
  bob.receiveSnapshot('not-json');
  assert.deepEqual(durable(bob), before, 'Malformed network input preserves room content');
  assert.deepEqual(durable(outsider), { messages: [], strokes: [] });
  checks.push('Colored attributed cursors, pointer leave, disconnect cleanup and malformed data');
  console.log(JSON.stringify({ checks }, null, 2));
} finally {
  for (const peer of peers) peer.controller.dispose();
}
