/*
 * blockedReason union includes the 4–7 DOM adaptations and 8–11 filter steps:
 * ALL_FILTERS_NOT_FOUND | INDUSTRY_FILTER_NOT_FOUND | COMPANY_FILTER_NOT_FOUND |
 * FILTER_NOT_APPLIED | FILTER_PARAMS_NOT_APPLIED | PAGE_TYPE_MISMATCH |
 * TYPEAHEAD_AMBIGUOUS | TYPEAHEAD_RESULTS_TIMEOUT | TAB_NOT_VISIBLE
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const SOURCE_URL = new URL('../edge-extension/search-content.js', import.meta.url);
const COLLECTOR_SOURCE_URL = new URL('../edge-extension/collector-content.js', import.meta.url);
const FIXTURE_DIR = new URL('./fixtures/linkedin-sim/', import.meta.url);

async function loadSearchApi() {
  const source = await readFile(SOURCE_URL, 'utf8');
  const context = vm.createContext({ globalThis: {}, URL, setTimeout, console });
  vm.runInContext(source, context);
  return context.globalThis.AivoyaSearch;
}

function createRuntimePort(name = 'aivoya-step') {
  const incoming = [];
  const outgoing = [];
  const disconnectListeners = [];
  let disconnected = false;
  return {
    name,
    incoming,
    outgoing,
    onMessage: { addListener: (fn) => incoming.push(fn) },
    onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
    postMessage: (message) => {
      if (disconnected) throw new Error('port is disconnected');
      outgoing.push(structuredClone(message));
    },
    disconnect: () => {
      if (disconnected) return;
      disconnected = true;
      disconnectListeners.forEach((fn) => fn());
    },
    send: (message) => incoming.forEach((fn) => fn(message)),
  };
}

async function loadSearchRuntime(dom, { timer = setTimeout } = {}) {
  const source = await readFile(SOURCE_URL, 'utf8');
  const messageListeners = [];
  const connectListeners = [];
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, value: 'visible' });
  const root = { document: dom.window.document, location: dom.window.location };
  const chrome = {
    runtime: {
      onMessage: { addListener: (fn) => messageListeners.push(fn) },
      onConnect: { addListener: (fn) => connectListeners.push(fn) },
    },
  };
  const context = vm.createContext({ globalThis: root, chrome, URL, setTimeout: timer, clearTimeout, console });
  vm.runInContext(source, context);
  return { messageListeners, connectListeners };
}

async function waitForPortMessage(port, predicate, timeoutMs = 1000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const message = port.outgoing.find(predicate);
    if (message) return message;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return undefined;
}

async function loadCollectorApi() {
  const source = await readFile(COLLECTOR_SOURCE_URL, 'utf8');
  const context = vm.createContext({ globalThis: {}, URL, setTimeout, clearTimeout, console });
  vm.runInContext(source, context);
  return context.globalThis.AivoyaCollector;
}

async function loadFixture(name, url) {
  const html = await readFile(new URL(name, FIXTURE_DIR), 'utf8');
  return new JSDOM(html, { url, runScripts: 'dangerously' });
}

function fakeEnv(dom, overrides = {}) {
  const state = { now: 0, sleeps: [], href: dom.window.location.href };
  Object.defineProperty(dom.window.document, 'visibilityState', {
    configurable: true,
    value: overrides.visibilityState ?? 'visible'
  });
  const storage = new Map();
  const sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
  };
  const env = {
    document: dom.window.document,
    location: { get href() { return state.href; } },
    random: () => 0.5,
    clock: () => state.now,
    stamp: () => '2026-09-03T00:00:00.000Z',
    sleep: (ms) => { state.now += ms; state.sleeps.push(ms); return Promise.resolve(); },
    sessionStorage,
    ...overrides,
  };
  return { env, state, storage };
}

function assertOk(result, step) {
  assert.equal(result.ok, true);
  assert.equal(result.status, 'OK');
  assert.equal(result.step, step);
  assert.equal(result.blockedReason, null);
  assert.match(result.observedAt, /^2026-09-03T/u);
}

function assertEnvelope(result, step) {
  assert.deepEqual(Object.keys(result).sort(), [
    'blockedReason', 'currentUrl', 'data', 'observedAt', 'ok', 'pageType', 'status', 'step'
  ]);
  assert.equal(result.step, step);
  assert.equal(typeof result.ok, 'boolean');
  assert.ok(result.status === 'OK' || result.status === 'BLOCKED');
  assert.equal(result.ok, result.status === 'OK');
  if (result.status === 'BLOCKED') assert.ok(result.blockedReason);
  else assert.equal(result.blockedReason, null);
  assert.equal(typeof result.currentUrl, 'string');
  assert.equal(typeof result.pageType, 'string');
  assert.equal(typeof result.data, 'object');
  assert.match(result.observedAt, /^2026-09-03T/u);
}

function dataWithoutAuthGate(data) {
  const clone = structuredClone(data);
  delete clone.authGate;
  return clone;
}

const SEARCH_CHAIN_INPUT = Object.freeze({
  SEARCH_FOCUS_GLOBAL: {},
  SEARCH_TYPE_QUERY: { query: 'industrial procurement' },
  SEARCH_SUBMIT: { query: 'industrial procurement' },
  SEARCH_OPEN_LOCATIONS: {},
  SEARCH_TYPE_LOCATION: { location: 'Hamburg' },
  SEARCH_SELECT_LOCATION: { location: 'Hamburg' },
  SEARCH_OPEN_ALL_FILTERS: {},
  SEARCH_SET_INDUSTRY: { industry: 'Automotive' },
  SEARCH_SET_CURRENT_COMPANY: { company: 'Nordwerk Industrie' },
  SEARCH_APPLY_FILTERS: {
    expect: { location: 'Hamburg, Germany', industry: 'Automotive', company: 'Nordwerk Industrie' }
  },
});

async function runSearchChain(api, executor) {
  const results = [];
  for (const step of api.STEPS) {
    const result = await executor.exec(step, SEARCH_CHAIN_INPUT[step]);
    assertEnvelope(result, step);
    results.push(result);
    if (result.status === 'BLOCKED') {
      return { status: 'BLOCKED', blockedReason: result.blockedReason, failedStep: step, results };
    }
  }
  return { status: 'OK', blockedReason: null, failedStep: null, results };
}

async function resultsFixture() {
  return loadFixture('search.html', 'https://www.linkedin.com/search/results/people/?keywords=buyer');
}

async function chainFixture() {
  const dom = await loadFixture('search.html', 'https://www.linkedin.com/feed/');
  const searchInput = dom.window.document.querySelector('[role="search"] input');
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') dom.window.history.pushState({}, '', '/search/results/people/?keywords=industrial%20procurement');
  });
  return dom;
}

test('SEARCH_FOCUS_GLOBAL 与 SEARCH_TYPE_QUERY 使用全局语义锚点和真实键盘/输入事件', async () => {
  const api = await loadSearchApi();
  const dom = await loadFixture('feed.html', 'https://www.linkedin.com/feed/');
  const input = dom.window.document.querySelector('[role="search"] input');
  const events = [];
  for (const type of ['focus', 'keydown', 'keypress', 'input', 'keyup']) {
    input.addEventListener(type, () => events.push(type));
  }
  const { env } = fakeEnv(dom);
  const executor = api.createExecutor({ ...env, navigationTimeoutMs: 0 });

  const focused = await executor.exec('SEARCH_FOCUS_GLOBAL');
  assertOk(focused, 'SEARCH_FOCUS_GLOBAL');
  assert.equal(dom.window.document.activeElement, input);

  const typed = await executor.exec('SEARCH_TYPE_QUERY', { query: '采购工程师' });
  assertOk(typed, 'SEARCH_TYPE_QUERY');
  assert.equal(typed.data.inputValue, '采购工程师');
  assert.deepEqual(events.slice(0, 5), ['focus', 'keydown', 'keypress', 'input', 'keyup']);
  assert.equal(events.filter((type) => type === 'input').length, 5);
});

test('SEARCH_SUBMIT 只发 Enter、写入 pending，并以结果页主体加载作为成功条件', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env, state, storage } = fakeEnv(dom);
  state.href = 'https://www.linkedin.com/feed/';
  const input = dom.window.document.querySelector('[role="search"] input');
  input.value = 'buyer';
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') state.href = 'https://www.linkedin.com/search/results/people/?keywords=buyer';
  });
  const result = await api.createExecutor(env).exec('SEARCH_SUBMIT', { query: 'buyer' });

  assertOk(result, 'SEARCH_SUBMIT');
  assert.equal(result.pageType, 'SEARCH_RESULTS');
  assert.equal(result.data.submittedQuery, 'buyer');
  assert.deepEqual(JSON.parse(storage.get('aivoyaSearchPending')), {
    step: 'SEARCH_SUBMIT',
    query: 'buyer',
    at: '2026-09-03T00:00:00.000Z',
  });
});

test('筛选栏控件：仅位于 role=toolbar 时也能打开 Locations', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><div role="toolbar">
      <div role="button" aria-label="Locations" aria-expanded="false">Locations</div>
    </div><ul><li>result</li></ul></main>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer',
    runScripts: 'dangerously'
  });
  const button = dom.window.document.querySelector('[role="button"]');
  button.addEventListener('click', () => button.setAttribute('aria-expanded', 'true'));

  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');

  assertOk(result, 'SEARCH_OPEN_LOCATIONS');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
});

test('SEARCH_TYPE_LOCATION：无 dialog/aria-modal 时仍能定位文档范围内的地点 typeahead', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><ul><li>result</li></ul>
      <input data-testid="typeahead-input" placeholder="Add a location" aria-owns="location-options">
      <div id="location-options" role="listbox">
        <div role="option" aria-selected="false" id="hamburg"><p>Hamburg, Germany</p></div>
      </div>
    </main>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer'
  });
  const input = dom.window.document.querySelector('[data-testid="typeahead-input"]');

  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_TYPE_LOCATION', { location: 'Hamburg' });

  assertOk(result, 'SEARCH_TYPE_LOCATION');
  assert.equal(input.value, 'Hamburg');
  assert.deepEqual(structuredClone(result.data.suggestions), ['Hamburg, Germany']);
});

test('SEARCH_TYPE_LOCATION：文档范围定位仍以可见且唯一的地点候选为约束，不误选页脚输入框', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><ul><li>result</li></ul>
      <input data-testid="typeahead-input" placeholder="Add a location" aria-owns="location-options">
      <div id="location-options" role="listbox">
        <div role="option" aria-selected="false" id="hamburg"><p>Hamburg, Germany</p></div>
      </div>
    </main>
    <footer><input type="email" placeholder="Subscribe to updates" value="keep-empty"></footer>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer'
  });
  const locationInput = dom.window.document.querySelector('[data-testid="typeahead-input"]');
  const unrelatedInput = dom.window.document.querySelector('footer input');

  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_TYPE_LOCATION', { location: 'Hamburg' });

  assertOk(result, 'SEARCH_TYPE_LOCATION');
  assert.equal(locationInput.value, 'Hamburg');
  assert.equal(unrelatedInput.value, 'keep-empty');
});

test('SEARCH_OPEN_LOCATIONS 打开语义按钮并确认地点输入框出现', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env } = fakeEnv(dom);
  const result = await api.createExecutor(env).exec('SEARCH_OPEN_LOCATIONS');

  assertOk(result, 'SEARCH_OPEN_LOCATIONS');
  assert.deepEqual(dataWithoutAuthGate(result.data), { filter: 'Locations', opened: true });
  assert.equal(dom.window.document.querySelector('[role="dialog"]')?.hidden, false);
});

test('SEARCH_TYPE_LOCATION 返回 Hamburg 的唯一候选，不把输入 label 混入 suggestions', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env } = fakeEnv(dom);
  const executor = api.createExecutor(env);
  assertOk(await executor.exec('SEARCH_OPEN_LOCATIONS'), 'SEARCH_OPEN_LOCATIONS');
  const result = await executor.exec('SEARCH_TYPE_LOCATION', { location: 'Hamburg' });

  assertOk(result, 'SEARCH_TYPE_LOCATION');
  assert.deepEqual(dataWithoutAuthGate(result.data), { locationQuery: 'Hamburg', suggestions: ['Hamburg, Germany'] });
});

test('SEARCH_SELECT_LOCATION 只有一个候选时选择该候选并返回 ONE_CANDIDATE', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env } = fakeEnv(dom);
  const executor = api.createExecutor(env);
  assertOk(await executor.exec('SEARCH_OPEN_LOCATIONS'), 'SEARCH_OPEN_LOCATIONS');
  assertOk(await executor.exec('SEARCH_TYPE_LOCATION', { location: 'Hamburg' }), 'SEARCH_TYPE_LOCATION');
  const result = await executor.exec('SEARCH_SELECT_LOCATION', { location: 'Hamburg' });

  assertOk(result, 'SEARCH_SELECT_LOCATION');
  assert.deepEqual(dataWithoutAuthGate(result.data), { selectedLocation: 'Hamburg, Germany', selectionBasis: 'ONE_CANDIDATE' });
  assert.equal(dom.window.document.querySelector('[role="option"]')?.getAttribute('aria-selected'), 'true');
});

test('pageType 使用 URL 与导航/role 语义，不依赖 h1 或非导航 href', async () => {
  const api = await loadSearchApi();
  const profile = new JSDOM('<nav class="global-nav" role="navigation"></nav><main><h2>Profile title</h2><a href="https://www.linkedin.com/in/current/">rewritten</a></main>', { url: 'https://www.linkedin.com/in/anna-becker/' });
  const search = new JSDOM('<nav class="global-nav" role="navigation"></nav><main><div role="radiogroup"><button role="radio">People</button></div><a href="https://www.linkedin.com/search/results/people/">rewritten</a></main>', { url: 'https://www.linkedin.com/search/results/people/' });

  assert.equal(api.detectPageType(profile.window.document, profile.window.location.href), 'PROFILE');
  assert.equal(api.detectPageType(search.window.document, search.window.location.href), 'SEARCH_RESULTS');
});

test('新版无正向导航锚点的 feed 仍按页面类型继续，不误报 LOGIN_REQUIRED', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<main><p>Feed content</p></main>', { url: 'https://www.linkedin.com/feed/' });
  const { env } = fakeEnv(dom);
  const executor = api.createExecutor(env);

  assert.notEqual(api.detectPageType(dom.window.document, dom.window.location.href), 'LOGIN');
  const result = await executor.exec('SEARCH_FOCUS_GLOBAL');
  assert.notEqual(result.blockedReason, 'LOGIN_REQUIRED');
  assert.equal(result.data.authGate.verdict, 'AUTHENTICATED');
  assert.equal(result.data.authGate.positiveAnchorCount, 0);
});

test('黑名单仍拦截密码框、登录 URL 和登录表单', async () => {
  const api = await loadSearchApi();
  const cases = [
    ['PASSWORD_FIELD', new JSDOM('<main><input type="password"></main>', { url: 'https://www.linkedin.com/feed/' })],
    ['LOGIN_URL', new JSDOM('<main><p>Sign in</p></main>', { url: 'https://www.linkedin.com/authwall' })],
    ['LOGIN_FORM', new JSDOM('<main><form action="/login"><input name="username"></form></main>', { url: 'https://www.linkedin.com/feed/' })],
  ];

  for (const [reason, dom] of cases) {
    const gate = api.authGate(dom.window.document, dom.window.location.href);
    assert.deepEqual(structuredClone(gate), {
      verdict: 'UNAUTHENTICATED',
      reason,
      positiveAnchorsHit: [],
      positiveAnchorCount: 0,
    });
    assert.equal(api.detectPageType(dom.window.document, dom.window.location.href), 'LOGIN');
  }
});

test('正向锚点只做诊断：零命中和 messaging 命中都按 AUTHENTICATED', async () => {
  const api = await loadSearchApi();
  const withoutPositive = new JSDOM('<main><p>Feed content</p></main>', { url: 'https://www.linkedin.com/feed/' });
  const withMessaging = new JSDOM('<nav><a href="https://www.linkedin.com/messaging/">Messaging</a></nav><main></main>', { url: 'https://www.linkedin.com/feed/' });

  const emptyGate = api.authGate(withoutPositive.window.document, withoutPositive.window.location.href);
  const messagingGate = api.authGate(withMessaging.window.document, withMessaging.window.location.href);

  assert.equal(emptyGate.verdict, 'AUTHENTICATED');
  assert.equal(emptyGate.positiveAnchorCount, 0);
  assert.equal(messagingGate.verdict, 'AUTHENTICATED');
  assert.ok(messagingGate.positiveAnchorCount > 0);
  assert.ok(messagingGate.positiveAnchorsHit.includes('nav-messaging'));
});

test('负向信号优先于正向锚点：同时出现 messaging 和密码框仍判未登录', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<nav><a href="https://www.linkedin.com/messaging/">Messaging</a></nav><main><input type="password"></main>', { url: 'https://www.linkedin.com/feed/' });

  const gate = api.authGate(dom.window.document, dom.window.location.href);
  assert.equal(gate.verdict, 'UNAUTHENTICATED');
  assert.equal(gate.reason, 'PASSWORD_FIELD');
  assert.ok(gate.positiveAnchorCount > 0);
  assert.equal(api.detectPageType(dom.window.document, dom.window.location.href), 'LOGIN');
  assert.equal((await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_FOCUS_GLOBAL')).blockedReason, 'LOGIN_REQUIRED');
});

test('消息类型不匹配时 runtime listener 不响应', async () => {
  const source = await readFile(SOURCE_URL, 'utf8');
  let listener;
  const root = { document: new JSDOM('<nav role="navigation"></nav>', { url: 'https://www.linkedin.com/feed/' }).window.document };
  const context = vm.createContext({ globalThis: root, URL, setTimeout, console, chrome: { runtime: { onMessage: { addListener: (handler) => { listener = handler; } } } } });
  vm.runInContext(source, context);

  let responded = false;
  assert.equal(listener({ type: 'AIVOYA_COLLECT_STEP', step: 'READ_PROFILE' }, {}, () => { responded = true; }), undefined);
  assert.equal(responded, false);
});

test('aivoya-step Port 收到搜索 step 后返回同一 stepId 的 response', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const fastTimer = (fn) => setTimeout(fn, 0);
  const runtime = await loadSearchRuntime(dom, { timer: fastTimer });
  const port = createRuntimePort();
  runtime.connectListeners[0](port);
  port.send({ stepId: 'search-step-1', step: 'SEARCH_OPEN_LOCATIONS', input: {} });

  const response = await waitForPortMessage(port, (message) => message.response);

  assert.ok(response);
  assert.equal(response.stepId, 'search-step-1');
  assert.equal(response.response.step, 'SEARCH_OPEN_LOCATIONS');
  assert.equal(response.response.status, 'OK');
  assert.equal(api.STEPS.includes('SEARCH_SELECT_PEOPLE'), false);
});

test('搜索 Port 算子执行超过心跳间隔时仍发送带同一 stepId 的 heartbeat', async () => {
  const dom = await resultsFixture();
  dom.window.document.querySelector('[role="search"] input').value = 'buyer';
  const scaledTimer = (fn, ms) => setTimeout(fn, ms === 5_000 ? 2 : (ms >= 15_000 ? 10 : 1));
  const runtime = await loadSearchRuntime(dom, { timer: scaledTimer });
  const port = createRuntimePort();
  runtime.connectListeners[0](port);
  port.send({ stepId: 'search-heartbeat-1', step: 'SEARCH_SUBMIT', input: { query: 'buyer' } });

  const heartbeat = await waitForPortMessage(port, (message) => message.heartbeat === true, 500);

  assert.ok(heartbeat);
  assert.equal(heartbeat.stepId, 'search-heartbeat-1');
  port.disconnect();
});

test('搜索 content script 只接管 name 为 aivoya-step 的 Port', async () => {
  const dom = await resultsFixture();
  const fastTimer = (fn) => setTimeout(fn, 0);
  const runtime = await loadSearchRuntime(dom, { timer: fastTimer });
  const port = createRuntimePort('other-port');
  runtime.connectListeners[0](port);
  port.send({ stepId: 'wrong-port-1', step: 'SEARCH_OPEN_LOCATIONS', input: {} });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(port.outgoing, []);
});

test('搜索 Port 与 AIVOYA_SEARCH_STEP 共用同一个算子返回结构', async () => {
  const dom = await resultsFixture();
  const fastTimer = (fn) => setTimeout(fn, 0);
  const runtime = await loadSearchRuntime(dom, { timer: fastTimer });
  const port = createRuntimePort();
  runtime.connectListeners[0](port);
  port.send({ stepId: 'search-compatible-1', step: 'SEARCH_OPEN_LOCATIONS', input: {} });
  const portMessage = await waitForPortMessage(port, (message) => message.response);
  const legacyResponse = await new Promise((resolve) => {
    runtime.messageListeners[0]({ type: 'AIVOYA_SEARCH_STEP', step: 'SEARCH_OPEN_LOCATIONS', input: {} }, {}, resolve);
  });
  const withoutObservedAt = (value) => {
    const clone = structuredClone(value);
    delete clone.observedAt;
    return clone;
  };

  assert.deepEqual(withoutObservedAt(portMessage.response), withoutObservedAt(legacyResponse));
});

test('SEARCH_FOCUS_GLOBAL：登录页返回 LOGIN_REQUIRED', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<main><p>Sign in</p></main>', { url: 'https://www.linkedin.com/login' });
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_FOCUS_GLOBAL');
  assert.equal(result.blockedReason, 'LOGIN_REQUIRED');
});

test('SEARCH_FOCUS_GLOBAL：找不到搜索框返回 ANCHOR_NOT_FOUND', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<nav class="global-nav"></nav><main></main>', { url: 'https://www.linkedin.com/feed/' });
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_FOCUS_GLOBAL');
  assert.equal(result.blockedReason, 'ANCHOR_NOT_FOUND');
});

test('SEARCH_FOCUS_GLOBAL：两个搜索框返回 ANCHOR_NOT_UNIQUE', async () => {
  const api = await loadSearchApi();
  const dom = await loadFixture('feed.html', 'https://www.linkedin.com/feed/');
  const duplicate = dom.window.document.createElement('input');
  duplicate.setAttribute('aria-label', 'Search');
  dom.window.document.querySelector('nav').append(duplicate);
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_FOCUS_GLOBAL');
  assert.equal(result.blockedReason, 'ANCHOR_NOT_UNIQUE');
  assert.equal(result.data.candidateCount, 2);
});

test('SEARCH_TYPE_QUERY：不可编辑输入返回 INPUT_NOT_EDITABLE', async () => {
  const api = await loadSearchApi();
  const dom = await loadFixture('feed.html', 'https://www.linkedin.com/feed/');
  const input = dom.window.document.querySelector('[role="search"] input');
  input.readOnly = true;
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_TYPE_QUERY', { query: 'buyer' });
  assert.equal(result.blockedReason, 'INPUT_NOT_EDITABLE');
});

test('SEARCH_TYPE_QUERY：受控输入未反映值返回 VALUE_NOT_REFLECTED', async () => {
  const api = await loadSearchApi();
  const dom = await loadFixture('feed.html', 'https://www.linkedin.com/feed/');
  const input = dom.window.document.querySelector('[role="search"] input');
  input.addEventListener('input', () => { input.value = 'wrong'; });
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_TYPE_QUERY', { query: 'buyer' });
  assert.equal(result.blockedReason, 'VALUE_NOT_REFLECTED');
});

test('SEARCH_SUBMIT：查询值未准备好返回 SUBMIT_NOT_CONFIRMED', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_SUBMIT', { query: 'buyer' });
  assert.equal(result.blockedReason, 'SUBMIT_NOT_CONFIRMED');
});

test('SEARCH_SUBMIT：Enter 后未导航到结果页返回 NAVIGATION_TIMEOUT', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const input = dom.window.document.querySelector('[role="search"] input');
  input.value = 'buyer';
  const result = await api.createExecutor(fakeEnv(dom, { navigationTimeoutMs: 0 }).env).exec('SEARCH_SUBMIT', { query: 'buyer' });
  assert.equal(result.blockedReason, 'NAVIGATION_TIMEOUT');
});

test('安全阻断优先于动作：识别 SECURITY_CHECK 与 RATE_LIMITED', async () => {
  const api = await loadSearchApi();
  const securityDom = await resultsFixture();
  const captcha = securityDom.window.document.createElement('div');
  captcha.setAttribute('data-captcha', 'true');
  securityDom.window.document.querySelector('main').replaceChildren(captcha);
  const security = await api.createExecutor(fakeEnv(securityDom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(security.blockedReason, 'SECURITY_CHECK');

  const limitDom = await resultsFixture();
  limitDom.window.document.querySelector('main').append('You\'ve reached the commercial use limit');
  const limited = await api.createExecutor(fakeEnv(limitDom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(limited.blockedReason, 'RATE_LIMITED');
});

test('安全判定：正常搜索结果页的隐藏 reCAPTCHA 不阻断', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const iframe = dom.window.document.createElement('iframe');
  iframe.src = 'https://www.google.com/recaptcha/enterprise/anchor';
  iframe.setAttribute('width', '256');
  iframe.setAttribute('height', '60');
  iframe.style.visibility = 'hidden';
  dom.window.document.querySelector('main').append(iframe);

  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(result.status, 'OK');
  assert.equal(result.blockedReason, null);
});

test('安全判定：checkpoint URL 优先于正常搜索内容，仍阻断', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(result.status, 'OK');

  const checkpointDom = new JSDOM(dom.serialize(), { url: 'https://www.linkedin.com/checkpoint/challenge/' });
  const checkpoint = await api.createExecutor(fakeEnv(checkpointDom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(checkpoint.status, 'BLOCKED');
  assert.equal(checkpoint.blockedReason, 'SECURITY_CHECK');
});

test('安全判定：无正常内容时可见 captcha iframe 阻断，隐藏改可见会翻转结果', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<!doctype html><nav class="global-nav"></nav><main></main>', {
    url: 'https://www.linkedin.com/search/results/all/?keywords=buyer'
  });
  const iframe = dom.window.document.createElement('iframe');
  iframe.src = 'https://www.google.com/recaptcha/enterprise/anchor';
  iframe.setAttribute('width', '256');
  iframe.setAttribute('height', '60');
  iframe.style.visibility = 'hidden';
  dom.window.document.body.append(iframe);
  const executor = api.createExecutor(fakeEnv(dom).env);

  const hidden = await executor.exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(hidden.status, 'BLOCKED');
  assert.equal(hidden.blockedReason, 'LOCATIONS_FILTER_NOT_FOUND');

  iframe.style.visibility = 'visible';
  const visible = await executor.exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(visible.status, 'BLOCKED');
  assert.equal(visible.blockedReason, 'SECURITY_CHECK');
});

test('安全判定：无正常内容且文本含 security check 时阻断', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<!doctype html><nav class="global-nav"></nav><main>Security check</main>', {
    url: 'https://www.linkedin.com/search/results/all/?keywords=buyer'
  });
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'SECURITY_CHECK');
});

test('安全判定：正常结果卡 headline 含 Security Challenge 不能单独触发阻断', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  dom.window.document.querySelector('.subline').textContent = 'Security Challenge specialist';
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(result.status, 'OK');
  assert.equal(result.blockedReason, null);
});

test('安全判定：光秃秃的验证页仍识别 SECURITY_CHECK', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<!doctype html><main><h1>Security check</h1></main>', {
    url: 'https://www.linkedin.com/search/results/all/?keywords=buyer'
  });
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(result.blockedReason, 'SECURITY_CHECK');
});

test('安全判定：验证页带一个页脚 li 仍识别 SECURITY_CHECK', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<!doctype html><main><h1>Security check</h1><ul><li>Help</li></ul></main>', {
    url: 'https://www.linkedin.com/search/results/all/?keywords=buyer'
  });
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(result.blockedReason, 'SECURITY_CHECK');
});

test('安全判定：验证页带帮助和法律链接列表仍识别 SECURITY_CHECK', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<!doctype html><main><h1>Let us know it is really you</h1><p>Please complete this security check to continue</p><ul><li><a href="/help/">Help Center</a></li><li><a href="/legal/">Legal</a></li></ul></main>', {
    url: 'https://www.linkedin.com/search/results/all/?keywords=buyer'
  });
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(result.blockedReason, 'SECURITY_CHECK');
});

test('安全判定：恰好一个 /in/ 链接的验证页仍识别 SECURITY_CHECK', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<!doctype html><main><h1>Security check</h1><ul><li><a href="/in/footer-profile/">Footer profile</a></li></ul></main>', {
    url: 'https://www.linkedin.com/search/results/all/?keywords=buyer'
  });
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(result.blockedReason, 'SECURITY_CHECK');
});

test('安全判定：恰好两个 /in/ 链接的正常搜索页放行', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM('<!doctype html><nav class="global-nav"></nav><main><section data-testid="filter-bar"><div role="radio" aria-label="Filter by People">People</div></section><a href="/in/alice/">Alice</a><a href="/in/bob/">Bob</a></main>', {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer'
  });
  assert.equal(api.detectPageType(dom.window.document, dom.window.location.href), 'SEARCH_RESULTS');
});

test('SEARCH_OPEN_LOCATIONS：缺少 Locations 返回 LOCATIONS_FILTER_NOT_FOUND', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  dom.window.document.querySelector('[role="button"][aria-label="Locations"]')?.remove();
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');
  assert.equal(result.blockedReason, 'LOCATIONS_FILTER_NOT_FOUND');
});

test('SEARCH_TYPE_LOCATION：弹层尚未打开返回 LOCATION_INPUT_NOT_FOUND', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_TYPE_LOCATION', { location: 'Hamburg' });
  assert.equal(result.blockedReason, 'LOCATION_INPUT_NOT_FOUND');
});

test('SEARCH_TYPE_LOCATION：无建议返回 TYPEAHEAD_EMPTY', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env } = fakeEnv(dom);
  const executor = api.createExecutor(env);
  assert.equal((await executor.exec('SEARCH_OPEN_LOCATIONS')).ok, true);
  const result = await executor.exec('SEARCH_TYPE_LOCATION', { location: 'Zzz' });
  assert.equal(result.blockedReason, 'TYPEAHEAD_EMPTY');
  assert.deepEqual(structuredClone(result.data.suggestions), []);
});

test('SEARCH_SELECT_LOCATION：Chicago 两个粒度候选返回 TYPEAHEAD_AMBIGUOUS 且不默认点击第一条', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env } = fakeEnv(dom);
  const executor = api.createExecutor(env);
  assert.equal((await executor.exec('SEARCH_OPEN_LOCATIONS')).ok, true);
  assert.equal((await executor.exec('SEARCH_TYPE_LOCATION', { location: 'Chicago' })).ok, true);
  const result = await executor.exec('SEARCH_SELECT_LOCATION', { location: 'Chicago' });

  assert.equal(result.blockedReason, 'TYPEAHEAD_AMBIGUOUS');
  assert.deepEqual(structuredClone(result.data.suggestions), ['Chicago, Illinois, United States', 'Chicago Metropolitan Area']);
  assert.deepEqual([...dom.window.document.querySelectorAll('[role="option"]')].map((node) => node.getAttribute('aria-selected')), ['false', 'false']);
});

test('SEARCH_SELECT_LOCATION：唯一候选点击后状态未反映返回 SELECTION_NOT_REFLECTED', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env } = fakeEnv(dom);
  const executor = api.createExecutor(env);
  assert.equal((await executor.exec('SEARCH_OPEN_LOCATIONS')).ok, true);
  assert.equal((await executor.exec('SEARCH_TYPE_LOCATION', { location: 'Hamburg' })).ok, true);
  const option = dom.window.document.querySelector('[role="option"]');
  option.replaceWith(option.cloneNode(true));
  const result = await executor.exec('SEARCH_SELECT_LOCATION', { location: 'Hamburg' });
  assert.equal(result.blockedReason, 'SELECTION_NOT_REFLECTED');
});

test('SEARCH_SELECT_LOCATION：没有建议返回 TYPEAHEAD_EMPTY', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_SELECT_LOCATION', { location: 'Zzz' });
  assert.equal(result.blockedReason, 'TYPEAHEAD_EMPTY');
});

test('SEARCH_SELECT_LOCATION：option 的锚点祖先会被守卫拦截且不导航', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env, state } = fakeEnv(dom);
  const executor = api.createExecutor(env);
  assert.equal((await executor.exec('SEARCH_OPEN_LOCATIONS')).ok, true);
  assert.equal((await executor.exec('SEARCH_TYPE_LOCATION', { location: 'Chicago' })).ok, true);

  const result = await executor.exec('SEARCH_SELECT_LOCATION', { location: 'Chicago Metropolitan Area' });

  assert.equal(result.ok, false);
  assert.equal(result.blockedReason, 'CLICK_NOT_ALLOWED');
  assert.equal(state.href, 'https://www.linkedin.com/search/results/people/?keywords=buyer');
  assert.equal(dom.window.document.querySelector('#option-chicago-metropolitan-area')?.getAttribute('aria-selected'), 'false');
});

test('SEARCH_OPEN_ALL_FILTERS：打开带 All filters 标题的筛选面板', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><section><div role="radio" aria-label="Filter by People" aria-checked="true">People</div>
      <button>All filters</button>
      <div role="dialog" aria-label="All filters" hidden><h2>All filters</h2></div>
    </section><ul><li>results</li></ul></main>`,
  { url: 'https://www.linkedin.com/search/results/people/?keywords=buyer', runScripts: 'dangerously' });
  dom.window.document.querySelector('button').addEventListener('click', () => {
    dom.window.document.querySelector('[role="dialog"]').hidden = false;
  });
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_ALL_FILTERS');

  assertOk(result, 'SEARCH_OPEN_ALL_FILTERS');
  assert.deepEqual(dataWithoutAuthGate(result.data), { opened: true });
  assert.equal(dom.window.document.querySelector('[role="dialog"]')?.hidden, false);
});

test('SEARCH_OPEN_LOCATIONS：点击后跳到站外返回 UNEXPECTED_NAVIGATION 并报告回退结果', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env, state } = fakeEnv(dom);
  const before = state.href;
  env.history = { back: () => { state.href = before; } };
  dom.window.document.querySelector('[role="button"][aria-label="Locations"]').addEventListener('click', () => {
    state.href = 'https://evil.example.test/away';
  });

  const result = await api.createExecutor(env).exec('SEARCH_OPEN_LOCATIONS');

  assert.equal(result.ok, false);
  assert.equal(result.blockedReason, 'UNEXPECTED_NAVIGATION');
  assert.equal(result.data.navigatedTo, 'https://evil.example.test/away');
  assert.equal(result.data.recovered, true);
  assert.equal(state.href, before);
});

test('SEARCH_SET_INDUSTRY 与 SEARCH_SET_CURRENT_COMPANY 共用 aria-owns typeahead 并选择唯一候选', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><section><div role="radio" aria-label="Filter by People" aria-checked="true">People</div>
      <button>All filters</button>
      <div role="dialog" aria-label="All filters">
        <h2>All filters</h2>
        <section><h3>Industry</h3><input data-testid="typeahead-input" placeholder="Add an industry" aria-owns="typeahead-results-random-industry"></section>
        <section><h3>Current company</h3><input data-testid="typeahead-input" placeholder="Add a company" aria-owns="typeahead-results-random-company"></section>
      </div>
    </section><ul><li>results</li></ul></main>
    <div id="typeahead-results-random-industry" role="listbox"></div>
    <div id="typeahead-results-random-company" role="listbox"></div>`,
  { url: 'https://www.linkedin.com/search/results/people/?keywords=buyer', runScripts: 'dangerously' });
  const industryList = dom.window.document.getElementById('typeahead-results-random-industry');
  const companyList = dom.window.document.getElementById('typeahead-results-random-company');
  const addOption = (list, value) => {
    list.innerHTML = `<div data-testid="lazy-column"><div role="option" aria-selected="false" id="${value.replaceAll(' ', '-').toLowerCase()}"><div role="button" tabindex="-1"><div><p>${value}</p></div></div></div></div>`;
  };
  dom.window.document.querySelector('[placeholder="Add an industry"]').addEventListener('input', () => addOption(industryList, 'Automotive'));
  dom.window.document.querySelector('[placeholder="Add a company"]').addEventListener('input', () => addOption(companyList, 'Nordwerk Industrie'));
  for (const list of [industryList, companyList]) list.addEventListener('click', (event) => event.target.closest('[role="option"]')?.setAttribute('aria-selected', 'true'));

  const executor = api.createExecutor(fakeEnv(dom).env);
  const industry = await executor.exec('SEARCH_SET_INDUSTRY', { industry: 'Automotive' });
  const company = await executor.exec('SEARCH_SET_CURRENT_COMPANY', { company: 'Nordwerk Industrie' });

  assertOk(industry, 'SEARCH_SET_INDUSTRY');
  assert.equal(industry.data.industry, 'Automotive');
  assertOk(company, 'SEARCH_SET_CURRENT_COMPANY');
  assert.equal(company.data.company, 'Nordwerk Industrie');
});

test('SEARCH_APPLY_FILTERS：Show results 后读取 chip 与 URL 参数并校验 expect', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><section data-testid="filter-bar"><div role="radio" aria-label="Filter by People" aria-checked="true">People</div>
      <button>All filters</button><div data-testid="selected-filters"></div>
      <div role="dialog" aria-label="All filters"><h2>All filters</h2><button>Show 3 results</button></div>
    </section><ul data-testid="result-list"><li>before</li></ul></main>`,
  { url: 'https://www.linkedin.com/search/results/people/?keywords=buyer', runScripts: 'dangerously' });
  const { env, state } = fakeEnv(dom);
  dom.window.document.querySelector('[role="dialog"] button').addEventListener('click', () => {
    dom.window.document.querySelector('[data-testid="selected-filters"]').innerHTML = '<span data-filter-key="location">Hamburg, Germany</span><span data-filter-key="industry">Automotive</span><span data-filter-key="company">Nordwerk Industrie</span>';
    dom.window.document.querySelector('[data-testid="result-list"]').innerHTML = '<li>after</li>';
    dom.window.history.pushState({}, '', '?keywords=buyer&geoUrn=urn%3Ali%3Ageo%3A101165590&industry=automotive&currentCompany=123');
    state.href = dom.window.location.href;
    dom.window.document.querySelector('[role="dialog"]').hidden = true;
  });
  const result = await api.createExecutor(env).exec('SEARCH_APPLY_FILTERS', {
    expect: { location: 'Hamburg, Germany', industry: 'Automotive', company: 'Nordwerk Industrie' }
  });

  assertOk(result, 'SEARCH_APPLY_FILTERS');
  assert.equal(result.data.applied.location.chips[0], 'Hamburg, Germany');
  assert.equal(result.data.applied.industry.urlParam, 'automotive');
  assert.equal(result.data.applied.company.urlParam, '123');
});

test('SEARCH_APPLY_FILTERS：没有专用筛选标记时不把 10 个结果 listitem 当成筛选 chip', async () => {
  const api = await loadSearchApi();
  const cards = Array.from({ length: 10 }, (_, index) => `<li role="listitem">Candidate ${index} — Hamburg</li>`).join('');
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><div role="dialog" aria-label="All filters"><h2>All filters</h2><button>Show results</button></div>
      <ul data-testid="result-list">${cards}</ul></main>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer',
    runScripts: 'dangerously'
  });
  const dialog = dom.window.document.querySelector('[role="dialog"]');
  const resultList = dom.window.document.querySelector('[data-testid="result-list"]');
  dom.window.document.querySelector('button').addEventListener('click', () => {
    resultList.innerHTML = '<li role="listitem">Refreshed candidate — Hamburg</li>';
    dialog.hidden = true;
    dom.window.history.pushState({}, '', '?keywords=buyer&geoUrn=urn%3Ali%3Ageo%3A101165590');
  });

  const result = await api.createExecutor(fakeEnv(dom, { location: dom.window.location }).env)
    .exec('SEARCH_APPLY_FILTERS', { expect: { location: 'Hamburg' } });

  assert.equal(result.ok, false);
  assert.equal(result.blockedReason, 'FILTER_NOT_APPLIED');
  assert.deepEqual(structuredClone(result.data.applied.location.chips), []);
});

test('SEARCH_APPLY_FILTERS：专用 data-filter-key 芯片仍正常返回，不会被删掉的兜底一并影响', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><div role="dialog" aria-label="All filters"><h2>All filters</h2><button>Show results</button></div>
      <div data-testid="selected-filters"></div><ul data-testid="result-list"><li>before</li></ul></main>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer',
    runScripts: 'dangerously'
  });
  const dialog = dom.window.document.querySelector('[role="dialog"]');
  const selected = dom.window.document.querySelector('[data-testid="selected-filters"]');
  const resultList = dom.window.document.querySelector('[data-testid="result-list"]');
  dom.window.document.querySelector('button').addEventListener('click', () => {
    selected.innerHTML = '<span data-filter-key="location">Hamburg, Germany</span>';
    resultList.innerHTML = '<li>after</li>';
    dialog.hidden = true;
    dom.window.history.pushState({}, '', '?keywords=buyer&geoUrn=urn%3Ali%3Ageo%3A101165590');
  });

  const result = await api.createExecutor(fakeEnv(dom, { location: dom.window.location }).env)
    .exec('SEARCH_APPLY_FILTERS', { expect: { location: 'Hamburg, Germany' } });

  assertOk(result, 'SEARCH_APPLY_FILTERS');
  assert.deepEqual(structuredClone(result.data.applied.location.chips), ['Hamburg, Germany']);
});

test('SEARCH_SET_INDUSTRY：多个候选返回 TYPEAHEAD_AMBIGUOUS 且不点第一条', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const panel = dom.window.document.createElement('div');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'All filters');
  panel.innerHTML = '<h2>All filters</h2><section><h3>Industry</h3><input data-testid="typeahead-input" placeholder="Add an industry" aria-owns="typeahead-results-ambiguous"></section>';
  dom.window.document.querySelector('main').append(panel);
  const list = dom.window.document.createElement('div');
  list.id = 'typeahead-results-ambiguous';
  list.setAttribute('role', 'listbox');
  list.innerHTML = '<div data-testid="lazy-column"><div role="option" aria-selected="false" id="one"><div role="button" tabindex="-1"><p>Automotive</p></div></div><div role="option" aria-selected="false" id="two"><div role="button" tabindex="-1"><p>Automotive Equipment</p></div></div></div>';
  dom.window.document.body.append(list);
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_SET_INDUSTRY', { industry: 'Auto' });

  assert.equal(result.blockedReason, 'TYPEAHEAD_AMBIGUOUS');
  assert.deepEqual(structuredClone(result.data.suggestions), ['Automotive', 'Automotive Equipment']);
  assert.deepEqual([...dom.window.document.querySelectorAll('[role="option"]')].map((node) => node.getAttribute('aria-selected')), ['false', 'false']);
});

test('SEARCH_OPEN_LOCATIONS：已展开时不重复点击，并只确认 aria-expanded=true', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const button = dom.window.document.querySelector('[role="button"][aria-label="Locations"]');
  button.setAttribute('aria-expanded', 'true');
  button.addEventListener('click', () => { throw new Error('already-open location filter was clicked'); });
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_LOCATIONS');

  assertOk(result, 'SEARCH_OPEN_LOCATIONS');
  assert.deepEqual(dataWithoutAuthGate(result.data), { filter: 'Locations', opened: true });
});

test('步骤 5–11：每步动作前重新确认 SEARCH_RESULTS 页面类型', async () => {
  const api = await loadSearchApi();
  const dom = await loadFixture('feed.html', 'https://www.linkedin.com/feed/');
  const executor = api.createExecutor(fakeEnv(dom).env);
  for (const step of [
    'SEARCH_OPEN_LOCATIONS', 'SEARCH_TYPE_LOCATION',
    'SEARCH_SELECT_LOCATION', 'SEARCH_OPEN_ALL_FILTERS', 'SEARCH_SET_INDUSTRY',
    'SEARCH_SET_CURRENT_COMPANY', 'SEARCH_APPLY_FILTERS'
  ]) {
    const result = await executor.exec(step, { location: 'Hamburg', industry: 'Automotive', company: 'Nordwerk', expect: {} });
    assert.equal(result.blockedReason, 'PAGE_TYPE_MISMATCH', step);
  }
});

test('SEARCH_OPEN_ALL_FILTERS：缺少 All filters 锚点返回 ALL_FILTERS_NOT_FOUND', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  dom.window.document.querySelector('button')?.remove();
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_OPEN_ALL_FILTERS');

  assert.equal(result.blockedReason, 'ALL_FILTERS_NOT_FOUND');
});

test('SEARCH_SET_INDUSTRY：缺少 Industry 区块或输入返回 INDUSTRY_FILTER_NOT_FOUND', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const panel = dom.window.document.querySelector('[role="dialog"][aria-label="All filters"]');
  panel.hidden = false;
  panel.querySelector('h3')?.remove();
  panel.querySelector('[placeholder="Add an industry"]')?.remove();
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_SET_INDUSTRY', { industry: 'Automotive' });

  assert.equal(result.blockedReason, 'INDUSTRY_FILTER_NOT_FOUND');
});

test('SEARCH_SET_CURRENT_COMPANY：缺少 Current company 输入返回 COMPANY_FILTER_NOT_FOUND', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const panel = dom.window.document.querySelector('[role="dialog"][aria-label="All filters"]');
  panel.hidden = false;
  panel.querySelector('h3:nth-of-type(2)')?.parentElement.remove();
  panel.querySelector('[placeholder="Add a company"]')?.remove();
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_SET_CURRENT_COMPANY', { company: 'Nordwerk' });

  assert.equal(result.blockedReason, 'COMPANY_FILTER_NOT_FOUND');
});

test('SEARCH_APPLY_FILTERS：URL 或结果刷新发生但 chip 与 expect 不一致返回 FILTER_NOT_APPLIED', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const env = fakeEnv(dom, { location: dom.window.location }).env;
  const executor = api.createExecutor(env);
  assertOk(await executor.exec('SEARCH_OPEN_ALL_FILTERS'), 'SEARCH_OPEN_ALL_FILTERS');
  const result = await executor.exec('SEARCH_APPLY_FILTERS', { expect: { location: 'Chicago' } });

  assert.equal(result.blockedReason, 'FILTER_NOT_APPLIED');
  assert.deepEqual(structuredClone(result.data.applied.location.chips), []);
});

test('SEARCH_APPLY_FILTERS：expect 为空且没有筛选参数时不得假成功', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><div role="radio" aria-label="Filter by People" aria-checked="true">People</div>
      <div role="dialog" aria-label="All filters"><h2>All filters</h2><button>Show results</button></div>
      <ul data-testid="result-list"><li>before</li></ul></main>`,
  { url: 'https://www.linkedin.com/search/results/people/?keywords=buyer', runScripts: 'dangerously' });
  const dialog = dom.window.document.querySelector('[role="dialog"]');
  dom.window.document.querySelector('button').addEventListener('click', () => {
    dom.window.document.querySelector('[data-testid="result-list"]').innerHTML = '<li>after</li>';
    dialog.hidden = true;
  });

  const result = await api.createExecutor(fakeEnv(dom, { location: dom.window.location }).env)
    .exec('SEARCH_APPLY_FILTERS', { expect: {} });

  assert.equal(result.ok, false);
  assert.equal(result.blockedReason, 'FILTER_PARAMS_NOT_APPLIED');
  assert.deepEqual(structuredClone(result.data.applied), {
    location: { chips: [], urlParam: null },
    industry: { chips: [], urlParam: null },
    company: { chips: [], urlParam: null },
  });
});

test('SEARCH_SELECT_LOCATION 到 SEARCH_APPLY_FILTERS：真机形态夹具完整跑通 5–11', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const env = fakeEnv(dom, { location: dom.window.location }).env;
  const executor = api.createExecutor(env);

  assertOk(await executor.exec('SEARCH_OPEN_LOCATIONS'), 'SEARCH_OPEN_LOCATIONS');
  assertOk(await executor.exec('SEARCH_TYPE_LOCATION', { location: 'Hamburg' }), 'SEARCH_TYPE_LOCATION');
  assertOk(await executor.exec('SEARCH_SELECT_LOCATION', { location: 'Hamburg' }), 'SEARCH_SELECT_LOCATION');
  assertOk(await executor.exec('SEARCH_OPEN_ALL_FILTERS'), 'SEARCH_OPEN_ALL_FILTERS');
  assertOk(await executor.exec('SEARCH_SET_INDUSTRY', { industry: 'Automotive' }), 'SEARCH_SET_INDUSTRY');
  assertOk(await executor.exec('SEARCH_SET_CURRENT_COMPANY', { company: 'Nordwerk Industrie' }), 'SEARCH_SET_CURRENT_COMPANY');
  const result = await executor.exec('SEARCH_APPLY_FILTERS', {
    expect: { location: 'Hamburg, Germany', industry: 'Automotive', company: 'Nordwerk Industrie' }
  });

  assertOk(result, 'SEARCH_APPLY_FILTERS');
  assert.equal(result.data.applied.location.urlParam.startsWith('urn:'), true);
  assert.equal(dom.window.document.querySelector('[role="dialog"][aria-label="All filters"]').hidden, true);
});

test('仿真端到端：10 步算子链从全局搜索框跑到筛选应用，并读出 SDUI 结果卡', async () => {
  const api = await loadSearchApi();
  const collector = await loadCollectorApi();
  // 页面内容已是结果页形态，但初始 URL 是 feed；Enter 后用 SPA pushState
  // 模拟搜索结果落点，避免在 jsdom 中伪造一次真实文档导航。
  const dom = await loadFixture('search.html', 'https://www.linkedin.com/feed/');
  const searchInput = dom.window.document.querySelector('[role="search"] input');
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') dom.window.history.pushState({}, '', '/search/results/people/?keywords=industrial%20procurement');
  });
  const { env } = fakeEnv(dom, { location: dom.window.location });
  const outcome = await runSearchChain(api, api.createExecutor(env));

  assert.equal(outcome.status, 'OK');
  assert.equal(outcome.blockedReason, null);
  assert.equal(outcome.failedStep, null);
  assert.deepEqual(outcome.results.map((result) => result.step), [...api.STEPS]);
  assert.ok(outcome.results.every((result) => result.status === 'OK'));
  assert.equal(outcome.results[9].data.applied.industry.urlParam, 'automotive');

  const cards = await collector.createCollector({
    ...env,
    // 结果卡读路径是只读的，使用同一份真机形态 DOM 与即时节奏替身。
    random: () => 0,
  }).exec('READ_RESULT_CARDS', {});
  assert.equal(cards.status, 'OK');
  assert.equal(cards.blockedReason, null);
  assert.equal(cards.data.cards.length, 3);
  assert.deepEqual(structuredClone(cards.data.cards[0]), {
    profileUrl: 'https://www.linkedin.com/in/anna-becker/',
    fullName: 'Anna Becker',
    headline: 'Procurement & Supply Chain Leader',
    location: 'Hamburg, Germany',
    connectionDegree: '2nd',
    currentTitle: 'Head of Procurement',
    currentCompany: 'Nordwerk Industrie',
  });
});

test('仿真端到端：任一步 BLOCKED 即停止后续步骤，并保留首个失败原因；正常链路不恒阻断', async () => {
  const api = await loadSearchApi();
  const blockedDom = await chainFixture();
  blockedDom.window.document.querySelector('[role="button"][aria-label="Locations"]')?.remove();
  const blockedCalls = [];
  const blockedExecutor = api.createExecutor(fakeEnv(blockedDom, { location: blockedDom.window.location }).env);
  const blockedOutcome = await runSearchChain(api, {
    exec: async (step, input) => {
      blockedCalls.push(step);
      return blockedExecutor.exec(step, input);
    }
  });

  assert.equal(blockedOutcome.status, 'BLOCKED');
  assert.equal(blockedOutcome.failedStep, 'SEARCH_OPEN_LOCATIONS');
  assert.equal(blockedOutcome.blockedReason, 'LOCATIONS_FILTER_NOT_FOUND');
  assert.deepEqual(blockedCalls, structuredClone(api.STEPS.slice(0, 4)));
  assert.equal(blockedOutcome.results.length, 4);
  assert.equal(blockedOutcome.results[3].blockedReason, 'LOCATIONS_FILTER_NOT_FOUND');

  // 对应的正常断言：同一条链在完整夹具上必须走完 10 步。
  const healthyDom = await chainFixture();
  const healthyOutcome = await runSearchChain(api, api.createExecutor(fakeEnv(healthyDom, { location: healthyDom.window.location }).env));
  assert.equal(healthyOutcome.status, 'OK');
  assert.equal(healthyOutcome.results.length, api.STEPS.length);
  assert.ok(healthyOutcome.results.every((result) => result.status === 'OK'));
});

test('仿真端到端：地区候选有歧义时阻断且不取第一条，唯一候选对应正常通过', async () => {
  const api = await loadSearchApi();
  const ambiguousDom = await resultsFixture();
  const ambiguousExecutor = api.createExecutor(fakeEnv(ambiguousDom).env);
  assertOk(await ambiguousExecutor.exec('SEARCH_OPEN_LOCATIONS'), 'SEARCH_OPEN_LOCATIONS');
  assertOk(await ambiguousExecutor.exec('SEARCH_TYPE_LOCATION', { location: 'Chicago' }), 'SEARCH_TYPE_LOCATION');
  const ambiguous = await ambiguousExecutor.exec('SEARCH_SELECT_LOCATION', { location: 'Chicago' });
  assertEnvelope(ambiguous, 'SEARCH_SELECT_LOCATION');
  assert.equal(ambiguous.status, 'BLOCKED');
  assert.equal(ambiguous.blockedReason, 'TYPEAHEAD_AMBIGUOUS');
  assert.deepEqual([...ambiguousDom.window.document.querySelectorAll('[role="option"]')]
    .map((node) => node.getAttribute('aria-selected')), ['false', 'false']);

  const uniqueDom = await resultsFixture();
  const uniqueExecutor = api.createExecutor(fakeEnv(uniqueDom).env);
  assertOk(await uniqueExecutor.exec('SEARCH_OPEN_LOCATIONS'), 'SEARCH_OPEN_LOCATIONS');
  assertOk(await uniqueExecutor.exec('SEARCH_TYPE_LOCATION', { location: 'Hamburg' }), 'SEARCH_TYPE_LOCATION');
  const unique = await uniqueExecutor.exec('SEARCH_SELECT_LOCATION', { location: 'Hamburg' });
  assertOk(unique, 'SEARCH_SELECT_LOCATION');
  assert.equal(unique.data.selectedLocation, 'Hamburg, Germany');
});

function advancedPanelDom({ industry = 'button', currentCompany = 'button', headingOrder = ['Current companies', 'Past companies'] } = {}) {
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><a href="/in/one">one</a><a href="/in/two">two</a>
      <div id="SearchResults_AllFilters" style="width: 640px">
        <section><h2>${headingOrder[0]}</h2>${currentCompany === 'input'
          ? '<input data-testid="typeahead-input" placeholder="Add a company">'
          : '<button type="button">Add a company</button>'}</section>
        <section><h2>${headingOrder[1]}</h2>${currentCompany === 'input'
          ? '<input data-testid="typeahead-input" placeholder="Add a company">'
          : '<button type="button">Add a company</button>'}</section>
        <section><h2>Industries</h2>${industry === 'input'
          ? '<input data-testid="typeahead-input" placeholder="Add an industry">'
          : '<button type="button">Add an industry</button>'}</section>
        <a role="button" href="/search/results/people/?keywords=buyer">Show results</a>
      </div>
    </main>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer',
    runScripts: 'dangerously'
  });
  const panel = dom.window.document.getElementById('SearchResults_AllFilters');
  let listCounter = 0;
  const installTypeahead = (input, value) => {
    const list = dom.window.document.createElement('div');
    list.id = `results-${listCounter}`;
    listCounter += 1;
    list.setAttribute('role', 'listbox');
    dom.window.document.body.append(list);
    input.setAttribute('aria-owns', list.id);
    input.addEventListener('input', () => {
      list.innerHTML = `<div role="option" aria-selected="false" id="option-${value}"><div role="button" tabindex="-1"><p>${value}</p></div></div>`;
    });
    list.addEventListener('click', (event) => {
      event.target.closest('[role="option"]')?.setAttribute('aria-selected', 'true');
      input.value = '';
    });
  };
  for (const input of panel.querySelectorAll('input[data-testid="typeahead-input"]')) {
    installTypeahead(input, input.placeholder === 'Add a company' ? 'Nordwerk Industrie' : 'Automotive');
  }
  for (const button of panel.querySelectorAll('button')) {
    button.addEventListener('click', () => {
      const input = dom.window.document.createElement('input');
      input.dataset.testid = 'typeahead-input';
      input.placeholder = button.textContent.trim();
      button.replaceWith(input);
      installTypeahead(input, input.placeholder === 'Add a company' ? 'Nordwerk Industrie' : 'Automotive');
    });
  }
  return { dom, panel };
}

test('可见性前置：visibilityState=hidden 时任一步立即返回 TAB_NOT_VISIBLE', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const result = await api.createExecutor(fakeEnv(dom, { visibilityState: 'hidden' }).env).exec('SEARCH_OPEN_ALL_FILTERS');

  assert.equal(result.ok, false);
  assert.equal(result.blockedReason, 'TAB_NOT_VISIBLE');
});

test('可见性前置双向：visibilityState=visible 不会因此阻断', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const result = await api.createExecutor(fakeEnv(dom, { visibilityState: 'visible' }).env)
    .exec('SEARCH_OPEN_ALL_FILTERS');

  assert.notEqual(result.blockedReason, 'TAB_NOT_VISIBLE');
});

test('第 10 步按 h2 语义定位 Current companies，不会误选 Past companies', async () => {
  const api = await loadSearchApi();
  const { dom } = advancedPanelDom();
  const result = await api.createExecutor(fakeEnv(dom).env)
    .exec('SEARCH_SET_CURRENT_COMPANY', { company: 'Nordwerk' });

  assertOk(result, 'SEARCH_SET_CURRENT_COMPANY');
  assert.equal(result.data.company, 'Nordwerk Industrie');
  const sections = [...dom.window.document.querySelectorAll('#SearchResults_AllFilters section')];
  assert.equal(sections[0].querySelector('h2').textContent, 'Current companies');
  assert.equal(sections[0].querySelector('input[placeholder="Add a company"]') !== null, true);
  assert.equal(sections[1].querySelector('input[placeholder="Add a company"]'), null);
});

test('第 10 步 h2 对调后跟随 Current companies 文本，不依赖控件序号', async () => {
  const api = await loadSearchApi();
  const { dom } = advancedPanelDom({ headingOrder: ['Past companies', 'Current companies'] });
  const result = await api.createExecutor(fakeEnv(dom).env)
    .exec('SEARCH_SET_CURRENT_COMPANY', { company: 'Nordwerk' });

  assertOk(result, 'SEARCH_SET_CURRENT_COMPANY');
  assert.equal(result.data.company, 'Nordwerk Industrie');
  assert.equal(dom.window.document.querySelectorAll('#SearchResults_AllFilters section')[1]
    .querySelector('input[placeholder="Add a company"]') !== null, true);
});

test('第 9/10 步幂等展开：已有 input 不点击，button 才点击一次，并在输入前 focus', async () => {
  const api = await loadSearchApi();
  const industryFixture = advancedPanelDom();
  let industryClicks = 0;
  const industryButton = [...industryFixture.panel.querySelectorAll('button')]
    .find((node) => node.textContent.trim() === 'Add an industry');
  industryButton.addEventListener('click', () => { industryClicks += 1; });
  const industryResult = await api.createExecutor(fakeEnv(industryFixture.dom).env)
    .exec('SEARCH_SET_INDUSTRY', { industry: 'Automotive' });
  assertOk(industryResult, 'SEARCH_SET_INDUSTRY');
  assert.equal(industryResult.data.industry, 'Automotive');
  assert.equal(industryClicks, 1);

  const inputFixture = advancedPanelDom({ currentCompany: 'input' });
  let inputClicks = 0;
  let inputFocus = 0;
  const input = inputFixture.dom.window.document.querySelector('h2 + input[placeholder="Add a company"]');
  input.addEventListener('click', () => { inputClicks += 1; });
  input.addEventListener('focus', () => { inputFocus += 1; });
  const inputResult = await api.createExecutor(fakeEnv(inputFixture.dom).env)
    .exec('SEARCH_SET_CURRENT_COMPANY', { company: 'Nordwerk' });
  assertOk(inputResult, 'SEARCH_SET_CURRENT_COMPANY');
  assert.equal(inputClicks, 0);
  assert.ok(inputFocus > 0);

  const buttonFixture = advancedPanelDom();
  let buttonClicks = 0;
  const button = [...buttonFixture.panel.querySelectorAll('button')]
    .find((node) => node.textContent.trim() === 'Add a company');
  button.addEventListener('click', () => { buttonClicks += 1; });
  const buttonResult = await api.createExecutor(fakeEnv(buttonFixture.dom).env)
    .exec('SEARCH_SET_CURRENT_COMPANY', { company: 'Nordwerk' });
  assertOk(buttonResult, 'SEARCH_SET_CURRENT_COMPANY');
  assert.equal(buttonClicks, 1);
});

test('typeahead option 查询使用 document 作用域，portal 到面板外仍可读取', async () => {
  const api = await loadSearchApi();
  const { dom, panel } = advancedPanelDom({ currentCompany: 'input' });
  const input = panel.querySelector('input[placeholder="Add a company"]');
  const list = dom.window.document.getElementById(input.getAttribute('aria-owns'));
  assert.equal(list.closest('#SearchResults_AllFilters'), null);
  const result = await api.createExecutor(fakeEnv(dom).env)
    .exec('SEARCH_SET_CURRENT_COMPANY', { company: 'Nordwerk' });

  assertOk(result, 'SEARCH_SET_CURRENT_COMPANY');
  assert.equal(result.data.company, 'Nordwerk Industrie');
});

test('筛选面板是 aside 时作用域能收窄到面板，作用域外同名文本不构成已选中', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><aside aria-label="All filters"><h2>All filters</h2><input data-testid="typeahead-input" placeholder="Add a company" aria-owns="company-options"></aside>
      <div id="company-options" role="listbox"><div role="option" aria-selected="false"><p>Nordwerk Industrie</p></div></div>
      <div class="result-card">Nordwerk Industrie</div>
    </main>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer'
  });
  const input = dom.window.document.querySelector('aside input');
  const scope = api.resolveFilterScope(input, dom.window.document);

  assert.equal(scope.status, 'RESOLVED');
  assert.equal(scope.scope, dom.window.document.querySelector('aside'));
  assert.equal(api.selectionReflected(input, dom.window.document, 'Nordwerk Industrie'), false);
});

test('筛选作用域全部选择器落空时返回可区分信号，不退化为 document.body', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <main><div class="unknown-panel"><input data-testid="typeahead-input" placeholder="Add a company" aria-owns="company-options"></div>
      <div id="company-options" role="listbox"><div role="option" aria-selected="false"><p>Nordwerk Industrie</p></div></div>
      <div class="result-card">Nordwerk Industrie</div>
    </main>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer'
  });
  const input = dom.window.document.querySelector('.unknown-panel input');
  const scope = api.resolveFilterScope(input, dom.window.document);

  assert.equal(scope.status, 'UNRESOLVED');
  assert.equal(scope.scope, null);
  assert.equal(scope.reason, 'FILTER_SCOPE_NOT_FOUND');
  assert.equal(api.selectionReflected(input, dom.window.document, 'Nordwerk Industrie'), false);
});

test('aria-owns 已存在但 option 为空时持续轮询，超时返回显式 TYPEAHEAD_RESULTS_TIMEOUT', async () => {
  const api = await loadSearchApi();
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><a href="/in/one">one</a><a href="/in/two">two</a>
      <div id="SearchResults_AllFilters" style="width:640px"><section><h2>Current companies</h2>
        <input data-testid="typeahead-input" placeholder="Add a company" aria-owns="empty-results"></section></div></main>
    <div id="empty-results" role="listbox"></div>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer'
  });
  const { env, state } = fakeEnv(dom, { navigationTimeoutMs: 300 });
  const result = await api.createExecutor(env).exec('SEARCH_SET_CURRENT_COMPANY', { company: 'Never Found' });

  assert.equal(result.ok, false);
  assert.equal(result.blockedReason, 'TYPEAHEAD_RESULTS_TIMEOUT');
  assert.ok(state.sleeps.filter((ms) => ms === 120).length > 1);
  assert.notEqual(result.blockedReason, 'TAB_NOT_VISIBLE');
});

function applyAnchorDom({ href = '/search/results/people/?keywords=buyer', text = 'Show results', outside = false, onClick } = {}) {
  const dom = new JSDOM(`
    <nav role="navigation"><div role="search"><input aria-label="Search"></div></nav>
    <main><a href="/in/one">one</a><a href="/in/two">two</a>
      <div id="SearchResults_AllFilters" style="width:640px"><h2>All filters</h2>
        ${outside ? '' : `<a role="button" href="${href}">${text}</a>`}</div>
      ${outside ? `<a role="button" href="${href}">${text}</a>` : ''}
    </main>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=buyer'
  });
  const anchor = dom.window.document.querySelector(outside ? 'main > a[role="button"]' : '#SearchResults_AllFilters a[role="button"]');
  anchor.addEventListener('click', (event) => {
    onClick?.(dom, event);
    dom.window.document.getElementById('SearchResults_AllFilters').style.width = '0px';
  });
  return { dom, anchor };
}

test('第 11 步守卫例外：面板内、Show results、同源 people 搜索 href 三条件满足才放行', async () => {
  const api = await loadSearchApi();
  const { dom, anchor } = applyAnchorDom({ onClick: (page) => page.window.history.pushState({}, '', '?keywords=buyer&industry=automotive') });
  const panel = dom.window.document.getElementById('SearchResults_AllFilters');
  assert.equal(api.showResultsNavigationException(anchor, panel, dom.window.location.href), true);
  const result = await api.createExecutor(fakeEnv(dom, { location: dom.window.location }).env)
    .exec('SEARCH_APPLY_FILTERS', { expect: {} });

  assertOk(result, 'SEARCH_APPLY_FILTERS');
  assert.equal(anchor.getAttribute('href'), '/search/results/people/?keywords=buyer');
});

test('第 11 步上游候选筛选：面板外与文案不符返回 ALL_FILTERS_NOT_FOUND', async () => {
  const api = await loadSearchApi();
  const cases = [
    { ...applyAnchorDom({ outside: true }), reason: 'ALL_FILTERS_NOT_FOUND' },
    { ...applyAnchorDom({ text: 'Apply filters' }), reason: 'ALL_FILTERS_NOT_FOUND' },
  ];
  for (const { dom, anchor, reason } of cases) {
    let clicked = false;
    anchor.addEventListener('click', () => { clicked = true; });
    const result = await api.createExecutor(fakeEnv(dom, { location: dom.window.location }).env)
      .exec('SEARCH_APPLY_FILTERS', { expect: {} });
    assert.equal(result.blockedReason, reason);
    assert.equal(clicked, false);
  }
});

test('第 11 步上游导航闸：资料页 href 返回 NAVIGATION_TARGET_REJECTED', async () => {
  const api = await loadSearchApi();
  const { dom, anchor } = applyAnchorDom({ href: '/in/profile-target/' });
  let clicked = false;
  anchor.addEventListener('click', () => { clicked = true; });
  const result = await api.createExecutor(fakeEnv(dom, { location: dom.window.location }).env)
    .exec('SEARCH_APPLY_FILTERS', { expect: {} });

  assert.equal(result.blockedReason, 'NAVIGATION_TARGET_REJECTED');
  assert.equal(clicked, false);
});

test('第 11 步谓词：面板外条件为 false', async () => {
  const api = await loadSearchApi();
  const { dom, anchor } = applyAnchorDom({ outside: true });
  const panel = dom.window.document.getElementById('SearchResults_AllFilters');

  assert.equal(api.showResultsNavigationException(anchor, panel, dom.window.location.href), false);
});

test('第 11 步谓词：Show results 文案条件为 false', async () => {
  const api = await loadSearchApi();
  const { dom, anchor } = applyAnchorDom({ text: 'Apply filters' });
  const panel = dom.window.document.getElementById('SearchResults_AllFilters');

  assert.equal(api.showResultsNavigationException(anchor, panel, dom.window.location.href), false);
});

test('第 11 步谓词：people 搜索 href 条件为 false', async () => {
  const api = await loadSearchApi();
  const { dom, anchor } = applyAnchorDom({ href: '/search/results/companies/?keywords=buyer' });
  const panel = dom.window.document.getElementById('SearchResults_AllFilters');

  assert.equal(api.showResultsNavigationException(anchor, panel, dom.window.location.href), false);
});

test('第 11 步 href 守卫：同源 companies 搜索页不放行，返回 CLICK_NOT_ALLOWED', async () => {
  const api = await loadSearchApi();
  const { dom, anchor } = applyAnchorDom({ href: '/search/results/companies/?keywords=buyer' });
  let clicked = false;
  anchor.addEventListener('click', () => { clicked = true; });
  const result = await api.createExecutor(fakeEnv(dom, { location: dom.window.location }).env)
    .exec('SEARCH_APPLY_FILTERS', { expect: {} });

  assert.equal(result.blockedReason, 'CLICK_NOT_ALLOWED');
  assert.equal(clicked, false);
});

test('第 11 步点击后验证：URL 未变、无新增筛选参数分别阻断，新增筛选参数才通过', async () => {
  const api = await loadSearchApi();
  const cases = [
    { onClick: () => {}, reason: 'FILTER_PARAMS_NOT_APPLIED' },
    { onClick: (page) => page.window.history.pushState({}, '', '?keywords=buyer&foo=bar'), reason: 'FILTER_PARAMS_NOT_APPLIED' },
    { onClick: (page) => page.window.history.pushState({}, '', '?keywords=buyer&industry=automotive'), reason: null },
  ];
  for (const current of cases) {
    const { dom } = applyAnchorDom({ onClick: current.onClick });
    const result = await api.createExecutor(fakeEnv(dom, { location: dom.window.location, navigationTimeoutMs: 240 }).env)
      .exec('SEARCH_APPLY_FILTERS', { expect: {} });
    if (current.reason) assert.equal(result.blockedReason, current.reason);
    else assertOk(result, 'SEARCH_APPLY_FILTERS');
  }
});

test('第 11 步原守卫未放宽：面板外任意带 href 的 Show results 仍不触发点击', async () => {
  const api = await loadSearchApi();
  const { dom, anchor } = applyAnchorDom({ outside: true });
  let clicked = false;
  anchor.addEventListener('click', () => { clicked = true; });
  const result = await api.createExecutor(fakeEnv(dom, { location: dom.window.location }).env)
    .exec('SEARCH_APPLY_FILTERS', { expect: {} });

  assert.equal(result.ok, false);
  assert.equal(clicked, false);
});
