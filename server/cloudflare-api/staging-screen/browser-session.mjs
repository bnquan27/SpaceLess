import { SqliteCache } from './sqlite-cache.mjs';
import { SourceCache, lookup } from './source-cache.mjs';
import { searchUrl } from './research.mjs';

const idleTimeout = 120_000;
const retry = 2_000;
const failure = (status, code, message) => ({data:{error:{code, message}}, status});
const unavailable = () => failure(503, 'BROWSER_UNAVAILABLE', 'Không thể kết nối trình duyệt. Vui lòng thử lại.');
const limited = () => failure(429, 'BROWSER_LIMIT', 'Chưa thể mở phiên duyệt web mới do giới hạn của Cloudflare. Vui lòng thử lại sau.');
const busy = () => failure(429, 'BROWSER_BUSY', 'Trình duyệt của bạn đang bận. Vui lòng thử lại sau.');

function research(input, url) {
  const { imageQuery, count = 0, capture = false } = input;
  const query = url ? undefined : input.value;
  const valid = text => typeof text === 'string' && text.trim() && text.length <= 512;
  if (input.step !== undefined || typeof capture !== 'boolean' || (capture && !url) ||
      (query !== undefined && !valid(query)) || (!query && !url && !imageQuery) ||
      !Number.isInteger(count) || count < 0 || count + Number(capture) > 5 ||
      (count ? !valid(imageQuery) : imageQuery !== undefined)) return null;
  const domains = new Set(url ? [url.hostname] : []);
  if (query) domains.add('html.duckduckgo.com');
  if (imageQuery) domains.add('duckduckgo.com');
  if (imageQuery) domains.add('external-content.duckduckgo.com');
  return { action: 'research', url: url ?? new URL(query ? 'https://html.duckduckgo.com/' : 'https://duckduckgo.com/'),
    readPage: !!url || !!query, query, imageQuery, count, capture, domains: [...domains] };
}

export function parseAction(input) {
  const { action, value, step } = input ?? {};
  if (typeof value !== 'undefined' && (typeof value !== 'string' || value.length > 4096)) return null;
  switch (action) {
    case 'research': return research(input);
    case 'open': {
      const url = URL.parse(value);
      if (!url || url.protocol !== 'https:' || url.port || url.username || url.password ||
          !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(url.hostname) ||
          /\.(localhost|local|internal|home\.arpa)$/.test(url.hostname)) return null;
      if (input.research === true) return research(input, url);
      if (step === undefined) return { action, url };
      if (!Number.isSafeInteger(step?.y) || step.y < 0) return null;
      switch (step.action) {
        case 'read':
          break;
        case 'scroll':
          if (!['up', 'down'].includes(step.value)) return null;
          break;
        case 'click':
        case 'type': {
          const item = step.expected;
          if (typeof item?.ref !== 'string' || !/^[a-f0-9]{8}-([0-9]|1[0-5])$/.test(item.ref) ||
              !item.label || !item.role) return null;
          if (step.action === 'type' && (typeof step.value !== 'string' || !step.value || step.value.length > 1000)) return null;
          break;
        }
        default:
          return null;
      }
      return { action, url, step };
    }
    case 'search': {
      if (!value?.trim() || value.length > 512) return null;
      return { action, url:searchUrl(value), query:value };
    }
    case 'read':
    case 'close':
      return { action };
    default:
      return null;
  }
}

export class BrowserSession {
  constructor(storage, binding, execute, now = Date.now) {
    this.storage = storage;
    this.binding = binding;
    this.execute = execute;
    this.now = now;
    this.cache = new SourceCache();
    if (storage.sql) {
      try {
        this.disk = new SqliteCache(storage);
      } catch {
        console.warn('Mochi SQLite cache unavailable');
      }
    }
  }

  cached(key, count = 0) {
    const now = this.now();
    const value = this.cache.get(key, now);
    if (value && !count) return {value};
    try {
      const entry = this.disk?.get(key, now, count);
      if (entry) {
        if (!value) this.cache.put(key, entry.value, now, entry.expires - now);
        return {...entry, disk:true};
      }
    } catch {
      console.warn('Mochi cache read failed');
    }
    return {value};
  }

  async remember(key, value, ttl, photos) {
    const now = this.now();
    this.cache.put(key, value, now, ttl);
    try {
      await this.disk?.put(key, value, now, ttl, photos);
    } catch {
      console.warn('Mochi cache write failed');
    }
  }

  async scheduleExpiry() {
    if (!this.disk) return;
    try {
      const session = await this.storage.get('session');
      if (session && (!session.id || !session.expires)) return;
      let next = this.disk.maintain(this.now());
      if (session) next = Math.min(next ?? Infinity, session.expires);
      if (next !== null) await this.storage.setAlarm(next);
      else await this.storage.deleteAlarm();
    } catch {
      console.warn('Mochi cache maintenance failed');
    }
  }

  async save(session, deadline) {
    await Promise.all([this.storage.put('session', session), this.storage.setAlarm(deadline)]);
  }

  async acquire(allowedDomains) {
    const limits = await this.binding.limits();
    if (limits.allowedBrowserAcquisitions === 0 || limits.activeSessions.length >= limits.maxConcurrentSessions) {
      return null;
    }
    const expires = this.now() + idleTimeout + 15_000;
    await this.save({ expires }, expires);
    try {
      const { sessionId } = await this.binding.acquire({
        keepAlive: idleTimeout, recording: false, guardrails: { allowedDomains },
      });
      return { id:sessionId, expires, allowedDomains };
    } catch (error) {
      if (error.status !== 429 && !/\b429\b/.test(error.message)) throw error;
      await this.end({});
      return null;
    }
  }

  async end(session) {
    if (session.id) {
      await this.save({ ...session, expires: 0 }, this.now() + retry);
      if (await this.binding.getSession(session.id)) {
        const { status } = await this.binding.closeSession(session.id);
        if (status !== 'closed' && await this.binding.getSession(session.id)) return false;
      }
    }
    await Promise.all([this.storage.delete('session'), this.storage.deleteAlarm()]);
    return true;
  }

  async alarm() {
    if (this.busy) {
      await this.storage.setAlarm(this.now() + retry);
      return;
    }
    this.busy = true;
    try {
      const session = await this.storage.get('session');
      if (!session) return;
      if (session.expires > this.now()) await this.storage.setAlarm(session.expires);
      else await this.end(session);
    } finally {
      await this.scheduleExpiry();
      this.busy = false;
    }
  }

  async run(input) {
    const command = parseAction(input);
    if (!command || (input.refresh !== undefined && typeof input.refresh !== 'boolean')) {
      return Response.json({error:{code:'INVALID_BROWSER_ACTION', message:'Yêu cầu duyệt web không hợp lệ.'}}, {status:400});
    }
    const plan = lookup(command);
    const fresh = input.refresh === true;
    const respond = ({data, status}, state, layer) => {
      if (status === 200 && command.action === 'research') {
        const page = data.message && JSON.parse(data.message);
        const sources = !page ? [] : page.sources ?? [{title:page.title, url:data.location.url, text:page.text}];
        data = {sources, photos:data.photos ?? []};
      } else if (status === 200 && data.photos) {
        data = {message:data.message, location:data.location};
      }
      const headers = {'X-Mochi-Cache':state};
      if (layer) headers['X-Mochi-Cache-Layer'] = layer;
      return Response.json(data, {status, headers});
    };
    if (plan && this.flight?.key === plan.flight && !(fresh && this.flight.partial)) {
      return respond(await this.flight.promise, 'joined');
    }
    if (plan && !fresh) {
      const page = plan.key && !command.capture ? this.cached(plan.key) : {};
      const images = plan.pictures ? this.cached(plan.pictures, command.count) : {};
      command.cachedPage = page.value;
      command.cachedPhotos = images.photos;
      if (images.value?.length >= command.count && !images.photos) command.previews = images.value;
      if ((!plan.key || page.value) && (!plan.pictures || images.photos)) {
        const data = {...page.value, photos:images.photos};
        return respond({data, status:200}, 'hit', page.disk || images.disk ? 'sqlite' : 'memory');
      }
    }
    if (this.busy) return respond(busy(), 'busy');
    const partial = !!(command.cachedPage || command.previews || command.cachedPhotos);
    const state = !plan ? 'bypass' : fresh ? 'refresh' : partial ? 'partial' : 'miss';
    const promise = this.perform(command, plan);
    if (plan) this.flight = {key:plan.flight, promise, partial};
    try {
      const result = await promise;
      return respond(result, state);
    } finally {
      if (this.flight?.promise === promise) this.flight = null;
    }
  }

  async perform(command, plan) {
    this.busy = true;
    try {
      let session = await this.storage.get('session');
      if (session && !session.id && session.expires > this.now()) return busy();
      if (command.action === 'close') {
        if (session && !await this.end(session)) return busy();
        return {data:{message:'Đã kết thúc phiên duyệt web.'},status:200};
      }
      if (!command.url) return failure(409, 'BROWSER_CLOSED', 'Phiên đã đóng. Hãy mở trang hoặc tìm kiếm lại.');
      const domains = command.domains ?? [command.url.hostname];
      if (session && (session.expires <= this.now() || session.allowedDomains?.length !== domains.length ||
          !domains.every(domain => session.allowedDomains.includes(domain)) || !await this.binding.getSession(session.id))) {
        if (!await this.end(session)) return busy();
        session = null;
      }
      session ??= await this.acquire(domains);
      if (!session) return limited();
      let result;
      let completed = false;
      try {
        await this.save({id:session.id, expires:session.expires}, session.expires);
        result = await this.execute(session.id, command);
        if (result.error) return {data:result,status:422};
        session.expires = this.now() + idleTimeout;
        await this.save(session, session.expires);
        completed = true;
      } finally {
        if (!completed) await this.end(session);
      }
      const {previews, ...data} = result;
      if (plan?.key && data.message && !command.cachedPage &&
          (command.query || data.location?.url === command.url.href)) {
        await this.remember(plan.key, {message:data.message, location:data.location}, plan.ttl);
      }
      if (plan?.pictures && previews?.length) {
        const photos = data.photos.slice(command.capture ? 1 : 0);
        await this.remember(plan.pictures, previews, 30 * 60_000, photos);
      }
      return {data,status:200};
    } catch {
      return unavailable();
    } finally {
      await this.scheduleExpiry();
      this.busy = false;
    }
  }
}
