import assert from 'node:assert/strict';

const origin = 'https://preview.example.test';
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

export function linkPreviewFixture(ResponseType = Response) {
  const requests = [];
  return {
    requests,
    handles(request) {
      const url = new URL(request.url);
      return url.hostname === 'cloudflare-dns.com' || url.hostname.endsWith('.example.test');
    },
    async fetch(request) {
      const url = new URL(request.url);
      requests.push(url.href);
      assert.equal(request.method, 'GET');
      assert.equal(request.headers.get('authorization'), null);
      assert.equal(request.headers.get('cookie'), null);
      assert.equal(request.headers.get('x-spaceless-staging-token'), null);
      assert.equal(request.redirect, 'manual');
      if (url.hostname === 'cloudflare-dns.com') {
        assert.equal(url.pathname, '/dns-query');
        const name = url.searchParams.get('name');
        assert(name.endsWith('.example.test'));
        const type = url.searchParams.get('type');
        return ResponseType.json({ Status: 0, Answer: type === 'AAAA' ? [] : [
          { type: 1, data: name.startsWith('private.') ? '127.0.0.1' : '8.8.8.8' },
        ] });
      }
      assert.equal(url.hostname, 'preview.example.test', 'Private or redirected destinations must never be fetched');
      if (url.pathname === '/redirect-private') return ResponseType.redirect('http://169.254.169.254/latest/meta-data/', 302);
      if (url.pathname === '/redirect') return ResponseType.redirect(`${origin}/page`, 302);
      if (url.pathname === '/loop') return ResponseType.redirect(`${origin}/loop`, 302);
      if (url.pathname === '/image.png') return new ResponseType(image, { headers: { 'Content-Type': 'image/png' } });
      if (url.pathname === '/bad-image.png') return new ResponseType('<svg onload="alert(1)"></svg>', { headers: { 'Content-Type': 'image/png' } });
      if (url.pathname === '/wrong-type') return new ResponseType('{}', { headers: { 'Content-Type': 'application/json' } });
      if (url.pathname === '/oversize') return new ResponseType('x'.repeat(384 * 1024 + 1), { headers: { 'Content-Type': 'text/html' } });
      if (url.pathname === '/error') return new ResponseType('Bad Gateway', { status: 502 });
      assert(['/page', '/bad-image', '/title-only', '/image-private'].includes(url.pathname));
      const src = url.pathname === '/bad-image' ? '/bad-image.png' : url.pathname === '/image-private'
        ? 'https://private.example.test/image.png' : '/image.png';
      const html = url.pathname === '/title-only' ? '<title>Title only &amp; text</title>'
        : `<head><!--<meta property="og:title" content="wrong">--><script>"<meta property='og:title' content='wrong'>"</script><title>Fallback</title><meta content="Preview &amp; metadata" property="og:title"><meta property="og:image" content="${src}"></head>`;
      return new ResponseType(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    },
  };
}

export async function verifyLinkPreviews({ request, account, fixture }) {
  const user = await account();
  async function preview(url, options = {}) {
    const { body, headers } = await request('POST', '/link-previews', { token: user.token, body: { url }, ...options });
    assert.equal(headers.get('cache-control'), 'no-store');
    return body;
  }
  await request('POST', '/link-previews', { body: { url: `${origin}/page` }, status: 401, code: 'UNAUTHORIZED' });
  for (const url of ['file:///etc/passwd', 'http://localhost/', 'https://localhost./', 'https://127.0.0.1/',
    'https://[::1]/', 'http://user@example.com/', 'http://preview.example.test:8080/', 'not a URL']) {
    const before = fixture.requests.length;
    assert.deepEqual(await preview(url), { status: 'unavailable' });
    assert.equal(fixture.requests.length, before, `${url} must be rejected before outbound requests`);
  }
  await request('POST', '/link-previews', { token: user.token, body: {}, status: 400, code: 'INVALID_BODY' });
  const page = await preview(`${origin}/page`);
  assert.equal(page.status, 'unverified');
  assert.equal(page.title, 'Preview & metadata');
  assert.match(page.thumbnail, /^data:image\/png;base64,/);
  assert(Buffer.from(page.thumbnail.split(',')[1], 'base64').subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
  const redirected = await preview(`${origin}/redirect`);
  assert.equal(redirected.title, page.title);
  assert.equal(redirected.status, 'unverified');
  const titleOnly = await preview(`${origin}/title-only`);
  assert.deepEqual(titleOnly, { status: 'unverified', title: 'Title only & text', thumbnail: null });
  for (const path of ['/bad-image', '/image-private']) {
    assert.deepEqual(await preview(`${origin}${path}`), { status: 'unverified', title: 'Preview & metadata', thumbnail: null });
  }
  for (const url of [`${origin}/redirect-private`, `${origin}/loop`, `${origin}/wrong-type`, `${origin}/oversize`,
    `${origin}/error`, 'https://private.example.test/page']) {
    assert.deepEqual(await preview(url), { status: 'unavailable' });
  }
  assert(!fixture.requests.some(url => url.startsWith('https://private.example.test/')));
  return { authenticated: true, metadata: true, thumbnail: true, redirects: true, publicOnly: true, bounded: true, reputation: 'unverified' };
}
