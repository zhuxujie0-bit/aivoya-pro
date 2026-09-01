import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { createCollectorEventStore } from '../collector-event-store.mjs';
import { createCollectorTaskStore } from '../collector-task-store.mjs';
import { createTaskPlan } from '../collector-v3-contract.mjs';
import { applySearch } from '../operators/search-operators.mjs';
import { nextResultsPage, readResults, selectNextResult } from '../operators/results-operators.mjs';

const FIXTURE = join(import.meta.dirname, 'fixtures/dom/search-results.html');
const SEARCH_URL = 'https://www.linkedin.com/search/results/people/';
async function setup(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'operators-task-'));
  t.after(async () => (await import('node:fs/promises')).rm(dir, { recursive: true, force: true }));
  const events = createCollectorEventStore(dir);
  const store = createCollectorTaskStore(dir, events);
  const task = createTaskPlan({ taskId: 'operators-task', search: { keyword: 'industrial automation', title: 'Director', location: 'Shenzhen' }, scope: ['PERSON_BASIC'], targetCount: 2, activityLimit: 0 }, { now: '2026-09-02T00:00:00.000Z' });
  await store.createTask(task);
  const dom = new JSDOM(await readFile(FIXTURE, 'utf8'), { url: SEARCH_URL });
  dom.window.document.querySelector('[data-search-form]')?.addEventListener('submit', (event) => { event.preventDefault(); event.currentTarget.setAttribute('data-search-applied', 'true'); });
  t.after(() => dom.window.close());
  return { document: dom.window.document, window: dom.window, url: SEARCH_URL, task, taskStore: store, eventStore: events, ...overrides };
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
