import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createCollectionRecord,
  normalizeAccessibilitySnapshot,
  validateCollectionRecord,
} from '../collection-contract.mjs';

const CONTEXT = {
  profileUrl: 'https://www.linkedin.com/in/sample-person/',
  observedAt: '2026-09-01T18:00:00.000Z',
  pageTitle: 'Sample Person | LinkedIn',
  accessibilitySnapshot: [
    'heading Sample Person',
    'text Product Manager at Example Manufacturing',
    'Experience: Product Manager · Present',
    'Experience: Example Manufacturing · Present',
    'location Hong Kong SAR',
  ].join('\n'),
};

test('解释结果被固定规则收敛为七个字段及逐字段证据', () => {
  const record = createCollectionRecord({
    fields: {
      fullName: 'Sample Person',
      headline: 'Product Manager at Example Manufacturing',
      title: 'Product Manager',
      companyName: 'Example Manufacturing',
      location: 'Hong Kong SAR',
    },
    evidence: {
      fullName: 'heading Sample Person',
      headline: 'text Product Manager at Example Manufacturing',
      title: 'Experience: Product Manager · Present',
      companyName: 'Experience: Example Manufacturing · Present',
      location: 'location Hong Kong SAR',
    },
  }, CONTEXT);

  assert.deepEqual(Object.keys(record).sort(), [
    'companyName', 'evidence', 'fullName', 'headline', 'location',
    'observedAt', 'profileUrl', 'title',
  ]);
  assert.equal(record.title, 'Product Manager');
  assert.equal(record.companyName, 'Example Manufacturing');
  assert.deepEqual(record.evidence.map(({ field, status }) => [field, status]), [
    ['fullName', 'OBSERVED'],
    ['headline', 'OBSERVED'],
    ['title', 'OBSERVED'],
    ['companyName', 'OBSERVED'],
    ['location', 'OBSERVED'],
    ['profileUrl', 'OBSERVED'],
    ['observedAt', 'OBSERVED'],
  ]);
  assert.doesNotThrow(() => validateCollectionRecord(record));
});

test('资料声明职位和公司缺少可见证据时降级为 UNKNOWN', () => {
  const record = createCollectionRecord({
    fields: {
      fullName: 'Sample Person',
      headline: null,
      title: 'Guessed Executive',
      companyName: 'Guessed Company',
      location: null,
    },
    evidence: {
      fullName: 'Sample Person',
      headline: null,
      title: null,
      companyName: 'unrelated text',
      location: null,
    },
  }, CONTEXT);

  assert.equal(record.title, null);
  assert.equal(record.companyName, null);
  assert.equal(record.evidence.find(({ field }) => field === 'title').status, 'UNKNOWN');
  assert.equal(record.evidence.find(({ field }) => field === 'companyName').status, 'UNKNOWN');
});

test('解释器伪造但未出现在页面证据中的摘要会降级为 UNKNOWN', () => {
  const record = createCollectionRecord({
    fields: {
      fullName: 'Sample Person',
      headline: null,
      title: 'Invented Title',
      companyName: null,
      location: null,
    },
    evidence: {
      fullName: 'Sample Person',
      headline: null,
      title: 'Invented Title',
      companyName: null,
      location: null,
    },
  }, {
    ...CONTEXT,
    accessibilitySnapshot: 'heading Sample Person',
  });

  assert.equal(record.title, null);
  assert.equal(record.evidence.find(({ field }) => field === 'title').status, 'UNKNOWN');
});

test('职位和公司即使可见但没有当前任职语义也保持 UNKNOWN', () => {
  const record = createCollectionRecord({
    fields: {
      fullName: 'Sample Person',
      headline: null,
      title: 'Former Manager',
      companyName: 'Old Company',
      location: null,
    },
    evidence: {
      fullName: 'Sample Person',
      headline: null,
      title: 'Former Manager',
      companyName: 'Old Company',
      location: null,
    },
  }, {
    ...CONTEXT,
    accessibilitySnapshot: 'heading Sample Person\nFormer Manager\nOld Company\n2020 - 2024',
  });

  assert.equal(record.title, null);
  assert.equal(record.companyName, null);
});

test('解释器额外输出敏感字段会被严格拒绝', () => {
  assert.throws(() => createCollectionRecord({
    fields: {
      fullName: null,
      headline: null,
      title: null,
      companyName: null,
      location: null,
      cookie: 'li_at=secret',
    },
    evidence: {
      fullName: null,
      headline: null,
      title: null,
      companyName: null,
      location: null,
    },
  }, CONTEXT), /不支持的字段/);
});

test('页面理解器只接收有限 accessibility snapshot 而不是完整 HTML', () => {
  assert.deepEqual(normalizeAccessibilitySnapshot({
    url: 'https://www.linkedin.com/in/sample-person/?trk=tracking',
    title: 'Sample Person | LinkedIn',
    tree: 'x'.repeat(20),
  }, { maxSnapshotChars: 12 }), {
    url: 'https://www.linkedin.com/in/sample-person/',
    title: 'Sample Person | LinkedIn',
    accessibilitySnapshot: 'xxxxxxxxxxxx',
    truncated: true,
  });
  assert.throws(() => normalizeAccessibilitySnapshot({
    url: 'https://www.linkedin.com/in/sample-person/',
    title: 'Sample Person | LinkedIn',
    tree: 'main heading Sample Person',
    html: '<html>secret</html>',
  }), /包含不支持的字段/);
});

test('结构化 snapshot tree 按键名确定性压缩为可截断文本', () => {
  const first = normalizeAccessibilitySnapshot({
    url: 'https://www.linkedin.com/in/sample-person/',
    title: 'Sample Person | LinkedIn',
    tree: [{ role: 'heading', name: 'Sample Person', children: [{ value: 'Visible' }] }],
  }, { maxSnapshotChars: 1_000 });
  const second = normalizeAccessibilitySnapshot({
    url: 'https://www.linkedin.com/in/sample-person/',
    title: 'Sample Person | LinkedIn',
    tree: [{ children: [{ value: 'Visible' }], name: 'Sample Person', role: 'heading' }],
  }, { maxSnapshotChars: 1_000 });

  assert.equal(first.accessibilitySnapshot, second.accessibilitySnapshot);
  assert.equal(first.accessibilitySnapshot, '[{"children":[{"value":"Visible"}],"name":"Sample Person","role":"heading"}]');
  assert.equal(first.truncated, false);
});

test('snapshot tree 遇循环、超深或过大结构时关闭失败', () => {
  const cyclic = { role: 'main' };
  cyclic.self = cyclic;
  assert.throws(() => normalizeAccessibilitySnapshot({
    url: 'https://www.linkedin.com/in/sample-person/',
    title: 'Sample Person | LinkedIn',
    tree: cyclic,
  }), /循环/);

  let tooDeep = { value: 'leaf' };
  for (let depth = 0; depth < 40; depth += 1) tooDeep = { child: tooDeep };
  assert.throws(() => normalizeAccessibilitySnapshot({
    url: 'https://www.linkedin.com/in/sample-person/',
    title: 'Sample Person | LinkedIn',
    tree: tooDeep,
  }), /层级/);

  assert.throws(() => normalizeAccessibilitySnapshot({
    url: 'https://www.linkedin.com/in/sample-person/',
    title: 'Sample Person | LinkedIn',
    tree: 'x'.repeat(200_001),
  }), /体积/);
});
