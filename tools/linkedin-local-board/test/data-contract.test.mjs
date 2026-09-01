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
      fields: [
        { name: '联系人姓名', status: '已获取', value: '待采集联系人', evidence: 'LinkedIn 个人资料页' },
        { name: '当前职位', status: '正在获取', value: null, evidence: null },
        { name: '所属公司', status: '等待获取', value: null, evidence: null },
        { name: 'LinkedIn 主页', status: '已获取', value: 'https://www.linkedin.com/in/example', evidence: '当前页面地址' },
        { name: '采集来源', status: '已获取', value: 'LinkedIn 个人资料页', evidence: '当前页面' },
        { name: '采集时间', status: '等待获取', value: null, evidence: null },
      ],
    },
    recentResults: [],
  };

  assert.doesNotThrow(() => validateRuntimeSnapshot(snapshot));
  snapshot.currentRecord.fields.push({
    name: '完整工作经历',
    status: '已获取',
    value: '不应进入第一版',
    evidence: 'LinkedIn',
  });
  assert.throws(() => validateRuntimeSnapshot(snapshot), /不支持的采集字段/);
});

