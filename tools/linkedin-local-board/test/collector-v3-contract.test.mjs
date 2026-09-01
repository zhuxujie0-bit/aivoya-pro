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

test('candidate queue accepts the exact source/evidence shape and rejects non-search sources', () => {
  const task = createTaskPlan(taskInput({ targetCount: 1 }), { now: NOW });
  const candidate = { profileUrl: PROFILE_URL, fullName: 'Synthetic Person', headline: 'Director', location: 'Shenzhen', rank: 1, page: 1, observedAt: NOW, sourceUrl: 'https://www.linkedin.com/search/results/people/', evidenceRefs: ['candidate-evidence-1'] };
  assert.doesNotThrow(() => validateTask({ ...task, candidateQueue: [candidate] }));
  assert.throws(() => validateTask({ ...task, candidateQueue: [{ ...candidate, sourceUrl: PROFILE_URL }] }), /search|来源|source/iu);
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
  assert.throws(() => createEvidence(evidenceInput({ excerpt: 'x'.repeat(501) })), /excerpt|摘录/iu);
});

test('人员、公司、联系方式和动态来源 URL 统一去除 query、fragment 与 tracking 参数', () => {
  const inputs = [
    'https://www.linkedin.com/in/synthetic-person/?trk=abc&miniProfileUrn=x#about',
    'https://www.linkedin.com/company/synthetic-manufacturing/?utm_source=x#overview',
    'https://example.com/contact?utm_campaign=x&email=synthetic@example.com#contact',
  ];
  assert.deepEqual(inputs.slice(0, 2).map((value) => sanitizeEvidenceUrl(value)), [
    PROFILE_URL,
    'https://www.linkedin.com/company/synthetic-manufacturing/',
  ]);
  assert.equal(sanitizeEvidenceUrl(inputs[2], { canonicalCompanyWebsiteOrigin: 'https://example.com' }), 'https://example.com/contact');
  assert.throws(() => sanitizeEvidenceUrl('http://example.com/insecure'), /URL|来源|HTTPS/iu);
  assert.throws(() => sanitizeEvidenceUrl('https://evil.com/redirect?next=https://www.linkedin.com/in/x'), /URL|来源|允许/iu);
  assert.throws(() => sanitizeEvidenceUrl('https://example.com/contact'), /URL|来源|允许/iu);
  assert.doesNotThrow(() => sanitizeEvidenceUrl('https://example.com/contact', { canonicalCompanyWebsiteOrigin: 'https://example.com' }));
  assert.throws(() => sanitizeEvidenceUrl('https://other.example.com/contact', { canonicalCompanyWebsiteOrigin: 'https://example.com' }), /URL|来源|origin/iu);
  for (const localUrl of ['https://127.0.0.1/', 'https://0.0.0.0/', 'https://[::1]/', 'https://[::]/', 'https://[fc00::1]/', 'https://[fe80::1]/', 'https://[::ffff:127.0.0.1]/']) {
    assert.throws(() => sanitizeEvidenceUrl(localUrl), /URL|本地|私有/iu);
  }
  assert.throws(() => sanitizeEvidenceUrl('file:///tmp/secret'), /URL|来源/iu);
  const record = createCollectorRecord(recordInput({
    companies: [{ name: 'Synthetic Manufacturing', sourceUrl: inputs[1] }],
    contacts: [{ type: 'email', value: 'synthetic@example.com', sourceUrl: inputs[2] }],
    activities: [{ title: 'Synthetic update', sourceUrl: inputs[0] }],
  }), { canonicalCompanyWebsiteOrigin: 'https://example.com' });
  assert.equal(record.companies[0].sourceUrl, 'https://www.linkedin.com/company/synthetic-manufacturing/');
  assert.equal(record.contacts[0].sourceUrl, 'https://example.com/contact');
  assert.equal(record.activities[0].sourceUrl, PROFILE_URL);
});

test('RecordV3 嵌套区块拒绝凭据、完整 HTML、超大内容和未受控字段', () => {
  assert.throws(() => createCollectorRecord(recordInput({ contacts: [{ type: 'email', password: 'secret' }] })), /password|凭据|不支持/iu);
  assert.throws(() => createCollectorRecord(recordInput({ experiences: [{ description: '<html>secret</html>' }] })), /HTML|不支持/iu);
  assert.throws(() => createCollectorRecord(recordInput({ experiences: [{ description: 'x'.repeat(200_001) }] })), /长度|体积|上限/iu);
  assert.throws(() => createCollectorRecord(recordInput({ companies: [{ name: 'Synthetic', unexpected: true }] })), /不支持|字段/iu);
  const record = createCollectorRecord(recordInput({
    certifications: [{ name: 'Synthetic Safety', issuer: 'Synthetic Board', credentialId: 'CERT-001' }],
  }));
  assert.equal(record.certifications[0].credentialId, 'CERT-001');
});

test('contacts 只接受 canonical type，并按 email、phone、website、linkedin 校验值', () => {
  assert.throws(() => createCollectorRecord(recordInput({ contacts: [{ type: 'password', value: 'secret' }] })), /contact|type|password|凭据/iu);
  assert.throws(() => createCollectorRecord(recordInput({ contacts: [{ type: 'apiKey', value: 'secret' }] })), /contact|type|apiKey|凭据/iu);
  assert.throws(() => createCollectorRecord(recordInput({ contacts: [{ kind: 'email', value: 'synthetic@example.com' }] })), /kind|canonical|不支持/iu);
  for (const alias of ['kind', 'channel', 'email', 'phone', 'url', 'linkedinUrl']) {
    assert.throws(() => createCollectorRecord(recordInput({ contacts: [{ type: 'email', [alias]: 'email', value: 'synthetic@example.com' }] })), /contact|alias|不支持|字段/iu);
  }
  assert.throws(() => createCollectorRecord(recordInput({ contacts: [{ type: 'email', value: { password: 'secret' } }] })), /email|字符串|凭据|字段/iu);
  assert.throws(() => createCollectorRecord(recordInput({ contacts: [{ type: 'email', value: 'not-an-email' }] })), /email/iu);
  assert.throws(() => createCollectorRecord(recordInput({ contacts: [{ type: 'phone', value: 'call-me' }] })), /phone|电话/iu);
  assert.doesNotThrow(() => createCollectorRecord(recordInput({ contacts: [
    { type: 'email', value: 'synthetic@example.com' },
    { type: 'phone', value: '+86 138-0000-0000' },
    { type: 'linkedin', value: PROFILE_URL },
  ] })));
  const websiteRecord = createCollectorRecord(recordInput({ contacts: [{ type: 'website', value: 'https://example.com/contact?utm_source=synthetic' }] }), {
    canonicalCompanyWebsiteOrigin: 'https://example.com',
  });
  assert.equal(websiteRecord.contacts[0].value, 'https://example.com/contact');
  assert.throws(() => createCollectorRecord(recordInput({ contacts: [{ type: 'website', value: 'https://other.example.com/contact' }] }), {
    canonicalCompanyWebsiteOrigin: 'https://example.com',
  }), /website|官网|origin|来源/iu);
});

test('currentRoles 只接受明确 isCurrent=true，且 recordId 必须绑定稳定身份', () => {
  assert.throws(() => createCollectorRecord(recordInput({ currentRoles: [{ title: 'Director', companyName: 'Synthetic Manufacturing', isCurrent: false }] })), /current|当前/iu);
  assert.throws(() => createCollectorRecord(recordInput({ currentRoles: [{ title: 'Director', companyName: 'Synthetic Manufacturing' }] })), /current|当前/iu);
  assert.throws(() => createCollectorRecord(recordInput({ recordId: 'record-wrong' })), /recordId|稳定|身份/iu);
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
    recordId: 'record-af967a60cf280db9cf6ed4a9ef667644',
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
