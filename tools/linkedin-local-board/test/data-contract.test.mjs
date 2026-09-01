import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { loadBoardState, validateRuntimeSnapshot } from '../server.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

test('随附快照没有模拟数据并诚实等待真实采集任务', async () => {
  const state = await loadBoardState(join(ROOT, 'data'));
  const serialized = JSON.stringify(state);
  assert.equal(state.runtime.job.status, '等待任务');
  assert.equal(state.runtime.browser.status, '等待登录');
  assert.equal(state.runtime.account, null);
  assert.equal(state.runtime.currentRecord, null);
  assert.deepEqual(state.runtime.recentResults, []);
  assert.doesNotMatch(serialized, /synthetic|fixture|mock|演示|模拟/iu);
});

test('运行合同只接受当前数据库可承接的 LinkedIn 字段', () => {
  const snapshot = {
    schemaVersion: 2,
    updatedAt: '2026-09-01T15:36:00+08:00',
    browser: {
      status: '正在浏览',
      currentUrl: 'https://www.linkedin.com/in/example',
      aiStatus: '正在读取联系人资料',
      needsHuman: false,
    },
    account: {
      publicId: 'sample-person',
      fullName: 'Sample Person',
      headline: 'Product Manager at Example Manufacturing',
      title: 'Product Manager',
      companyName: 'Example Manufacturing',
      location: 'Hong Kong SAR',
      profileUrl: 'https://www.linkedin.com/in/sample-person/',
      sourceUrl: 'https://www.linkedin.com/in/sample-person/',
      observedAt: '2026-09-01T16:40:00+08:00',
      avatarAvailable: true,
      avatarContentType: 'image/jpeg',
    },
    job: {
      status: '采集中',
      total: 1,
      completed: 0,
      failed: 0,
      needsHuman: 0,
      currentName: '待采集联系人',
      currentAction: '读取联系人资料',
    },
    currentRecord: {
      recordId: 'record-1',
      fullName: '待采集联系人',
      title: null,
      companyName: null,
      linkedinUrl: 'https://www.linkedin.com/in/example',
      sourceUrl: 'https://www.linkedin.com/in/example',
      collectedAt: null,
      fieldStates: {
        fullName: '已获取',
        title: '正在获取',
        companyName: '等待获取',
        linkedinUrl: '已获取',
        sourceUrl: '已获取',
        collectedAt: '等待获取',
      },
      evidence: [{
        field: 'fullName',
        value: '待采集联系人',
        sourceUrl: 'https://www.linkedin.com/in/example',
        pageTitle: '待采集联系人 | LinkedIn',
        collectedAt: '2026-09-01T15:36:00+08:00',
        method: 'visible_page',
        excerpt: '待采集联系人',
      }],
    },
    recentResults: [],
    collectionCache: [],
  };

  assert.doesNotThrow(() => validateRuntimeSnapshot(snapshot));
  snapshot.account.email = '不应保存';
  assert.throws(() => validateRuntimeSnapshot(snapshot), /不支持的账号字段/);
  delete snapshot.account.email;
  snapshot.currentRecord.about = '不应进入第一版';
  assert.throws(() => validateRuntimeSnapshot(snapshot), /不支持的记录字段/);
  delete snapshot.currentRecord.about;
  snapshot.password = '不应保存';
  assert.throws(() => validateRuntimeSnapshot(snapshot), /不支持的运行快照字段/);
  delete snapshot.password;
  snapshot.browser.cookie = '不应保存';
  assert.throws(() => validateRuntimeSnapshot(snapshot), /不支持的浏览器字段/);
  delete snapshot.browser.cookie;
  snapshot.job.csrf = '不应保存';
  assert.throws(() => validateRuntimeSnapshot(snapshot), /不支持的任务字段/);
  delete snapshot.job.csrf;
  snapshot.currentRecord.evidence[0].cookie = '不应保存';
  assert.throws(() => validateRuntimeSnapshot(snapshot), /不支持的证据字段/);
  delete snapshot.currentRecord.evidence[0].cookie;
  snapshot.collectionCache = [{ cookie: '不应保存' }];
  assert.throws(() => validateRuntimeSnapshot(snapshot), /采集记录/);
});
