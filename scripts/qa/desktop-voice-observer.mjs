export async function installObserver(page, tcpOnly = false) {
  await page.evaluate(tcpOnly => {
    if (window.__voiceMeasure) return;
    const events = [];
    const pcs = [];
    const mark = type => events.push({ type, at: performance.now() });
    window.__voiceMeasure = { events, pcs };

    document.addEventListener('click', event => {
      const button = event.target.closest?.('button');
      if (button?.getAttribute('aria-label')?.startsWith('Vào phòng thoại ') ||
          button?.textContent.trim() === 'Xác nhận') mark('click');
    }, true);

    // Tauri sends workspace requests through fetch on Windows. Observe their
    // boundaries without reading a response body, IPC headers or credentials.
    const fetch = window.fetch.bind(window);
    window.fetch = function (input, options) {
      let phase;
      if (typeof input === 'string' && /^https?:\/\/ipc\.localhost\/workspace_request$/.test(input) &&
          typeof options?.body === 'string' && options.body.length < 1024) {
        const request = JSON.parse(options.body);
        if (request.method === 'POST' && /^\/rooms\/\d+\/voice\/join$/.test(request.path)) phase = 'grant';
        if (request.method === 'DELETE' && /^\/rooms\/\d+\/voice\/leave\?/.test(request.path)) phase = 'leave';
      }
      if (!phase) return fetch(input, options);
      mark(phase + '-start');
      return fetch(input, options).finally(() => mark(phase + '-end'));
    };

    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(...args) {
        super(...args);
        if (new URL(this.url).hostname.endsWith('.livekit.cloud')) {
          mark('signal-start');
          this.addEventListener('open', () => mark('signal-open'), { once: true });
        }
      }
    };
    const NativePeer = window.RTCPeerConnection;
    const configuration = config => !tcpOnly ? config : {
      ...config, iceTransportPolicy: 'relay',
      iceServers: config?.iceServers?.map(server => ({
        ...server,
        urls: [server.urls].flat().filter(url => url.startsWith('turns:') || (url.startsWith('turn:') && url.includes('transport=tcp'))),
      })).filter(server => server.urls.length),
    };
    window.RTCPeerConnection = class extends NativePeer {
      constructor(...args) {
        if (args[0]?.certificates?.length) mark('ice-using-prepared-certificate');
        mark('ice-create-start');
        super(configuration(args[0]));
        pcs.push(this);
        mark('ice-created');
        this.addEventListener('iceconnectionstatechange', () => {
          if (this.iceConnectionState === 'connected' || this.iceConnectionState === 'completed') mark('ice-connected');
        });
      }
      setConfiguration(config) { return super.setConfiguration(configuration(config)); }
    };
    const connected = () => document.querySelector('[role="group"][aria-label="Điều khiển cuộc gọi"]');
    let controls = connected();
    new MutationObserver(() => {
      const next = connected();
      if (next && next !== controls) mark('connected-ui');
      controls = next;
    }).observe(document.body, { childList: true, subtree: true });
  }, tcpOnly);
}
