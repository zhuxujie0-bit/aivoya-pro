import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { createCollectorEventStore } from '../collector-event-store.mjs';
import { createCollectorTaskStore } from '../collector-task-store.mjs';
import { createTaskPlan } from '../collector-v3-contract.mjs';
import { applySearch } from '../operators/search-operators.mjs';
import { nextResultsPage, readResults, selectNextResult } from '../operators/results-operators.mjs';

const FIXTURE = join(import.meta.dirname, 'fixtures/dom/search-results.html');
const SEARCH_URL = 'https://www.linkedin.com/search/results/people/';

test.beforeEach((t) => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error('Task 6 tests forbid network access'); };
  t.after(() => {
    try { assert.equal(fetchCalls, 0, 'Task 6 search/results operators must not call fetch'); }
    finally { globalThis.fetch = originalFetch; }
  });
});

function navigationContents(url, executeJavaScript) {
  const events = new EventEmitter();
  return Object.assign(events, {
    url,
    getURL() { return this.url; },
    executeJavaScript,
    loadURL() { throw new Error('fixed operators must not call loadURL'); },
    debugger: { sendCommand() { throw new Error('fixed operators must not call CDP'); } },
  });
}

function rawPage(url, overrides = {}) {
  return {
    url,
    title: url.includes('/search/') ? 'People search' : 'Feed',
    text: url.includes('/search/') ? 'industrial automation Director Shenzhen' : 'Feed',
    pageType: url.includes('/search/') ? 'SEARCH_RESULTS' : 'AUTHENTICATED',
    resultsListCount: url.includes('/search/') ? 1 : 0,
    resultKeys: [], cards: [], searchForm: url.includes('/search/') ? { keyword: 'industrial automation', title: 'Director', location: 'Shenzhen', scope: ['PERSON_BASIC'], peopleSelected: true } : null, nextPage: { count: 0, enabled: 0 }, noResults: false,
    ...overrides,
  };
}
async function setup(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'operators-task-'));
  t.after(async () => (await import('node:fs/promises')).rm(dir, { recursive: true, force: true }));
  const events = createCollectorEventStore(dir);
  const store = createCollectorTaskStore(dir, events);
  const task = createTaskPlan({ taskId: 'operators-task', search: { keyword: 'industrial automation', title: 'Director', location: 'Shenzhen' }, scope: ['PERSON_BASIC'], targetCount: 2, activityLimit: 0 }, { now: '2026-09-02T00:00:00.000Z' });
  await store.createTask(task);
  const dom = new JSDOM(await readFile(FIXTURE, 'utf8'), { url: SEARCH_URL });
  dom.window.document.querySelector('[data-search-form]')?.setAttribute('data-scope', 'PERSON_BASIC');
  const context = { document: dom.window.document, window: dom.window, url: SEARCH_URL, task, taskStore: store, eventStore: events, ...overrides };
  dom.window.document.querySelector('[data-search-form]')?.addEventListener('submit', (event) => { event.preventDefault(); event.currentTarget.setAttribute('data-search-applied', 'true'); context.url = `${SEARCH_URL}?keywords=industrial%20automation`; });
  t.after(() => dom.window.close());
  return context;
}

test('applySearch fills only canonical task fields and activates People filter', async (t) => {
  const ctx = await setup(t);
  const result = await applySearch(ctx);
  assert.equal(result.status, 'OK');
  assert.equal(ctx.document.querySelector('[name="keywords"]').value, 'industrial automation');
  assert.equal(ctx.document.querySelector('[name="title"]').value, 'Director');
  assert.equal(ctx.document.querySelector('[name="location"]').value, 'Shenzhen');
  assert.equal(ctx.document.querySelector('[data-people-filter]').getAttribute('aria-pressed'), 'true');
});

test('applySearch requires a real submit/navigation postcondition, not only aria state', async (t) => {
  const ctx = await setup(t);
  ctx.document.querySelector('[data-search-form]').requestSubmit = () => {};
  const result = await applySearch(ctx);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'SEARCH_SUBMIT_FAILED');
});

test('applySearch rejects a data-search-applied marker without a verified results page', async (t) => {
  const ctx = await setup(t);
  const form = ctx.document.querySelector('[data-search-form]');
  form.requestSubmit = () => form.setAttribute('data-search-applied', 'true');
  const result = await applySearch(ctx);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'SEARCH_SUBMIT_FAILED');
});

test('document-only applySearch waits for an asynchronous synthetic postcondition', async (t) => {
  const ctx = await setup(t, { timeoutMs: 50 });
  const form = ctx.document.querySelector('[data-search-form]');
  form.requestSubmit = () => setTimeout(() => {
    form.setAttribute('data-search-applied', 'true');
    ctx.url = `${SEARCH_URL}?keywords=industrial%20automation`;
  }, 5);
  const result = await applySearch(ctx);
  assert.equal(result.status, 'OK');
  assert.equal(result.page.currentUrl, SEARCH_URL);
});

test('readResults excludes navigation/recommendations, canonicalizes URLs, and persists bounded queue', async (t) => {
  const ctx = await setup(t);
  const result = await readResults(ctx);
  assert.equal(result.status, 'OK');
  assert.deepEqual(result.candidates.map((item) => item.profileUrl), [
    'https://www.linkedin.com/in/synthetic-one/',
    'https://www.linkedin.com/in/synthetic-two/',
  ]);
  assert.equal(result.candidates[0].fullName, 'Synthetic One');
  assert.equal(result.candidates[0].headline, 'Director, Automation');
  assert.equal(result.candidates[0].location, 'Shenzhen');
  const saved = await ctx.taskStore.readTask(ctx.task.taskId);
  assert.equal(saved.candidateQueue.length, 0);
});

test('readResults blocks a card with no canonical profile instead of inventing identity', async (t) => {
  const ctx = await setup(t);
  ctx.document.querySelector('[data-result-card] a').removeAttribute('href');
  const result = await readResults(ctx);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'PROFILE_URL_MISSING');
});

test('selectNextResult selects only the persisted task queue cursor', async (t) => {
  const ctx = await setup(t);
  await readResults(ctx);
  const latest = await ctx.taskStore.readTask(ctx.task.taskId);
  await ctx.taskStore.writeCheckpoint({ ...latest, candidateQueue: [{ profileUrl: 'https://www.linkedin.com/in/synthetic-one/', fullName: 'Synthetic One', rank: 1, page: 1, observedAt: '2026-09-02T00:00:00.000Z', sourceUrl: SEARCH_URL, evidenceRefs: ['candidate-evidence'] }] });
  const queued = await ctx.taskStore.readTask(ctx.task.taskId);
  const result = await selectNextResult({ ...ctx, task: queued });
  assert.equal(result.status, 'OK');
  assert.equal(result.selected, 'https://www.linkedin.com/in/synthetic-one/');
  assert.equal((await ctx.taskStore.readTask(ctx.task.taskId)).currentContact.profileUrl, result.selected);
});

test('nextResultsPage needs one enabled next button and refuses page eleven', async (t) => {
  const ctx = await setup(t);
  let clicked = 0;
  ctx.document.querySelector('[data-next-page]').addEventListener('click', () => { clicked += 1; });
  ctx.document.querySelector('[data-next-page]').addEventListener('click', () => { ctx.document.querySelector('[data-result-list]').insertAdjacentHTML('beforeend', '<article data-result-card><a href="https://www.linkedin.com/in/synthetic-three/"><h3>Synthetic Three</h3></a></article>'); ctx.url = 'https://www.linkedin.com/search/results/people/?page=2'; });
  const result = await nextResultsPage(ctx);
  assert.equal(result.status, 'OK');
  assert.equal(clicked, 1);
  const limited = await nextResultsPage({ ...ctx, input: { page: 11 } });
  assert.equal(limited.status, 'BLOCKED');
});

test('primary results excludes sponsored/recommended/overlay cards inside the list', async (t) => {
  const ctx = await setup(t);
  ctx.document.querySelector('[data-result-list]').insertAdjacentHTML('beforeend', '<article data-result-card data-sponsored><a href="https://www.linkedin.com/in/ad/"><h3>Ad</h3></a></article><article data-result-card data-overlay><a href="https://www.linkedin.com/in/overlay/"><h3>Overlay</h3></a></article>');
  const result = await readResults(ctx);
  assert.deepEqual(result.candidates.map((candidate) => candidate.profileUrl), ['https://www.linkedin.com/in/synthetic-one/', 'https://www.linkedin.com/in/synthetic-two/']);
});

test('readResults blocks when main contains two candidate result lists', async (t) => {
  const ctx = await setup(t);
  ctx.document.querySelector('main').insertAdjacentHTML('beforeend', '<section data-result-list><article data-result-card><a href="https://www.linkedin.com/in/second-list/"><h3>Second List</h3></a></article></section>');
  const result = await readResults(ctx);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'RESULTS_LIST_NOT_UNIQUE');
  assert.deepEqual(result.candidates ?? [], []);
});

test('primary results excludes cards whose ancestors are sponsored, recommended, or overlays', async (t) => {
  const ctx = await setup(t);
  ctx.document.querySelector('[data-result-list]').insertAdjacentHTML('beforeend', `
    <div data-sponsored><article data-result-card><a href="https://www.linkedin.com/in/ancestor-sponsored/"><h3>Sponsored</h3></a></article></div>
    <div aria-label="Recommended people"><article data-result-card><a href="https://www.linkedin.com/in/ancestor-recommended/"><h3>Recommended</h3></a></article></div>
    <div role="dialog"><div data-overlay><article data-result-card><a href="https://www.linkedin.com/in/ancestor-overlay/"><h3>Overlay</h3></a></article></div></div>
  `);
  const result = await readResults(ctx);
  assert.equal(result.status, 'OK');
  assert.deepEqual(result.candidates.map((candidate) => candidate.profileUrl), ['https://www.linkedin.com/in/synthetic-one/', 'https://www.linkedin.com/in/synthetic-two/']);
});

test('readResults ignores raw cards outside the unique primary list and native cards marked excluded', async (t) => {
  const ctx = await setup(t);
  ctx.readPage = async () => ({
    url: SEARCH_URL,
    pageType: 'SEARCH_RESULTS',
    resultsListCount: 1,
    resultKeys: ['https://www.linkedin.com/in/raw-outside/'],
    cards: [{ profileUrl: 'https://www.linkedin.com/in/raw-outside/', fullName: 'Raw Outside' }],
  });
  const documentResult = await readResults(ctx);
  assert.deepEqual(documentResult.candidates.map((candidate) => candidate.profileUrl), ['https://www.linkedin.com/in/synthetic-one/', 'https://www.linkedin.com/in/synthetic-two/']);

  const nativeResult = await readResults({
    ...ctx,
    document: undefined,
    readPage: async () => ({
      url: SEARCH_URL,
      pageType: 'SEARCH_RESULTS',
      resultsListCount: 1,
      cards: [
        { profileUrl: 'https://www.linkedin.com/in/visible/', fullName: 'Visible', excluded: false },
        { profileUrl: 'https://www.linkedin.com/in/advert/', fullName: 'Advert', excluded: true },
      ],
    }),
  });
  assert.deepEqual(nativeResult.candidates.map((candidate) => candidate.profileUrl), ['https://www.linkedin.com/in/visible/']);
});

test('readResults blocks native cards with zero or multiple profile links', async (t) => {
  const ctx = await setup(t, { document: undefined });
  const ambiguous = await readResults({
    ...ctx,
    readPage: async () => ({ url: SEARCH_URL, pageType: 'SEARCH_RESULTS', resultsListCount: 1, resultKeys: [], cards: [{ profileUrl: 'https://www.linkedin.com/in/one/', profileLinks: ['https://www.linkedin.com/in/one/', 'https://www.linkedin.com/in/two/'], fullName: 'Ambiguous' }] }),
  });
  assert.equal(ambiguous.status, 'BLOCKED');
  assert.equal(ambiguous.blockedReason, 'IDENTITY_MISMATCH');
  const missing = await readResults({
    ...ctx,
    readPage: async () => ({ url: SEARCH_URL, pageType: 'SEARCH_RESULTS', resultsListCount: 1, resultKeys: [], cards: [{ profileUrl: null, profileLinks: [], fullName: 'Missing' }] }),
  });
  assert.equal(missing.status, 'BLOCKED');
  assert.equal(missing.blockedReason, 'PROFILE_URL_MISSING');
});

test('readResults canonicalizes and deduplicates DOM profile anchors before identity checks', async (t) => {
  const ctx = await setup(t);
  const card = ctx.document.querySelector('[data-result-card]');
  card.insertAdjacentHTML('beforeend', '<a href="https://www.linkedin.com/in/synthetic-one/?trk=duplicate">Duplicate</a><a href="https://www.linkedin.com/in/synthetic-one/">Duplicate canonical</a><a href="https://example.com/in/foreign">Invalid</a>');
  const deduplicated = await readResults(ctx);
  assert.equal(deduplicated.status, 'OK');

  const different = await setup(t);
  different.document.querySelector('[data-result-card]').insertAdjacentHTML('beforeend', '<a href="https://www.linkedin.com/in/different-person/">Different</a>');
  const ambiguous = await readResults(different);
  assert.equal(ambiguous.status, 'BLOCKED');
  assert.equal(ambiguous.blockedReason, 'IDENTITY_MISMATCH');
});

test('applySearch waits for asynchronous Electron navigation before reading postcondition', async (t) => {
  let pageUrl = 'https://www.linkedin.com/feed/';
  let reads = 0;
  const webContents = navigationContents(pageUrl, async (script) => {
    if (script.includes('SEARCH_FORM_NOT_UNIQUE')) {
      setTimeout(() => {
        pageUrl = SEARCH_URL;
        webContents.url = pageUrl;
        webContents.emit('did-navigate', {}, pageUrl);
      }, 5);
      return { ok: true };
    }
    reads += 1;
    return rawPage(pageUrl, pageUrl === SEARCH_URL ? {
      resultKeys: ['https://www.linkedin.com/in/async-search/'],
      cards: [{ profileUrl: 'https://www.linkedin.com/in/async-search/', fullName: 'Async Search' }],
    } : {});
  });
  const ctx = await setup(t, { document: undefined, window: undefined, url: undefined, webContents, timeoutMs: 50 });
  const result = await applySearch(ctx);
  assert.equal(result.status, 'OK');
  assert.equal(result.page.currentUrl, SEARCH_URL);
  assert.ok(reads >= 2);
  assert.equal(webContents.listenerCount('did-navigate'), 0);
  assert.equal(webContents.listenerCount('did-navigate-in-page'), 0);
});

test('applySearch accepts a bounded search snapshot postcondition when navigation emits no event', async (t) => {
  let pageUrl = 'https://www.linkedin.com/feed/';
  const webContents = navigationContents(pageUrl, async (script) => {
    if (script.includes('SEARCH_FORM_NOT_UNIQUE')) {
      pageUrl = SEARCH_URL;
      webContents.url = pageUrl;
      return { ok: true };
    }
    return rawPage(pageUrl, { searchForm: { keyword: 'industrial automation', title: 'Director', location: 'Shenzhen', scope: ['PERSON_BASIC'], peopleSelected: true } });
  });
  const ctx = await setup(t, { document: undefined, window: undefined, url: undefined, webContents, timeoutMs: 20 });
  const result = await applySearch(ctx);
  assert.equal(result.status, 'OK');
  assert.equal(result.page.currentUrl, SEARCH_URL);
  assert.equal(webContents.listenerCount('did-navigate'), 0);
  assert.equal(webContents.listenerCount('did-navigate-in-page'), 0);
});

test('applySearch returns structured BLOCKED and cleans navigation listeners when no event arrives', async (t) => {
  let registered = 0;
  const webContents = navigationContents('https://www.linkedin.com/feed/', async (script) => script.includes('SEARCH_FORM_NOT_UNIQUE') ? { ok: true } : rawPage('https://www.linkedin.com/feed/'));
  const originalOnce = webContents.once.bind(webContents);
  webContents.once = (name, listener) => { registered += 1; return originalOnce(name, listener); };
  const ctx = await setup(t, { document: undefined, window: undefined, url: undefined, webContents, timeoutMs: 5 });
  const result = await applySearch(ctx);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'NO_PROGRESS');
  assert.ok(registered >= 2);
  assert.equal(webContents.listenerCount('did-navigate'), 0);
  assert.equal(webContents.listenerCount('did-navigate-in-page'), 0);
});

test('nextResultsPage waits for asynchronous Electron navigation and then reads new cards', async (t) => {
  let page = 1;
  const webContents = navigationContents(`${SEARCH_URL}?page=1`, async (script) => {
    if (script.includes('PAGINATION_NOT_UNIQUE')) {
      setTimeout(() => {
        page = 2;
        webContents.url = `${SEARCH_URL}?page=2`;
        webContents.emit('did-navigate-in-page', {}, webContents.url);
      }, 5);
      return { ok: true };
    }
    const cards = [{ profileUrl: 'https://www.linkedin.com/in/page-one/', fullName: 'Page One' }];
    if (page === 2) cards.push({ profileUrl: 'https://www.linkedin.com/in/page-two/', fullName: 'Page Two' });
    return rawPage(webContents.url, { resultKeys: cards.map((card) => card.profileUrl), cards, nextPage: { count: 1, enabled: 1 } });
  });
  const ctx = await setup(t, { document: undefined, window: undefined, url: undefined, webContents, timeoutMs: 50 });
  const result = await nextResultsPage(ctx);
  assert.equal(result.status, 'OK');
  assert.equal(result.pageNumber, 2);
  assert.deepEqual(result.candidates.map((candidate) => candidate.profileUrl), ['https://www.linkedin.com/in/page-one/', 'https://www.linkedin.com/in/page-two/']);
  assert.equal(webContents.listenerCount('did-navigate'), 0);
  assert.equal(webContents.listenerCount('did-navigate-in-page'), 0);
});

test('nextResultsPage accepts a bounded page snapshot postcondition when navigation emits no event', async (t) => {
  let page = 1;
  const webContents = navigationContents(`${SEARCH_URL}?page=1`, async (script) => {
    if (script.includes('PAGINATION_NOT_UNIQUE')) {
      page = 2;
      webContents.url = `${SEARCH_URL}?page=2`;
      return { ok: true };
    }
    const cards = [{ profileUrl: 'https://www.linkedin.com/in/page-one/', fullName: 'Page One' }];
    if (page === 2) cards.push({ profileUrl: 'https://www.linkedin.com/in/page-two/', fullName: 'Page Two' });
    return rawPage(webContents.url, { resultKeys: cards.map((card) => card.profileUrl), cards, nextPage: { count: 1, enabled: 1 } });
  });
  const ctx = await setup(t, { document: undefined, window: undefined, url: undefined, webContents, timeoutMs: 20 });
  const result = await nextResultsPage(ctx);
  assert.equal(result.status, 'OK');
  assert.equal(result.pageNumber, 2);
  assert.deepEqual(result.candidates.map((candidate) => candidate.profileUrl), ['https://www.linkedin.com/in/page-one/', 'https://www.linkedin.com/in/page-two/']);
  assert.equal(webContents.listenerCount('did-navigate'), 0);
  assert.equal(webContents.listenerCount('did-navigate-in-page'), 0);
});

test('nextResultsPage never writes the task checkpoint and blocks navigation to a profile', async (t) => {
  const ctx = await setup(t);
  const before = await ctx.taskStore.readTask(ctx.task.taskId);
  ctx.document.querySelector('[data-next-page]').addEventListener('click', () => { ctx.url = 'https://www.linkedin.com/in/not-a-result/'; });
  const result = await nextResultsPage(ctx);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.page.pageType, 'PROFILE');
  const after = await ctx.taskStore.readTask(ctx.task.taskId);
  assert.deepEqual(after.checkpoint, before.checkpoint);
  assert.deepEqual(after.candidateQueue, before.candidateQueue);
});

test('nextResultsPage blocks no-results pages without a unique primary results list', async (t) => {
  const ctx = await setup(t);
  ctx.document.querySelector('[data-result-list]').remove();
  ctx.document.querySelector('[data-next-page]').remove();
  ctx.document.querySelector('main').insertAdjacentHTML('beforeend', '<p data-no-results>No results</p>');
  const result = await nextResultsPage(ctx);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'RESULTS_LIST_NOT_UNIQUE');
});

test('nextResultsPage validates a page-ten result-list gate before the limit shortcut', async (t) => {
  const cases = [
    ['missing-list', (ctx) => { ctx.document.querySelector('[data-result-list]').remove(); }, 'RESULTS_LIST_NOT_UNIQUE'],
    ['ambiguous-list', (ctx) => { ctx.document.querySelector('main').insertAdjacentHTML('beforeend', '<section data-result-list><article data-result-card><a href="https://www.linkedin.com/in/second-list/"><h3>Second</h3></a></article></section>'); }, 'RESULTS_LIST_NOT_UNIQUE'],
  ];
  for (const [_name, mutate, reason] of cases) {
    const ctx = await setup(t);
    ctx.task = { ...ctx.task, checkpoint: { ...ctx.task.checkpoint, page: 10 } };
    mutate(ctx);
    const result = await nextResultsPage(ctx);
    assert.equal(result.status, 'BLOCKED');
    assert.equal(result.blockedReason, reason);
  }
});

test('nextResultsPage validates page-ten card identity before returning PAGE_LIMIT_REACHED', async (t) => {
  const cases = [
    ['missing-profile-link', (ctx) => { ctx.document.querySelector('[data-result-card] a').removeAttribute('href'); }, 'PROFILE_URL_MISSING'],
    ['multiple-profile-links', (ctx) => { ctx.document.querySelector('[data-result-card]').insertAdjacentHTML('beforeend', '<a href="https://www.linkedin.com/in/different-person/"><h3>Different</h3></a>'); }, 'IDENTITY_MISMATCH'],
  ];
  for (const [_name, mutate, reason] of cases) {
    const ctx = await setup(t);
    ctx.task = { ...ctx.task, checkpoint: { ...ctx.task.checkpoint, page: 10 } };
    mutate(ctx);
    const result = await nextResultsPage(ctx);
    assert.equal(result.status, 'BLOCKED');
    assert.equal(result.blockedReason, reason);
  }
});

test('nextResultsPage validates a unique page-ten results page before returning PAGE_LIMIT_REACHED', async (t) => {
  const ctx = await setup(t);
  ctx.task = { ...ctx.task, checkpoint: { ...ctx.task.checkpoint, page: 10 } };
  let reads = 0;
  const originalRead = ctx.readPage;
  ctx.readPage = async () => { reads += 1; return originalRead?.() ?? { url: SEARCH_URL, pageType: 'SEARCH_RESULTS', resultsListCount: 1, cards: [], resultKeys: [], noResults: true }; };
  const result = await nextResultsPage(ctx);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'NO_PROGRESS');
  assert.ok(reads > 0);
});

test('nextResultsPage reports checkpoint mismatch before rejecting an out-of-range input page', async (t) => {
  const ctx = await setup(t);
  ctx.task = { ...ctx.task, checkpoint: { ...ctx.task.checkpoint, page: 10 } };
  const result = await nextResultsPage({ ...ctx, input: { page: 11 } });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'TASK_MISMATCH');
});

test('nextResultsPage returns structured BLOCKED when click never emits navigation', async (t) => {
  let registered = 0;
  const webContents = navigationContents(`${SEARCH_URL}?page=1`, async (script) => script.includes('PAGINATION_NOT_UNIQUE') ? { ok: true } : rawPage(`${SEARCH_URL}?page=1`, {
    resultKeys: ['https://www.linkedin.com/in/page-one/'], cards: [{ profileUrl: 'https://www.linkedin.com/in/page-one/', fullName: 'Page One' }], nextPage: { count: 1, enabled: 1 },
  }));
  const originalOnce = webContents.once.bind(webContents);
  webContents.once = (name, listener) => { registered += 1; return originalOnce(name, listener); };
  const ctx = await setup(t, { document: undefined, window: undefined, url: undefined, webContents, timeoutMs: 5 });
  const result = await nextResultsPage(ctx);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'NO_PROGRESS');
  assert.ok(registered >= 2);
  assert.equal(webContents.listenerCount('did-navigate'), 0);
  assert.equal(webContents.listenerCount('did-navigate-in-page'), 0);
});
