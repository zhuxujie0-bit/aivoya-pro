import assert from 'node:assert/strict';
import test from 'node:test';

import { createTaskPlan } from '../collector-v3-contract.mjs';
import {
  OPERATOR_REGISTRY,
  assertReadOnlyOperator,
  getOperatorDefinition,
  operatorInputFromTask,
  validateOperatorInvocation,
} from '../operator-registry.mjs';

const IDS = [
  'session.assert@1',
  'page.snapshot@1',
  'page.wait-stable@1',
  'page.scroll-next@1',
  'search.apply@1',
  'results.read@1',
  'results.next-page@1',
  'results.select-next@1',
  'profile.enter-standard@1',
  'profile.open-section@1',
  'profile.read-section@1',
  'profile.open-contact-info@1',
  'profile.read-contact-info@1',
  'profile.open-activity@1',
  'profile.read-activity@1',
  'company.enter@1',
  'company.read-overview@1',
  'navigation.restore-results@1',
  'evidence.commit@1',
  'contact.advance@1',
];

const LABELS = [
  '确认登录状态',
  '读取当前页面',
  '等待页面稳定',
  '加载更多内容',
  '应用搜索条件',
  '读取搜索结果',
  '进入下一页结果',
  '选择下一位联系人',
  '打开联系人资料',
  '展开资料区块',
  '读取资料区块',
  '打开联系方式',
  '读取联系方式',
  '打开近期动态',
  '读取近期动态',
  '打开任职公司',
  '读取公司概览',
  '返回搜索结果',
  '保存联系人证据',
  '进入下一位联系人',
];

const PAGE_TYPES = new Set([
  'AUTHENTICATED', 'SEARCH_RESULTS', 'PROFILE', 'CONTACT_INFO',
  'ACTIVITY', 'COMPANY', 'LOCAL_STATE',
]);

const READONLY_SECURITY = new Set(['READ', 'NAVIGATE_READONLY']);
const WRITE_NAMES = ['Connect', 'Follow', 'Message', 'Like', 'Comment', 'Repost', 'Post', 'Apply'];
const PROFILE_URL = 'https://www.linkedin.com/in/registry-person/';
const COMPANY_URL = 'https://www.linkedin.com/company/registry-company/';

function taskFixture(overrides = {}) {
  const task = createTaskPlan({
    taskId: 'registry-task-001',
    search: { keyword: 'industrial automation', title: 'Director', location: 'Shenzhen' },
    scope: ['ABOUT', 'COMPANY_OVERVIEW', 'EXPERIENCE'], targetCount: 2, activityLimit: 2,
  }, { now: '2026-09-02T01:00:00.000Z' });
  return {
    ...task,
    status: 'RUNNING', controlOwner: 'AUTOMATION', epoch: 4, phase: 'PROFILE_SECTION',
    candidateQueue: [{ profileUrl: PROFILE_URL, fullName: 'Registry Person', rank: 1, page: 1, observedAt: '2026-09-02T01:00:00.000Z', sourceUrl: 'https://www.linkedin.com/search/results/people/', evidenceRefs: ['registry-candidate'] }],
    currentContact: { profileUrl: PROFILE_URL, companyUrl: COMPANY_URL },
    counts: { target: 2, discovered: 1, completed: 0, failed: 0, blocked: 0 },
    safeNextStep: 'PROFILE', ...overrides,
  };
}

const TASK = taskFixture();

function pageState(definition, overrides = {}) {
  return {
    pageType: definition.allowedPageTypes[0],
    anchorKey: definition.anchor,
    currentUrl: 'https://www.linkedin.com/feed/',
    allowedTargets: [PROFILE_URL, COMPANY_URL],
    ...overrides,
  };
}

function invocation(id, input = {}, overrides = {}) {
  const definition = OPERATOR_REGISTRY[id];
  return {
    operatorId: id,
    taskId: 'registry-task-001',
    epoch: 4,
    planHash: TASK.planHash,
    pageType: definition.allowedPageTypes[0],
    anchorKey: definition.anchor,
    input,
    ...overrides,
  };
}

test('registry contains exactly the twenty fixed readonly operator versions and exact Chinese labels', () => {
  assert.deepEqual(Object.keys(OPERATOR_REGISTRY), IDS);
  IDS.forEach((id, index) => {
    const definition = getOperatorDefinition(id);
    assert.equal(definition.name, id);
    assert.equal(definition.version, 1);
    assert.equal(definition.labelZh, LABELS[index]);
    assert.match(definition.labelZh, /[\u4e00-\u9fff]/u);
    assert.notEqual(definition.labelZh, '');
    assert.equal(definition.labelZh.includes(id), false);
    for (const key of ['allowedPageTypes', 'anchor', 'action', 'postcondition', 'timeoutMs', 'noProgressRule', 'securityClass', 'inputSchema', 'outputSchema']) {
      assert.ok(definition[key] !== undefined, `${id}.${key} is required`);
    }
    assert.ok(definition.allowedPageTypes.every((pageType) => PAGE_TYPES.has(pageType)));
    assert.ok(READONLY_SECURITY.has(definition.securityClass));
  });
});

test('definitions use controlled anchor/action/postcondition keys and recursively freeze executable schemas', () => {
  const controlledKey = /^[A-Z][A-Z0-9_.-]+$/u;
  for (const definition of Object.values(OPERATOR_REGISTRY)) {
    assert.match(definition.anchor, controlledKey);
    assert.match(definition.action, controlledKey);
    assert.match(definition.postcondition, controlledKey);
    assert.ok(Number.isSafeInteger(definition.timeoutMs) && definition.timeoutMs > 0);
    assert.ok(Number.isSafeInteger(definition.noProgressRule.maxAttempts) && definition.noProgressRule.maxAttempts > 0);
    assert.equal(typeof definition.inputSchema.validate, 'function');
    assert.equal(typeof definition.inputSchema.parse, 'function');
    assert.equal(typeof definition.outputSchema.validate, 'function');
    assert.equal(Object.isFrozen(definition), true);
    assert.equal(Object.isFrozen(definition.allowedPageTypes), true);
    assert.equal(Object.isFrozen(definition.noProgressRule), true);
    assert.equal(Object.isFrozen(definition.inputSchema), true);
    assert.equal(Object.isFrozen(definition.outputSchema), true);
  }
  assert.equal(Object.isFrozen(OPERATOR_REGISTRY), true);
});

test('unknown ids and forbidden write names fail with stable error codes', () => {
  assert.throws(() => getOperatorDefinition('missing@1'), (error) => error.code === 'UNKNOWN_OPERATOR');
  assert.throws(() => assertReadOnlyOperator('missing@1'), (error) => error.code === 'UNKNOWN_OPERATOR');
  for (const name of WRITE_NAMES) {
    assert.equal(Object.hasOwn(OPERATOR_REGISTRY, name), false);
    assert.throws(() => assertReadOnlyOperator(name), (error) => error.code === 'WRITE_ACTION_FORBIDDEN');
    assert.throws(() => validateOperatorInvocation({
      operatorId: name, taskId: 'registry-task-001', epoch: 4,
      planHash: TASK.planHash,
      pageType: 'PROFILE', anchorKey: 'PROFILE.TOP_CARD', input: {},
    }, { pageType: 'PROFILE', anchorKey: 'PROFILE.TOP_CARD', currentUrl: 'https://www.linkedin.com/feed/', allowedTargets: [] }, TASK), (error) => error.code === 'WRITE_ACTION_FORBIDDEN');
  }
});

test('invocation rejects wrong page type, wrong anchor, unknown keys, and arbitrary browser instructions', () => {
  const id = 'profile.enter-standard@1';
  const state = pageState(OPERATOR_REGISTRY[id], { allowedTargets: [PROFILE_URL] });
  assert.throws(() => validateOperatorInvocation(invocation(id, { profileUrl: PROFILE_URL }, { pageType: 'COMPANY' }), state, TASK), /page type|页面/u);
  assert.throws(() => validateOperatorInvocation(invocation(id, { profileUrl: PROFILE_URL }, { anchorKey: 'ARBITRARY.SELECTOR' }), state, TASK), /anchor|锚点/u);
  assert.throws(() => validateOperatorInvocation({ ...invocation(id, { profileUrl: PROFILE_URL }), extra: true }, state, TASK), /unknown|未知|键/u);
  for (const badInput of [
    { profileUrl: PROFILE_URL, selector: '#login' },
    { profileUrl: PROFILE_URL, url: PROFILE_URL },
    { profileUrl: PROFILE_URL, script: 'document.body.click()' },
    { profileUrl: PROFILE_URL, coordinate: { x: 1, y: 2 } },
  ]) {
    assert.throws(() => validateOperatorInvocation(invocation(id, badInput), state, TASK), /unknown|未知|selector|URL|script|coordinate|键/iu);
  }
});

test('URL-bearing operators require exact task-derived targets in pageState.allowedTargets', () => {
  const id = 'profile.enter-standard@1';
  assert.doesNotThrow(() => validateOperatorInvocation(invocation(id, { profileUrl: PROFILE_URL }), pageState(OPERATOR_REGISTRY[id], { allowedTargets: [PROFILE_URL] }), TASK));
  assert.throws(() => validateOperatorInvocation(invocation(id, { profileUrl: PROFILE_URL }), pageState(OPERATOR_REGISTRY[id], { allowedTargets: ['https://www.linkedin.com/in/other-person/'] }), TASK), /target|目标|allowedTargets/iu);
  assert.throws(() => validateOperatorInvocation(invocation(id, { profileUrl: 'https://evil.example/person' }), pageState(OPERATOR_REGISTRY[id], { allowedTargets: ['https://evil.example/person'] }), TASK), /LinkedIn|URL|target|目标/iu);
  assert.doesNotThrow(() => validateOperatorInvocation(invocation('company.enter@1', { companyUrl: COMPANY_URL }), pageState(OPERATOR_REGISTRY['company.enter@1'], { allowedTargets: [COMPANY_URL] }), TASK));
  assert.throws(() => validateOperatorInvocation(invocation('company.enter@1', { companyUrl: COMPANY_URL }), pageState(OPERATOR_REGISTRY['company.enter@1'], { allowedTargets: [] }), TASK), /target|目标|allowedTargets/iu);
});

test('operatorInputFromTask is the only task-to-input URL projection and emits controlled exact-key inputs', () => {
  const task = taskFixture();
  assert.deepEqual(operatorInputFromTask(task, 'profile.enter-standard@1'), { profileUrl: PROFILE_URL });
  assert.deepEqual(operatorInputFromTask(task, 'company.enter@1'), { companyUrl: COMPANY_URL });
  assert.deepEqual(operatorInputFromTask(task, 'search.apply@1'), {
    search: task.plan.search,
    scope: task.plan.scope,
  });
  assert.deepEqual(operatorInputFromTask(task, 'profile.open-section@1'), { section: 'about' });
  assert.deepEqual(operatorInputFromTask(task, 'profile.read-activity@1'), { limit: 2 });
  assert.throws(() => operatorInputFromTask({ ...taskFixture({ currentContact: null }), candidateQueue: [] }, 'profile.enter-standard@1'), /profile|联系人|候选/u);
  assert.throws(() => operatorInputFromTask({ ...taskFixture({ currentContact: { profileUrl: PROFILE_URL } }), candidateQueue: [] }, 'company.enter@1'), /company|公司|target|目标/u);
  for (const id of IDS) {
    const input = operatorInputFromTask(task, id);
    assert.doesNotThrow(() => OPERATOR_REGISTRY[id].inputSchema.validate(input));
    assert.equal(Object.keys(input).some((key) => /url|selector|script|coordinate/iu.test(key) && !['profileUrl', 'companyUrl'].includes(key)), false);
  }
});

test('schemas validate real values, reject unknown keys, and invocation returns structured frozen input', () => {
  const valid = invocation('profile.open-section@1', { section: 'about' });
  const result = validateOperatorInvocation(valid, pageState(OPERATOR_REGISTRY['profile.open-section@1'], { allowedTargets: [] }), TASK);
  assert.deepEqual(result, valid);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.input), true);
  assert.throws(() => OPERATOR_REGISTRY['profile.open-section@1'].inputSchema.validate({ section: 'not-a-section' }), /section|区块/u);
  assert.throws(() => OPERATOR_REGISTRY['profile.open-section@1'].inputSchema.validate({ section: 'about', selector: '#about' }), /unknown|未知|键/u);
  assert.throws(() => OPERATOR_REGISTRY['page.scroll-next@1'].inputSchema.validate({ amount: 4 }), /unknown|未知|键/u);
  assert.throws(() => OPERATOR_REGISTRY['results.read@1'].outputSchema.validate({ result: {}, javascript: 'alert(1)' }), /unknown|未知|键/u);
  assert.doesNotThrow(() => OPERATOR_REGISTRY['results.read@1'].outputSchema.validate({
    result: { discoveredCandidates: [] }, errorCode: null, evidenceRefs: [],
    before: { pageType: 'SEARCH_RESULTS', anchorKey: 'RESULTS_LIST', currentUrl: 'https://www.linkedin.com/search/results/people/', targetUrl: null },
    after: { pageType: 'SEARCH_RESULTS', anchorKey: 'RESULTS_LIST', currentUrl: 'https://www.linkedin.com/search/results/people/', targetUrl: null },
  }));
});

test('LOCAL_STATE evidence and contact advancement remain readonly, while no definition is write-capable', () => {
  for (const id of ['evidence.commit@1', 'contact.advance@1']) {
    const definition = OPERATOR_REGISTRY[id];
    assert.deepEqual(definition.allowedPageTypes, ['LOCAL_STATE']);
    assert.equal(definition.securityClass, 'READ');
    assert.doesNotThrow(() => assertReadOnlyOperator(id));
    const input = id === 'contact.advance@1' ? { candidateCursor: 0 } : {};
    assert.doesNotThrow(() => validateOperatorInvocation(invocation(id, input), pageState(definition, { allowedTargets: [] }), TASK));
  }
  assert.equal(Object.values(OPERATOR_REGISTRY).some(({ securityClass }) => !READONLY_SECURITY.has(securityClass)), false);
});

test('invocation is bound to the authoritative task and exact page state', () => {
  const id = 'page.snapshot@1';
  const state = pageState(OPERATOR_REGISTRY[id], { allowedTargets: [] });
  assert.doesNotThrow(() => validateOperatorInvocation(invocation(id), state, TASK));
  for (const mismatch of [
    { taskId: 'different-task' },
    { epoch: TASK.epoch + 1 },
    { planHash: '0'.repeat(64) },
  ]) {
    assert.throws(() => validateOperatorInvocation(invocation(id, {}, mismatch), state, TASK), /task|epoch|planHash|任务/u);
  }
  for (const badState of [
    { ...state, renderer: 'x' },
    { ...state, selector: '#profile' },
    { ...state, allowedTargets: [PROFILE_URL, 'https://www.linkedin.com/in/not-from-task/'] },
  ]) {
    assert.throws(() => validateOperatorInvocation(invocation(id), badState, TASK), /pageState|页面|unknown|未知|target|目标|allowedTargets/iu);
  }
});

test('search input reuses TaskV3 canonical boundaries instead of accepting loosely equivalent values', () => {
  const definition = OPERATOR_REGISTRY['search.apply@1'];
  const valid = operatorInputFromTask(TASK, 'search.apply@1');
  assert.doesNotThrow(() => definition.inputSchema.validate(valid));
  for (const bad of [
    { ...valid, search: { ...valid.search, keyword: ' keyword ' } },
    { ...valid, search: { ...valid.search, keyword: 'x'.repeat(201) } },
    { ...valid, search: { ...valid.search, title: ' title ' } },
    { ...valid, scope: [] },
    { ...valid, scope: ['ABOUT', 'ABOUT'] },
    { ...valid, scope: ['EXPERIENCE', 'ABOUT'] },
    { ...valid, extra: true },
  ]) {
    assert.throws(() => definition.inputSchema.validate(bad), /search|scope|keyword|title|未知|键|规范/u);
  }
});

test('output and page snapshots reject browser instructions, unknown fields, untrusted URLs, and non-exact conditions', () => {
  const definition = OPERATOR_REGISTRY['page.snapshot@1'];
  const state = pageState(definition, { allowedTargets: [PROFILE_URL], currentUrl: 'https://www.linkedin.com/feed/' });
  const context = { task: TASK, pageState: state };
  const valid = {
    result: { pageType: 'AUTHENTICATED', currentUrl: state.currentUrl },
    errorCode: null,
    evidenceRefs: [],
    before: { pageType: 'AUTHENTICATED', anchorKey: definition.anchor, currentUrl: state.currentUrl, targetUrl: null },
    after: { pageType: 'AUTHENTICATED', anchorKey: definition.anchor, currentUrl: state.currentUrl, targetUrl: null },
  };
  assert.doesNotThrow(() => definition.outputSchema.validate(valid, context));
  for (const probe of [
    { ...valid, result: { renderer: 'x' } },
    { ...valid, result: { url: 'https://evil.example/' } },
    { ...valid, before: { ...valid.before, targetUrl: 'https://evil.example/' } },
    { ...valid, before: { ...valid.before, targetUrl: PROFILE_URL, extra: true } },
    { ...valid, after: { ...valid.after, currentUrl: 'https://evil.example/' } },
    { ...valid, after: { pageType: 'AUTHENTICATED', anchorKey: definition.anchor, currentUrl: state.currentUrl } },
  ]) {
    assert.throws(() => definition.outputSchema.validate(probe, context), /output|结果|renderer|URL|target|目标|键|条件/iu);
  }
});

test('all twenty operators accept task-derived inputs through the updated invocation contract', () => {
  for (const id of IDS) {
    const definition = OPERATOR_REGISTRY[id];
    const input = operatorInputFromTask(TASK, id);
    const targets = [PROFILE_URL, COMPANY_URL].filter((target) => Object.values(input).includes(target));
    assert.doesNotThrow(() => validateOperatorInvocation(
      invocation(id, input),
      pageState(definition, { allowedTargets: targets }),
      TASK,
    ), id);
  }
});

test('output schemas recursively reject unknown nested fields and untrusted sourceUrl/href while allowing the declared result shape', () => {
  const definition = OPERATOR_REGISTRY['results.read@1'];
  const state = pageState(definition, { pageType: 'SEARCH_RESULTS', currentUrl: 'https://www.linkedin.com/search/results/people/', allowedTargets: [PROFILE_URL] });
  const context = { task: TASK, pageState: state };
  const valid = {
    result: { discoveredCandidates: [{ profileUrl: PROFILE_URL, fullName: 'Registry Person', rank: 1, sourceUrl: state.currentUrl, evidenceRefs: ['candidate-evidence'], page: 1 }] },
    errorCode: null,
    evidenceRefs: [],
    before: { pageType: 'SEARCH_RESULTS', anchorKey: definition.anchor, currentUrl: state.currentUrl, targetUrl: null },
    after: { pageType: 'SEARCH_RESULTS', anchorKey: definition.anchor, currentUrl: state.currentUrl, targetUrl: null },
  };
  assert.doesNotThrow(() => definition.outputSchema.validate(valid, context));
  for (const result of [
    { discoveredCandidates: [{ profileUrl: PROFILE_URL, fullName: 'Registry Person', rank: 1, page: 1, sourceUrl: 'https://evil.example/', evidenceRefs: ['candidate-evidence'] }] },
    { discoveredCandidates: [{ profileUrl: PROFILE_URL, fullName: 'Registry Person', rank: 1, page: 1, sourceUrl: state.currentUrl, evidenceRefs: ['candidate-evidence'], href: 'https://evil.example/' }] },
    { discoveredCandidates: [{ profileUrl: PROFILE_URL, fullName: 'Registry Person', rank: 1, page: 1, sourceUrl: state.currentUrl, evidenceRefs: ['candidate-evidence'], nested: { renderer: 'x' } }] },
    { discoveredCandidates: [{ profileUrl: PROFILE_URL, fullName: 'Registry Person', rank: 1, page: 1, sourceUrl: state.currentUrl, evidenceRefs: ['candidate-evidence'], nested: { script: 'alert(1)' } }] },
    { discoveredCandidates: [{ profileUrl: PROFILE_URL, fullName: 'Registry Person', rank: 1, page: 1, sourceUrl: state.currentUrl, evidenceRefs: ['candidate-evidence'], nested: { selector: '#x' } }] },
  ]) {
    assert.throws(() => definition.outputSchema.validate({ ...valid, result }, context), /unknown|未知|URL|renderer|script|selector|键/iu);
  }
});

test('input and output array schemas reject holes, non-contiguous indices, and extra properties', () => {
  const searchDefinition = OPERATOR_REGISTRY['search.apply@1'];
  const valid = operatorInputFromTask(TASK, 'search.apply@1');
  for (const scope of (() => {
    const sparse = [];
    sparse[0] = 'ABOUT';
    sparse.length = 2;
    const gap = [];
    gap[1] = 'ABOUT';
    const extra = ['ABOUT'];
    extra.note = 'unexpected';
    return [sparse, gap, extra];
  })()) {
    assert.throws(() => searchDefinition.inputSchema.validate({ ...valid, scope }), /array|数组|hole|连续|属性|scope/iu);
  }
  const outputDefinition = OPERATOR_REGISTRY['results.read@1'];
  const output = {
    result: { discoveredCandidates: [] }, errorCode: null, evidenceRefs: [],
    before: { pageType: 'SEARCH_RESULTS', anchorKey: outputDefinition.anchor, currentUrl: 'https://www.linkedin.com/search/results/people/', targetUrl: null },
    after: { pageType: 'SEARCH_RESULTS', anchorKey: outputDefinition.anchor, currentUrl: 'https://www.linkedin.com/search/results/people/', targetUrl: null },
  };
  const sparseCandidates = [];
  sparseCandidates.length = 1;
  const extraCandidates = [];
  extraCandidates.note = 'unexpected';
  for (const candidates of [sparseCandidates, extraCandidates]) {
    assert.throws(() => outputDefinition.outputSchema.validate({ ...output, result: { discoveredCandidates: candidates } }), /array|数组|hole|连续|属性|结果/iu);
  }
});

test('top-level and nested evidenceRefs accept only identifier-shaped internal references', () => {
  const definition = OPERATOR_REGISTRY['results.read@1'];
  const state = pageState(definition, { allowedTargets: [] });
  const output = {
    result: { discoveredCandidates: [], evidenceRefs: ['evidence-1', 'operator.event_2'] },
    errorCode: null,
    evidenceRefs: ['evidence-1', 'operator.event_2'],
    before: { pageType: 'SEARCH_RESULTS', anchorKey: definition.anchor, currentUrl: state.currentUrl, targetUrl: null },
    after: { pageType: 'SEARCH_RESULTS', anchorKey: definition.anchor, currentUrl: state.currentUrl, targetUrl: null },
  };
  assert.doesNotThrow(() => definition.outputSchema.validate(output, { task: TASK, pageState: state }));
  for (const ref of ['https://evil.example/', ' evidence-1', 'evidence/1', 'operator:event']) {
    assert.throws(() => definition.outputSchema.validate({ ...output, evidenceRefs: [ref] }, { task: TASK, pageState: state }), /evidenceRefs|identifier|内部|引用/iu);
    assert.throws(() => definition.outputSchema.validate({ ...output, result: { discoveredCandidates: [], evidenceRefs: [ref] } }, { task: TASK, pageState: state }), /evidenceRefs|identifier|内部|引用/iu);
  }
});

test('results.read exposes newly discovered candidates with canonical source and evidence refs', () => {
  const definition = OPERATOR_REGISTRY['results.read@1'];
  const state = pageState(definition, { pageType: 'SEARCH_RESULTS', anchorKey: 'RESULTS_LIST', currentUrl: 'https://www.linkedin.com/search/results/people/' });
  const output = {
    result: { discoveredCandidates: [{ profileUrl: 'https://www.linkedin.com/in/new-person/', fullName: 'New Person', headline: 'Director', location: 'Shenzhen', rank: 1, page: 1, sourceUrl: state.currentUrl, evidenceRefs: ['result-evidence-1'] }] },
    errorCode: null, evidenceRefs: ['result-evidence-1'],
    before: { pageType: 'SEARCH_RESULTS', anchorKey: 'RESULTS_LIST', currentUrl: state.currentUrl, targetUrl: null },
    after: { pageType: 'SEARCH_RESULTS', anchorKey: 'RESULTS_LIST', currentUrl: state.currentUrl, targetUrl: null },
  };
  assert.doesNotThrow(() => definition.outputSchema.validate(output, { task: TASK, pageState: state }));
});
