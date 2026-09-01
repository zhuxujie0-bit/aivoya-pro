import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import test from 'node:test';

import { createTaskPlan } from '../collector-v3-contract.mjs';
import {
  COLLECTOR_IPC_CHANNELS,
  registerCollectorIpc,
} from '../collector-ipc-contract.mjs';

const START = {
  requestNonce: 'nonce-1',
  search: { keyword: 'industrial automation', title: '', location: '' },
  scope: ['PERSON_BASIC'],
  targetCount: 1,
  activityLimit: 0,
};

function fakeIpcMain() {
  const handlers = new Map();
  return {
    handlers,
    handle(channel, handler) { handlers.set(channel, handler); },
    removeHandler(channel) { handlers.delete(channel); },
  };
}

function fakeWebContents() {
  const frame = { url: 'http://127.0.0.1:45821/#collector' };
  return { id: 42, mainFrame: frame, frame };
}

function eventFor(webContents, frame = webContents.mainFrame) {
  return { sender: webContents, senderFrame: frame };
}

test('IPC rejects untrusted sender, child frame and origin before controller access', async () => {
  const ipcMain = fakeIpcMain();
  const trusted = fakeWebContents();
  let calls = 0;
  const dispose = registerCollectorIpc({
    ipcMain,
    controller: {
      startTask: async () => { calls += 1; return { ok: true }; },
      pauseAndTakeOver: async () => ({}), rerunCurrent: async () => ({}), cancelTask: async () => ({}),
    },
    trustedOrigin: 'http://127.0.0.1:45821',
    trustedWebContents: trusted,
  });

  const invoke = ipcMain.handlers.get(COLLECTOR_IPC_CHANNELS.startTask);
  await assert.rejects(() => invoke(eventFor({ mainFrame: trusted.mainFrame }), START), { code: 'IPC_UNAUTHORIZED' });
  await assert.rejects(() => invoke(eventFor(trusted, { url: trusted.mainFrame.url })), { code: 'IPC_UNAUTHORIZED' });
  await assert.rejects(() => invoke({ ...eventFor(trusted), senderFrame: { url: 'http://127.0.0.1:45822/#collector' } }, START), { code: 'IPC_UNAUTHORIZED' });
  assert.equal(calls, 0);
  dispose();
  assert.equal(ipcMain.handlers.size, 0);
});

test('IPC generates one task for duplicate nonce and rejects a conflicting replay', async () => {
  const ipcMain = fakeIpcMain();
  const trusted = fakeWebContents();
  const plans = [];
  const controller = {
    startTask: async (plan) => { plans.push(plan); return { taskId: plan.taskId, epoch: plan.epoch }; },
    pauseAndTakeOver: async () => ({}), rerunCurrent: async () => ({}), cancelTask: async () => ({}),
  };
  registerCollectorIpc({ ipcMain, controller, trustedOrigin: 'http://127.0.0.1:45821', trustedWebContents: trusted });
  const invoke = ipcMain.handlers.get(COLLECTOR_IPC_CHANNELS.startTask);
  const first = await invoke(eventFor(trusted), START);
  const second = await invoke(eventFor(trusted), structuredClone(START));
  assert.deepEqual(second, first);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].epoch, 0);
  assert.notEqual(plans[0].taskId, undefined);
  await assert.rejects(() => invoke(eventFor(trusted), { ...START, targetCount: 2 }), { code: 'REQUEST_NONCE_REPLAY' });
});

test('IPC requires exact task and epoch payloads for takeover, rerun and end', async () => {
  const ipcMain = fakeIpcMain();
  const trusted = fakeWebContents();
  const calls = [];
  const controller = {
    startTask: async () => ({}),
    pauseAndTakeOver: async (input) => { calls.push(['pause', input]); return input; },
    rerunCurrent: async (input) => { calls.push(['rerun', input]); return input; },
    cancelTask: async (input) => { calls.push(['cancel', input]); return input; },
  };
  registerCollectorIpc({ ipcMain, controller, trustedOrigin: 'http://127.0.0.1:45821', trustedWebContents: trusted });
  const input = { taskId: 'task-1', expectedEpoch: 0 };
  await ipcMain.handlers.get(COLLECTOR_IPC_CHANNELS.pauseAndTakeOver)(eventFor(trusted), input);
  await ipcMain.handlers.get(COLLECTOR_IPC_CHANNELS.rerunCurrent)(eventFor(trusted), input);
  await ipcMain.handlers.get(COLLECTOR_IPC_CHANNELS.endTask)(eventFor(trusted), input);
  assert.deepEqual(calls, [['pause', input], ['rerun', input], ['cancel', input]]);
  await assert.rejects(() => ipcMain.handlers.get(COLLECTOR_IPC_CHANNELS.endTask)(eventFor(trusted), { ...input, extra: true }), { code: 'INVALID_INPUT' });
  await assert.rejects(() => ipcMain.handlers.get(COLLECTOR_IPC_CHANNELS.endTask)(eventFor(trusted), { ...input, expectedEpoch: -1 }), { code: 'INVALID_INPUT' });
});

test('preload source exposes only the four product intents', async () => {
  const source = await readFile(new URL('../collector-preload.cjs', import.meta.url), 'utf8');
  assert.match(source, /contextBridge\.exposeInMainWorld\(['"]aivoyaLinkedInCollector['"]/u);
  assert.doesNotMatch(source, /ipcRenderer\.(send|on|once|removeListener)/u);
  assert.doesNotMatch(source, /selector|executor|script|url/iu);
  const exposed = [...source.matchAll(/\b(startTask|pauseAndTakeOver|rerunCurrent|endTask)\b/gu)].map(([name]) => name);
  assert.deepEqual([...new Set(exposed)].sort(), ['endTask', 'pauseAndTakeOver', 'rerunCurrent', 'startTask']);
});

test('preload runs with only Electron require, forwards renderer nonce exactly, and rejects malformed arrays', async () => {
  const source = await readFile(new URL('../collector-preload.cjs', import.meta.url), 'utf8');
  const exposed = {};
  const calls = [];
  const context = {
    Object, Array, Number, Set, TypeError, Promise, JSON,
    require(name) {
      assert.equal(name, 'electron');
      return { contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } }, ipcRenderer: { invoke(channel, input) { calls.push([channel, input]); return Promise.resolve(input); } } };
    },
  };
  vm.runInNewContext(source, context);
  context.api = exposed;
  vm.runInNewContext("api.aivoyaLinkedInCollector.startTask({ requestNonce: 'nonce-fixed-1', search: { keyword: 'automation', title: '', location: '' }, scope: ['PERSON_BASIC'], targetCount: 1, activityLimit: 0 })", context);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[0][0], COLLECTOR_IPC_CHANNELS.startTask);
  assert.equal(calls[0][1].requestNonce, 'nonce-fixed-1');
  assert.throws(() => exposed.aivoyaLinkedInCollector.startTask({ requestNonce: 'bad nonce', search: { keyword: 'automation', title: '', location: '' }, scope: ['PERSON_BASIC'], targetCount: 1, activityLimit: 0 }), { code: 'INVALID_INPUT' });
  const sparse = ['PERSON_BASIC']; delete sparse[0];
  assert.throws(() => exposed.aivoyaLinkedInCollector.startTask({ requestNonce: 'nonce-fixed-2', search: { keyword: 'automation', title: '', location: '' }, scope: sparse, targetCount: 1, activityLimit: 0 }), { code: 'INVALID_INPUT' });
});

test('plan input stays compatible with TaskV3 validation', () => {
  const { requestNonce: _requestNonce, ...input } = START;
  const plan = createTaskPlan({ taskId: 'task-compat', ...input }, { now: '2026-09-02T00:00:00.000Z' });
  assert.equal(plan.taskId, 'task-compat');
});
