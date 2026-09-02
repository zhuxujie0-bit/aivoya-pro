import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { PAGE_READ_SCRIPT, snapshotPage, waitForStablePage, scrollNextViewport, waitForNavigation } from '../operators/page-operators.mjs';

const FIXTURE = join(import.meta.dirname, 'fixtures/dom/search-results.html');
const URL = 'https://www.linkedin.com/search/results/people/?keywords=industrial%20automation';

test.beforeEach((t) => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error('Task 6 tests forbid network access'); };
  t.after(() => {
    try { assert.equal(fetchCalls, 0, 'Task 6 page operators must not call fetch'); }
    finally { globalThis.fetch = originalFetch; }
  });
});

async function fixtureContext(t) {
  const html = await readFile(FIXTURE, 'utf8');
  const dom = new JSDOM(html, { url: URL });
  t.after(() => dom.window.close());
  return { document: dom.window.document, window: dom.window, url: URL, task: { taskId: 'page-task' } };
}

test('snapshotPage recognizes only the synthetic search-results main anchor and bounds observations', async (t) => {
  const result = await snapshotPage(await fixtureContext(t));
  assert.equal(result.status, 'OK');
  assert.equal(result.page.pageType, 'SEARCH_RESULTS');
  assert.equal(result.page.anchorKey, 'PAGE_DOCUMENT');
  assert.equal(result.page.currentUrl, 'https://www.linkedin.com/search/results/people/');
  assert.ok(result.page.contentHash);
  assert.ok(result.observations.some((item) => item.includes('Synthetic navigation') === false));
  assert.ok(result.evidenceRefs.length > 0);
});

test('waitForStablePage stops on equal content hashes without random sleeping', async (t) => {
  const ctx = await fixtureContext(t);
  const result = await waitForStablePage({ ...ctx, maxChecks: 2 });
  assert.equal(result.status, 'OK');
  assert.equal(result.page.contentHash, (await snapshotPage(ctx)).page.contentHash);
});

test('waitForStablePage records only its own STARTED and terminal FINISHED events', async (t) => {
  const ctx = await fixtureContext(t);
  const events = [];
  ctx.eventStore = { async append(_taskId, event) { events.push(event); return { eventId: `event-${events.length}` }; } };
  const result = await waitForStablePage({ ...ctx, maxChecks: 2 });
  assert.equal(result.status, 'OK');
  assert.deepEqual(events.map((event) => [event.type, event.payload.operatorId, event.payload.status]), [
    ['OPERATOR_STARTED', 'page.wait-stable@1', 'STARTED'],
    ['OPERATOR_FINISHED', 'page.wait-stable@1', 'OK'],
  ]);
});

test('fixed page reader refuses multiple primary result lists instead of scanning main', async (t) => {
  const html = await readFile(FIXTURE, 'utf8');
  const dom = new JSDOM(html, { url: URL, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  dom.window.document.querySelector('main').insertAdjacentHTML('beforeend', '<section data-result-list><article data-result-card><a href="https://www.linkedin.com/in/second-list/">Second list</a></article></section>');
  const raw = dom.window.eval(PAGE_READ_SCRIPT);
  assert.equal(raw.resultsListCount, 2);
  assert.equal(raw.cards.length, 0);
  assert.equal(raw.resultKeys.length, 0);
});

test('scrollNextViewport accepts one viewport only when a new result appears', async (t) => {
  const ctx = await fixtureContext(t);
  let scrolled = 0;
  ctx.scrollNextViewport = async () => { scrolled += 1; ctx.document.querySelector('[data-result-list]').insertAdjacentHTML('beforeend', '<article data-result-card><a href="https://www.linkedin.com/in/synthetic-three/"><h3>Synthetic Three</h3></a></article>'); };
  const result = await scrollNextViewport({ ...ctx, maxScrolls: 1 });
  assert.equal(result.status, 'OK');
  assert.equal(scrolled, 1);
  assert.equal(result.observations.at(-1), 'NEW_CONTENT_VISIBLE');
});

test('scrollNextViewport blocks after bounded no-progress attempts', async (t) => {
  const ctx = await fixtureContext(t);
  ctx.scrollNextViewport = async () => {};
  const result = await scrollNextViewport({ ...ctx, maxScrolls: 2 });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'NO_PROGRESS');
});

test('snapshot rejects an extra search subpath while query and hash remain irrelevant', async (t) => {
  const ctx = await fixtureContext(t);
  const result = await snapshotPage({ ...ctx, url: 'https://www.linkedin.com/search/results/people/extra/?q=x#y' });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'UNKNOWN_PAGE');
});

test('scroll compares canonical result keys rather than tracking or slash variants', async (t) => {
  const ctx = await fixtureContext(t);
  let read = 0;
  ctx.readPage = async () => ({ url: ctx.url, title: 'People search', text: 'results', resultKeys: read++ === 0 ? ['https://www.linkedin.com/in/synthetic-one/?trk=x'] : ['https://www.linkedin.com/in/synthetic-one/', 'https://www.linkedin.com/in/synthetic-three/?trk=y'], cards: [] });
  ctx.scrollNextViewport = async () => {};
  const result = await scrollNextViewport({ ...ctx, maxScrolls: 1 });
  assert.equal(result.status, 'OK');
  assert.equal(result.observations.at(-1), 'NEW_CONTENT_VISIBLE');
});

test('waitForNavigation times out a navigation action that never resolves without stopping webContents', async () => {
  const webContents = new EventTarget();
  webContents.once = (event, listener) => webContents.addEventListener(event, listener, { once: true });
  webContents.removeListener = (event, listener) => webContents.removeEventListener(event, listener);
  await assert.rejects(
    () => waitForNavigation(webContents, undefined, 5, () => new Promise(() => {})),
    { code: 'NO_PROGRESS' },
  );
});

test('waitForNavigation does not resolve on an early navigation event before its postcondition', async () => {
  const webContents = new EventEmitter();
  let page = 'ERROR_PAGE';
  let checks = 0;
  const pending = waitForNavigation(webContents, undefined, 40, async () => {
    setTimeout(() => webContents.emit('did-navigate'), 1);
    setTimeout(() => { page = 'SEARCH_RESULTS'; }, 6);
  }, { postcondition: () => { checks += 1; return page === 'SEARCH_RESULTS'; } });
  await pending;
  assert.equal(page, 'SEARCH_RESULTS');
  assert.ok(checks >= 2);
});

test('waitForNavigation rejects an error-page event when its postcondition stays false', async () => {
  const webContents = new EventEmitter();
  await assert.rejects(
    () => waitForNavigation(webContents, undefined, 10, async () => { setTimeout(() => webContents.emit('did-navigate'), 1); }, { postcondition: () => false }),
    { code: 'NO_PROGRESS' },
  );
  assert.equal(webContents.listenerCount('did-navigate'), 0);
  assert.equal(webContents.listenerCount('did-navigate-in-page'), 0);
});

test('fixed page reader reports every card profile link and bounds card snapshots', async (t) => {
  const html = await readFile(FIXTURE, 'utf8');
  const dom = new JSDOM(html, { url: URL, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const list = dom.window.document.querySelector('[data-result-list]');
  list.insertAdjacentHTML('beforeend', '<article data-result-card><a href="https://www.linkedin.com/in/one/"><h3>Ambiguous</h3></a><a href="https://www.linkedin.com/in/two/">Second</a></article>');
  for (let index = 0; index < 50; index += 1) list.insertAdjacentHTML('beforeend', `<article data-result-card><a href="https://www.linkedin.com/in/bounded-${index}/"><h3>Bounded ${index}</h3></a></article>`);
  const raw = dom.window.eval(PAGE_READ_SCRIPT);
  const ambiguous = raw.cards.find((card) => card.fullName === 'Ambiguous');
  assert.deepEqual(Array.from(ambiguous.profileLinks), ['https://www.linkedin.com/in/one/', 'https://www.linkedin.com/in/two/']);
  assert.equal(ambiguous.profileUrl, null);
  assert.equal(raw.cards.length, 51);
  assert.equal(raw.cardsOverflow, true);
});

test('page reader blocks card and result-key overflow instead of silently truncating', async (t) => {
  const ctx = await fixtureContext(t);
  const cards = Array.from({ length: 51 }, (_item, index) => ({ profileUrl: `https://www.linkedin.com/in/overflow-${index}/`, fullName: `Overflow ${index}` }));
  const cardOverflow = await snapshotPage({ ...ctx, readPage: async () => ({ url: URL, pageType: 'SEARCH_RESULTS', cards, resultKeys: cards.map((card) => card.profileUrl), resultsListCount: 1 }) });
  assert.equal(cardOverflow.status, 'BLOCKED');
  assert.equal(cardOverflow.blockedReason, 'PAGE_DATA_OVERFLOW');
  const resultKeys = Array.from({ length: 101 }, (_item, index) => `https://www.linkedin.com/in/key-${index}/`);
  const keyOverflow = await snapshotPage({ ...ctx, readPage: async () => ({ url: URL, pageType: 'SEARCH_RESULTS', cards: [], resultKeys, resultsListCount: 1 }) });
  assert.equal(keyOverflow.status, 'BLOCKED');
  assert.equal(keyOverflow.blockedReason, 'PAGE_DATA_OVERFLOW');
});
