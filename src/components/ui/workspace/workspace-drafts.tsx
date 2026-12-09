import { createContext, useContext, useLayoutEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import type { ComposeMessage } from './message-context';
import { escapeMessageText } from '@/lib/message-format';

type MessageDraft = { text: string; files: File[]; reply: ComposeMessage | null };
type Drafts = Map<string, MessageDraft>;

const emptyDraft: MessageDraft = { text: '', files: [], reply: null };
const DraftContext = createContext<{ drafts: Drafts; setDrafts: Dispatch<SetStateAction<Drafts>>; storagePrefix: string } | null>(null);
const richDraftKey = (key: string) => key.startsWith('channel:') ? `rich-${key}` : key;

function readSessionDrafts(storageKey: string): Drafts {
  const drafts: Drafts = new Map();
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return drafts;
    const entries: [string, unknown][] = Object.entries(stored);
    for (const [key, text] of entries) {
      if (typeof text === 'string' && text) drafts.set(key, { ...emptyDraft, text });
    }
  } catch { /* Keep composing when storage is unavailable or invalid. */ }
  return drafts;
}

export function WorkspaceDrafts({ scope, children }: { scope: string; children: ReactNode }) {
  const sessionKey = `spaceless.workspace-drafts.v1:${scope}`;
  const storagePrefix = `spaceless.workspace-drafts.v2:${encodeURIComponent(scope)}:`;
  const [drafts, setDrafts] = useState(() => {
    const saved = readSessionDrafts(sessionKey);
    try {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (!key?.startsWith(storagePrefix)) continue;
        const text = localStorage.getItem(key);
        if (text) saved.set(key.slice(storagePrefix.length), { ...emptyDraft, text });
      }
    } catch { /* Keep the drafts already loaded if storage is unavailable. */ }
    for (const [key, draft] of saved) {
      const target = richDraftKey(key);
      if (key === target) continue;
      if (!saved.has(target)) saved.set(target, { ...draft, text: escapeMessageText(draft.text) });
      saved.delete(key);
    }
    return saved;
  });

  useLayoutEffect(() => {
    try {
      for (const [key, { text }] of readSessionDrafts(sessionKey)) {
        const storageKey = storagePrefix + key;
        if (localStorage.getItem(storageKey) === null) localStorage.setItem(storageKey, text);
      }
      sessionStorage.removeItem(sessionKey);
    } catch { /* Retain the previous session drafts if migration fails. */ }
  }, [sessionKey, storagePrefix]);

  return <DraftContext.Provider value={{ drafts, setDrafts, storagePrefix }}>{children}</DraftContext.Provider>;
}

export function useMessageDraft(key: string | undefined) {
  const store = useContext(DraftContext);
  if (!store) throw new Error('Message drafts require a workspace.');
  const { drafts, setDrafts, storagePrefix } = store;

  function updateDraft(changes: Partial<MessageDraft>) {
    if (!key) return;
    if (changes.text !== undefined) {
      try {
        const storageKey = storagePrefix + key;
        // Retire the plain-text entry before saving or clearing its rich replacement.
        if (key.startsWith('rich-channel:')) localStorage.removeItem(storagePrefix + key.slice('rich-'.length));
        if (changes.text) localStorage.setItem(storageKey, changes.text);
        else localStorage.removeItem(storageKey);
      } catch { /* Keep the in-memory draft if storage is unavailable. */ }
    }
    setDrafts(previous => {
      const next = new Map(previous);
      const draft = { ...(previous.get(key) ?? emptyDraft), ...changes };
      if (draft.text || draft.files.length || draft.reply) next.set(key, draft);
      else next.delete(key);
      return next;
    });
  }

  return { draft: (key ? drafts.get(key) : undefined) ?? emptyDraft, updateDraft, clearDraft: () => updateDraft(emptyDraft) };
}
