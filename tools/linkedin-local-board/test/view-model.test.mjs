import assert from 'node:assert/strict';
import test from 'node:test';

import { buildFieldRows, buildProgress } from '../public/view-model.js';

test('采集进度由真实任务计数推导并限制在零到一百', () => {
  assert.deepEqual(buildProgress({
    total: 10,
    completed: 4,
    failed: 1,
    needsHuman: 1,
  }), {
    processed: 6,
    pending: 4,
    percent: 60,
  });
  assert.equal(buildProgress({ total: 0, completed: 0, failed: 0, needsHuman: 0 }).percent, 0);
  assert.equal(buildProgress({ total: 2, completed: 4, failed: 0, needsHuman: 0 }).percent, 100);
});

test('没有当前联系人时展示六个可入库字段的诚实等待状态', () => {
  const rows = buildFieldRows(null);
  assert.deepEqual(rows.map(({ name }) => name), [
    '联系人姓名',
    '当前职位',
    '所属公司',
    'LinkedIn 主页',
    '采集来源',
    '采集时间',
  ]);
  assert.ok(rows.every(({ status, value, evidence }) => status === '等待获取' && value === null && evidence === null));
});

test('当前联系人只更新快照已经提供的字段', () => {
  const rows = buildFieldRows({
    recordId: 'record-1',
    fields: [
      { name: '联系人姓名', status: '已获取', value: '张三', evidence: '个人资料页' },
      { name: '所属公司', status: '正在获取', value: null, evidence: null },
    ],
  });
  assert.deepEqual(rows[0], { name: '联系人姓名', status: '已获取', value: '张三', evidence: '个人资料页' });
  assert.deepEqual(rows[1], { name: '当前职位', status: '等待获取', value: null, evidence: null });
  assert.deepEqual(rows[2], { name: '所属公司', status: '正在获取', value: null, evidence: null });
});

