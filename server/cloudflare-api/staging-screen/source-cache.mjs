const minute = 60_000;
const maxSize = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const normalize = text => text.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();

function lifetime(query) {
  const words = query.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
  if (/\b(gia vang|vang sjc|ty gia|ti gia|hoi doai|chung khoan|co phieu|vnindex|vn index|gold prices?|price of gold|exchange rates?|stock market|stocks?|forex|bitcoin|btc|eth|usd|vnd|eur|crypto)\b/.test(words)) return minute;
  if (/\b(thoi tiet|nhiet do|du bao|weather|forecast|tin tuc|tin moi|thoi su|news|latest|moi nhat|hom nay|today|hien tai|bay gio|current|live|now)\b/.test(words)) return 5 * minute;
  if (/\b(lich su|khoa hoc|dinh nghia|kien thuc|toan hoc|vat ly|hoa hoc|sinh hoc|dia ly|history|science|definition|physics|chemistry|biology|geography|mathematics)\b/.test(words)) return 1440 * minute;
  return 30 * minute;
}

export function lookup(command) {
  if (!command.url || command.step) return null;
  const query = command.query && normalize(command.query);
  const image = command.imageQuery && normalize(command.imageQuery);
  if ([query, image].some(text => text && /(?:https?:\/\/\S+\?|\b(?:password|passwd|token|secret|api[_ -]?key|cookie|mật khẩu|mã xác thực)\s*[:=])/i.test(text))) return null;
  const article = !query && command.readPage !== false;
  const url = command.url;
  if (article && (url.search || url.hash || /\b(login|auth|reset-password|oauth|verify|token|invite)\b/i.test(url.pathname))) return null;
  const key = query ? 'q:' + query : article ? 'url:' + url.href : null;
  const pictures = image ? 'img:' + image : null;
  return {
    key, pictures,
    ttl: query ? lifetime(query) : 60 * minute,
    flight: JSON.stringify([key, pictures, command.count ?? 0, !!command.capture]),
  };
}

export class SourceCache {
  #entries = new Map();
  #bytes = 0;

  #remove(key, entry) {
    this.#entries.delete(key);
    this.#bytes -= entry.size;
  }

  get(key, now) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    if (now >= entry.expires) {
      this.#remove(key, entry);
      return;
    }
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return JSON.parse(entry.json);
  }

  put(key, value, now, ttl) {
    const json = JSON.stringify(value);
    const size = encoder.encode(key).length + encoder.encode(json).length;
    for (const [id, entry] of this.#entries) {
      if (id === key || now >= entry.expires) this.#remove(id, entry);
    }
    if (size > maxSize) return;
    while (this.#entries.size >= 100 || this.#bytes + size > maxSize) {
      const [oldest, entry] = this.#entries.entries().next().value;
      this.#remove(oldest, entry);
    }
    this.#entries.set(key, {json, size, expires:now + ttl});
    this.#bytes += size;
  }
}
