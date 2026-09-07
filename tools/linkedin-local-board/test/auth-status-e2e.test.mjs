import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

import { EDGE_EXTENSION_ID, startBrowserBridgeServer } from '../browser-bridge-server.mjs';

const EXTENSION_ORIGIN = `chrome-extension://${EDGE_EXTENSION_ID}`;
const CONTENT_AUTH_SOURCE = new URL('../edge-extension/content-auth.js', import.meta.url);
const SERVICE_WORKER_SOURCE = new URL('../edge-extension/service-worker.js', import.meta.url);

async function pairSession(bridge) {
  const pairing = bridge.createPairing();
  const parsed = new URL(pairing.url);
  const response = await fetch(`${bridge.origin}/v1/pair`, {
    method: 'POST',
    headers: { Origin: EXTENSION_ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ protocolVersion: 1, pairId: pairing.pairId, code: parsed.hash.slice(1) }),
  });
  return response.json();
}

async function loadObserveTab({ bridge, observed }) {
  const session = await pairSession(bridge);
  const sessionState = { aivoyaBridge: { origin: bridge.origin, sessionToken: session.sessionToken, sequence: 0 } };
  const chrome = {
    runtime: { onMessage: { addListener() {} }, onConnect: { addListener() {} } },
    storage: {
      session: {
        get: async () => structuredClone(sessionState),
        set: async (entries) => Object.assign(sessionState, structuredClone(entries)),
        remove: async () => {},
      },
      local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    },
    tabs: {
      sendMessage: async (_tabId, message) => {
        // message 是在 vm 沙箱里造的，原型不是宿主的 Object.prototype，直接严格深比较
        // 必然不等；而这里抛出的异常会被 observeTab 的 catch 吞掉、报成「桥接不可用」，
        // 看起来像产品坏了。structuredClone 把它搬回宿主原型再比。
        assert.deepEqual(structuredClone(message), { type: 'AIVOYA_AUTH_STATE_READ', expectedProfileUrl: null });
        return { ...observed, observedAt: '2026-09-02T09:15:00.000Z' };
      },
      get: async () => ({ url: 'https://www.linkedin.com/feed/' }),
      update: async () => {},
      onUpdated: { addListener() {} },
      onActivated: { addListener() {} },
    },
    action: { onClicked: { addListener() {} } },
    windows: { onBoundsChanged: { addListener() {} }, onRemoved: { addListener() {} } },
  };
  const source = await readFile(SERVICE_WORKER_SOURCE, 'utf8');
  const context = vm.createContext({
    chrome,
    console: { info() {} },
    URL,
    // 扩展在真实浏览器里发出的请求，Origin 由浏览器自动填成 chrome-extension://<id>，
    // 脚本自己碰不到这个头。桥接服务对所有 POST 都校验它（见 browser-bridge-server.mjs
    // 的 ORIGIN_NOT_ALLOWED）。node 的 fetch 不会自动带，所以这里替浏览器补上——
    // 补的是运行环境的行为，不是放宽被测的校验。
    fetch: (input, init = {}) => fetch(input, { ...init, headers: { ...init.headers, Origin: EXTENSION_ORIGIN } }),
    structuredClone,
    clearTimeout,
    setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; },
  });
  context.globalThis = context;
  // 通过脚本原本的 observeTab 发送状态，不复制一份载荷构造逻辑到测试里。
  vm.runInContext(`${source}\nglobalThis.__observeTabForTest = observeTab;`, context);
  return { observeTab: context.globalThis.__observeTabForTest, sessionState };
}

test('content-auth 的身份待读取结果经 observeTab 原始载荷构造后可被桥接服务接受', async (t) => {
  const statuses = [];
  const bridge = await startBrowserBridgeServer({
    expectedExtensionId: EDGE_EXTENSION_ID,
    clock: () => Date.parse('2026-09-02T09:15:00.000Z'),
    onStatus: (status) => statuses.push(status),
  });
  t.after(() => bridge.close());

  const authContext = vm.createContext({ globalThis: {}, URL });
  vm.runInContext(await readFile(CONTENT_AUTH_SOURCE, 'utf8'), authContext);
  const observe = authContext.globalThis.AivoyaAuthState.observe;
  const dom = new JSDOM('<nav class="global-nav"><a href="/feed/">Home</a><button data-test-global-nav-link="me"><img alt="Ming Sir" src="https://media.licdn.com/dms/image/me-avatar.jpg"></button></nav>', { url: 'https://www.linkedin.com/feed/' });
  const observed = observe(dom.window.document, dom.window.location.href);
  assert.deepEqual(structuredClone(observed), { status: 'AUTHENTICATED', profileUrl: null });

  const { observeTab, sessionState } = await loadObserveTab({ bridge, observed });
  assert.equal(await observeTab(7), true);
  assert.equal(sessionState.aivoyaBridge.sequence, 1);
  assert.deepEqual(statuses, [{ status: 'AUTHENTICATED', profileUrl: null, observedAt: '2026-09-02T09:15:00.000Z' }]);
});
