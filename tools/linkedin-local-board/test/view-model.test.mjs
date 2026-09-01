import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildAccountView,
  buildFieldRows,
  buildProgress,
  buildRecentRows,
  filterPresent,
} from '../public/view-model.js';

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
    fullName: '张三',
    title: null,
    companyName: null,
    linkedinUrl: null,
    sourceUrl: null,
    collectedAt: null,
    fieldStates: {
      fullName: '已获取',
      title: '等待获取',
      companyName: '正在获取',
      linkedinUrl: '等待获取',
      sourceUrl: '等待获取',
      collectedAt: '等待获取',
    },
    evidence: [{
      field: 'fullName',
      value: '张三',
      sourceUrl: 'https://www.linkedin.com/in/example',
      pageTitle: '张三 | LinkedIn',
      collectedAt: '2026-09-01T15:36:00+08:00',
      method: 'visible_page',
      excerpt: '张三',
    }],
  });
  assert.deepEqual(rows[0], { name: '联系人姓名', status: '已获取', value: '张三', evidence: '张三' });
  assert.deepEqual(rows[1], { name: '当前职位', status: '等待获取', value: null, evidence: null });
  assert.deepEqual(rows[2], { name: '所属公司', status: '正在获取', value: null, evidence: null });
});

test('可选证据为空时不会作为 null 文本追加到页面', () => {
  const status = { kind: '状态' };
  assert.deepEqual(filterPresent(status, null, undefined), [status]);
});

test('最近结果使用采集合同中的姓名和公司字段', () => {
  assert.deepEqual(buildRecentRows([{
    recordId: 'record-1',
    fullName: '张三',
    companyName: '甲公司',
    status: '已完成',
  }]), [{
    name: '张三',
    company: '甲公司',
    status: '已完成',
  }]);
  assert.deepEqual(buildRecentRows([{}]), [{
    name: '未命名联系人',
    company: '公司尚未获取',
    status: '状态未知',
  }]);
});

test('当前登录账号以资料声明语义展示并保留观察时间', () => {
  assert.deepEqual(buildAccountView({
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
  }, { status: '已登录' }), {
    name: 'Sample Person',
    role: '资料声明职位：Product Manager',
    company: '资料声明公司：Example Manufacturing',
    location: 'Hong Kong SAR',
    observedAt: '2026-09-01T16:40:00+08:00',
    avatarAvailable: true,
  });
});

test('已登录但尚未同步账号资料时显示读取状态', () => {
  assert.deepEqual(buildAccountView(null, { status: '已登录' }), {
    name: '正在读取账号资料',
    role: '等待资料页返回',
    company: null,
    location: null,
    observedAt: null,
    avatarAvailable: false,
  });
});
