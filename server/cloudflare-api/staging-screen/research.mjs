const navigation = { waitUntil: 'domcontentloaded', timeout: 8500 };

export function searchUrl(query, images = false) {
  const url = new URL(images ? 'https://duckduckgo.com/' : 'https://html.duckduckgo.com/html/');
  url.searchParams.set('q', query);
  url.searchParams.set('kp', '1');
  if (images) {
    url.searchParams.set('iax', 'images');
    url.searchParams.set('ia', 'images');
  }
  return url;
}

export async function searchResults(page) {
  const results = page.locator('.result:not(.result--ad)');
  await results.first().waitFor({timeout:4500});
  return results.evaluateAll(rows => rows.flatMap(row => {
    const link = row.querySelector('h2 a');
    const text = row.querySelector('.result__snippet')?.innerText.trim();
    if (!link || !text) return [];
    const dest = new URL(link.href);
    const redirect = dest.hostname === 'duckduckgo.com' || dest.hostname.endsWith('.duckduckgo.com');
    const url = redirect ? dest.searchParams.get('uddg') : dest.href;
    if (!url?.startsWith('https://') || url.length > 512) return [];
    return [{ title:link.innerText.slice(0,180), url, text:text.slice(0,900) }];
  }).slice(0, 5));
}

async function photo(locator) {
  const buffer = await locator.screenshot({ type:'jpeg', quality:85, timeout:2000 });
  if (buffer.length > 0 && buffer.length <= 800000) return buffer.toString('base64');
}

async function images(page, query, count) {
  const response = await page.goto(searchUrl(query, true).href, navigation);
  if (!response?.ok() || new URL(page.url()).hostname !== 'duckduckgo.com') return null;
  const selector = 'img[src*="external-content.duckduckgo.com/iu/"],img[src*="duckduckgo.com/i/"],[data-testid="image-tile"] img,.tile--img img';
  await page.waitForFunction(({selector,count}) => [...document.querySelectorAll(selector)]
    .filter(img => img.complete && img.naturalWidth >= 90 && img.clientWidth >= 90 && img.clientHeight >= 70).length >= count, {selector,count}, {timeout:6500});
  const tiles = page.locator(selector);
  const candidates = await tiles.evaluateAll(list => list.slice(0, 100)
    .filter(img => img.complete && Math.min(img.naturalWidth,img.clientWidth) >= 90 && Math.min(img.naturalHeight,img.clientHeight) >= 70)
    .map(img => ({src:img.currentSrc,title:img.alt.slice(0,150)})));
  return renderImages(page, candidates, count);
}

export const publicPreview = src => /^https:\/\/(external-content\.duckduckgo\.com\/iu\/|duckduckgo\.com\/i\/)/.test(src);

async function renderImages(page, candidates, count) {
  const seen = new Set(), photos = [], previews = [];
  for (const {src, title} of candidates) {
    if (seen.has(src) || !publicPreview(src)) continue;
    seen.add(src);
    const ready = await page.evaluate(src => {
      document.getElementById('mochi-photo')?.remove();
      const copy = new Image();
      copy.id = 'mochi-photo';
      copy.src = src;
      copy.style.cssText = 'all:initial;position:fixed;z-index:2147483647;top:0;left:0;max-width:100vw;max-height:100vh;background:white';
      document.body.appendChild(copy);
      return copy.decode().then(() => true);
    }, src).catch(() => false);
    if (!ready) continue;
    const data = await photo(page.locator('#mochi-photo')).catch(() => null);
    if (data && !photos.some(p => p.data === data)) {
      photos.push({data,title});
      previews.push({src,title});
    }
    if (photos.length === count || seen.size >= count + 2) break;
  }
  return {photos, previews};
}

export function noSources() {
  return {error:{code:'NO_SOURCES',message:'Không đọc được nguồn web. Hãy thử lại hoặc cung cấp đường dẫn cụ thể.'}};
}

export async function collect(page, command, read) {
  const { imageQuery, count, capture, readPage, cachedPage, previews } = command;
  const getImages = async () => {
    if (command.cachedPhotos) return {photos:command.cachedPhotos};
    const tab = readPage && !cachedPage ? await page.context().newPage() : page;
    if (previews?.length >= count) {
      const result = await renderImages(tab, previews, count);
      if (result.photos.length === count) return {photos:result.photos};
    }
    return images(tab, imageQuery, count);
  };
  const [result, imagesFound] = await Promise.all([
    cachedPage ?? (readPage ? read().catch(() => noSources()) : {}),
    imageQuery ? getImages().catch(() => null) : {photos:[]},
  ]);
  if (result.error) return result;
  const photos = imagesFound?.photos;
  if (photos?.length !== count) return {error:{code:'IMAGES_UNAVAILABLE',message:'DuckDuckGo Images chưa trả về đủ ảnh. Chưa gửi tin nhắn.'}};
  if (capture) {
    const data = await photo(page).catch(() => null);
    if (!data) return {error:{code:'NO_CAPTURE',message:'Không thể chụp trang này.'}};
    photos.unshift({ data, title:JSON.parse(result.message).title });
  }
  return { ...result, photos, previews:imagesFound.previews };
}
