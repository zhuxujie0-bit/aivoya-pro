import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

import {
  deriveBrowserObservation,
  updateBrowserSnapshot,
} from '../runtime-store.mjs';
import { updateAccountSnapshot } from '../account-profile.mjs';

test('根据 LinkedIn 页面与应用导航判断登录状态', () => {
  assert.deepEqual(deriveBrowserObservation({
    url: 'https://www.linkedin.com/login',
    hasAuthenticatedNavigation: false,
  }), {
    status: '等待登录',
    aiStatus: '请先登录 LinkedIn',
    needsHuman: false,
  });
  assert.equal(deriveBrowserObservation({ url: 'https://www.linkedin.com/in/public-profile/', hasAuthenticatedNavigation: false }).status, '页面已打开');
  assert.equal(deriveBrowserObservation({ url: 'https://www.linkedin.com/company/public-company/', hasAuthenticatedNavigation: false }).status, '页面已打开');
  assert.equal(deriveBrowserObservation({ url: 'https://www.linkedin.com/search/results/people/', hasAuthenticatedNavigation: false }).status, '页面已打开');
  assert.deepEqual(deriveBrowserObservation({
    url: 'https://www.linkedin.com/jobs/',
    hasAuthenticatedNavigation: true,
  }), {
    status: '已登录',
    aiStatus: '等待采集任务',
    needsHuman: false,
  });
  assert.deepEqual(deriveBrowserObservation({
    url: 'https://www.linkedin.com/checkpoint/challenge/',
    hasAuthenticatedNavigation: false,
  }), {
    status: '需要人工处理',
    aiStatus: '请在右侧完成 LinkedIn 验证',
    needsHuman: true,
  });
  assert.deepEqual(deriveBrowserObservation({
    url: 'https://www.linkedin.com/',
    hasAuthenticatedNavigation: false,
    hasSignedOutSurface: true,
  }), {
    status: '等待登录',
    aiStatus: '请先登录 LinkedIn',
    needsHuman: false,
  });
});

test('浏览器状态通过原子替换写入并保留采集数据', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'linkedin-runtime-store-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const path = join(dataDir, 'runtime-snapshot.json');
  await writeFile(path, JSON.stringify({
    schemaVersion: 2,
    updatedAt: '2026-09-01T15:36:00+08:00',
    browser: { status: '等待登录', currentUrl: null, aiStatus: '等待任务', needsHuman: false },
    account: null,
    job: {
      status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0,
      currentName: null, currentAction: '等待开始',
    },
    currentRecord: null,
    recentResults: [{ recordId: 'keep-me' }],
  }));

  await updateBrowserSnapshot(dataDir, {
    url: 'https://www.linkedin.com/jobs/',
    hasAuthenticatedNavigation: true,
  }, () => '2026-09-01T16:31:00+08:00');

  const stored = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual(stored.browser, {
    status: '已登录',
    currentUrl: 'https://www.linkedin.com/jobs/',
    aiStatus: '等待采集任务',
    needsHuman: false,
  });
  assert.deepEqual(stored.recentResults, [{ recordId: 'keep-me' }]);
  assert.equal(stored.updatedAt, '2026-09-01T16:31:00+08:00');
});

test('浏览器与账号并发更新不会互相覆盖', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'linkedin-runtime-concurrency-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const path = join(dataDir, 'runtime-snapshot.json');
  await writeFile(path, JSON.stringify({
    schemaVersion: 2,
    updatedAt: '2026-09-01T15:36:00+08:00',
    browser: { status: '等待登录', currentUrl: null, aiStatus: '等待任务', needsHuman: false },
    account: null,
    job: {
      status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0,
      currentName: null, currentAction: '等待开始',
    },
    currentRecord: null,
    recentResults: [],
  }));

  await Promise.all([
    updateBrowserSnapshot(dataDir, {
      url: 'https://www.linkedin.com/jobs/',
      hasAuthenticatedNavigation: true,
    }, () => '2026-09-01T16:31:00+08:00'),
    updateAccountSnapshot(dataDir, {
      profileUrl: 'https://www.linkedin.com/in/sample-person/',
      fullName: 'Sample Person',
      headline: 'Product Manager at Example Manufacturing',
      title: 'Product Manager',
      companyName: 'Example Manufacturing',
      location: 'Hong Kong SAR',
    }, null, () => '2026-09-01T16:32:00+08:00'),
  ]);

  const stored = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(stored.browser.status, '已登录');
  assert.equal(stored.account.fullName, 'Sample Person');
});

test('两个进程并发更新同一快照时不会丢字段', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'linkedin-runtime-cross-process-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const path = join(dataDir, 'runtime-snapshot.json');
  const signalPath = join(dataDir, 'first-reader-ready');
  const releasePath = join(dataDir, 'release-first-reader');
  await writeFile(path, JSON.stringify({
    schemaVersion: 2,
    updatedAt: '2026-09-01T15:36:00+08:00',
    browser: { status: '等待登录', currentUrl: null, aiStatus: '等待任务', needsHuman: false },
    account: null,
    job: {
      status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0,
      currentName: null, currentAction: '等待开始',
    },
    currentRecord: null,
    recentResults: [],
  }));

  const workerSource = `
    const [moduleUrl, dataDir, signalPath, releasePath, mode] = process.argv.slice(1);
    const { updateRuntimeSnapshot } = await import(moduleUrl);
    const { access, writeFile } = await import('node:fs/promises');
    const { setTimeout: delay } = await import('node:timers/promises');
    if (mode === 'hold') {
      await updateRuntimeSnapshot(dataDir, async (runtime) => {
        await writeFile(signalPath, 'ready');
        while (true) {
          try { await access(releasePath); break; } catch { await delay(5); }
        }
        return { ...runtime, browser: { ...runtime.browser, status: '已登录' } };
      });
    } else {
      await updateRuntimeSnapshot(dataDir, (runtime) => ({
        ...runtime,
        account: { fullName: 'Cross Process Account' },
      }));
    }
  `;
  const moduleUrl = new URL('../runtime-store.mjs', import.meta.url).href;
  const first = spawn(process.execPath, [
    '--input-type=module', '-e', workerSource,
    moduleUrl, dataDir, signalPath, releasePath, 'hold',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  t.after(() => first.kill());
  await waitForPath(signalPath);
  const second = spawn(process.execPath, [
    '--input-type=module', '-e', workerSource,
    moduleUrl, dataDir, signalPath, releasePath, 'merge',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  t.after(() => second.kill());
  await delay(50);
  await writeFile(releasePath, 'continue');
  await Promise.all([waitForChild(first), waitForChild(second)]);

  const stored = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(stored.browser.status, '已登录');
  assert.equal(stored.account.fullName, 'Cross Process Account');
});

async function waitForPath(pathname) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    try {
      await access(pathname);
      return;
    } catch {
      await delay(10);
    }
  }
  throw new Error('等待跨进程测试信号超时');
}

async function waitForChild(child) {
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, stderr);
}
