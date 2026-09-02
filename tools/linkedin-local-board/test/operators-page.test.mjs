import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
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
