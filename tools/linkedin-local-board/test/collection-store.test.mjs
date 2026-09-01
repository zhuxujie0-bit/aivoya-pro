import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  createCollectionStore,
  storeCollectionRecord,
} from '../collection-store.mjs';
import { updateBrowserSnapshot } from '../runtime-store.mjs';

function sampleRecord(observedAt = '2026-09-01T18:00:00.000Z') {
  const profileUrl = 'https://www.linkedin.com/in/sample-person/';
  const pageTitle = 'Sample Person | LinkedIn';
  const values = {
    fullName: 'Sample Person',
    headline: 'Product Manager at Example Manufacturing',
    title: 'Product Manager',
    companyName: 'Example Manufacturing',
    location: 'Hong Kong SAR',
    profileUrl,
    observedAt,
  };
  return {
    ...values,
    evidence: Object.entries(values).map(([field, value]) => ({
      field,
      status: 'OBSERVED',
      value,
      sourceUrl: profileUrl,
      pageTitle,
      observedAt,
      method: field === 'profileUrl'
        ? 'requested_profile_url'
        : field === 'observedAt' ? 'local_clock' : 'accessibility_snapshot',
      excerpt: String(value),
    })),
  };
}

async function makeRuntime(dataDir) {
  await writeFile(join(dataDir, 'runtime-snapshot.json'), JSON.stringify({
    schemaVersion: 2,
    updatedAt: '2026-09-01T17:00:00.000Z',
    browser: { status: '等待登录', currentUrl: null, aiStatus: '等待任务', needsHuman: false },
    account: null,
    job: {
      status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0,
      currentName: null, currentAction: '等待开始',
    },
    currentRecord: null,
    recentResults: [],
    collectionCache: [],
  }));
}

test('采集缓存与浏览器状态并发写入时都被保留', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'linkedin-collection-store-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await makeRuntime(dataDir);

  await Promise.all([
    storeCollectionRecord(dataDir, sampleRecord()),
    updateBrowserSnapshot(dataDir, {
      url: 'https://www.linkedin.com/jobs/',
      hasAuthenticatedNavigation: true,
    }, () => '2026-09-01T18:00:01.000Z'),
  ]);

  const runtime = JSON.parse(await readFile(join(dataDir, 'runtime-snapshot.json'), 'utf8'));
  assert.equal(runtime.browser.status, '已登录');
  assert.equal(runtime.collectionCache.length, 1);
  assert.equal(runtime.collectionCache[0].profileUrl, 'https://www.linkedin.com/in/sample-person/');
});

test('缓存按主页去重并只在新鲜度窗口内命中', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'linkedin-collection-cache-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await makeRuntime(dataDir);
  const store = createCollectionStore(dataDir, { freshnessMs: 60_000 });

  await store.save(sampleRecord('2026-09-01T18:00:00.000Z'));
  await store.save(sampleRecord('2026-09-01T18:00:30.000Z'));

  assert.equal((await store.findFresh(
    'https://www.linkedin.com/in/sample-person/',
    new Date('2026-09-01T18:01:00.000Z'),
  )).observedAt, '2026-09-01T18:00:30.000Z');
  assert.equal(await store.findFresh(
    'https://www.linkedin.com/in/sample-person/',
    new Date('2026-09-01T18:02:00.001Z'),
  ), null);
});
