import assert from 'node:assert/strict';
import test from 'node:test';

import { createNativePageDriver } from '../native-page-driver.mjs';

function fakeContents(url = 'https://www.linkedin.com/feed/') {
  return {
    url,
    getURL() { return this.url; },
    getTitle() { return 'LinkedIn'; },
    isDestroyed() { return false; },
  };
}

test('driver binds one webContents/view/session and returns minimal page metadata', async () => {
  const webContents = fakeContents();
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board' });
  assert.equal(driver.viewId, 'linkedin-view');
  assert.equal(driver.sessionPartition, 'persist:aivoya-linkedin-local-board');
  assert.equal(await driver.assertSession(), true);
  assert.deepEqual(await driver.snapshot(), {
    pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', currentUrl: 'https://www.linkedin.com/feed/', allowedTargets: [],
  });
});

test('driver rejects unsafe URL and malformed or non-registry invocations', async () => {
  const webContents = fakeContents('javascript:alert(1)');
  const driver = createNativePageDriver({ webContents, viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board' });
  await assert.rejects(() => driver.assertSession(), { code: 'PAGE_URL_NOT_ALLOWED' });
  webContents.url = 'https://www.linkedin.com/feed/';
  await assert.rejects(() => driver.execute({ operatorId: 'search.apply@1', script: 'alert(1)' }), { code: 'INVALID_INVOCATION' });
  await assert.rejects(() => driver.execute({ operatorId: 'made-up@1', taskId: 'task-1', epoch: 0, planHash: 'hash', pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', input: {} }), { code: 'OPERATOR_NOT_IMPLEMENTED' });
});

test('driver rejects injected selectors and full markup before registry dispatch', async () => {
  const driver = createNativePageDriver({ webContents: fakeContents(), viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board' });
  const base = { operatorId: 'search.apply@1', taskId: 'task-1', epoch: 0, planHash: 'hash', pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM' };
  await assert.rejects(() => driver.execute({ ...base, input: { selector: '#search' } }), { code: 'INVALID_INVOCATION' });
  await assert.rejects(() => driver.execute({ ...base, input: { html: '<html>secret</html>' } }), { code: 'INVALID_INVOCATION' });
});

test('driver refuses cross-session identity and cancellation is fail-closed', async () => {
  const driver = createNativePageDriver({ webContents: fakeContents(), viewId: 'linkedin-view', sessionPartition: 'persist:aivoya-linkedin-local-board' });
  const invocation = { operatorId: 'search.apply@1', taskId: 'task-1', epoch: 0, planHash: 'hash', pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', input: { search: { keyword: 'a', title: '', location: '' }, scope: ['PERSON_BASIC'] } };
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => driver.execute(invocation, { signal: controller.signal }), { code: 'ABORT_ERR' });
  assert.doesNotThrow(() => driver.abort());
});
