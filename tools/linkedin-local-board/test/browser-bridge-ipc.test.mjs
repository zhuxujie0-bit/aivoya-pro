import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BROWSER_BRIDGE_IPC_CHANNELS,
  registerBrowserBridgeIpc,
} from '../browser-bridge-ipc.mjs';

function fakeIpcMain() {
  const handlers = new Map();
  return { handlers, handle(name, handler) { handlers.set(name, handler); }, removeHandler(name) { handlers.delete(name); } };
}
function trustedContents() { const mainFrame = { url: 'http://127.0.0.1:47111/#collector' }; return { mainFrame }; }
function event(contents, frame = contents.mainFrame) { return { sender: contents, senderFrame: frame }; }

test('browser bridge IPC exposes only explicit open and focus intents to the trusted board frame', async () => {
  const ipcMain = fakeIpcMain();
  const contents = trustedContents();
  const calls = [];
  const dispose = registerBrowserBridgeIpc({
    ipcMain,
    trustedOrigin: 'http://127.0.0.1:47111',
    trustedWebContents: contents,
    beginLogin: async () => { calls.push('begin'); return { status: 'PAIRING' }; },
    focusBrowser: async () => { calls.push('focus'); return { status: 'FOCUSED' }; },
  });
  assert.deepEqual([...ipcMain.handlers.keys()].sort(), Object.values(BROWSER_BRIDGE_IPC_CHANNELS).sort());
  assert.deepEqual(await ipcMain.handlers.get(BROWSER_BRIDGE_IPC_CHANNELS.beginLogin)(event(contents)), { status: 'PAIRING' });
  assert.deepEqual(await ipcMain.handlers.get(BROWSER_BRIDGE_IPC_CHANNELS.focusBrowser)(event(contents)), { status: 'FOCUSED' });
  assert.deepEqual(calls, ['begin', 'focus']);
  await assert.rejects(() => ipcMain.handlers.get(BROWSER_BRIDGE_IPC_CHANNELS.beginLogin)(event({ mainFrame: contents.mainFrame })), { code: 'IPC_UNAUTHORIZED' });
  await assert.rejects(() => ipcMain.handlers.get(BROWSER_BRIDGE_IPC_CHANNELS.beginLogin)(event(contents, { url: 'http://127.0.0.1:47112/' })), { code: 'IPC_UNAUTHORIZED' });
  dispose();
  assert.equal(ipcMain.handlers.size, 0);
});

