import assert from 'node:assert/strict';
import test from 'node:test';

import { createStatePoller, POLL_INTERVAL_MS } from '../public/poll-state.js';

test('state poller fetches immediately and schedules the next read at one second', async () => {
  const scheduled = [];
  const delays = [];
  const received = [];
  let sequence = 0;

  const poller = createStatePoller({
    fetchState: async () => ({ sequence: ++sequence }),
    onState: (state) => received.push(state.sequence),
    onError: (error) => assert.fail(error),
    schedule: (callback, delay) => {
      scheduled.push(callback);
      delays.push(delay);
      return callback;
    },
    cancel: () => {},
  });

  await poller.start();
  assert.deepEqual(received, [1]);
  assert.deepEqual(delays, [POLL_INTERVAL_MS]);
  assert.equal(POLL_INTERVAL_MS, 1000);

  await scheduled.shift()();
  assert.deepEqual(received, [1, 2]);
  assert.deepEqual(delays, [1000, 1000]);
});

test('state poller reports a failed read and continues polling', async () => {
  const scheduled = [];
  const errors = [];
  let attempt = 0;

  const poller = createStatePoller({
    fetchState: async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('snapshot unavailable');
      return { healthy: true };
    },
    onState: () => {},
    onError: (error) => errors.push(error.message),
    schedule: (callback) => {
      scheduled.push(callback);
      return callback;
    },
    cancel: () => {},
  });

  await poller.start();
  assert.deepEqual(errors, ['snapshot unavailable']);
  assert.equal(scheduled.length, 1);

  await scheduled.shift()();
  assert.equal(attempt, 2);
});

test('stopping the poller cancels the pending timer and prevents further reads', async () => {
  const timerToken = Symbol('timer');
  const cancelled = [];
  let callback;
  let calls = 0;

  const poller = createStatePoller({
    fetchState: async () => ({ calls: ++calls }),
    onState: () => {},
    onError: (error) => assert.fail(error),
    schedule: (next) => {
      callback = next;
      return timerToken;
    },
    cancel: (token) => cancelled.push(token),
  });

  await poller.start();
  poller.stop();
  assert.deepEqual(cancelled, [timerToken]);
  await callback();
  assert.equal(calls, 1);
});
