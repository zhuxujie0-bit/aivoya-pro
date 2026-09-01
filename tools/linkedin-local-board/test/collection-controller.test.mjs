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

function immediateDriver() {
  const calls = [];
  return {
    calls, viewId: 'view-immediate', sessionPartition: 'persist:immediate',
    async assertSession() { calls.push('assertSession'); },
    async snapshot() { calls.push('snapshot'); return { pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', currentUrl: 'https://www.linkedin.com/feed/', allowedTargets: [] }; },
    async execute(invocation, { signal }) { calls.push(invocation.operatorId); if (signal.aborted) { const error = new Error('aborted'); error.code = 'ABORT_ERR'; throw error; } return { result: { status: 'OK' } }; },
    abort() { calls.push('abort'); },
  };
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

test('natural minimal queue ends PAUSED/HUMAN with an explicit continuation step', async (t) => {
  const driver = immediateDriver();
  const { controller } = await fixture(t, driver);
  const started = await controller.startTask(plan('collection-controller-natural'));
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const state = await controller.getState(started.taskId);
    if (state.status === 'PAUSED') {
      assert.equal(state.controlOwner, 'HUMAN');
      assert.equal(state.epoch, 1);
      assert.equal(state.safeNextStep, 'WAIT_FOR_WORKFLOW');
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail('natural queue did not settle');
});

test('concurrent starts reserve one controller slot before filesystem awaits', async (t) => {
  const driver = driverWithGate();
  const { controller } = await fixture(t, driver);
  const results = await Promise.allSettled([controller.startTask(plan('collection-controller-busy-a')), controller.startTask(plan('collection-controller-busy-b'))]);
  assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
  const rejected = results.find((item) => item.status === 'rejected');
  assert.equal(rejected?.reason?.code, 'BUSY');
  driver.release();
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('concurrent shutdown pause and cancel settle every waiter without hanging', async (t) => {
  const driver = driverWithGate();
  const { controller } = await fixture(t, driver);
  const started = await controller.startTask(plan('collection-controller-shutdown-cancel'));
  await waitForCall(driver, 'search.apply@1');
  const pause = controller.pauseForShutdown();
  const cancel = controller.cancelTask({ taskId: started.taskId, expectedEpoch: 0 });
  driver.release();
  const settled = await Promise.race([
    Promise.allSettled([pause, cancel]),
    new Promise((resolve) => setTimeout(() => resolve('timeout'), 500)),
  ]);
  assert.notEqual(settled, 'timeout');
  assert.equal(settled[1].status, 'fulfilled');
  assert.equal(settled[0].status, 'rejected');
});

test('status/owner change observed after snapshot blocks the next command', async (t) => {
  let releaseSnapshot;
  const snapshotGate = new Promise((resolve) => { releaseSnapshot = resolve; });
  const driver = immediateDriver();
  driver.snapshot = async () => {
    driver.calls.push('snapshot');
    await snapshotGate;
    return { pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', currentUrl: 'https://www.linkedin.com/feed/', allowedTargets: [] };
  };
  const { controller, taskStore } = await fixture(t, driver);
  const started = await controller.startTask(plan('collection-controller-pre-command'));
  await waitForCall(driver, 'snapshot');
  const changed = structuredClone(await taskStore.readTask(started.taskId));
  changed.controlOwner = 'HUMAN';
  await taskStore.writeCheckpoint(changed);
  releaseSnapshot();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(driver.calls.includes('search.apply@1'), false);
});

test('pause/cancel reject a RUNNING task that no longer belongs to AUTOMATION', async (t) => {
  const driver = driverWithGate();
  const { controller, taskStore } = await fixture(t, driver);
  const started = await controller.startTask(plan('collection-controller-human-owner'));
  await waitForCall(driver, 'search.apply@1');
  const changed = structuredClone(await taskStore.readTask(started.taskId));
  changed.controlOwner = 'HUMAN';
  await taskStore.writeCheckpoint(changed);
  await assert.rejects(() => controller.pauseAndTakeOver({ taskId: started.taskId, expectedEpoch: 0 }), { code: 'INVALID_CONTROL_STATE' });
  await assert.rejects(() => controller.cancelTask({ taskId: started.taskId, expectedEpoch: 0 }), { code: 'INVALID_CONTROL_STATE' });
  driver.release();
  await new Promise((resolve) => setTimeout(resolve, 100));
});

test('EPOCH_STALE after an external PAUSED/HUMAN transition settles takeover waiter and clears active', async (t) => {
  const driver = driverWithGate();
  const { controller, taskStore } = await fixture(t, driver);
  const started = await controller.startTask(plan('collection-controller-external-paused'));
  await waitForCall(driver, 'search.apply@1');
  const takeover = controller.pauseAndTakeOver({ taskId: started.taskId, expectedEpoch: 0 });
  const current = structuredClone(await taskStore.readTask(started.taskId));
  const paused = { ...current, status: 'PAUSED', controlOwner: 'HUMAN', epoch: 1, currentOperator: null, safeNextStep: 'RERUN_CURRENT' };
  await taskStore.commitTaskTransition({ taskId: paused.taskId, expectedEpoch: 0, transitionId: `external-pause.${paused.taskId}.0.1`, eventType: 'CONTROL_CHANGED', nextTask: paused, occurredAt: NOW });
  driver.release();
  const result = await Promise.race([takeover, new Promise((resolve) => setTimeout(() => resolve('timeout'), 500))]);
  assert.notEqual(result, 'timeout');
  assert.equal(result.status, 'PAUSED');
  assert.equal(result.epoch, 1);
  assert.equal((await controller.getState(started.taskId)).status, 'PAUSED');
  assert.equal(driver.calls.filter((item) => item.endsWith('@1')).length, 1);
});

test('EPOCH_STALE after an external CANCELLED transition rejects shutdown waiter and clears active', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const driver = driverWithGate();
  driver.abort = () => driver.calls.push('abort');
  driver.execute = async (invocation) => { driver.calls.push(invocation.operatorId); await gate; return { result: { status: 'OK' } }; };
  const { controller, taskStore } = await fixture(t, driver);
  const started = await controller.startTask(plan('collection-controller-external-cancel'));
  await waitForCall(driver, 'search.apply@1');
  const shutdown = controller.pauseForShutdown();
  const current = structuredClone(await taskStore.readTask(started.taskId));
  const cancelled = { ...current, status: 'CANCELLED', controlOwner: 'HUMAN', epoch: 1, currentOperator: null, safeNextStep: 'START' };
  await taskStore.commitTaskTransition({ taskId: cancelled.taskId, expectedEpoch: 0, transitionId: `external-cancel.${cancelled.taskId}.0.1`, eventType: 'TASK_CANCELLED', nextTask: cancelled, occurredAt: NOW });
  release();
  const result = await Promise.race([shutdown.then(() => 'resolved', (error) => error), new Promise((resolve) => setTimeout(() => resolve('timeout'), 500))]);
  assert.notEqual(result, 'timeout');
  assert.notEqual(result, 'resolved');
  assert.equal(result.code, 'CANCELLED');
  assert.equal((await controller.getState(started.taskId)).status, 'CANCELLED');
  assert.equal(driver.calls.filter((item) => item.endsWith('@1')).length, 1);
});
