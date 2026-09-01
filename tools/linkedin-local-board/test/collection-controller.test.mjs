import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createTaskPlan } from '../collector-v3-contract.mjs';
import { createCollectorEventStore } from '../collector-event-store.mjs';
import { createCollectorTaskStore } from '../collector-task-store.mjs';
import { OPERATOR_REGISTRY } from '../operator-registry.mjs';
import { createCollectionController } from '../collection-controller.mjs';

const NOW = '2026-09-02T01:00:00.000Z';
const PROFILE = 'https://www.linkedin.com/in/controller-person/';

function plan(taskId = 'collection-controller-001') {
  return createTaskPlan({
    taskId, search: { keyword: 'industrial automation', title: '', location: '' },
    scope: ['PERSON_BASIC'], targetCount: 1, activityLimit: 0,
  }, { now: NOW });
}

async function fixture(t, driver) {
  const dataDir = await mkdtemp(join(tmpdir(), 'collection-controller-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const eventStore = createCollectorEventStore(dataDir);
  const taskStore = createCollectorTaskStore(dataDir, eventStore);
  return { controller: createCollectionController({ taskStore, registry: OPERATOR_REGISTRY, driver, clock: () => NOW }), taskStore, eventStore };
}

function driverWithGate() {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const calls = [];
  return {
    calls, release,
    viewId: 'view-test', sessionPartition: 'persist:test',
    async assertSession() { calls.push('assertSession'); },
    async snapshot() { calls.push('snapshot'); return { pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', currentUrl: 'https://www.linkedin.com/feed/', allowedTargets: [] }; },
    async execute(invocation, { signal }) {
      calls.push(invocation.operatorId);
      await Promise.race([gate, new Promise((_, reject) => signal.addEventListener('abort', () => { const error = new Error('aborted'); error.code = 'ABORT_ERR'; reject(error); }, { once: true }))]);
      return { result: { status: 'OK' } };
    },
    abort() { calls.push('abort'); },
  };
}

async function waitForCall(driver, name) {
  for (let attempt = 0; attempt < 100 && !driver.calls.includes(name); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
}

test('controller does not execute before explicit start and executes a started task serially', async (t) => {
  const driver = driverWithGate();
  const { controller } = await fixture(t, driver);
  assert.deepEqual(driver.calls, []);
  const started = await controller.startTask(plan());
  assert.equal(started.status, 'RUNNING');
  await waitForCall(driver, 'search.apply@1');
  assert.deepEqual(driver.calls.slice(0, 3), ['assertSession', 'snapshot', 'search.apply@1']);
  const pause = controller.pauseForShutdown();
  driver.release();
  await pause;
  assert.equal((await controller.getState(started.taskId)).status, 'PAUSED');
});

test('pause waits for current operator boundary, then changes ownership and invalidates queue', async (t) => {
  const driver = driverWithGate();
  const { controller } = await fixture(t, driver);
  const started = await controller.startTask(plan('collection-controller-pause'));
  await waitForCall(driver, 'search.apply@1');
  const pause = controller.pauseAndTakeOver({ taskId: started.taskId, expectedEpoch: 0 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await controller.getState(started.taskId)).status, 'RUNNING');
  driver.release();
  const paused = await pause;
  assert.equal(paused.status, 'PAUSED');
  assert.equal(paused.controlOwner, 'HUMAN');
  assert.equal(paused.epoch, 1);
  assert.equal(driver.calls.filter((item) => item.endsWith('@1')).length, 1);
});

test('cancel aborts a waiting operator and persists a new epoch', async (t) => {
  const driver = driverWithGate();
  const { controller } = await fixture(t, driver);
  const started = await controller.startTask(plan('collection-controller-cancel'));
  await new Promise((resolve) => setImmediate(resolve));
  const cancelled = await controller.cancelTask({ taskId: started.taskId, expectedEpoch: 0 });
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.epoch, 1);
  assert.equal(driver.calls.includes('abort'), true);
});

test('rerunCurrent increments epoch and starts with session, page, then standard profile entry', async (t) => {
  const driver = driverWithGate();
  driver.snapshot = async () => {
    driver.calls.push('snapshot');
    return { pageType: 'PROFILE', anchorKey: 'PROFILE_LINK', currentUrl: PROFILE, allowedTargets: [PROFILE] };
  };
  const { controller, taskStore } = await fixture(t, driver);
  const created = await taskStore.createTask(plan('collection-controller-rerun'));
  const paused = structuredClone(created);
  paused.status = 'PAUSED';
  paused.controlOwner = 'HUMAN';
  paused.epoch = 1;
  paused.phase = 'PROFILE_ENTRY';
  paused.currentContact = { profileUrl: PROFILE };
  paused.safeNextStep = 'RERUN_CURRENT';
  await taskStore.commitTaskTransition({
    taskId: paused.taskId, expectedEpoch: 0, transitionId: `pause.${paused.taskId}.0.1`,
    eventType: 'CONTROL_CHANGED', nextTask: paused, occurredAt: NOW,
  });
  const rerun = await controller.rerunCurrent({ taskId: paused.taskId, expectedEpoch: 1 });
  assert.equal(rerun.epoch, 2);
  await waitForCall(driver, 'profile.enter-standard@1');
  assert.deepEqual(driver.calls.slice(0, 3), ['assertSession', 'snapshot', 'profile.enter-standard@1']);
  driver.release();
  await new Promise((resolve) => setTimeout(resolve, 100));
});
