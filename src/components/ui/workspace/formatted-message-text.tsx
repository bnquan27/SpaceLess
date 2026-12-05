import { invoke, isTauri } from '@tauri-apps/api/core';
import { autoMessageLinks, messageUrl, parseMessage } from '@/lib/message-format';
import { useBackend } from '@/lib/workspace-backend';
import { useState } from 'react';
import { linkIsBlocked } from './dm-link-preview';

export function FormattedMessageText({ text, links = true }: { text: string; links?: boolean }) {
  const backend = useBackend();
  const [notice, setNotice] = useState('');
  function anchor(label: string, url: string, key: number) {
    const className = 'underline underline-offset-2';
    if (!backend && !isTauri()) return <a key={key} href={url} target="_blank" rel="noopener noreferrer" className={className}>{label}</a>;
    return <button type="button" key={key} role="link" className={`${className} text-left wrap-anywhere`} onClick={() => {
      setNotice('');
      void (async () => {
        const target = messageUrl(url);
        if (!target) return;
        if (backend && await linkIsBlocked(backend.api, target)) { setNotice('Không mở: liên kết bị cảnh báo nguy hiểm.'); return; }
        await invoke('open_message_link', { url: target });
      })().catch(() => setNotice('Không mở được liên kết.'));
    }}>{label}</button>;
  }
  function inline(value: string) {
    if (!links) return value;
    const result = [];
    let start = 0;
    for (const link of autoMessageLinks(value)) {
      result.push(value.slice(start, link.start), anchor(link.label, link.url, link.start));
      start = link.end;
    }
    return [...result, value.slice(start)];
  }
  return <>{parseMessage(text).map((token, index) => {
    switch (token.kind) {
      case 'bold': return <strong key={index}>{inline(token.text)}</strong>;
      case 'italic': return <em key={index} className="dm-formatted-em">{inline(token.text)}</em>;
      case 'code': return <code key={index} className="rounded bg-black/15 px-1 font-mono">{token.text}</code>;
      case 'link': return links ? anchor(token.text, token.url, index) : token.text;
      default: return <span key={index}>{inline(token.text)}</span>;
    }
  })}{notice && <span role="alert"> {notice}</span>}</>;
}