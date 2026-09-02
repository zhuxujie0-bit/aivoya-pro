import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { createCollectorEventStore } from '../collector-event-store.mjs';
import { createCollectorTaskStore } from '../collector-task-store.mjs';
import { createTaskPlan } from '../collector-v3-contract.mjs';
import { OPERATOR_REGISTRY } from '../operator-registry.mjs';
import { createNativePageDriver } from '../native-page-driver.mjs';

let fixedNetworkCalls = [];

test.beforeEach((t) => {
  fixedNetworkCalls = [];
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error('Task 6 tests forbid network access'); };
  t.after(() => {
    try {
      assert.equal(fetchCalls, 0, 'native driver must not call fetch');
      assert.deepEqual(fixedNetworkCalls, [], 'native driver must not call loadURL or CDP');
    } finally { globalThis.fetch = originalFetch; }
  });
});

function fakeContents(url = 'https://www.linkedin.com/feed/') {
  return {
    url,
    getURL() { return this.url; },
    getTitle() { return 'LinkedIn'; },
    isDestroyed() { return false; },
    loadURL() { fixedNetworkCalls.push('loadURL'); throw new Error('fixed driver must not call loadURL'); },
    debugger: { sendCommand() { fixedNetworkCalls.push('CDP'); throw new Error('fixed driver must not call CDP'); } },
  };
}

function navigationEvents(webContents) {
  const events = new EventEmitter();
  for (const method of ['once', 'on', 'removeListener', 'emit', 'listenerCount']) webContents[method] = events[method].bind(events);
  return events;
}

async function taskFixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'native-page-driver-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const eventStore = createCollectorEventStore(dataDir);
  const taskStore = createCollectorTaskStore(dataDir, eventStore);
  const task = createTaskPlan({ taskId: 'driver-task-1', search: { keyword: 'automation', title: '', location: '' }, scope: ['PERSON_BASIC'], targetCount: 1, activityLimit: 0 }, { now: '2026-09-02T00:00:00.000Z' });
  await taskStore.createTask(task);
  return { taskStore, eventStore, task };
}

test('driver binds one webContents/view/session and returns minimal page metadata', async (t) => {
  const webContents = fakeContents();
  const expectedSession = { partition: 'persist:aivoya-linkedin-local-board' };
  webContents.session = expectedSession;
  const { taskStore } = await taskFixture(t);
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession, taskStore, registry: OPERATOR_REGISTRY });
  assert.equal(driver.viewId, 'linkedin-view');
  assert.equal(driver.sessionPartition, 'persist:aivoya-linkedin-local-board');
  assert.equal(await driver.assertSession(), true);
  assert.deepEqual(await driver.snapshot(), {
    pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', currentUrl: 'https://www.linkedin.com/feed/', resultKeys: [], allowedTargets: [],
  });
});

test('driver rejects unsafe URL and malformed or non-registry invocations', async (t) => {
  const webContents = fakeContents('javascript:alert(1)');
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  const { taskStore } = await taskFixture(t);
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, registry: OPERATOR_REGISTRY });
  await assert.rejects(() => driver.assertSession(), { code: 'PAGE_URL_NOT_ALLOWED' });
  webContents.url = 'https://www.linkedin.com/feed/';
  await assert.rejects(() => driver.execute({ operatorId: 'search.apply@1', script: 'alert(1)' }), { code: 'INVALID_INVOCATION' });
  await assert.rejects(() => driver.execute({ operatorId: 'made-up@1', taskId: 'task-1', epoch: 0, planHash: 'hash', pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', input: {} }), { code: 'OPERATOR_NOT_IMPLEMENTED' });
});

test('driver rejects injected selectors and full markup before registry dispatch', async (t) => {
  const webContents = fakeContents();
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  const { taskStore } = await taskFixture(t);
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, registry: OPERATOR_REGISTRY });
  const base = { operatorId: 'search.apply@1', taskId: 'task-1', epoch: 0, planHash: 'hash', pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM' };
  await assert.rejects(() => driver.execute({ ...base, input: { selector: '#search' } }), { code: 'INVALID_INVOCATION' });
  await assert.rejects(() => driver.execute({ ...base, input: { html: '<html>secret</html>' } }), { code: 'INVALID_INVOCATION' });
});

test('driver refuses cross-session identity and cancellation is fail-closed', async (t) => {
  const webContents = fakeContents();
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  const { taskStore, task } = await taskFixture(t);
  await taskStore.writeCheckpoint({ ...task, currentContact: { profileUrl: 'https://www.linkedin.com/in/native-person/' } });
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, registry: OPERATOR_REGISTRY });
  const invocation = { operatorId: 'search.apply@1', taskId: task.taskId, epoch: 0, planHash: task.planHash, pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', input: { search: { keyword: 'a', title: '', location: '' }, scope: ['PERSON_BASIC'] } };
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => driver.execute(invocation, { signal: controller.signal }), { code: 'ABORT_ERR' });
  assert.doesNotThrow(() => driver.abort());
});

test('driver requires exact Electron session and validates invocation against the task store', async (t) => {
  const webContents = fakeContents();
  const expectedSession = { partition: 'persist:aivoya-linkedin-local-board' };
  webContents.session = expectedSession;
  const { taskStore, task } = await taskFixture(t);
  assert.throws(() => createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', taskStore, registry: OPERATOR_REGISTRY }), { code: 'SESSION_REQUIRED' });
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession, taskStore, registry: OPERATOR_REGISTRY });
  const invocation = { operatorId: 'search.apply@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', input: { search: task.search, scope: task.scope } };
  await assert.rejects(() => driver.execute({ ...invocation, epoch: 1 }), { code: 'TASK_MISMATCH' });
  await assert.rejects(() => driver.execute({ ...invocation, input: { ...invocation.input, destination: 'https://www.linkedin.com/in/other/' } }), { code: 'INVALID_INVOCATION' });
});

test('driver registers abort listener before the immediate aborted recheck', async (t) => {
  const webContents = fakeContents();
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  const { taskStore, task } = await taskFixture(t);
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, registry: OPERATOR_REGISTRY });
  const invocation = { operatorId: 'search.apply@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', input: { search: task.search, scope: task.scope } };
  const signal = { aborted: false, addEventListener(_name, callback) { callback(); }, removeEventListener() {} };
  await assert.rejects(() => driver.execute(invocation, { signal }), { code: 'ABORT_ERR' });
});

test('driver uses only fixed Electron page scripts and identifies search pages', async (t) => {
  const webContents = fakeContents('https://www.linkedin.com/search/results/people/?keywords=synthetic');
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  const { taskStore, task } = await taskFixture(t);
  const scripts = [];
  webContents.executeJavaScript = async (script) => {
    scripts.push(script);
    return { url: webContents.url, title: 'People search', text: 'Synthetic results', pageType: 'SEARCH_RESULTS', resultKeys: [], cards: [], nextPage: { count: 0, enabled: 0 }, noResults: true };
  };
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, registry: OPERATOR_REGISTRY, pageContext: { readPage: () => { throw new Error('injected'); } } });
  const snapshot = await driver.snapshot();
  assert.equal(snapshot.pageType, 'SEARCH_RESULTS');
  assert.equal(snapshot.anchorKey, 'RESULTS_LIST');
  assert.ok(scripts.some((script) => script.includes('resultKeys')));
  assert.equal(scripts.some((script) => script.includes('injected')), false);
  const invocation = { operatorId: 'page.snapshot@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'SEARCH_RESULTS', anchorKey: 'PAGE_DOCUMENT', input: {} };
  const output = await driver.execute(invocation);
  assert.equal(output.result.pageType, 'SEARCH_RESULTS');
  assert.equal(output.before.currentUrl, 'https://www.linkedin.com/search/results/people/');
  assert.equal(output.after.currentUrl, output.before.currentUrl);
});

test('native results output retains discovered source evidence and writes a balanced finish event', async (t) => {
  const webContents = fakeContents('https://www.linkedin.com/search/results/people/');
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  const { taskStore, eventStore, task } = await taskFixture(t);
  webContents.executeJavaScript = async () => ({
    url: webContents.url, title: 'People search', text: 'Synthetic results', pageType: 'SEARCH_RESULTS',
    resultKeys: ['https://www.linkedin.com/in/native-person/'],
    cards: [{ profileUrl: 'https://www.linkedin.com/in/native-person/?trk=ignored', fullName: 'Native Person', headline: 'Director', location: 'Shenzhen' }],
    nextPage: { count: 0, enabled: 0 }, noResults: false,
  });
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, eventStore, registry: OPERATOR_REGISTRY });
  const output = await driver.execute({ operatorId: 'results.read@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'SEARCH_RESULTS', anchorKey: 'RESULTS_LIST', input: {} });
  assert.equal(output.result.discoveredCandidates[0].profileUrl, 'https://www.linkedin.com/in/native-person/');
  assert.equal(output.result.discoveredCandidates[0].sourceUrl, 'https://www.linkedin.com/search/results/people/');
  const events = await eventStore.readVerified(task.taskId);
  const finished = events.filter((event) => event.type === 'OPERATOR_FINISHED');
  assert.ok(finished.some((event) => event.payload?.status === 'OK' && event.payload?.discoveredCandidates?.[0]?.sourceUrl === 'https://www.linkedin.com/search/results/people/'));
});

test('native restore verifies finite history and exposes truthful before/after URLs', async (t) => {
  const webContents = fakeContents('https://www.linkedin.com/in/native-person/?trk=x');
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  webContents.canGoBack = () => true;
  let backs = 0; webContents.goBack = async () => { backs += 1; webContents.url = 'https://www.linkedin.com/search/results/people/?keywords=automation'; };
  const { taskStore, task } = await taskFixture(t);
  webContents.executeJavaScript = async () => ({ url: webContents.url, title: 'People search', text: 'automation', pageType: webContents.url.includes('/search/') ? 'SEARCH_RESULTS' : 'PROFILE', searchForm: { keyword: 'automation', title: '', location: '', scope: ['PERSON_BASIC'], peopleSelected: true }, resultKeys: [], cards: [], nextPage: { count: 0, enabled: 0 }, noResults: true });
  await taskStore.writeCheckpoint({ ...task, currentContact: { profileUrl: 'https://www.linkedin.com/in/native-person/' } });
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, registry: OPERATOR_REGISTRY });
  const output = await driver.execute({ operatorId: 'navigation.restore-results@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'PROFILE', anchorKey: 'SAVED_RESULTS_CONTEXT', input: { page: 1 } });
  assert.equal(backs, 1); assert.equal(output.result.page, 1);
  assert.equal(output.before.currentUrl, 'https://www.linkedin.com/in/native-person/');
  assert.equal(output.after.currentUrl, 'https://www.linkedin.com/search/results/people/');
});

test('native abort stops the page exactly once and emits no success finish', async (t) => {
  const webContents = fakeContents('https://www.linkedin.com/feed/');
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  let stops = 0; webContents.stop = () => { stops += 1; };
  let reads = 0;
  webContents.executeJavaScript = async () => reads++ === 0 ? ({ url: webContents.url, title: 'Feed', text: 'Feed', pageType: 'AUTHENTICATED', resultKeys: [], cards: [] }) : new Promise((resolve) => setTimeout(() => resolve({ url: webContents.url, title: 'Feed', text: 'Feed', pageType: 'AUTHENTICATED', resultKeys: [], cards: [] }), 100));
  const { taskStore, eventStore, task } = await taskFixture(t);
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, eventStore, registry: OPERATOR_REGISTRY });
  const controller = new AbortController();
  const pending = driver.execute({ operatorId: 'page.snapshot@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'AUTHENTICATED', anchorKey: 'PAGE_DOCUMENT', input: {} }, { signal: controller.signal });
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(pending, { code: 'ABORT_ERR' });
  assert.equal(stops, 1);
  const events = await eventStore.readVerified(task.taskId);
  assert.equal(events.filter((event) => event.type === 'OPERATOR_FINISHED' && event.payload?.status === 'OK').length, 0);
});

test('native deadline is armed before an initial page read that never resolves', async (t) => {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = [];
  globalThis.setTimeout = (callback, delay) => { const token = { callback, delay, cleared: false }; timers.push(token); return token; };
  globalThis.clearTimeout = (token) => { if (token) token.cleared = true; };
  t.after(() => { globalThis.setTimeout = originalSetTimeout; globalThis.clearTimeout = originalClearTimeout; });
  const webContents = fakeContents('https://www.linkedin.com/feed/');
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  let stops = 0;
  webContents.stop = () => { stops += 1; };
  webContents.executeJavaScript = async () => new Promise(() => {});
  const { taskStore, eventStore, task } = await taskFixture(t);
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, eventStore, registry: OPERATOR_REGISTRY });
  const pending = driver.execute({ operatorId: 'page.snapshot@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'AUTHENTICATED', anchorKey: 'PAGE_DOCUMENT', input: {} });
  await new Promise((resolve) => originalSetTimeout(resolve, 0));
  assert.equal(timers.length, 1, 'deadline must exist before executeJavaScript starts waiting');
  assert.equal(timers[0].delay, 10_000);
  timers[0].callback();
  const output = await pending;
  assert.equal(output.result.status, 'BLOCKED');
  assert.equal(stops, 1);
  const events = await eventStore.readVerified(task.taskId);
  assert.deepEqual(events.filter((event) => event.type.startsWith('OPERATOR_')).map((event) => [event.type, event.payload.operatorId, event.payload.status]), [
    ['OPERATOR_STARTED', 'page.snapshot@1', 'STARTED'],
    ['OPERATOR_FINISHED', 'page.snapshot@1', 'BLOCKED'],
  ]);
});

test('restore abort stops once, cleans listeners, and cannot append a late OK', async (t) => {
  const webContents = fakeContents('https://www.linkedin.com/in/native-person/');
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  navigationEvents(webContents);
  let stops = 0;
  let backs = 0;
  webContents.stop = () => { stops += 1; };
  webContents.canGoBack = () => true;
  webContents.goBack = async () => { backs += 1; };
  webContents.executeJavaScript = async () => ({ url: webContents.url, title: 'Profile', text: 'Native Person', pageType: 'PROFILE', resultsListCount: 0, resultKeys: [], cards: [], searchForm: null, nextPage: { count: 0, enabled: 0 }, noResults: false });
  const { taskStore, eventStore, task } = await taskFixture(t);
  await taskStore.writeCheckpoint({ ...task, currentContact: { profileUrl: 'https://www.linkedin.com/in/native-person/' } });
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, eventStore, registry: OPERATOR_REGISTRY });
  const controller = new AbortController();
  const pending = driver.execute({ operatorId: 'navigation.restore-results@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'PROFILE', anchorKey: 'SAVED_RESULTS_CONTEXT', input: { page: 1 } }, { signal: controller.signal });
  while (backs === 0) await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, { code: 'ABORT_ERR' });
  assert.equal(stops, 1);
  assert.equal(webContents.listenerCount('did-navigate'), 0);
  assert.equal(webContents.listenerCount('did-navigate-in-page'), 0);
  webContents.url = 'https://www.linkedin.com/search/results/people/';
  webContents.emit('did-navigate', {}, webContents.url);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const events = await eventStore.readVerified(task.taskId);
  assert.deepEqual(events.filter((event) => event.type.startsWith('OPERATOR_')).map((event) => [event.type, event.payload.operatorId, event.payload.status]), [
    ['OPERATOR_STARTED', 'navigation.restore-results@1', 'STARTED'],
    ['OPERATOR_FINISHED', 'navigation.restore-results@1', 'BLOCKED'],
  ]);
});

test('restore no-op keeps targetUrl null and writes one balanced operator event pair', async (t) => {
  const webContents = fakeContents('https://www.linkedin.com/search/results/people/?keywords=automation');
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  webContents.executeJavaScript = async () => ({
    url: webContents.url, title: 'People search', text: 'automation', pageType: 'SEARCH_RESULTS', resultsListCount: 1,
    searchForm: { keyword: 'automation', title: '', location: '', scope: ['PERSON_BASIC'], peopleSelected: true }, resultKeys: [], cards: [], nextPage: { count: 0, enabled: 0 }, noResults: true,
  });
  const { taskStore, eventStore, task } = await taskFixture(t);
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, eventStore, registry: OPERATOR_REGISTRY });
  const output = await driver.execute({ operatorId: 'navigation.restore-results@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'SEARCH_RESULTS', anchorKey: 'SAVED_RESULTS_CONTEXT', input: { page: 1 } });
  assert.equal(output.result.status, 'OK');
  assert.equal(output.before.currentUrl, output.after.currentUrl);
  assert.equal(output.after.targetUrl, null);
  const events = await eventStore.readVerified(task.taskId);
  assert.deepEqual(events.filter((event) => event.type.startsWith('OPERATOR_')).map((event) => [event.type, event.payload.operatorId, event.payload.status]), [
    ['OPERATOR_STARTED', 'navigation.restore-results@1', 'STARTED'],
    ['OPERATOR_FINISHED', 'navigation.restore-results@1', 'OK'],
  ]);
});

test('native next-page navigation to a profile returns structured BLOCKED output', async (t) => {
  const webContents = fakeContents('https://www.linkedin.com/search/results/people/?page=1');
  webContents.session = { partition: 'persist:aivoya-linkedin-local-board' };
  let reads = 0;
  webContents.executeJavaScript = async (script) => {
    if (script.includes('PAGINATION_NOT_UNIQUE')) {
      webContents.url = 'https://www.linkedin.com/in/unexpected-profile/';
      return { ok: true };
    }
    reads += 1;
    return webContents.url.includes('/in/')
      ? { url: webContents.url, title: 'Unexpected profile', text: 'Unexpected profile', pageType: 'PROFILE', resultsListCount: 0, resultKeys: [], cards: [], nextPage: { count: 0, enabled: 0 }, noResults: false }
      : { url: webContents.url, title: 'People search', text: 'Results', pageType: 'SEARCH_RESULTS', resultsListCount: 1, resultKeys: ['https://www.linkedin.com/in/result/'], cards: [{ profileUrl: 'https://www.linkedin.com/in/result/', fullName: 'Result' }], nextPage: { count: 1, enabled: 1 }, noResults: false };
  };
  const { taskStore, task } = await taskFixture(t);
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board', expectedSession: webContents.session, taskStore, registry: OPERATOR_REGISTRY });
  const output = await driver.execute({ operatorId: 'results.next-page@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'SEARCH_RESULTS', anchorKey: 'RESULTS_PAGINATION', input: { page: 1 } });
  assert.equal(reads >= 2, true);
  assert.equal(output.result.status, 'BLOCKED');
  assert.equal(output.after.currentUrl, 'https://www.linkedin.com/in/unexpected-profile/');
});
