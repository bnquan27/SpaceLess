import Original from './index.js';
import { endpoint, googleChat } from './google-chat.js';

export { MochiBrowser } from './browser.js';
export * from './index.js';
export { ScreenSession } from './screen-authorization.js';

export default class extends Original {
  fetch(request) {
    if (request.url === endpoint) return googleChat(request);
    return super.fetch(request);
  }
}
