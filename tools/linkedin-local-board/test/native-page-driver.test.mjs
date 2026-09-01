import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createCollectorEventStore } from '../collector-event-store.mjs';
import { createCollectorTaskStore } from '../collector-task-store.mjs';
import { createTaskPlan } from '../collector-v3-contract.mjs';
import { OPERATOR_REGISTRY } from '../operator-registry.mjs';
import { createNativePageDriver } from '../native-page-driver.mjs';

function fakeContents(url = 'https://www.linkedin.com/feed/') {
  return {
    url,
    getURL() { return this.url; },
    getTitle() { return 'LinkedIn'; },
    isDestroyed() { return false; },
  };
}

async function taskFixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'native-page-driver-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const eventStore = createCollectorEventStore(dataDir);
  const taskStore = createCollectorTaskStore(dataDir, eventStore);
  const task = createTaskPlan({ taskId: 'driver-task-1', search: { keyword: 'automation', title: '', location: '' }, scope: ['PERSON_BASIC'], targetCount: 1, activityLimit: 0 }, { now: '2026-09-02T00:00:00.000Z' });
  await taskStore.createTask(task);
  return { taskStore, task };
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
    pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', currentUrl: 'https://www.linkedin.com/feed/', allowedTargets: [],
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
