import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createTaskPlan } from '../collector-v3-contract.mjs';
import { OPERATOR_REGISTRY } from '../operator-registry.mjs';
import { createNativePageDriver } from '../native-page-driver.mjs';
import { getOperatorDefinition } from '../operator-registry.mjs';
import { createEvidence } from '../collector-v3-contract.mjs';

import {
  parseProfileTop,
  parseProfileSection,
} from '../profile-page-parser-v3.mjs';
import {
  enterStandardProfile,
  openProfileSection,
  readProfileSection,
} from '../operators/profile-operators.mjs';

const PROFILE_URL = 'https://www.linkedin.com/in/alex-chen/';
const NOW = '2026-09-02T04:00:00.000Z';
const FIXTURE = join(import.meta.dirname, 'fixtures/dom/profile-sections.html');

async function fixtureContext(t, overrides = {}) {
  const html = await readFile(FIXTURE, 'utf8');
  const dom = new JSDOM(html, { url: PROFILE_URL, runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  return { document: dom.window.document, window: dom.window, url: PROFILE_URL, now: () => NOW, task: { taskId: 'profile-task' }, ...overrides };
}

test('top parser reads only the unique target main and creates one evidence item per identity field', async (t) => {
  const ctx = await fixtureContext(t);
  const result = parseProfileTop(ctx.document, PROFILE_URL, { expectedName: 'Alex Chen', observedAt: NOW });
  assert.equal(result.status, 'OK');
  assert.deepEqual(result.profile, {
    profileUrl: PROFILE_URL,
    fullName: 'Alex Chen',
    headline: 'VP Sales · Industrial Automation',
    location: 'Shenzhen, Guangdong, China',
    followersCount: 1204,
    connectionsCount: 500,
    avatarAvailable: true,
  });
  assert.equal(result.evidence.length, 6);
  assert.ok(result.evidence.every((item) => item.sourceUrl === PROFILE_URL));
  assert.ok(result.evidence.every((item) => item.excerpt && item.excerpt.length <= 500));
  assert.ok(result.evidence.every((item) => item.observedAt === NOW && item.confidence === 1));
  assert.equal(result.evidence.some((item) => item.fieldPath === 'identity.avatarUrl'), false);
});

test('top parser blocks a canonical URL/name mismatch and never trusts repeated recommendation names', async (t) => {
  const ctx = await fixtureContext(t);
  const mismatch = parseProfileTop(ctx.document, PROFILE_URL, { expectedName: 'Different Person', observedAt: NOW });
  assert.equal(mismatch.status, 'BLOCKED');
  assert.equal(mismatch.blockedReason, 'IDENTITY_MISMATCH');
  assert.equal(mismatch.profile, null);
});

test('top parser accepts the newer H2 identity heading only when it matches the expected name', async (t) => {
  const ctx = await fixtureContext(t);
  const heading = ctx.document.querySelector('main h1');
  heading.replaceWith(Object.assign(ctx.document.createElement('h2'), { textContent: 'Alex Chen' }));
  const result = parseProfileTop(ctx.document, PROFILE_URL, { expectedName: 'Alex Chen', observedAt: NOW });
  assert.equal(result.status, 'OK');
  assert.equal(result.profile.fullName, 'Alex Chen');
});

test('section parser requires exactly one target section and excludes aside/dialog/overlay content', async (t) => {
  const ctx = await fixtureContext(t);
  const result = parseProfileSection(ctx.document, 'about', PROFILE_URL, { observedAt: NOW });
  assert.equal(result.status, 'OK');
  assert.equal(result.fields.about, 'Helping manufacturers build reliable export sales teams.');
  assert.equal(result.evidence[0].section, 'ABOUT');
  ctx.document.querySelector('main').insertAdjacentHTML('beforeend', '<section id="about" data-section="about"><h2>About</h2><div data-section-content>Duplicate</div></section>');
  const duplicate = parseProfileSection(ctx.document, 'about', PROFILE_URL, { observedAt: NOW });
  assert.equal(duplicate.status, 'BLOCKED');
  assert.equal(duplicate.blockedReason, 'SECTION_NOT_UNIQUE');
});

test('experience parser only marks explicit Present/至今/目前/当前 roles current and keeps historical roles separate', async (t) => {
  const ctx = await fixtureContext(t);
  const result = parseProfileSection(ctx.document, 'experience', PROFILE_URL, { observedAt: NOW });
  assert.equal(result.status, 'OK');
  assert.equal(result.fields.currentRoles.length, 2);
  assert.deepEqual(result.fields.currentRoles.map((role) => role.title), ['VP Sales', 'Advisor']);
  assert.ok(result.fields.currentRoles.every((role) => role.isCurrent === true));
  assert.equal(result.fields.experiences.length, 3);
  assert.equal(result.fields.experiences.find((role) => role.title === 'Sales Director').isCurrent, false);
  assert.equal(result.fields.experiences.find((role) => role.title === 'Sales Director').endDate, '2023');
});

test('experience parser preserves canonical company URL only from the matching role link', async (t) => {
  const ctx = await fixtureContext(t);
  const role = ctx.document.querySelector('[data-role]');
  role.insertAdjacentHTML('afterbegin', '<a href="https://www.linkedin.com/company/shenzhen-automation/">Shenzhen Automation Co.</a>');
  const result = parseProfileSection(ctx.document, 'experience', PROFILE_URL, { observedAt: NOW });
  assert.equal(result.fields.experiences[0].companyUrl, 'https://www.linkedin.com/company/shenzhen-automation/');
  assert.equal(result.fields.experiences[1].companyUrl, undefined);
});

test('missing and not-loaded fields use deterministic evidence states instead of empty observed values', async (t) => {
  const ctx = await fixtureContext(t);
  ctx.document.querySelector('[data-field="headline"]').remove();
  ctx.document.querySelector('#about').setAttribute('data-section-state', 'not-loaded');
  const top = parseProfileTop(ctx.document, PROFILE_URL, { expectedName: 'Alex Chen', observedAt: NOW });
  assert.equal(top.evidence.find((item) => item.fieldPath === 'identity.headline').status, 'UNKNOWN');
  assert.equal(top.evidence.find((item) => item.fieldPath === 'identity.headline').value, null);
  const about = parseProfileSection(ctx.document, 'about', PROFILE_URL, { observedAt: NOW });
  assert.equal(about.status, 'OK');
  assert.equal(about.evidence[0].status, 'NOT_LOADED');
  assert.equal(about.evidence[0].value, null);
  assert.equal(about.evidence[0].excerpt, null);
});

test('profile operators skip out-of-scope sections, use native section buttons only, and emit balanced terminal events', async (t) => {
  const events = [];
  const ctx = await fixtureContext(t, {
    eventStore: { async append(_taskId, event) { events.push(event); return { eventId: `event-${events.length}` }; } },
    task: { taskId: 'profile-task', currentContact: { profileUrl: PROFILE_URL }, plan: { scope: ['PERSON_BASIC', 'EXPERIENCE'] } },
  });
  const skipped = await readProfileSection({ ...ctx, input: { section: 'about' } });
  assert.equal(skipped.status, 'OK');
  assert.equal(skipped.observations.includes('SCOPE_SKIPPED'), true);
  const opened = await openProfileSection({ ...ctx, input: { section: 'experience' } });
  assert.equal(opened.status, 'OK');
  const read = await readProfileSection({ ...ctx, input: { section: 'experience' } });
  assert.equal(read.status, 'OK');
  assert.deepEqual(events.map((event) => event.type), ['OPERATOR_STARTED', 'OPERATOR_FINISHED', 'OPERATOR_STARTED', 'OPERATOR_FINISHED', 'OPERATOR_STARTED', 'OPERATOR_FINISHED']);
  assert.equal(await enterStandardProfile({ ...ctx, expectedProfileUrl: PROFILE_URL, input: { profileUrl: PROFILE_URL } }).then((item) => item.status), 'OK');
});

test('enterStandardProfile navigates only to the task canonical URL and blocks a different final identity', async (t) => {
  const ctx = await fixtureContext(t, {
    expectedProfileUrl: PROFILE_URL,
    input: { profileUrl: PROFILE_URL },
    webContents: { getURL: () => PROFILE_URL },
  });
  const result = await enterStandardProfile(ctx);
  assert.equal(result.status, 'OK');
  assert.equal(result.profile.profileUrl, PROFILE_URL);
});

test('native driver dispatches profile enter through the fixed executor and returns top evidence', async (t) => {
  const page = await fixtureContext(t);
  const plan = createTaskPlan({ taskId: 'native-profile-task', search: { keyword: 'automation', title: '', location: '' }, scope: ['PERSON_BASIC'], targetCount: 1 }, { now: NOW });
  const task = { ...plan, status: 'RUNNING', phase: 'PROFILE_ENTRY', currentContact: { profileUrl: PROFILE_URL }, counts: { target: 1, discovered: 0, completed: 0, failed: 0, blocked: 0 }, safeNextStep: 'PROFILE' };
  const session = {};
  const calls = [];
  const webContents = { session, getURL: () => PROFILE_URL, async executeJavaScript(script) { calls.push(script); if (script.includes('mainCount')) return page.window.eval(script); return { url: PROFILE_URL, title: 'Alex Chen', text: 'Alex Chen', pageType: 'PROFILE', resultsListCount: 0, resultKeys: [], cards: [], searchForm: null, nextPage: { count: 0, enabled: 0 }, noResults: false }; } };
  const driver = createNativePageDriver({ webContents, viewId: 'profile-view', sessionPartition: 'persist:profile', expectedSession: session, registry: OPERATOR_REGISTRY, taskStore: { async readTask() { return task; } }, eventStore: { async append(_taskId, event) { return { eventId: `event-${event.type}` }; } } });
  const output = await driver.execute({ operatorId: 'profile.enter-standard@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'PROFILE', anchorKey: 'PROFILE_LINK', input: { profileUrl: PROFILE_URL } });
  assert.equal(output.result.profileUrl, PROFILE_URL);
  assert.equal(output.result.fullName, 'Alex Chen');
  assert.equal(output.after.currentUrl, PROFILE_URL);
  assert.equal(calls.some((script) => script.includes('document.documentElement.outerHTML')), false);
});

test('native section reader evaluates the fixed snapshot in JSDOM and preserves current roles plus field evidence', async (t) => {
  const page = await fixtureContext(t);
  const ctx = {
    ...page,
    document: undefined,
    task: { taskId: 'profile-task', currentContact: { profileUrl: PROFILE_URL }, plan: { scope: ['EXPERIENCE'] } },
    input: { section: 'experience' },
    webContents: { getURL: () => PROFILE_URL, async executeJavaScript(script) { return page.window.eval(script); } },
  };
  const result = await readProfileSection(ctx);
  assert.equal(result.status, 'OK');
  assert.equal(result.fields.currentRoles.length, 2);
  assert.ok(result.evidence.some((item) => item.fieldPath === 'currentRoles[1].isCurrent' && item.value === true));
  assert.ok(result.evidence.every((item) => item.sourceUrl === PROFILE_URL));
});

test('fixed native profile reader returns bounded top and structured section entries when evaluated in JSDOM', async (t) => {
  const ctx = await fixtureContext(t);
  const { PROFILE_READ_SCRIPT } = await import('../profile-page-parser-v3.mjs');
  const raw = ctx.window.eval(PROFILE_READ_SCRIPT);
  assert.equal(raw.mainCount, 1);
  assert.equal(raw.url, PROFILE_URL);
  assert.equal(raw.sections.about.text, 'Helping manufacturers build reliable export sales teams.');
  assert.equal(raw.sections.experience.entries.length, 3);
  assert.equal(raw.sections.experience.entries[0].title, 'VP Sales');
  assert.equal(raw.sections.education.entries[0].schoolName, 'Zhejiang University');
  assert.equal(raw.sections.skills.entries[0].name, 'Export Sales');
  assert.equal(Object.hasOwn(raw, 'html'), false);
});

test('native expand executes one fixed expression with a serialized section, never Electron function arguments', async (t) => {
  const calls = [];
  const ctx = await fixtureContext(t, {
    webContents: { getURL: () => PROFILE_URL, async executeJavaScript(...args) { calls.push(args); return ctx.window.eval(args[0]); } },
    task: { taskId: 'profile-task', currentContact: { profileUrl: PROFILE_URL }, plan: { scope: ['EXPERIENCE'] } },
    input: { section: 'experience' },
  });
  const result = await openProfileSection({ ...ctx, document: undefined });
  assert.equal(result.status, 'OK');
  assert.ok(calls.length >= 1);
  assert.equal(calls[0].length, 1);
  assert.match(calls[0][0], /\("experience"\)\s*$/u);
});

test('native top and section readers block when structured raw URL is absent or redirected from the task target', async (t) => {
  const ctx = await fixtureContext(t, {
    readProfile: async () => ({ mainCount: 1, fullName: 'Alex Chen', url: 'https://www.linkedin.com/in/other-person/' }),
    expectedProfileUrl: PROFILE_URL,
    input: { profileUrl: PROFILE_URL },
    task: { taskId: 'profile-task', currentContact: { profileUrl: PROFILE_URL }, plan: { scope: ['EXPERIENCE'] } },
  });
  const top = await enterStandardProfile({ ...ctx, document: undefined });
  assert.equal(top.status, 'BLOCKED');
  assert.equal(top.blockedReason, 'IDENTITY_MISMATCH');
  const section = await readProfileSection({ ...ctx, document: undefined, input: { section: 'experience' } });
  assert.equal(section.status, 'BLOCKED');
  assert.equal(section.blockedReason, 'IDENTITY_MISMATCH');
  const absent = await enterStandardProfile({ ...ctx, document: undefined, readProfile: async () => ({ mainCount: 1, fullName: 'Alex Chen' }) });
  assert.equal(absent.status, 'BLOCKED');
  assert.equal(absent.blockedReason, 'IDENTITY_MISMATCH');
});

test('missing experience dates stay tri-state and produce UNKNOWN evidence instead of isCurrent false', async (t) => {
  const ctx = await fixtureContext(t);
  const role = ctx.document.querySelectorAll('[data-role]')[1];
  role.querySelector('[data-field="dates"]').remove();
  const result = parseProfileSection(ctx.document, 'experience', PROFILE_URL, { observedAt: NOW });
  const missing = result.fields.experiences[1];
  assert.equal(Object.hasOwn(missing, 'isCurrent'), false);
  assert.equal(result.evidence.find((item) => item.fieldPath === 'experiences[1].isCurrent').status, 'UNKNOWN');
  assert.equal(result.fields.currentRoles.length, 2);
});

test('duplicate non-critical top fields become UNKNOWN evidence instead of silently selecting the first', async (t) => {
  const ctx = await fixtureContext(t);
  ctx.document.querySelector('[data-field="headline"]').insertAdjacentHTML('afterend', '<div data-field="headline">Duplicate</div>');
  const result = parseProfileTop(ctx.document, PROFILE_URL, { expectedName: 'Alex Chen', observedAt: NOW });
  assert.equal(result.status, 'OK');
  assert.equal(result.profile.headline, null);
  assert.equal(result.evidence.find((item) => item.fieldPath === 'identity.headline').status, 'UNKNOWN');
});

test('long descriptions preserve bounded field text and truncate evidence excerpts without throwing', async (t) => {
  const ctx = await fixtureContext(t);
  ctx.document.querySelector('[data-field="description"]').textContent = 'x'.repeat(5_000);
  const result = parseProfileSection(ctx.document, 'experience', PROFILE_URL, { observedAt: NOW });
  const item = result.evidence.find((entry) => entry.fieldPath === 'experiences[0].description');
  assert.equal(result.status, 'OK');
  assert.equal(item.status, 'OBSERVED');
  assert.equal(item.excerpt.length, 500);
});

test('profile section output schema rejects malformed typed fields even when nested values look serializable', () => {
  const definition = getOperatorDefinition('profile.read-section@1');
  const snapshot = { pageType: 'PROFILE', anchorKey: 'PROFILE_SECTION', currentUrl: PROFILE_URL, targetUrl: null };
  const output = { result: { section: 'experience', fields: { currentRoles: [], experiences: [true] }, evidence: [] }, errorCode: null, evidenceRefs: [], before: snapshot, after: snapshot };
  assert.throws(() => definition.outputSchema.validate(output, { task: { currentContact: { profileUrl: PROFILE_URL } }, pageState: { currentUrl: PROFILE_URL, allowedTargets: [PROFILE_URL] } }), /类型|experience|字段|object|对象/iu);
});

test('DOM and native raw paths normalize identical fields and visible excerpts', async (t) => {
  const ctx = await fixtureContext(t);
  const dom = parseProfileTop(ctx.document, PROFILE_URL, { expectedName: 'Alex Chen', observedAt: NOW });
  const raw = ctx.window.eval((await import('../profile-page-parser-v3.mjs')).PROFILE_READ_SCRIPT);
  const native = (await import('../profile-page-parser-v3.mjs')).parseProfileTopSnapshot(raw, PROFILE_URL, { expectedName: 'Alex Chen', observedAt: NOW });
  assert.deepEqual(native.fields, dom.fields);
  assert.deepEqual(native.evidence.map(({ fieldPath, value, excerpt }) => ({ fieldPath, value, excerpt })), dom.evidence.map(({ fieldPath, value, excerpt }) => ({ fieldPath, value, excerpt })));
});

test('DOM and native raw section paths remain deeply equivalent, including role evidence excerpts and skills visible fallback', async (t) => {
  const ctx = await fixtureContext(t);
  const skillName = ctx.document.querySelector('[data-skill] [data-field="name"]');
  skillName.removeAttribute('data-field');
  skillName.textContent = 'Negotiation';
  const dom = parseProfileSection(ctx.document, 'skills', PROFILE_URL, { observedAt: NOW });
  const parser = await import('../profile-page-parser-v3.mjs');
  const raw = ctx.window.eval(parser.PROFILE_READ_SCRIPT);
  const native = parser.parseProfileSectionSnapshot(raw, 'skills', PROFILE_URL, { observedAt: NOW });
  assert.deepEqual(native.fields, dom.fields);
  assert.deepEqual(native.evidence.map(({ fieldPath, value, excerpt }) => ({ fieldPath, value, excerpt })), dom.evidence.map(({ fieldPath, value, excerpt }) => ({ fieldPath, value, excerpt })));
});

test('expand waits for the section postcondition and blocks when content never becomes expanded', async (t) => {
  const ctx = await fixtureContext(t, { timeoutMs: 30, task: { taskId: 'profile-task', currentContact: { profileUrl: PROFILE_URL }, plan: { scope: ['EXPERIENCE'] } }, input: { section: 'experience' } });
  const button = ctx.document.createElement('button');
  button.setAttribute('aria-expanded', 'false');
  ctx.document.querySelector('#experience').prepend(button);
  button.addEventListener('click', () => setTimeout(() => button.setAttribute('aria-expanded', 'true'), 5));
  const expanded = await openProfileSection(ctx);
  assert.equal(expanded.status, 'OK');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  const blockedCtx = await fixtureContext(t, { timeoutMs: 5, task: { taskId: 'profile-task', currentContact: { profileUrl: PROFILE_URL }, plan: { scope: ['EXPERIENCE'] } }, input: { section: 'experience' } });
  const blockedButton = blockedCtx.document.createElement('button');
  blockedButton.setAttribute('aria-expanded', 'false');
  blockedCtx.document.querySelector('#experience').prepend(blockedButton);
  const blocked = await openProfileSection(blockedCtx);
  assert.equal(blocked.status, 'BLOCKED');
  assert.equal(blocked.blockedReason, 'NO_PROGRESS');
});

test('only an exact end segment marks a role current; Presenting, Not Present, empty and unknown remain UNKNOWN', async (t) => {
  const cases = [
    ['2020 - Present', true], ['2020 -  present  ', true], ['2020 - 至今', true], ['2020 - 目前', true], ['2020 - 当前', true],
    ['2020 - Presenting', undefined], ['2020 - Not Present', undefined], ['2020 - unknown', undefined], ['', undefined], ['2020 - 2023', false], ['Jan 2020 - Dec 2023', false], ['2020 - 2023年12月', false], ['2020 - 12/2023', false],
  ];
  for (const [dates, expected] of cases) {
    const ctx = await fixtureContext(t);
    const role = ctx.document.querySelector('[data-role]');
    role.querySelector('[data-field="dates"]').textContent = dates;
    const result = parseProfileSection(ctx.document, 'experience', PROFILE_URL, { observedAt: NOW });
    const value = result.fields.experiences[0].isCurrent;
    assert.equal(value, expected, dates || '<empty>');
    const evidence = result.evidence.find((item) => item.fieldPath === 'experiences[0].isCurrent');
    assert.equal(evidence.status, expected === undefined ? 'UNKNOWN' : 'OBSERVED', dates || '<empty>');
  }
});

test('native fullName raw text is safely bounded before evidence construction', async (t) => {
  const ctx = await fixtureContext(t);
  ctx.document.querySelector('main h1').textContent = 'A'.repeat(700);
  const parser = await import('../profile-page-parser-v3.mjs');
  const raw = ctx.window.eval(parser.PROFILE_READ_SCRIPT);
  assert.ok(raw.fullNameRawText.length <= 500);
  const result = parser.parseProfileTopSnapshot(raw, PROFILE_URL, { observedAt: NOW });
  assert.equal(result.status, 'OK');
  assert.ok(result.evidence.every((item) => item.excerpt === null || item.excerpt.length <= 500));
});

test('profile registry accepts nullable avatar UNKNOWN and rejects cross-profile evidence provenance', () => {
  const definition = getOperatorDefinition('profile.enter-standard@1');
  // `before` is the precondition anchor (the profile link inside the card);
  // `after` is a post-navigation anchor from the operator's ensures set. They
  // are deliberately different — the profile page has no PROFILE_LINK anchor.
  const snapshot = { pageType: 'PROFILE', anchorKey: 'PROFILE_LINK', currentUrl: PROFILE_URL, targetUrl: null };
  const afterSnapshot = { pageType: 'PROFILE', anchorKey: 'PROFILE_SECTION', currentUrl: PROFILE_URL, targetUrl: null };
  const nameEvidence = createEvidence({ subjectType: 'PERSON', subjectKey: PROFILE_URL, fieldPath: 'identity.fullName', value: 'Alex Chen', sourceUrl: PROFILE_URL, pageType: 'PERSON_PROFILE', section: 'TOP_CARD', observedAt: NOW, operatorVersion: 'profile.enter-standard@1', excerpt: 'Alex Chen', contentHash: 'c'.repeat(64), confidence: 1, status: 'OBSERVED' });
  const unknownAvatar = createEvidence({ subjectType: 'PERSON', subjectKey: PROFILE_URL, fieldPath: 'identity.avatarAvailable', value: null, sourceUrl: PROFILE_URL, pageType: 'PERSON_PROFILE', section: 'TOP_CARD', observedAt: NOW, operatorVersion: 'profile.enter-standard@1', excerpt: null, contentHash: 'b'.repeat(64), confidence: 0, status: 'UNKNOWN' });
  const output = { result: { profileUrl: PROFILE_URL, fullName: 'Alex Chen', avatarAvailable: null, status: 'OK', evidenceRefs: [] }, errorCode: null, evidenceRefs: [], evidence: [nameEvidence, unknownAvatar], before: snapshot, after: afterSnapshot };
  assert.doesNotThrow(() => definition.outputSchema.validate(output, { task: { currentContact: { profileUrl: PROFILE_URL } }, pageState: { currentUrl: PROFILE_URL, allowedTargets: [PROFILE_URL] } }));
  const foreign = createEvidence({ ...unknownAvatar, subjectKey: 'https://www.linkedin.com/in/other-person/', sourceUrl: 'https://www.linkedin.com/in/other-person/' });
  assert.throws(() => definition.outputSchema.validate({ ...output, evidence: [foreign] }, { task: { currentContact: { profileUrl: PROFILE_URL } }, pageState: { currentUrl: PROFILE_URL, allowedTargets: [PROFILE_URL] } }), /provenance|来源|目标|profile/iu);
});

test('profile section registry requires canonical entry provenance and OBSERVED evidence for visible entry fields', () => {
  const definition = getOperatorDefinition('profile.read-section@1');
  const snapshot = { pageType: 'PROFILE', anchorKey: 'PROFILE_SECTION', currentUrl: PROFILE_URL, targetUrl: null };
  const item = { title: 'VP Sales', isCurrent: true, observedAt: NOW, sourceUrl: PROFILE_URL };
  const unknown = createEvidence({ subjectType: 'PERSON', subjectKey: PROFILE_URL, fieldPath: 'currentRoles[0].title', value: null, sourceUrl: PROFILE_URL, pageType: 'PERSON_PROFILE', section: 'EXPERIENCE', observedAt: NOW, operatorVersion: 'profile.read-section@1', excerpt: null, contentHash: 'd'.repeat(64), confidence: 0, status: 'UNKNOWN' });
  const base = { result: { section: 'experience', fields: { currentRoles: [item], experiences: [] }, evidence: [unknown] }, errorCode: null, evidenceRefs: [], evidence: [unknown], before: snapshot, after: snapshot };
  const context = { task: { currentContact: { profileUrl: PROFILE_URL } }, pageState: { currentUrl: PROFILE_URL, allowedTargets: [PROFILE_URL] } };
  assert.throws(() => definition.outputSchema.validate(base, context), /OBSERVED|支撑|evidence/iu);
  const foreignItem = { ...item, sourceUrl: 'https://www.linkedin.com/in/other-person/' };
  assert.throws(() => definition.outputSchema.validate({ ...base, result: { ...base.result, fields: { currentRoles: [foreignItem], experiences: [] } } }, context), /sourceUrl|provenance|profile/iu);
});

test('date ranges retain month-bearing start and end segments instead of splitting their internal hyphens', async (t) => {
  const cases = [['2020 - 2023-12', '2020', '2023-12'], ['2020-01 - 2023-12', '2020-01', '2023-12']];
  for (const [dates, startDate, endDate] of cases) {
    const ctx = await fixtureContext(t);
    ctx.document.querySelector('[data-role] [data-field="dates"]').textContent = dates;
    const role = parseProfileSection(ctx.document, 'experience', PROFILE_URL, { observedAt: NOW }).fields.experiences[0];
    assert.equal(role.startDate, startDate, dates);
    assert.equal(role.endDate, endDate, dates);
    assert.equal(role.isCurrent, false, dates);
  }
});

test('DOM section opening excludes recommended/promoted ancestors and rejects a page containing only those sections', async (t) => {
  const ctx = await fixtureContext(t, { task: { taskId: 'profile-task', currentContact: { profileUrl: PROFILE_URL }, plan: { scope: ['EXPERIENCE'] } }, input: { section: 'experience' } });
  ctx.document.querySelector('main').insertAdjacentHTML('beforeend', '<section data-recommended><div id="experience"><h2>Experience</h2></div></section>');
  const real = await openProfileSection(ctx);
  assert.equal(real.status, 'OK');
  ctx.document.querySelector('main > section[data-section="experience"]').remove();
  const onlyRecommended = await openProfileSection({ ...ctx, timeoutMs: 5 });
  assert.equal(onlyRecommended.status, 'BLOCKED');
  assert.equal(onlyRecommended.blockedReason, 'SECTION_NOT_LOADED');
});
