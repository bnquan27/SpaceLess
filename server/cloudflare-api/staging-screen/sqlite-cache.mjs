import { Buffer } from 'node:buffer';
import { publicPreview } from './research.mjs';

async function encode(preview, photo) {
  if (!publicPreview(preview.src) || !photo?.data || photo.data.length > 1_066_668) return null;
  const bytes = Buffer.from(photo.data, 'base64');
  if (bytes.length > 800_000 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255 ||
      bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return null;
  return { hash:await crypto.subtle.digest('SHA-256', bytes), bytes };
}

export class SqliteCache {
  constructor(storage) {
    this.storage = storage;
    this.exec = (query, ...args) => storage.sql.exec(query, ...args);
    this.exec(`CREATE TABLE IF NOT EXISTS mochi_sources (
      key TEXT PRIMARY KEY, value TEXT NOT NULL, size INTEGER NOT NULL,
      expires INTEGER NOT NULL, used INTEGER NOT NULL)`);
    this.exec('CREATE INDEX IF NOT EXISTS mochi_lru ON mochi_sources(used)');
    this.exec('CREATE INDEX IF NOT EXISTS mochi_ttl ON mochi_sources(expires)');
    this.exec('CREATE TABLE IF NOT EXISTS mochi_jpegs (hash BLOB PRIMARY KEY, bytes BLOB NOT NULL)');
    this.exec(`CREATE TABLE IF NOT EXISTS mochi_photos (
      key TEXT REFERENCES mochi_sources(key) ON DELETE CASCADE, position INTEGER,
      hash BLOB REFERENCES mochi_jpegs(hash), PRIMARY KEY (key, position))`);
    this.exec('CREATE INDEX IF NOT EXISTS mochi_hash ON mochi_photos(hash)');
    this.used = this.scalar('SELECT coalesce(max(used),0) FROM mochi_sources');
  }

  scalar(query) {
    const [row] = this.exec(query);
    return Object.values(row)[0];
  }

  get(key, now, count = 0) {
    const [row] = this.exec('SELECT value, expires FROM mochi_sources WHERE key = ? AND expires > ?', key, now);
    if (!row) return;
    const value = JSON.parse(row.value);
    let photos;
    if (count && value.length >= count) {
      const rows = this.exec(`SELECT position, bytes FROM mochi_photos JOIN mochi_jpegs USING(hash)
        WHERE key = ? ORDER BY position LIMIT ?`, key, count);
      photos = Array.from(rows, ({position,bytes}) => ({
        title:value[position].title, data:Buffer.from(bytes).toString('base64'),
      }));
      if (photos.length !== count) photos = undefined;
    }
    this.exec('UPDATE mochi_sources SET used = ? WHERE key = ?', ++this.used, key);
    return {value, expires:row.expires, photos};
  }

  removeUnused() {
    this.exec('DELETE FROM mochi_jpegs WHERE NOT EXISTS (SELECT 1 FROM mochi_photos WHERE hash = mochi_jpegs.hash)');
  }

  prune(now) {
    this.exec('DELETE FROM mochi_sources WHERE expires <= ?', now);
    this.removeUnused();
  }

  maintain(now) {
    return this.storage.transactionSync(() => {
      this.prune(now);
      return this.scalar('SELECT min(expires) FROM mochi_sources');
    });
  }

  async put(key, value, now, ttl, photos) {
    const images = photos ? await Promise.all(value.map((preview,i) => encode(preview, photos[i]))) : [];
    const json = JSON.stringify(value);
    const size = Buffer.byteLength(json) + Buffer.byteLength(key);
    this.storage.transactionSync(() => {
      this.exec('DELETE FROM mochi_sources WHERE key = ?', key);
      this.prune(now);
      if (size >= 2 * 1024 * 1024 || images.some(image => !image)) return;
      this.exec('INSERT INTO mochi_sources (key,value,size,expires,used) VALUES (?,?,?,?,?)',
        key, json, size, now + ttl, ++this.used);
      for (const [i, {hash,bytes}] of images.entries()) {
        this.exec('INSERT OR IGNORE INTO mochi_jpegs (hash,bytes) VALUES (?,?)', hash, bytes);
        this.exec('INSERT INTO mochi_photos (key,position,hash) VALUES (?,?,?)', key, i, hash);
      }
      const [total] = this.exec('SELECT count(*) AS entries, sum(size) AS bytes FROM mochi_sources');
      while (total.entries > 200 || total.bytes > 2 * 1024 * 1024) {
        const [old] = this.exec('SELECT key, size FROM mochi_sources ORDER BY used LIMIT 1');
        this.exec('DELETE FROM mochi_sources WHERE key = ?', old.key);
        total.entries--;
        total.bytes -= old.size;
      }
      this.removeUnused();
      while (this.scalar('SELECT sum(length(bytes)) FROM mochi_jpegs') > 8 * 1024 * 1024) {
        this.exec("DELETE FROM mochi_sources WHERE key = (SELECT key FROM mochi_sources WHERE key LIKE 'img:%' ORDER BY used LIMIT 1)");
        this.removeUnused();
      }
    });
  }
}
