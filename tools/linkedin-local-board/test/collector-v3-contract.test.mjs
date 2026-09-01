import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computePlanHash,
  createCollectorRecord,
  createEvidence,
  createTaskPlan,
  projectV3RecordToLegacy,
  sanitizeEvidenceUrl,
  validateCollectorRecord,
  validateEvidence,
  validateTask,
} from '../collector-v3-contract.mjs';

const NOW = '2026-09-02T03:00:00.000Z';
const PROFILE_URL = 'https://www.linkedin.com/in/synthetic-person/';

function taskInput(overrides = {}) {
  return {
    taskId: 'task-synthetic-001',
    search: { keyword: 'industrial automation', title: 'Director', location: 'Shenzhen' },
    scope: ['PERSON_BASIC', 'EXPERIENCE', 'ACTIVITIES'],
    targetCount: 2,
    activityLimit: 3,
    ...overrides,
  };
}

function recordInput(overrides = {}) {
  return {
    recordId: 'record-synthetic-001',
    taskId: 'task-synthetic-001',
    canonicalProfileUrl: PROFILE_URL,
    identity: {
      fullName: 'Synthetic Person',
      headline: 'Director at Synthetic Manufacturing',
      location: 'Shenzhen',
    },
    currentRoles: [{ title: 'Director', companyName: 'Synthetic Manufacturing', isCurrent: true }],
    experiences: [],
    education: [],
    skills: [],
    certifications: [],
    languages: [],
    contacts: [],
    activities: [],
    companies: [],
    evidenceRefs: [],
    operatorEventRefs: [],
    observedAt: NOW,
    ...overrides,
  };
}

function evidenceInput(overrides = {}) {
  return {
    subjectType: 'PERSON',
    subjectKey: PROFILE_URL,
    fieldPath: 'identity.fullName',
    value: 'Synthetic Person',
    sourceUrl: 'https://www.linkedin.com/in/synthetic-person/?trk=synthetic#profile',
    pageType: 'PERSON_PROFILE',
    section: 'TOP_CARD',
    observedAt: NOW,
    operatorVersion: 'profile.read-section@1',
    excerpt: 'Synthetic Person',
    contentHash: 'a'.repeat(64),
    confidence: 0.99,
    status: 'OBSERVED',
    ...overrides,
  };
}

test('拒绝超长关键词、非法 target/activityLimit 和未知 scope', () => {
  assert.throws(() => createTaskPlan(taskInput({ search: { keyword: 'x'.repeat(201), title: '', location: '' } }), { now: NOW }), /keyword|关键词/iu);
  assert.throws(() => createTaskPlan(taskInput({ targetCount: 0 }), { now: NOW }), /target|目标/iu);
  assert.throws(() => createTaskPlan(taskInput({ targetCount: 101 }), { now: NOW }), /target|目标/iu);
  assert.throws(() => createTaskPlan(taskInput({ activityLimit: 6 }), { now: NOW }), /activity|动态/iu);
  assert.throws(() => createTaskPlan(taskInput({ scope: ['PERSON_BASIC', 'NOT_A_SCOPE'] }), { now: NOW }), /scope|范围/iu);
});

test('规范化计划的 hash 稳定，plan 及嵌套值递归冻结', () => {
  const first = createTaskPlan(taskInput(), { now: NOW });
  const second = createTaskPlan({
    ...taskInput(),
    search: { location: 'Shenzhen', title: 'Director', keyword: 'industrial automation' },
    scope: ['ACTIVITIES', 'EXPERIENCE', 'PERSON_BASIC'],
  }, { now: NOW });
  assert.equal(first.planHash, second.planHash);
  assert.equal(first.planHash, computePlanHash(first.plan));
  assert.equal(first.candidateQueue.length, 0);
  assert.ok(Object.isFrozen(first));
  assert.ok(Object.isFrozen(first.plan));
  assert.ok(Object.isFrozen(first.plan.search));
  assert.ok(Object.isFrozen(first.plan.scope));
  assert.throws(() => { first.plan.search.keyword = 'mutated'; }, TypeError);
  assert.throws(() => validateTask({ ...first, planHash: 'sha256:tampered' }), /hash|哈希/iu);
});

test('候选队列上限为 targetCount 的两倍且不超过 200', () => {
  const small = createTaskPlan(taskInput({ targetCount: 2 }), { now: NOW });
  assert.equal(small.plan.candidateQueueLimit, 4);
  const large = createTaskPlan(taskInput({ targetCount: 100 }), { now: NOW });
  assert.equal(large.plan.candidateQueueLimit, 200);
});

test('多条明确当前任职全部保留，legacy 投影不擅自选择', () => {
  const record = createCollectorRecord(recordInput({
    currentRoles: [
      { title: 'Director', companyName: 'Synthetic Manufacturing', isCurrent: true },
      { title: 'Advisor', companyName: 'Synthetic Robotics', isCurrent: true },
    ],
  }));
  assert.equal(record.currentRoles.length, 2);
  assert.doesNotThrow(() => validateCollectorRecord(record));
  const legacy = projectV3RecordToLegacy(record);
  assert.equal(legacy.title, null);
  assert.equal(legacy.companyName, null);
  assert.ok(legacy.warnings.includes('MULTIPLE_CURRENT_ROLES'));
});

test('EvidenceV3 严格区分五种状态及其置信度边界', () => {
  for (const status of ['UNKNOWN', 'NOT_PUBLIC', 'NOT_LOADED', 'BLOCKED', 'OBSERVED']) {
    const evidence = createEvidence(evidenceInput({ status, value: status === 'OBSERVED' ? 'Synthetic Person' : null, confidence: status === 'OBSERVED' ? 0.9 : 0 }));
    assert.equal(evidence.status, status);
    assert.doesNotThrow(() => validateEvidence(evidence));
  }
  assert.throws(() => createEvidence(evidenceInput({ status: 'OBSERVED', confidence: 0.84 })), /confidence|置信/iu);
  assert.throws(() => createEvidence(evidenceInput({ status: 'UNKNOWN', value: null, confidence: 0.9 })), /confidence|置信/iu);
  assert.throws(() => createEvidence(evidenceInput({ status: 'INVALID' })), /status|状态/iu);
});

test('人员、公司、联系方式和动态来源 URL 统一去除 query、fragment 与 tracking 参数', () => {
  const inputs = [
    'https://www.linkedin.com/in/synthetic-person/?trk=abc&miniProfileUrn=x#about',
    'https://www.linkedin.com/company/synthetic-manufacturing/?utm_source=x#overview',
    'https://example.com/contact?utm_campaign=x&email=synthetic@example.com#contact',
  ];
  assert.deepEqual(inputs.map(sanitizeEvidenceUrl), [
    PROFILE_URL,
    'https://www.linkedin.com/company/synthetic-manufacturing/',
    'https://example.com/contact',
  ]);
  assert.throws(() => sanitizeEvidenceUrl('http://example.com/insecure'), /URL|来源|HTTPS/iu);
  assert.throws(() => sanitizeEvidenceUrl('https://evil.example/redirect?next=https://www.linkedin.com/in/x'), /URL|来源|允许/iu);
  assert.throws(() => sanitizeEvidenceUrl('file:///tmp/secret'), /URL|来源/iu);
  const record = createCollectorRecord(recordInput({
    companies: [{ name: 'Synthetic Manufacturing', sourceUrl: inputs[1] }],
    contacts: [{ type: 'email', value: 'synthetic@example.com', sourceUrl: inputs[2] }],
    activities: [{ title: 'Synthetic update', sourceUrl: inputs[0] }],
  }));
  assert.equal(record.companies[0].sourceUrl, 'https://www.linkedin.com/company/synthetic-manufacturing/');
  assert.equal(record.contacts[0].sourceUrl, 'https://example.com/contact');
  assert.equal(record.activities[0].sourceUrl, PROFILE_URL);
});

test('人员、公司、联系方式和动态证据都必须使用安全来源 URL', () => {
  for (const fieldPath of ['identity.fullName', 'companies[0].name', 'contacts[0].email', 'activities[0].title']) {
    assert.doesNotThrow(() => createEvidence(evidenceInput({ fieldPath })));
  }
  assert.throws(() => createEvidence(evidenceInput({ fieldPath: 'contacts[0].email', sourceUrl: 'https://evil.example/contact' })), /URL|来源/iu);
});

test('v2 兼容投影只读且能输出单一当前任职的旧形状', () => {
  const record = createCollectorRecord(recordInput());
  const legacy = projectV3RecordToLegacy(record);
  assert.deepEqual(legacy, {
    recordId: 'record-synthetic-001',
    fullName: 'Synthetic Person',
    title: 'Director',
    companyName: 'Synthetic Manufacturing',
    location: 'Shenzhen',
    linkedinUrl: PROFILE_URL,
    sourceUrl: PROFILE_URL,
    observedAt: NOW,
    email: null,
    phone: null,
    warnings: [],
  });
});
