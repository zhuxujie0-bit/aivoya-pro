import assert from 'node:assert/strict';
import test from 'node:test';

import { createBoardServer } from '../server.mjs';

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

test('served page exposes every required operational region and a polling status live region', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const baseUrl = await listen(server);

  const response = await fetch(`${baseUrl}/`);
  assert.equal(response.status, 200);
  const html = await response.text();
  for (const id of [
    'truth-banner',
    'milestone-list',
    'connection-list',
    'task-stats',
    'task-list',
    'task-detail',
    'event-list',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /id="poll-status"[^>]*role="status"/);
});

test('served page keeps executable code and styles external for the strict CSP', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const baseUrl = await listen(server);

  const html = await (await fetch(`${baseUrl}/`)).text();
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(html, /<style\b/i);
  assert.match(html, /<script type="module" src="\/app\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/styles\.css">/);
});
