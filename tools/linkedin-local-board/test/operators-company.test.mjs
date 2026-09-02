import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { JSDOM } from 'jsdom';

import { createTaskPlan } from '../collector-v3-contract.mjs';
import { OPERATOR_REGISTRY, validateOperatorInvocation } from '../operator-registry.mjs';
import { createNativePageDriver } from '../native-page-driver.mjs';
import {
  COMPANY_READ_SCRIPT,
  parseCompanyOverview,
  parseCompanyOverviewSnapshot,
} from '../company-page-parser-v3.mjs';
import { enterCompany, readCompanyOverview } from '../operators/company-operators.mjs';

const COMPANY_URL = 'https://www.linkedin.com/company/acme-industrial/';
const OTHER_COMPANY_URL = 'https://www.linkedin.com/company/other-company/';
const NOW = '2026-09-02T05:00:00.000Z';
const FIXTURE = join(import.meta.dirname, 'fixtures/dom/company-overview.html');

test.beforeEach((t) => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('company tests forbid network'); };
  t.after(() => { globalThis.fetch = originalFetch; assert.equal(calls, 0, 'company operators must not call network'); });
});

async function context(t, overrides = {}) {
  const html = await readFile(FIXTURE, 'utf8');
  const dom = new JSDOM(html, { url: COMPANY_URL, runScripts: 'dangerously' });
  t.after(() => dom.window.close());
  const task = createTaskPlan({ taskId: 'company-task', search: { keyword: 'automation', title: '', location: '' }, scope: ['COMPANY_OVERVIEW'], targetCount: 1 }, { now: NOW });
  return {
    document: dom.window.document, window: dom.window, url: COMPANY_URL, now: () => NOW, timeoutMs: 30,
    task: { ...task, currentContact: { profileUrl: 'https://www.linkedin.com/in/alex-chen/', companyUrl: COMPANY_URL }, allowedTargets: [COMPANY_URL] },
    ...overrides,
  };
}

test('company parser reads the unique visible overview and emits all field evidence', async (t) => {
  const ctx = await context(t);
  const result = parseCompanyOverview(ctx.document, COMPANY_URL, { observedAt: NOW });
  assert.equal(result.status, 'OK');
  assert.deepEqual(result.fields, {
    name: 'Acme Industrial',
    linkedinUrl: COMPANY_URL,
    industry: 'Industrial Automation',
    size: '201-500 employees',
    headquarters: 'Shenzhen, Guangdong',
    websiteUrl: 'https://acme-industrial.com/products',
    description: 'Acme builds export automation systems for manufacturers.',
    followersCount: 12345,
    observedAt: NOW,
    sourceUrl: COMPANY_URL,
  });
  assert.equal(result.evidence.length, 10);
  assert.ok(result.evidence.every((item) => item.subjectType === 'COMPANY' && item.subjectKey === COMPANY_URL && item.sourceUrl === COMPANY_URL && item.pageType === 'COMPANY' && item.section === 'COMPANY_OVERVIEW' && item.operatorVersion === 'company.read-overview@1' && item.observedAt === NOW && item.excerpt?.length <= 500));
});

test('company parser blocks target/name/link identity mismatch and excluded duplicate overview', async (t) => {
  const ctx = await context(t);
  ctx.document.querySelector('[data-field="name"]').textContent = 'Different Company';
  assert.equal(parseCompanyOverview(ctx.document, COMPANY_URL, { observedAt: NOW }).blockedReason, 'IDENTITY_MISMATCH');
  const duplicate = await context(t);
  duplicate.document.querySelector('main').insertAdjacentHTML('beforeend', '<section data-company-overview><h1 data-field="name">Duplicate</h1></section>');
  assert.equal(parseCompanyOverview(duplicate.document, COMPANY_URL, { observedAt: NOW }).blockedReason, 'COMPANY_OVERVIEW_NOT_UNIQUE');
  const redirected = await context(t);
  redirected.window.history.replaceState({}, '', OTHER_COMPANY_URL);
  assert.equal(parseCompanyOverview(redirected.document, COMPANY_URL, { observedAt: NOW }).blockedReason, 'IDENTITY_MISMATCH');
});

test('company parser preserves five-state optional fields and extracts only explicit followers count', async (t) => {
  const ctx = await context(t);
  const overview = ctx.document.querySelector('[data-company-overview]');
  overview.querySelector('[data-field="industry"]').remove();
  overview.querySelector('[data-field="size"]').setAttribute('data-state', 'not-public');
  overview.querySelector('[data-field="headquarters"]').setAttribute('data-state', 'not-loaded');
  overview.querySelector('[data-field="followersCount"]').textContent = 'Employees: 201-500';
  const result = parseCompanyOverview(ctx.document, COMPANY_URL, { observedAt: NOW });
  assert.equal(result.fields.industry, undefined);
  assert.equal(result.evidence.find((item) => item.fieldPath === 'industry').status, 'UNKNOWN');
  assert.equal(result.evidence.find((item) => item.fieldPath === 'size').status, 'NOT_PUBLIC');
  assert.equal(result.evidence.find((item) => item.fieldPath === 'headquarters').status, 'NOT_LOADED');
  assert.equal(result.fields.followersCount, undefined);
  assert.equal(result.evidence.find((item) => item.fieldPath === 'followersCount').status, 'UNKNOWN');
});

test('company website is sanitized without network access and rejects private or unsafe URLs', async (t) => {
  const ctx = await context(t);
  const website = ctx.document.querySelector('[data-field="websiteUrl"]');
  for (const value of ['https://acme.example/products?utm_source=linkedin#overview', 'https://localhost/private', 'https://127.0.0.1/private', 'javascript:alert(1)', 'https://user:pass@example.com/private']) {
    website.setAttribute('href', value);
    website.textContent = value;
    const result = parseCompanyOverview(ctx.document, COMPANY_URL, { observedAt: NOW });
    if (value.startsWith('https://acme-industrial.com')) assert.equal(result.fields.websiteUrl, 'https://acme-industrial.com/products');
    else assert.equal(result.fields.websiteUrl, undefined);
  }
});

test('company parser blocks challenge and truncates long evidence excerpts', async (t) => {
  const ctx = await context(t);
  ctx.document.body.insertAdjacentHTML('afterbegin', '<div data-security-challenge>checkpoint</div>');
  assert.equal(parseCompanyOverview(ctx.document, COMPANY_URL, { observedAt: NOW }).blockedReason, 'CAPTCHA_REQUIRED');
  const long = await context(t);
  long.document.querySelector('[data-field="description"]').textContent = 'x'.repeat(2_000);
  const result = parseCompanyOverview(long.document, COMPANY_URL, { observedAt: NOW });
  assert.equal(result.evidence.find((item) => item.fieldPath === 'description').excerpt.length, 500);
});

test('company native fixed script executes in JSDOM and matches DOM parser fields/evidence', async (t) => {
  const ctx = await context(t);
  const raw = ctx.window.eval(COMPANY_READ_SCRIPT);
  const native = parseCompanyOverviewSnapshot(raw, COMPANY_URL, { observedAt: NOW });
  const dom = parseCompanyOverview(ctx.document, COMPANY_URL, { observedAt: NOW });
  assert.deepEqual(native.fields, dom.fields);
  assert.deepEqual(native.evidence, dom.evidence);
  assert.equal(Object.hasOwn(raw, 'html'), false);
});

test('company enter uses only currentContact company target, waits for identity, and does not infer from roles', async (t) => {
  const ctx = await context(t, { input: {} });
  assert.equal((await enterCompany(ctx)).status, 'OK');
  const missing = await context(t, { task: { ...ctx.task, currentContact: { profileUrl: ctx.task.currentContact.profileUrl } }, input: {} });
  assert.equal((await enterCompany(missing)).blockedReason, 'TASK_INPUT_UNAVAILABLE');
  const mismatch = await context(t, { input: {}, expectedCompanyUrl: OTHER_COMPANY_URL });
  assert.equal((await enterCompany(mismatch)).blockedReason, 'TARGET_NOT_ALLOWED');
});

test('company read operator returns bounded output and blocks timeout/abort without reading after challenge', async (t) => {
  const ctx = await context(t, { input: {} });
  const result = await readCompanyOverview(ctx);
  assert.equal(result.status, 'OK');
  assert.equal(result.fields.name, 'Acme Industrial');
  const controller = new AbortController();
  controller.abort();
  const aborted = await readCompanyOverview({ ...ctx, signal: controller.signal });
  assert.equal(aborted.blockedReason, 'ABORT_ERR');
  const timeout = await readCompanyOverview({ ...ctx, document: undefined, readCompany: async () => new Promise(() => {}), timeoutMs: 5 });
  assert.equal(timeout.blockedReason, 'NO_PROGRESS');
});

test('company registry requires exact company scope/evidence and driver dispatches native reader', async (t) => {
  const definition = OPERATOR_REGISTRY['company.read-overview@1'];
  assert.deepEqual(definition.allowedPageTypes, ['COMPANY']);
  assert.equal(definition.anchor, 'COMPANY_OVERVIEW');
  const task = createTaskPlan({ taskId: 'registry-company', search: { keyword: 'automation', title: '', location: '' }, scope: ['COMPANY_OVERVIEW'], targetCount: 1 }, { now: NOW });
  const pageState = { pageType: 'COMPANY', anchorKey: 'COMPANY_OVERVIEW', currentUrl: COMPANY_URL, allowedTargets: [COMPANY_URL] };
  const invocation = { operatorId: 'company.read-overview@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'COMPANY', anchorKey: 'COMPANY_OVERVIEW', input: {} };
  assert.doesNotThrow(() => validateOperatorInvocation(invocation, pageState, { ...task, currentContact: { profileUrl: 'https://www.linkedin.com/in/alex-chen/', companyUrl: COMPANY_URL } }));
  const ctx = await context(t);
  const session = {};
  const calls = [];
  let clockTick = 0;
  const webContents = { session, getURL: () => COMPANY_URL, async executeJavaScript(script) { calls.push(script); return ctx.window.eval(script); } };
  const driver = createNativePageDriver({ webContents, viewId: 'company-view', sessionPartition: 'persist:company', expectedSession: session, registry: OPERATOR_REGISTRY, clock: () => `2026-09-02T05:0${clockTick++}:00.000Z`, taskStore: { async readTask() { return { ...task, currentContact: { profileUrl: 'https://www.linkedin.com/in/alex-chen/', companyUrl: COMPANY_URL } }; } }, eventStore: { async append() { return { eventId: 'event' }; } } });
  const output = await driver.execute(invocation);
  assert.equal(output.result.name, 'Acme Industrial');
  assert.equal(output.result.observedAt, '2026-09-02T05:00:00.000Z');
  assert.ok(calls.some((script) => script.includes('data-company-overview')));
});

test('company parser blocks an explicit blocked field and rate-limit page before producing observations', async (t) => {
  const fieldBlocked = await context(t);
  fieldBlocked.document.querySelector('[data-field="industry"]').setAttribute('data-state', 'blocked');
  const blocked = parseCompanyOverview(fieldBlocked.document, COMPANY_URL, { observedAt: NOW });
  assert.equal(blocked.status, 'BLOCKED');
  assert.equal(blocked.blockedReason, 'FIELD_BLOCKED');
  const rateLimited = await context(t);
  rateLimited.document.body.insertAdjacentHTML('afterbegin', '<div data-rate-limit>Too many requests</div>');
  assert.equal(parseCompanyOverview(rateLimited.document, COMPANY_URL, { observedAt: NOW }).blockedReason, 'RATE_LIMITED');
  const chinese = await context(t);
  chinese.document.body.insertAdjacentHTML('afterbegin', '<div>请求过于频繁，限流</div>');
  assert.equal(parseCompanyOverview(chinese.document, COMPANY_URL, { observedAt: NOW }).blockedReason, 'RATE_LIMITED');
});

test('company operators require company scope and a non-empty allowed target list', async (t) => {
  const noScope = await context(t, { task: { ...(await context(t)).task, plan: { ...(await context(t)).task.plan, scope: ['PERSON_BASIC'] } } });
  assert.equal((await enterCompany(noScope)).blockedReason, 'SCOPE_NOT_ALLOWED');
  assert.equal((await readCompanyOverview(noScope)).blockedReason, 'SCOPE_NOT_ALLOWED');
  const noTargets = await context(t, { task: { ...(await context(t)).task, allowedTargets: [] } });
  assert.equal((await enterCompany(noTargets)).blockedReason, 'TARGET_NOT_ALLOWED');
  assert.equal((await readCompanyOverview(noTargets)).blockedReason, 'TARGET_NOT_ALLOWED');
});

test('registry company output rejects duplicate or unknown evidence paths and mismatched values', async (t) => {
  const ctx = await context(t);
  const parsed = parseCompanyOverview(ctx.document, COMPANY_URL, { observedAt: NOW });
  const wrapper = {
    result: { ...parsed.fields, status: 'OK' }, errorCode: null, evidenceRefs: [], evidence: parsed.evidence,
    before: { pageType: 'COMPANY', anchorKey: 'COMPANY_OVERVIEW', currentUrl: COMPANY_URL, targetUrl: null },
    after: { pageType: 'COMPANY', anchorKey: 'COMPANY_OVERVIEW', currentUrl: COMPANY_URL, targetUrl: null },
  };
  const definition = OPERATOR_REGISTRY['company.read-overview@1'];
  const schemaContext = { task: ctx.task, pageState: { pageType: 'COMPANY', anchorKey: 'COMPANY_OVERVIEW', currentUrl: COMPANY_URL, allowedTargets: [COMPANY_URL] } };
  assert.doesNotThrow(() => definition.outputSchema.validate(wrapper, schemaContext));
  assert.throws(() => definition.outputSchema.validate({ ...wrapper, evidence: [...wrapper.evidence, { ...wrapper.evidence[0] }] }, schemaContext), /重复|evidence|path|字段/iu);
  assert.throws(() => definition.outputSchema.validate({ ...wrapper, evidence: wrapper.evidence.map((item) => item.fieldPath === 'industry' ? { ...item, fieldPath: 'company.unknown' } : item) }, schemaContext), /不允许|path|字段/iu);
  assert.throws(() => definition.outputSchema.validate({ ...wrapper, result: { ...wrapper.result, industry: 'Forged' } }, schemaContext), /evidence|值|OBSERVED/iu);
  assert.throws(() => definition.outputSchema.validate({ ...wrapper, evidence: wrapper.evidence.map((item) => item.fieldPath === 'industry' ? { ...item, value: 'Forged', contentHash: item.contentHash } : item) }, schemaContext), /evidence|值|OBSERVED/iu);
  assert.throws(() => definition.outputSchema.validate({ ...wrapper, evidence: wrapper.evidence.map((item) => item.fieldPath === 'industry' ? { ...item, observedAt: '2026-09-02T06:00:00.000Z' } : item) }, schemaContext), /observedAt|时间|evidence/iu);
});

test('company parser requires the real document location, rejects encoded or extra target paths, and safely handles 2.5k followers', async (t) => {
  const blank = new JSDOM((await readFile(FIXTURE, 'utf8')), { url: 'about:blank' });
  assert.equal(parseCompanyOverview(blank.window.document, COMPANY_URL, { observedAt: NOW }).blockedReason, 'IDENTITY_MISMATCH');
  blank.window.close();
  for (const value of [
    'https://www.linkedin.com/company/acme%2Findustrial/',
    'https://www.linkedin.com/company/acme%5Cindustrial/',
    'https://www.linkedin.com/company/acme-industrial/extra/',
  ]) assert.equal(parseCompanyOverviewSnapshot({ url: value, mainCount: 1, overviewCount: 1, companyUrl: value, fields: {} }, value, { observedAt: NOW }).blockedReason, 'TARGET_NOT_ALLOWED');
  const ctx = await context(t);
  ctx.document.querySelector('[data-field="followersCount"]').textContent = '2.5k followers';
  const result = parseCompanyOverview(ctx.document, COMPANY_URL, { observedAt: NOW });
  assert.ok(result.fields.followersCount === 2500 || result.fields.followersCount === undefined);
  assert.notEqual(result.fields.followersCount, 25);
});

test('company enter validates a stable post-navigation snapshot and cleans timeout/abort listeners', async (t) => {
  const page = await context(t);
  const raw = page.window.eval(COMPANY_READ_SCRIPT);
  const unstable = { ...raw, fields: { ...raw.fields, industry: { ...raw.fields.industry, value: 'Changed', rawValue: 'Changed' } } };
  let reads = 0;
  const stableCtx = await context(t, {
    document: undefined, url: 'https://www.linkedin.com/in/alex-chen/', timeoutMs: 40,
    webContents: Object.assign(new EventEmitter(), { session: {}, getURL: () => COMPANY_URL, executeJavaScript: async () => (reads++ === 0 ? raw : unstable) }),
    readCompany: undefined,
  });
  assert.equal((await enterCompany(stableCtx)).blockedReason, 'NO_PROGRESS');
  assert.equal(reads, 2);
  let clockTick = 0;
  const clockPage = await context(t);
  const clockRaw = clockPage.window.eval(COMPANY_READ_SCRIPT);
  const clockContents = { getURL: () => COMPANY_URL, executeJavaScript: async () => clockRaw };
  const clockResult = await enterCompany({ ...clockPage, document: undefined, webContents: clockContents, readCompany: undefined, now: undefined, clock: () => `2026-09-02T05:0${clockTick++}:00.000Z` });
  assert.equal(clockResult.status, 'OK');
  assert.equal(clockResult.company.observedAt, '2026-09-02T05:00:00.000Z');

  const timeoutEvents = new EventEmitter();
  const timeoutContents = { getURL: () => 'https://www.linkedin.com/in/alex-chen/', loadURL: () => undefined, once: timeoutEvents.once.bind(timeoutEvents), removeListener: timeoutEvents.removeListener.bind(timeoutEvents), listenerCount: timeoutEvents.listenerCount.bind(timeoutEvents) };
  const timeout = await enterCompany(await context(t, { document: undefined, webContents: timeoutContents, timeoutMs: 5 }));
  assert.equal(timeout.blockedReason, 'NO_PROGRESS');
  assert.equal(timeoutEvents.listenerCount('did-navigate'), 0);
  const abortEvents = new EventEmitter();
  const abortController = new AbortController();
  const abortContents = { getURL: () => 'https://www.linkedin.com/in/alex-chen/', loadURL: () => undefined, once: abortEvents.once.bind(abortEvents), removeListener: abortEvents.removeListener.bind(abortEvents), listenerCount: abortEvents.listenerCount.bind(abortEvents) };
  const pending = enterCompany(await context(t, { document: undefined, webContents: abortContents, signal: abortController.signal, timeoutMs: 100 }));
  abortController.abort();
  assert.equal((await pending).blockedReason, 'ABORT_ERR');
  assert.equal(abortEvents.listenerCount('did-navigate'), 0);
});
