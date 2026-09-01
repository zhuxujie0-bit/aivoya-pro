import assert from 'node:assert/strict';
import test from 'node:test';

import { createTaskPlan } from '../collector-v3-contract.mjs';
import { createEpochController } from '../collector-epoch-controller.mjs';

const TASK = createTaskPlan({
  taskId: 'epoch-controller-001',
  search: { keyword: 'industrial automation', title: '', location: '' },
  scope: ['PERSON_BASIC'], targetCount: 1, activityLimit: 0,
}, { now: '2026-09-02T01:00:00.000Z' });

test('epoch controller rejects stale work after ownership changes', () => {
  const controller = createEpochController(TASK);
  assert.equal(controller.current(), 0);
  assert.doesNotThrow(() => controller.assert(0));
  assert.equal(controller.takeOwnership('HUMAN'), 1);
  assert.equal(controller.current(), 1);
  assert.throws(() => controller.assert(0), (error) => error.code === 'EPOCH_STALE');
  assert.doesNotThrow(() => controller.assert(1));
});

test('epoch controller aborts the active stale queue without changing epoch', () => {
  const controller = createEpochController(TASK);
  const signal = controller.signal;
  assert.equal(signal.aborted, false);
  controller.abortStaleQueue();
  assert.equal(signal.aborted, true);
  assert.equal(controller.current(), 0);
});
