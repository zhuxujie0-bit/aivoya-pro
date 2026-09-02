import assert from 'node:assert/strict';
import test from 'node:test';

import { createEdgeLauncher } from '../edge-launcher.mjs';

test('Edge launcher uses argument-safe macOS open calls and accepts only loopback pairing URLs', async () => {
  const calls = [];
  const launcher = createEdgeLauncher({
    spawn(command, args, options) {
      calls.push({ command, args, options });
      return { once(name, callback) { if (name === 'spawn') queueMicrotask(callback); }, unref() {} };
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
