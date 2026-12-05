import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react';
import { autoMessageLinks, messageUrl, parseMessage, serializeMessage, type MessageToken } from '@/lib/message-format';

type Style = 'bold' | 'italic' | 'code';
type Selection = { start: number; end: number };
const editorHighlights = new Map<HTMLElement, Range[]>();
function paintLinks(editor: HTMLElement, clear = false) {
  if (!globalThis.Highlight || !CSS.highlights) return;
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  while (!clear && walker.nextNode()) {
    const node = walker.currentNode;
    if (node.parentElement?.closest('code, [data-dm-url]')) continue;
    for (const link of autoMessageLinks(node.textContent ?? '')) {
      const range = document.createRange(); range.setStart(node, link.start); range.setEnd(node, link.end); ranges.push(range);
    }
  }
  if (clear) editorHighlights.delete(editor); else editorHighlights.set(editor, ranges);
  CSS.highlights.set('dm-auto-link', new Highlight(...[...editorHighlights.values()].flat()));
}
export type DmEditor = {
  focus: () => void;
  selection: () => Selection;
  restore: (range: Selection) => void;
  toggle: (style: Style) => void;
  insert: (token: MessageToken, range?: Selection) => void;
};

function merge(tokens: MessageToken[]) {
  const result: MessageToken[] = [];
  for (const token of tokens) {
    if (!token.text) continue;
    const last = result.at(-1);
    if (last?.kind === token.kind && (token.kind !== 'link' || (last.kind === 'link' && last.url === token.url))) last.text += token.text;
    else result.push({ ...token });
  }
  return result;
}

function read(root: Node): MessageToken[] {
  const tokens: MessageToken[] = [];
  // Chromium leaves a placeholder break behind when the editable is cleared.
  if (root.childNodes.length === 1 && root.firstChild instanceof HTMLBRElement) return tokens;
  function visit(node: Node, mark: MessageToken = { kind: 'text', text: '' }) {
    if (node.nodeType === Node.TEXT_NODE) { tokens.push({ ...mark, text: node.textContent ?? '' }); return; }
    if (node instanceof HTMLElement) {
      if (node.tagName === 'BR') { tokens.push({ kind: 'text', text: '\n' }); return; }
      if (/^(DIV|P)$/.test(node.tagName) && tokens.length && !tokens.at(-1)?.text.endsWith('\n')) tokens.push({ kind: 'text', text: '\n' });
      const url = node.dataset.dmUrl && messageUrl(node.dataset.dmUrl);
      if (url) mark = { kind: 'link', text: '', url };
      else if (node.tagName === 'STRONG' || node.tagName === 'B') mark = { kind: 'bold', text: '' };
      else if (node.tagName === 'EM' || node.tagName === 'I') mark = { kind: 'italic', text: '' };
      else if (node.tagName === 'CODE') mark = { kind: 'code', text: '' };
    }
    node.childNodes.forEach(child => visit(child, mark));
  }
  root.childNodes.forEach(child => visit(child));
  return merge(tokens);
}

const plain = (tokens: MessageToken[]) => tokens.map(token => token.text).join('');
function slice(tokens: MessageToken[], start: number, end = Infinity) {
  let index = 0;
  return tokens.flatMap(token => {
    const text = token.text.slice(Math.max(0, start - index), Math.max(0, end - index));
    index += token.text.length;
    return text ? [{ ...token, text }] : [];
  });
}

function fragment(tokens: MessageToken[]) {
  const result = document.createDocumentFragment();
  for (const token of tokens) {
    if (token.kind === 'text') { result.append(document.createTextNode(token.text)); continue; }
    const mark = document.createElement(token.kind === 'bold' ? 'strong' : token.kind === 'italic' ? 'em' : token.kind === 'code' ? 'code' : 'span');
    if (token.kind === 'link') mark.dataset.dmUrl = token.url;
    mark.textContent = token.text;
    result.append(mark);
  }
  return result;
}

export function DmRichEditor({ editorRef, value, onChange, onStyle, disabled, label, placeholder, id, onSend, className = '', invalid }: {
  editorRef: Ref<DmEditor>; value: string; onChange: (value: string) => void; onStyle: (style: Style | null) => void;
  disabled: boolean; label: string; placeholder?: string; id?: string; onSend?: () => void; className?: string; invalid?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const lastValue = useRef<string | undefined>(undefined);
  const saved = useRef<Selection>({ start: 0, end: 0 });
  const typing = useRef<{ style: Style | 'text'; at: number } | null>(null);
  const composing = useRef(false);
  const compositionRange = useRef<Selection | null>(null);
  const history = useRef<{ undo: string[]; redo: string[] }>({ undo: [], redo: [] });

  function selection() {
    const node = root.current;
    const current = window.getSelection();
    if (!node || !current?.rangeCount) return saved.current;
    const range = current.getRangeAt(0);
    if (!node.contains(range.startContainer) || !node.contains(range.endContainer)) return saved.current;
    const prefix = document.createRange(); prefix.selectNodeContents(node);
    prefix.setEnd(range.startContainer, range.startOffset);
    let start = plain(read(prefix.cloneContents())).length;
    prefix.setEnd(range.endContainer, range.endOffset);
    let end = plain(read(prefix.cloneContents())).length;
    const text = plain(read(node));
    const splitsPair = (offset: number) => /[\uD800-\uDBFF]/.test(text[offset - 1] ?? '') && /[\uDC00-\uDFFF]/.test(text[offset] ?? '');
    if (start === end && splitsPair(start)) start = ++end;
    else { if (splitsPair(start)) start--; if (splitsPair(end)) end++; }
    return saved.current = { start, end };
  }

  function restore(range: Selection) {
    const node = root.current;
    if (!node || disabled) return;
    node.focus({ preventScroll: true });
    const place = (offset: number): [Node, number] => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const length = walker.currentNode.textContent?.length ?? 0;
        if (offset <= length) return [walker.currentNode, offset];
        offset -= length;
      }
      return [node, node.childNodes.length];
    };
    const selected = document.createRange();
    selected.setStart(...place(range.start)); selected.setEnd(...place(range.end));
    window.getSelection()?.removeAllRanges(); window.getSelection()?.addRange(selected);
    saved.current = range;
  }

  function publish(record = true) {
    if (!root.current) return;
    paintLinks(root.current);
    const next = serializeMessage(read(root.current));
    if (record && lastValue.current !== undefined && lastValue.current !== next) {
      history.current.undo.push(lastValue.current);
      if (history.current.undo.length > 100) history.current.undo.shift();
      history.current.redo = [];
    }
    lastValue.current = next;
    onChange(next);
  }

  function replay(redo: boolean) {
    if (!root.current || disabled || lastValue.current === undefined) return;
    const from = redo ? history.current.redo : history.current.undo;
    const to = redo ? history.current.undo : history.current.redo;
    const next = from.pop();
    if (next === undefined) return;
    to.push(lastValue.current);
    const end = plain(parseMessage(next)).length;
    root.current.replaceChildren(fragment(parseMessage(next)));
    typing.current = null;
    restore({ start: end, end });
    publish(false);
  }

  function replace(range: Selection, inserted: MessageToken[], keepSelection = false) {
    const node = root.current;
    if (!node || disabled) return;
    const previous = read(node);
    const next = merge([...slice(previous, 0, range.start), ...inserted, ...slice(previous, range.end)]);
    // Rebuild only for explicit editor commands, not native typing or IME updates.
    node.replaceChildren(fragment(next));
    const end = range.start + plain(inserted).length;
    restore({ start: keepSelection ? range.start : end, end });
    publish();
  }

  function currentStyle(range: Selection): Style | null {
    if (range.start === range.end && typing.current?.at === range.start) return typing.current.style === 'text' ? null : typing.current.style;
    const tokens = read(root.current!);
    const chosen = slice(tokens, Math.max(0, range.start === range.end ? range.start - 1 : range.start), range.end);
    const kind = chosen[0]?.kind;
    return (kind === 'bold' || kind === 'italic' || kind === 'code') && chosen.every(token => token.kind === kind) ? kind : null;
  }

  useImperativeHandle(editorRef, () => ({
    focus: () => root.current?.focus(), selection, restore,
    toggle: style => {
      if (disabled || !root.current) return;
      const range = selection();
      const kind = currentStyle(range) === style ? 'text' : style;
      if (range.start === range.end) { typing.current = { style: kind, at: range.start }; restore(range); }
      else { typing.current = null; replace(range, [{ kind, text: plain(slice(read(root.current), range.start, range.end)) }], true); }
      onStyle(kind === 'text' ? null : kind);
    },
    insert: (token, range = selection()) => { typing.current = null; replace(range, [token]); onStyle(null); },
  }));

  useLayoutEffect(() => {
    if (!root.current || lastValue.current === value) return;
    root.current.replaceChildren(fragment(parseMessage(value)));
    paintLinks(root.current);
    lastValue.current = value;
    history.current = { undo: [], redo: [] };
    typing.current = null; saved.current = { start: 0, end: 0 }; onStyle(null);
  }, [value, onStyle]);

  useLayoutEffect(() => {
    const editor = root.current!;
    paintLinks(editor);
    return () => paintLinks(editor, true);
  }, []);

  useEffect(() => {
    const node = root.current!;
    const update = () => {
      if (disabled || composing.current || document.activeElement !== node) return;
      const range = selection();
      if (typing.current && (range.start !== range.end || range.start !== typing.current.at)) typing.current = null;
      onStyle(currentStyle(range));
    };
    const beforeInput = (event: InputEvent) => {
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        if (!event.cancelable) return;
        event.preventDefault(); replay(event.inputType === 'historyRedo'); return;
      }
      if (!typing.current || composing.current || event.isComposing || event.inputType !== 'insertText' || !event.data) return;
      const range = selection(); const mark = typing.current;
      if (range.start !== mark.at || range.end !== mark.at || !event.cancelable) return;
      event.preventDefault();
      typing.current = { style: mark.style, at: range.start + event.data.length };
      replace(range, [{ kind: mark.style, text: event.data }]);
    };
    node.addEventListener('beforeinput', beforeInput);
    document.addEventListener('selectionchange', update);
    return () => { node.removeEventListener('beforeinput', beforeInput); document.removeEventListener('selectionchange', update); };
  });

  return <div ref={root} id={id} data-dm-editor role="textbox" aria-label={label} aria-multiline={!onSend} aria-disabled={disabled || undefined} aria-invalid={invalid || undefined}
    aria-describedby={invalid && onSend ? 'dm-length-error' : undefined} aria-placeholder={placeholder} data-placeholder={placeholder}
    contentEditable={!disabled} tabIndex={disabled ? -1 : 0} className={`dm-rich-editor whitespace-pre-wrap wrap-anywhere ${className}`}
    onInput={() => { if (!composing.current) publish(); }}
    onPaste={event => { event.preventDefault(); const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\0/g, ''); if (text) replace(selection(), [{ kind: 'text', text: onSend ? text.replace(/\n/g, ' ') : text }]); }}
    onDrop={event => event.preventDefault()}
    onCompositionStart={() => { compositionRange.current = selection(); composing.current = true; }}
    onCompositionEnd={event => {
      composing.current = false;
      const start = compositionRange.current?.start; const mark = typing.current;
      if (mark && start === mark.at && event.data && root.current && plain(read(root.current)).slice(start, start + event.data.length) === event.data) {
        typing.current = { ...mark, at: start + event.data.length };
        replace({ start, end: start + event.data.length }, [{ kind: mark.style, text: event.data }]);
      } else publish();
    }}
    onKeyDown={event => {
      if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
        event.preventDefault(); replay(key === 'y' || event.shiftKey); return;
      }
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (onSend) onSend();
      else { typing.current = null; replace(selection(), [{ kind: 'text', text: '\n' }]); }
    }} />;
}