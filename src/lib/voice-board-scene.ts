import { isVoiceBoardImageId } from './voice-board-images';

export interface VoiceSceneElement extends Record<string, unknown> {
  id: string;
  version: number;
  versionNonce: number;
  type: string;
}

const sceneTypes = new Set(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text', 'frame', 'image']);
const elementLimit = 800;
const sizeLimit = 650_000;

function isSceneElement(value: unknown): value is VoiceSceneElement {
  if (!value || typeof value !== 'object') return false;
  const element = { ...value } as Record<string, unknown>;
  return typeof element.id === 'string' && element.id.length > 0 && element.id.length <= 80 &&
    Number.isSafeInteger(element.version) && Number.isSafeInteger(element.versionNonce) &&
    typeof element.type === 'string' && sceneTypes.has(element.type) &&
    typeof element.isDeleted === 'boolean' &&
    (element.type !== 'image' || isVoiceBoardImageId(element.fileId)) &&
    [element.x, element.y, element.width, element.height].every(number =>
      typeof number === 'number' && Number.isFinite(number) && Math.abs(number) <= 1_000_000);
}

export function mergeVoiceScene(previous: VoiceSceneElement[], incoming: readonly unknown[]) {
  if (incoming.length > elementLimit) return;
  const scene = new Map(previous.map(element => [element.id, element]));
  const changes = new Map<string, VoiceSceneElement>();
  for (const element of incoming) {
    if (!isSceneElement(element)) continue;
    const current = scene.get(element.id);
    if (current && (element.version < current.version ||
        (element.version === current.version && element.versionNonce >= current.versionNonce))) continue;
    // Excalidraw can mutate a live element in place while the user draws it.
    const snapshot = structuredClone(element);
    scene.set(snapshot.id, snapshot);
    changes.set(snapshot.id, snapshot);
  }
  if (!changes.size) return;
  const elements = [...scene.values()];
  if (elements.length > elementLimit || JSON.stringify(elements).length > sizeLimit) return;
  return { elements, changes };
}
