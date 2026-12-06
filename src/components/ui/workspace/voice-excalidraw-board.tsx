import { useEffect, useState, useSyncExternalStore } from 'react';
import { CaptureUpdateAction, Excalidraw, reconcileElements, restoreElements } from '@excalidraw/excalidraw';
import type { BinaryFileData, Collaborator, ExcalidrawImperativeAPI, SocketId } from '@excalidraw/excalidraw/types';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import '@excalidraw/excalidraw/index.css';
import './voice-excalidraw-board.css';
import type { VoiceRoomCollaboration } from '@/lib/voice-collaboration';
import { addVoiceBoardImage, voiceBoardImageMaxBytes, type VoiceBoardImage } from '@/lib/voice-board-images';

const imageError = 'Dùng ảnh PNG, JPEG hoặc WebP tối đa 1 MB mỗi ảnh, 8 MB và 32 ảnh mỗi bảng.';

function toExcalidrawFile(file: VoiceBoardImage): BinaryFileData {
  return { ...file, id: file.id as BinaryFileData['id'], dataURL: file.dataURL as BinaryFileData['dataURL'] };
}

export default function VoiceExcalidrawBoard({ collaboration }: { collaboration: VoiceRoomCollaboration }) {
  const { scene, files, cursors } = useSyncExternalStore(collaboration.subscribe, collaboration.getSnapshot);
  const [api, setApi] = useState<ExcalidrawImperativeAPI>();
  const [ready, setReady] = useState(false);
  const [sceneError, setSceneError] = useState(false);
  const [pasteError, setPasteError] = useState<string>();

  useEffect(() => {
    if (!api || !ready) return;
    const registered = api.getFiles();
    const missing = [...files.values()].filter(file => !registered[file.id]);
    if (missing.length) api.addFiles(missing.map(toExcalidrawFile));
    const local = api.getSceneElementsIncludingDeleted();
    const versions = new Map(local.map(element => [element.id, element]));
    const incoming = scene.filter(element => {
      if (element.type === 'image' && !element.isDeleted &&
          (typeof element.fileId !== 'string' || !files.has(element.fileId))) return false;
      const current = versions.get(element.id);
      return !current || element.version > current.version ||
        (element.version === current.version && element.versionNonce < current.versionNonce);
    });
    if (!incoming.length) return;
    try {
      const restored = restoreElements(incoming as unknown as ExcalidrawElement[], null);
      const elements = reconcileElements(local, restored as unknown as Parameters<typeof reconcileElements>[1], api.getAppState());
      api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
      setSceneError(false);
    } catch {
      setSceneError(true);
    }
  }, [api, ready, scene, files]);

  useEffect(() => {
    if (!api) return;
    const collaborators = new Map<SocketId, Collaborator>();
    for (const cursor of cursors) {
      if (!cursor.scene) continue;
      collaborators.set(cursor.id as SocketId, {
        id: cursor.id,
        username: cursor.name,
        pointer: { x: cursor.point[0], y: cursor.point[1], tool: 'pointer' },
        color: { background: cursor.color, stroke: cursor.color },
      });
    }
    api.updateScene({ collaborators, captureUpdate: CaptureUpdateAction.NEVER });
  }, [api, cursors]);

  useEffect(() => () => collaboration.moveCursor(null, undefined, true), [collaboration]);

  return (
    <section aria-label="Bảng trắng dùng chung" data-excalidraw-board data-scene-count={scene.filter(element => !element.isDeleted).length}
      className="relative min-h-0 min-w-0 flex-1 overflow-hidden" onPointerLeave={() => collaboration.moveCursor(null, undefined, true)}>
      {(sceneError || pasteError) && <p role="alert" className="absolute left-3 top-3 z-30 rounded bg-red-900 px-3 py-2 text-xs text-white">{pasteError || 'Một cập nhật bảng trắng không hợp lệ.'}</p>}
      <Excalidraw
        langCode="vi-VN"
        theme="light"
        isCollaborating
        excalidrawAPI={setApi}
        handleKeyboardGlobally={false}
        validateEmbeddable={false}
        UIOptions={{ tools: { image: true }, canvasActions: { loadScene: false, clearCanvas: false, saveToActiveFile: false } }}
        generateIdForFile={async file => {
          if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > voiceBoardImageMaxBytes) {
            throw new Error(imageError);
          }
          const bytes = await file.arrayBuffer();
          const digest = await crypto.subtle.digest('SHA-256', bytes);
          const id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
          if (!files.has(id)) {
            const dataURL = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error(imageError));
              reader.onerror = () => reject(new Error(imageError));
              reader.readAsDataURL(file);
            });
            if (!addVoiceBoardImage(files, { id, mimeType: file.type, dataURL, created: Date.now() })) throw new Error(imageError);
          }
          setPasteError(undefined);
          return id;
        }}
        onPaste={(data, event) => {
          const known = new Map(files);
          for (const file of Object.values(data.files ?? {})) {
            const existing = known.get(file.id);
            if (existing) {
              if (existing.mimeType !== file.mimeType || existing.dataURL !== file.dataURL) { setPasteError(imageError); return false; }
              continue;
            }
            const image = addVoiceBoardImage(known, file);
            if (!image) { setPasteError(imageError); return false; }
            known.set(image.id, image);
          }
          if (event?.clipboardData?.files.length || data.elements?.some(element =>
            element.type === 'embeddable' || element.type === 'iframe' ||
            (element.type === 'image' && (!element.fileId || !known.has(element.fileId))))) {
            setPasteError(imageError);
            return false;
          }
          setPasteError(undefined);
          return true;
        }}
        onChange={(elements, appState, binaryFiles) => {
          if (!ready) setReady(true);
          const pending = appState.pendingImageElementId;
          collaboration.updateScene(pending ? elements.filter(element => element.id !== pending) : elements, binaryFiles);
        }}
        onPointerUpdate={({ pointer }) => collaboration.moveCursor([pointer.x, pointer.y], undefined, true)}
        initialData={{ appState: { currentItemStrokeColor: '#7052b6', viewBackgroundColor: '#faf9fc' } }}
      />
    </section>
  );
}
