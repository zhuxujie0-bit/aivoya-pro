import assert from 'node:assert/strict';
import test from 'node:test';

import { claimSingleInstance } from '../single-instance.mjs';

test('已有实例时退出新进程且不注册聚焦处理器', () => {
  let quitCount = 0;
  const events = [];
  const claimed = claimSingleInstance({
    requestSingleInstanceLock: () => false,
    quit: () => { quitCount += 1; },
    on: (...args) => events.push(args),
  }, () => null);

  assert.equal(claimed, false);
  assert.equal(quitCount, 1);
  assert.deepEqual(events, []);
});

test('第二次启动只聚焦原有窗口', () => {
  let handler;
  let focusCount = 0;
  const app = {
    requestSingleInstanceLock: () => true,
    quit: () => assert.fail('不应退出持锁实例'),
    on: (eventName, listener) => {
      assert.equal(eventName, 'second-instance');
      handler = listener;
    },
  };
  const claimed = claimSingleInstance(app, () => ({
    focus: () => { focusCount += 1; },
  }));

  handler();
  assert.equal(claimed, true);
  assert.equal(focusCount, 1);
});
