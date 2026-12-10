import Original from './index.js';
import screen from './screen-authorization.js';
export * from './index.js';
export { ScreenSession } from './screen-authorization.js';

// Entry point for the existing staging bundle while its recovery revision is unpublished.
// index.js is the intact Rust/Wasm entry point. screen-authorization.js bundles index.mjs here.
export default class extends Original {
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (request.method !== 'POST' || !/^\/api\/v1\/rooms\/[1-9]\d{0,18}\/voice\/screen$/.test(path)) {
      return super.fetch(request);
    }
    return screen.fetch(request, {
      SCREEN_SESSIONS: this.ctx.exports.ScreenSession,
      STAGING_API: { fetch: (url, init) => super.fetch(new Request(url, init)) },
    });
  }
}
