import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { createEdgeLauncher } from '../edge-launcher.mjs';

test('Edge launcher uses argument-safe macOS open calls and accepts only loopback pairing URLs', async () => {
  const calls = [];
  const launcher = createEdgeLauncher({
    spawn(command, args, options) {
      calls.push({ command, args, options });
      const child = new EventEmitter();
      queueMicrotask(() => child.emit('exit', 0));
      return child;
    },
  });
  const pairingUrl = 'http://127.0.0.1:43210/pair/123e4567-e89b-12d3-a456-426614174000#abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
  await launcher.openPairing(pairingUrl);
  await launcher.focus();
  assert.deepEqual(calls.map(({ command, args }) => ({ command, args })), [
    { command: '/usr/bin/open', args: ['-a', 'Microsoft Edge', pairingUrl] },
    { command: '/usr/bin/open', args: ['-a', 'Microsoft Edge'] },
  ]);
  assert.ok(calls.every(({ options }) => options.shell === false && options.stdio === 'ignore'));
  await assert.rejects(() => launcher.openPairing('https://www.linkedin.com/'), /pairing|loopback|配对/iu);
});

test('Edge launcher falls back once to Microsoft Edge Dev when stable Edge is unavailable', async () => {
  const apps = [];
  const launcher = createEdgeLauncher({ spawn(_command, args) {
    apps.push(args[1]);
    const child = new EventEmitter();
    queueMicrotask(() => apps.length === 1 ? child.emit('error', new Error('missing stable Edge')) : child.emit('exit', 0));
    return child;
  } });
  await launcher.focus();
  assert.deepEqual(apps, ['Microsoft Edge', 'Microsoft Edge Dev']);
});

test('Edge launcher falls back when macOS open starts but exits unsuccessfully', async () => {
  const apps = [];
  const launcher = createEdgeLauncher({ spawn(_command, args) {
    apps.push(args[1]);
    const child = new EventEmitter();
    queueMicrotask(() => {
      child.emit('spawn');
      child.emit('exit', apps.length === 1 ? 1 : 0);
    });
    return child;
  } });
  await launcher.focus();
  assert.deepEqual(apps, ['Microsoft Edge', 'Microsoft Edge Dev']);
});
