import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { sessionAssert } from '../operators/session-operators.mjs';

const ROOT = join(import.meta.dirname, 'fixtures/dom');

test.beforeEach((t) => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error('Task 6 tests forbid network access'); };
  t.after(() => {
    try { assert.equal(fetchCalls, 0, 'Task 6 session operators must not call fetch'); }
    finally { globalThis.fetch = originalFetch; }
  });
});
async function contextFor(t, file, url) {
  const dom = new JSDOM(await readFile(join(ROOT, file), 'utf8'), { url });
  t.after(() => dom.window.close());
  return { document: dom.window.document, window: dom.window, url, task: { taskId: 'session-task' } };
}

test('sessionAssert distinguishes login from a usable authenticated page', async (t) => {
  const result = await sessionAssert(await contextFor(t, 'login.html', 'https://www.linkedin.com/login'));
  assert.equal(result.status, 'NEEDS_USER');
  assert.equal(result.blockedReason, 'LOGIN_REQUIRED');
  const ok = await sessionAssert({ document: new JSDOM('<main aria-label="Home">Feed</main>', { url: 'https://www.linkedin.com/feed/' }).window.document, url: 'https://www.linkedin.com/feed/' });
  assert.equal(ok.status, 'OK');
});

test('sessionAssert does not retry checkpoint, CAPTCHA, or rate-limit gates', async () => {
  for (const [text, url, status, reason] of [
    ['Checkpoint challenge', 'https://www.linkedin.com/checkpoint/challenge/', 'NEEDS_USER', 'CHECKPOINT_REQUIRED'],
    ['CAPTCHA verification', 'https://www.linkedin.com/feed/', 'NEEDS_USER', 'CAPTCHA_REQUIRED'],
    ['Too many requests', 'https://www.linkedin.com/feed/', 'BLOCKED', 'RATE_LIMITED'],
  ]) {
    const dom = new JSDOM(`<main>${text}</main>`, { url });
    const result = await sessionAssert({ document: dom.window.document, url });
    assert.equal(result.status, status);
    assert.equal(result.blockedReason, reason);
    dom.window.close();
  }
});
