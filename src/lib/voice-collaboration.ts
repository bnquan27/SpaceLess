import { mergeVoiceScene, type VoiceSceneElement } from './voice-board-scene';
import { addVoiceBoardImage, isVoiceBoardImageId, type VoiceBoardImage } from './voice-board-images';

export type VoiceBoardPoint = readonly [number, number];

export interface VoiceBoardStroke {
  id: string;
  color: string;
  width: number;
  opacity: number;
  points: readonly VoiceBoardPoint[];
}

type Ink = Omit<VoiceBoardStroke, 'id'>;

export interface VoiceBoardCursor {
  id: string;
  name: string;
  color: string;
  point: VoiceBoardPoint;
  ink?: Ink;
  scene?: boolean;
}

export interface VoiceChatMessage {
  id: string;
  name: string;
  text: string;
  isLocal: boolean;
}

interface VoiceCollaborationSnapshot {
  messages: VoiceChatMessage[];
  scene: VoiceSceneElement[];
  files: ReadonlyMap<string, VoiceBoardImage>;
  strokes: VoiceBoardStroke[];
  cursors: VoiceBoardCursor[];
  invitation?: string;
  boardOpen: boolean;
  error?: string;
}

export interface VoiceCollaborationTransport {
  send(data: string, reliable: boolean): Promise<unknown>;
  sendSnapshot(data: string, destinationIdentity?: string): Promise<unknown>;
}

type VoicePeer = { id: string; name: string };
type OrderedChat = Omit<VoiceChatMessage, 'isLocal'> & { clock: number };
type OrderedStroke = VoiceBoardStroke & { clock: number };

export const voiceEventTopic = 'spaceless.voice.event.v1';
export const voiceSnapshotTopic = 'spaceless.voice.snapshot.v1';
export const voicePacketLimit = 12_000;
export const voiceSnapshotLimit = 2_000_000;
const chatLimit = 100;
const strokeLimit = 240;
const pointLimit = 400;
const cursorPointLimit = 32;
const clockLimit = Number.MAX_SAFE_INTEGER - 2;
const publishDisabled = 'Máy chủ chưa cấp quyền chat và bảng trắng cho phiên thoại này.';

type VoiceEvent =
  | { kind: 'chat'; id: string; clock: number; text: string }
  | { kind: 'stroke'; stroke: OrderedStroke }
  | { kind: 'cursor'; seq: number; point: VoiceBoardPoint | null; ink?: Ink; scene?: boolean }
  | { kind: 'board' }
  | { kind: 'sync' };

const emptyState = (): VoiceCollaborationSnapshot => ({ messages: [], scene: [], files: new Map(), strokes: [], cursors: [], boardOpen: false });

function record(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return { ...value };
}

function parseJson(value: string, limit: number): Record<string, unknown> | undefined {
  if (value.length > limit) return;
  try {
    return record(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function validString(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum;
}

function validClock(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= clockLimit;
}

function parsePoint(value: unknown): VoiceBoardPoint | undefined {
  if (!Array.isArray(value) || value.length !== 2) return;
  const [x, y] = value;
  if (typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 10000 &&
      typeof y === 'number' && Number.isInteger(y) && y >= 0 && y <= 10000) return [x, y];
}

function parseScenePoint(value: unknown): VoiceBoardPoint | undefined {
  if (!Array.isArray(value) || value.length !== 2) return;
  const [x, y] = value;
  if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 1_000_000 && Math.abs(y) <= 1_000_000) return [x, y];
}

function parseInk(value: unknown, maxPoints: number): Ink | undefined {
  const ink = record(value);
  if (!ink) return;
  const { color, width, opacity, points } = ink;
  if (typeof color !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(color) ||
      typeof width !== 'number' || !Number.isFinite(width) || width < 1 || width > 24 ||
      typeof opacity !== 'number' || !Number.isFinite(opacity) || opacity < 0.1 || opacity > 1 ||
      !Array.isArray(points) || points.length === 0 || points.length > maxPoints) return;
  const coordinates: VoiceBoardPoint[] = [];
  for (const point of points) {
    const coordinate = parsePoint(point);
    if (!coordinate) return;
    coordinates.push(coordinate);
  }
  return { color, width, opacity, points: coordinates };
}

function parseStroke(value: unknown): OrderedStroke | undefined {
  const stroke = record(value);
  if (!stroke || !validString(stroke.id, 80) || !validClock(stroke.clock)) return;
  const ink = parseInk(stroke, pointLimit);
  if (ink) return { id: stroke.id, clock: stroke.clock, ...ink };
}

function parseChat(value: unknown, nameFromRoom?: string): OrderedChat | undefined {
  const message = record(value);
  if (!message) return;
  const { id, clock, text } = message;
  const name = nameFromRoom ?? message.name;
  if (!validString(id, 80) || !validClock(clock) || !validString(text, 1000) || !validString(name, 120)) return;
  return { id, clock, text, name };
}

function addOrdered<T extends { id: string; clock: number }>(
  list: T[], incoming: T[], limit: number, keep: 'oldest' | 'newest',
): T[] {
  const records = new Map(list.map(item => [item.id, item]));
  let changed = false;
  for (const item of incoming) {
    if (records.has(item.id)) continue;
    records.set(item.id, item);
    changed = true;
  }
  if (!changed) return list;
  const ordered = [...records.values()].sort((a, b) => a.clock - b.clock || (a.id < b.id ? -1 : 1));
  return keep === 'oldest' ? ordered.slice(0, limit) : ordered.slice(-limit);
}

function cursorColor(id: string): string {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return 'hsl(' + ((hash >>> 0) % 36000) / 100 + ' 65% 37%)';
}

export class VoiceRoomCollaboration {
  private state = emptyState();
  private readonly listeners = new Set<() => void>();
  private readonly localMessageIds = new Set<string>();
  private messages: OrderedChat[] = [];
  private dirtyScene = new Map<string, VoiceSceneElement>();
  private dirtyImages = new Map<string, VoiceBoardImage>();
  private sceneTimer?: ReturnType<typeof setTimeout>;
  private sceneSending = false;
  private strokes: OrderedStroke[] = [];
  private boardStarter?: string;
  private clock = 0;
  private disposed = false;
  private canPublish = true;
  private cursorSequence = 0;
  private lastCursorSent = -Infinity;
  private readonly cursorSequences = new Map<string, number>();
  private readonly cursorTimeouts = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly snapshotReplies = new Map<string, number>();

  constructor(private readonly localName: string, private readonly transport?: VoiceCollaborationTransport) {}

  getSnapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(next: Partial<VoiceCollaborationSnapshot>) {
    this.state = { ...this.state, ...next };
    this.listeners.forEach(listener => listener());
  }

  private nextClock() {
    this.clock = Math.min(this.clock + 1, clockLimit);
    return this.clock;
  }

  setPublishAllowed(allowed: boolean) {
    if (this.disposed) return;
    this.canPublish = allowed;
    if (!allowed) this.update({ error: publishDisabled });
    else if (this.state.error === publishDisabled) this.update({ error: undefined });
  }

  private send(event: VoiceEvent, reliable = true) {
    if (this.disposed || !this.canPublish || !this.transport) return;
    void this.transport.send(JSON.stringify(event), reliable).catch(() => {
      if (reliable && !this.disposed) this.update({ error: 'Chưa gửi được cập nhật tới phòng thoại.' });
    });
  }

  private merge(chat: OrderedChat[], ink: OrderedStroke[]) {
    for (const item of [...chat, ...ink]) this.clock = Math.max(this.clock, item.clock);
    const messages = addOrdered(this.messages, chat, chatLimit, 'newest');
    const strokes = addOrdered(this.strokes, ink, strokeLimit, 'oldest');
    const next: Partial<VoiceCollaborationSnapshot> = {};
    if (messages !== this.messages) {
      this.messages = messages;
      next.messages = messages.map(({ id, name, text }) => ({ id, name, text, isLocal: this.localMessageIds.has(id) }));
      const visibleIds = new Set(messages.map(message => message.id));
      for (const id of this.localMessageIds) {
        if (!visibleIds.has(id)) this.localMessageIds.delete(id);
      }
    }
    if (strokes !== this.strokes) {
      this.strokes = strokes;
      next.strokes = strokes;
    }
    if (next.messages || next.strokes) this.update(next);
  }

  sendMessage(text: string): boolean {
    const body = text.trim();
    if (this.disposed || !this.canPublish || !validString(body, 1000)) return false;
    const id = crypto.randomUUID();
    this.localMessageIds.add(id);
    const clock = this.nextClock();
    this.merge([{ id, clock, text: body, name: this.localName.slice(0, 120) }], []);
    this.send({ kind: 'chat', id, clock, text: body });
    return true;
  }

  openBoard() {
    if (this.disposed || !this.canPublish) return;
    if (this.state.boardOpen) {
      this.dismissInvitation();
      return;
    }
    this.boardStarter = this.localName.slice(0, 120);
    this.update({ boardOpen: true, invitation: undefined });
    this.send({ kind: 'board' });
  }

  dismissInvitation() {
    if (!this.disposed && this.state.invitation) this.update({ invitation: undefined });
  }

  addStroke(stroke: Ink): boolean {
    if (this.disposed || !this.canPublish || !this.state.boardOpen) return false;
    if (this.strokes.length >= strokeLimit) {
      this.update({ error: 'Bảng trắng đã đạt giới hạn nét vẽ của phiên này.' });
      return false;
    }
    const ink = parseInk(stroke, pointLimit);
    if (!ink) return false;
    const item = { ...ink, id: crypto.randomUUID(), clock: this.nextClock() };
    this.merge([], [item]);
    this.send({ kind: 'stroke', stroke: item });
    return true;
  }

  updateScene(elements: readonly unknown[], files: Readonly<Record<string, unknown>> = {}) {
    if (this.disposed || !this.canPublish || !this.state.boardOpen) return;
    const known = new Map(this.state.files);
    const added: VoiceBoardImage[] = [];
    let rejectedImage = false;
    const ready = elements.filter(value => {
      if (!value || typeof value !== "object" || !("type" in value) || value.type !== "image") return true;
      if (!("fileId" in value) || !isVoiceBoardImageId(value.fileId)) return false;
      if (known.has(value.fileId)) return true;
      const file = Object.hasOwn(files, value.fileId) ? files[value.fileId] : undefined;
      if (!file || ("isDeleted" in value && value.isDeleted === true)) return false;
      const image = addVoiceBoardImage(known, file);
      if (!image || image.id !== value.fileId) { rejectedImage = true; return false; }
      known.set(image.id, image);
      added.push(image);
      return true;
    });
    const merged = mergeVoiceScene(this.state.scene, ready);
    const imageError = "Không thể chia sẻ ảnh này. Dùng PNG, JPEG hoặc WebP tối đa 1 MB mỗi ảnh, 8 MB mỗi bảng.";
    if (rejectedImage && this.state.error !== imageError) this.update({ error: imageError });
    if (!merged && !added.length) return;
    for (const image of added) this.dirtyImages.set(image.id, image);
    if (merged) for (const [id, element] of merged.changes) this.dirtyScene.set(id, element);
    this.update({ scene: merged?.elements ?? this.state.scene, files: known, ...(added.length && !rejectedImage && this.state.error === imageError ? { error: undefined } : {}) });
    this.scheduleSceneSend();
  }

  private scheduleSceneSend() {
    if (!this.transport || this.disposed || !this.canPublish || (!this.dirtyScene.size && !this.dirtyImages.size) || this.sceneTimer || this.sceneSending) return;
    const transport = this.transport;
    this.sceneTimer = setTimeout(() => {
      this.sceneTimer = undefined;
      if (this.disposed || !this.canPublish) return;
      const changes = [...this.dirtyScene.values()];
      const images = [...this.dirtyImages.values()];
      this.dirtyScene.clear();
      this.dirtyImages.clear();
      this.sceneSending = true;
      const send = async () => {
        for (const image of images) {
          if (this.disposed) return;
          await transport.sendSnapshot(JSON.stringify({ image }));
        }
        if (!this.disposed && changes.length) await transport.sendSnapshot(JSON.stringify({ scene: changes }));
      };
      void send().catch(() => {
        if (!this.disposed) this.update({ error: 'Chưa đồng bộ được bảng trắng. Hãy kết nối lại để thử lại.' });
      }).finally(() => {
        this.sceneSending = false;
        this.scheduleSceneSend();
      });
    }, 90);
  }

  moveCursor(point: VoiceBoardPoint | null, ink?: Ink, scene = false) {
    if (this.disposed || !this.state.boardOpen) return;
    const now = performance.now();
    if (point && now - this.lastCursorSent < 40) return;
    this.lastCursorSent = point ? now : -Infinity;
    const trail = ink && parseInk({ ...ink, points: ink.points.slice(-cursorPointLimit) }, cursorPointLimit);
    this.send({ kind: 'cursor', seq: ++this.cursorSequence, point, ink: trail, scene }, false);
  }

  removeCursor(id: string) {
    const timeout = this.cursorTimeouts.get(id);
    if (timeout) clearTimeout(timeout);
    this.cursorTimeouts.delete(id);
    if (this.state.cursors.some(cursor => cursor.id === id)) {
      this.update({ cursors: this.state.cursors.filter(cursor => cursor.id !== id) });
    }
  }

  removePeer(id: string) {
    this.removeCursor(id);
    this.cursorSequences.delete(id);
    this.snapshotReplies.delete(id);
  }

  requestSync() {
    if (this.disposed || !this.canPublish) return;
    this.send({ kind: 'sync' });
    this.shareSnapshot();
  }

  private shareSnapshot(destinationIdentity?: string) {
    if (!this.transport || (!this.messages.length && !this.strokes.length && !this.state.scene.length && !this.boardStarter)) return;
    const snapshot = JSON.stringify({ messages: this.messages, strokes: this.strokes, scene: this.state.scene, boardStarter: this.boardStarter });
    const transport = this.transport;
    const images = this.state.files;
    const referenced = new Set(this.state.scene.filter(element => element.type === "image" && element.isDeleted !== true).map(element => element.fileId));
    const send = async () => {
      await transport.sendSnapshot(snapshot, destinationIdentity);
      for (const [id, image] of images) {
        if (this.disposed) return;
        if (referenced.has(id)) await transport.sendSnapshot(JSON.stringify({ image }), destinationIdentity);
      }
    };
    void send().catch(() => {});
  }

  private receiveBoardStart(name: string, invite: boolean) {
    if (this.state.boardOpen) return;
    this.boardStarter = name;
    this.update({ boardOpen: true, invitation: invite ? name : undefined });
  }

  receive(data: string, sender: VoicePeer) {
    if (this.disposed) return;
    const event = parseJson(data, voicePacketLimit);
    if (!event) return;
    const name = sender.name.slice(0, 120) || 'Người tham gia';
    switch (event.kind) {
      case 'chat': {
        const message = parseChat(event, name);
        if (message) this.merge([message], []);
        break;
      }
      case 'stroke': {
        const stroke = parseStroke(event.stroke);
        if (stroke) this.merge([], [stroke]);
        break;
      }
      case 'board':
        this.receiveBoardStart(name, true);
        break;
      case 'cursor': {
        if (!this.state.boardOpen || !validClock(event.seq) || event.seq <= (this.cursorSequences.get(sender.id) ?? -1)) return;
        const scene = event.scene === true;
        const point = event.point === null ? null : scene ? parseScenePoint(event.point) : parsePoint(event.point);
        if (point === undefined) return;
        this.cursorSequences.set(sender.id, event.seq);
        if (!point) {
          this.removeCursor(sender.id);
          return;
        }
        const previous = this.cursorTimeouts.get(sender.id);
        if (previous) clearTimeout(previous);
        const ink = parseInk(event.ink, cursorPointLimit);
        const cursors = this.state.cursors.filter(cursor => cursor.id !== sender.id);
        this.update({ cursors: [...cursors, { id: sender.id, name, color: cursorColor(sender.id), point, ink, scene }] });
        this.cursorTimeouts.set(sender.id, setTimeout(() => this.removeCursor(sender.id), 4000));
        break;
      }
      case 'sync': {
        if (!this.canPublish || !this.transport || (!this.messages.length && !this.strokes.length && !this.state.scene.length && !this.boardStarter)) return;
        const now = Date.now();
        if (now - (this.snapshotReplies.get(sender.id) ?? -Infinity) < 2000) return;
        this.snapshotReplies.set(sender.id, now);
        this.shareSnapshot(sender.id);
        break;
      }
    }
  }

  receiveSnapshot(data: string) {
    if (this.disposed) return;
    const snapshot = parseJson(data, voiceSnapshotLimit);
    if (!snapshot) return;
    if ("image" in snapshot) {
      const image = addVoiceBoardImage(this.state.files, snapshot.image);
      if (image) this.update({ files: new Map(this.state.files).set(image.id, image) });
    }
    if (Array.isArray(snapshot.scene)) {
      const merged = mergeVoiceScene(this.state.scene, snapshot.scene);
      if (merged) this.update({ scene: merged.elements });
    }
    if (!Array.isArray(snapshot.messages) || snapshot.messages.length > chatLimit ||
        !Array.isArray(snapshot.strokes) || snapshot.strokes.length > strokeLimit) return;
    const messages = snapshot.messages.flatMap(value => {
      const message = parseChat(value);
      return message ? [message] : [];
    });
    const strokes = snapshot.strokes.flatMap(value => {
      const stroke = parseStroke(value);
      return stroke ? [stroke] : [];
    });
    this.merge(messages, strokes);
    if (validString(snapshot.boardStarter, 120)) this.receiveBoardStart(snapshot.boardStarter, false);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.sceneTimer) clearTimeout(this.sceneTimer);
    this.dirtyScene.clear();
    this.dirtyImages.clear();
    for (const timeout of this.cursorTimeouts.values()) clearTimeout(timeout);
    this.cursorTimeouts.clear();
    this.cursorSequences.clear();
    this.snapshotReplies.clear();
    this.localMessageIds.clear();
    this.messages = [];
    this.strokes = [];
    this.boardStarter = undefined;
    this.state = emptyState();
    this.listeners.forEach(listener => listener());
    this.listeners.clear();
  }
}
