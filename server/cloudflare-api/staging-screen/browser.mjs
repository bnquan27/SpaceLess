import { DurableObject } from 'cloudflare:workers';
import { connect } from '@cloudflare/playwright';
import { collect, noSources, searchResults, searchUrl } from './research.mjs';
import { BrowserSession } from './browser-session.mjs';

export class MochiBrowser extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.session = new BrowserSession(ctx.storage, env.BROWSER, (id, action) => this.execute(id, action));
  }

  async fetch(request) {
    if (request.method !== 'POST' || request.url !== 'https://browser.internal/action') {
      return new Response(null, {status: 404});
    }
    return this.session.run(await request.json());
  }

  alarm() {
    return this.session.alarm();
  }

  async execute(id, command) {
    const browser = await connect(this.env.BROWSER, id);
    try {
      const context = browser.contexts()[0] ?? await browser.newContext({
        acceptDownloads: false, serviceWorkers: 'block',
      });
      const page = context.pages()[0] ?? await context.newPage();
      page.setDefaultTimeout(5000);
      const result = command.action === 'research'
        ? await collect(page, command, () => interact(page, command.query
          ? {action:'search',url:searchUrl(command.query)}
          : {action:'open',url:command.url}))
        : await interact(page, command);
      await Promise.all(context.pages().filter(tab => tab !== page).map(tab => tab.close()));
      return result;
    } finally {
      await browser.close();
    }
  }
}

export async function interact(page, { action, url, step }) {
  const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 10_000 });
  if (!response?.ok() || new URL(page.url()).hostname !== url.hostname) return noSources();
  const search = action === 'search';
  const sources = search ? await searchResults(page).catch(() => []) : [];
  if (search && !sources.length) return noSources();
  if (step) {
    const delta = step.action === 'scroll' ? (step.value === 'down' ? 600 : -600) : 0;
    await page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), step.y + delta);
    if (step.action === 'click' || step.action === 'type') {
      const expected = step.expected;
      const item = (await inspect(page)).items[Number(expected.ref.split('-')[1])];
      if (!item || item.label !== expected.label || item.role !== expected.role ||
          item.url !== (expected.url ?? undefined)) throw Error('Page target changed');
      const element = page.locator('[data-mochi-ref="' + item.ref + '"]');
      if (step.action === 'click') await element.click();
      else await element.and(page.locator('input:not([type]),input[type=text],input[type=search],textarea')).fill(step.value);
      await page.waitForLoadState('domcontentloaded');
    }
  }
  const { y, ...snapshot } = await inspect(page, !step && !search);
  if (!search && !step && !snapshot.text.trim()) return noSources();
  if (search) {
    snapshot.sources = sources;
    delete snapshot.text;
  }
  return { message: JSON.stringify(snapshot), location: { url: page.url(), y } };
}

async function inspect(page, readArticle = false) {
  return page.evaluate(({prefix, readArticle}) => {
    const visible = element => {
      const box = element.getBoundingClientRect();
      return box.height && box.width && box.bottom >= 0 && box.top < innerHeight;
    };
    const items = [];
    for (const element of document.querySelectorAll('[data-mochi-ref]')) element.removeAttribute('data-mochi-ref');
    for (const element of document.querySelectorAll('a[href],button,input:not([type]),input[type=text],input[type=search],textarea')) {
      if (!visible(element)) continue;
      const label = element.innerText || element.getAttribute('aria-label') || element.placeholder || element.title;
      if (!label?.trim()) continue;
      const ref = prefix + '-' + items.length;
      element.setAttribute('data-mochi-ref', ref);
      const item = {ref, role: element.tagName, label: label.trim().slice(0, 90)};
      if (element.protocol === 'https:') {
        const link = new URL(element.href);
        const destination = link.hostname.endsWith('.duckduckgo.com') && link.searchParams.get('uddg');
        item.url = (destination || link.href).slice(0, 350);
      }
      items.push(item);
      if (items.length === 16) break;
    }
    const text = [];
    let size = 0;
    for (const block of document.querySelectorAll('h1,h2,h3,p,li,article,pre,td,dd')) {
      if (!visible(block) || block.querySelector('h1,h2,h3,p,li,pre,td,dd')) continue;
      const line = block.innerText.trim();
      if (!line) continue;
      text.push(line);
      size += line.length;
      if (size > 3000) break;
    }
    const article = readArticle && document.querySelector('article,main')?.innerText.trim();
    return {
      y: Math.max(0, Math.round(scrollY)),
      host: location.hostname, title: document.title.slice(0, 200),
      text: readArticle ? (article || document.body.innerText).slice(0, 8000)
        : (text.join('\n') || document.body.innerText).slice(0, 3000), items,
    };
  }, {prefix: crypto.randomUUID().slice(0, 8), readArticle});
}
