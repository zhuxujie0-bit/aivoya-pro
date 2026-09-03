import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const SOURCE_URL = new URL('../edge-extension/search-content.js', import.meta.url);
const FIXTURE_DIR = new URL('./fixtures/linkedin-sim/', import.meta.url);

async function loadSearchApi() {
  const source = await readFile(SOURCE_URL, 'utf8');
  const context = vm.createContext({ globalThis: {}, URL, setTimeout, console });
  vm.runInContext(source, context);
  return context.globalThis.AivoyaSearch;
}

async function loadFixture(name, url) {
  const html = await readFile(new URL(name, FIXTURE_DIR), 'utf8');
  return new JSDOM(html, { url, runScripts: 'dangerously' });
}

function fakeEnv(dom, overrides = {}) {
  const state = { now: 0, sleeps: [], href: dom.window.location.href };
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

async function resultsFixture() {
  return loadFixture('search.html', 'https://www.linkedin.com/search/results/people/?keywords=buyer');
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

test('SEARCH_SELECT_PEOPLE 只按 role=radio 的 People 语义确认选择', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env } = fakeEnv(dom);
  const result = await api.createExecutor(env).exec('SEARCH_SELECT_PEOPLE');

  assertOk(result, 'SEARCH_SELECT_PEOPLE');
  assert.equal(result.data.selected, 'People');
  assert.equal(dom.window.document.querySelector('[role="radio"]')?.getAttribute('aria-checked'), 'true');
});

test('SEARCH_OPEN_LOCATIONS 打开语义按钮并确认地点输入框出现', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  const { env } = fakeEnv(dom);
  const result = await api.createExecutor(env).exec('SEARCH_OPEN_LOCATIONS');

  assertOk(result, 'SEARCH_OPEN_LOCATIONS');
  assert.deepEqual(structuredClone(result.data), { filter: 'Locations', opened: true });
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
  assert.deepEqual(structuredClone(result.data), { locationQuery: 'Hamburg', suggestions: ['Hamburg, Germany'] });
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
  assert.deepEqual(structuredClone(result.data), { selectedLocation: 'Hamburg, Germany', selectionBasis: 'ONE_CANDIDATE' });
  assert.equal(dom.window.document.querySelector('[role="option"]')?.getAttribute('aria-selected'), 'true');
});

test('pageType 使用 URL 与导航/role 语义，不依赖 h1 或非导航 href', async () => {
  const api = await loadSearchApi();
  const profile = new JSDOM('<nav class="global-nav" role="navigation"></nav><main><h2>Profile title</h2><a href="https://www.linkedin.com/in/current/">rewritten</a></main>', { url: 'https://www.linkedin.com/in/anna-becker/' });
  const search = new JSDOM('<nav class="global-nav" role="navigation"></nav><main><div role="radiogroup"><button role="radio">People</button></div><a href="https://www.linkedin.com/search/results/people/">rewritten</a></main>', { url: 'https://www.linkedin.com/search/results/people/' });

  assert.equal(api.detectPageType(profile.window.document, profile.window.location.href), 'PROFILE');
  assert.equal(api.detectPageType(search.window.document, search.window.location.href), 'SEARCH_RESULTS');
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
  securityDom.window.document.body.append(captcha);
  const security = await api.createExecutor(fakeEnv(securityDom).env).exec('SEARCH_SELECT_PEOPLE');
  assert.equal(security.blockedReason, 'SECURITY_CHECK');

  const limitDom = await resultsFixture();
  limitDom.window.document.querySelector('main').append('You\'ve reached the commercial use limit');
  const limited = await api.createExecutor(fakeEnv(limitDom).env).exec('SEARCH_SELECT_PEOPLE');
  assert.equal(limited.blockedReason, 'RATE_LIMITED');
});

test('SEARCH_SELECT_PEOPLE：缺少 People 返回 PEOPLE_FILTER_NOT_FOUND', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  dom.window.document.querySelector('[role="radio"]')?.remove();
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_SELECT_PEOPLE');
  assert.equal(result.blockedReason, 'PEOPLE_FILTER_NOT_FOUND');
});

test('SEARCH_SELECT_PEOPLE：非结果页返回 PAGE_TYPE_MISMATCH', async () => {
  const api = await loadSearchApi();
  const dom = await loadFixture('search.html', 'https://www.linkedin.com/in/anna-becker/');
  const result = await api.createExecutor(fakeEnv(dom).env).exec('SEARCH_SELECT_PEOPLE');
  assert.equal(result.blockedReason, 'PAGE_TYPE_MISMATCH');
});

test('SEARCH_OPEN_LOCATIONS：缺少 Locations 返回 LOCATIONS_FILTER_NOT_FOUND', async () => {
  const api = await loadSearchApi();
  const dom = await resultsFixture();
  dom.window.document.querySelector('button[aria-label="Locations filter"]')?.remove();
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
