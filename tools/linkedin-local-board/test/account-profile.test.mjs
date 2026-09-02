import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  clearAccountSnapshot,
  downloadPublicAccountAvatar,
  normalizeAccountProfile,
  updateAccountSnapshot,
} from '../account-profile.mjs';

test('登录账号资料按当前 LinkedIn 服务字段规范化', () => {
  assert.deepEqual(normalizeAccountProfile({
    profileUrl: 'https://www.linkedin.com/in/sample-person/',
    fullName: ' Sample Person ',
    headline: 'Product Manager at Example Manufacturing',
    title: null,
    companyName: null,
    location: ' Hong Kong SAR ',
    avatarUrl: 'https://media.licdn.com/avatar.jpg',
  }, '2026-09-01T16:40:00+08:00'), {
    publicId: 'sample-person',
    fullName: 'Sample Person',
    headline: 'Product Manager at Example Manufacturing',
    title: 'Product Manager',
    companyName: 'Example Manufacturing',
    location: 'Hong Kong SAR',
    profileUrl: 'https://www.linkedin.com/in/sample-person/',
    sourceUrl: 'https://www.linkedin.com/in/sample-person/',
    observedAt: '2026-09-01T16:40:00+08:00',
    avatarAvailable: false,
    avatarContentType: null,
  });
});

test('账号资料和头像字节写入本地数据目录且不保存 CDN 地址', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'linkedin-account-profile-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await writeFile(join(dataDir, 'runtime-snapshot.json'), JSON.stringify({
    schemaVersion: 2,
    updatedAt: '2026-09-01T15:36:00+08:00',
    browser: { status: '已登录', currentUrl: 'https://www.linkedin.com/feed/', aiStatus: '等待采集任务', needsHuman: false },
    account: null,
    job: {
      status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0,
      currentName: null, currentAction: '等待开始',
    },
    currentRecord: null,
    recentResults: [],
  }));

  await updateAccountSnapshot(dataDir, {
    profileUrl: 'https://www.linkedin.com/in/sample-person/',
    fullName: 'Sample Person',
    headline: 'Product Manager at Example Manufacturing',
    title: 'Product Manager',
    companyName: 'Example Manufacturing',
    location: 'Hong Kong SAR',
    avatarUrl: 'https://media.licdn.com/avatar.jpg',
  }, {
    bytes: Buffer.from([1, 2, 3, 4]),
    contentType: 'image/jpeg',
  }, () => '2026-09-01T16:40:00+08:00');

  const stored = JSON.parse(await readFile(join(dataDir, 'runtime-snapshot.json'), 'utf8'));
  assert.equal(stored.account.fullName, 'Sample Person');
  assert.equal(stored.account.avatarAvailable, true);
  assert.equal(stored.account.avatarContentType, 'image/jpeg');
  assert.doesNotMatch(JSON.stringify(stored), /media\.licdn\.com/);
  assert.deepEqual(await readFile(join(dataDir, 'account-avatar.bin')), Buffer.from([1, 2, 3, 4]));

  await clearAccountSnapshot(dataDir, () => '2026-09-01T16:45:00+08:00');
  const cleared = JSON.parse(await readFile(join(dataDir, 'runtime-snapshot.json'), 'utf8'));
  assert.equal(cleared.account, null);
  await assert.rejects(() => readFile(join(dataDir, 'account-avatar.bin')), /ENOENT/);
});

test('切换到没有可用头像的账号会删除旧头像字节', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'linkedin-account-avatar-switch-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await writeFile(join(dataDir, 'runtime-snapshot.json'), JSON.stringify({
    schemaVersion: 2,
    updatedAt: '2026-09-01T15:36:00+08:00',
    browser: { status: '已登录', currentUrl: 'https://www.linkedin.com/feed/', aiStatus: '等待采集任务', needsHuman: false },
    account: null,
    job: {
      status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0,
      currentName: null, currentAction: '等待开始',
    },
    currentRecord: null,
    recentResults: [],
  }));
  await writeFile(join(dataDir, 'account-avatar.bin'), Buffer.from([9, 9, 9]));

  await updateAccountSnapshot(dataDir, {
    profileUrl: 'https://www.linkedin.com/in/new-account/',
    fullName: 'New Account',
    headline: null,
    title: null,
    companyName: null,
    location: null,
  }, null, () => '2026-09-01T17:00:00+08:00');

  const stored = JSON.parse(await readFile(join(dataDir, 'runtime-snapshot.json'), 'utf8'));
  assert.equal(stored.account.avatarAvailable, false);
  await assert.rejects(() => readFile(join(dataDir, 'account-avatar.bin')), /ENOENT/);
});

test('系统浏览器账号头像只下载受限的 LinkedIn CDN 图片', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(Buffer.from([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '3' } });
  };
  assert.deepEqual(await downloadPublicAccountAvatar('https://media.licdn.com/dms/image/avatar.jpg', fetchImpl), { bytes: Buffer.from([1, 2, 3]), contentType: 'image/jpeg' });
  assert.equal(await downloadPublicAccountAvatar('https://evil.example/avatar.jpg', fetchImpl), null);
  assert.equal(calls, 1);
});
