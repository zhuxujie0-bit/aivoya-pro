import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { createTaskPlan } from '../collector-v3-contract.mjs';
import { getOperatorDefinition, OPERATOR_REGISTRY, validateOperatorInvocation } from '../operator-registry.mjs';
import { createEvidence } from '../collector-v3-contract.mjs';
import {
  parseProfileContactInfo,
  parseProfileContactInfoSnapshot,
  parseProfileActivity,
  parseProfileActivitySnapshot,
  CONTACT_INFO_READ_SCRIPT,
  ACTIVITY_READ_SCRIPT,
} from '../profile-page-parser-v3.mjs';
import {
  CONTACT_OPEN_SCRIPT,
  ACTIVITY_OPEN_SCRIPT,
  openContactInfo,
  readContactInfo,
  openActivity,
  readActivity,
} from '../operators/contact-activity-operators.mjs';
import { createNativePageDriver } from '../native-page-driver.mjs';

const PROFILE_URL = 'https://www.linkedin.com/in/alex-chen/';
const NOW = '2026-09-02T05:00:00.000Z';
const CONTACT_FIXTURE = join(import.meta.dirname, 'fixtures/dom/profile-contact-info.html');
const ACTIVITY_FIXTURE = join(import.meta.dirname, 'fixtures/dom/profile-activity.html');

async function context(t, fixture, overrides = {}) {
  const html = await readFile(fixture, 'utf8');
  const dom = new JSDOM(html, { url: PROFILE_URL, runScripts: 'dangerously' });
  t.after(() => dom.window.close());
  return { document: dom.window.document, window: dom.window, url: PROFILE_URL, now: () => NOW, timeoutMs: 30, task: { taskId: 'contact-activity-task', currentContact: { profileUrl: PROFILE_URL }, plan: { scope: ['CONTACTS', 'ACTIVITIES'], activityLimit: 3 } }, ...overrides };
}

test('contact parser reads only visible unique contact view and emits typed evidence', async (t) => {
  const ctx = await context(t, CONTACT_FIXTURE);
  ctx.document.querySelector('main [data-contact-info-dialog]').setAttribute('aria-hidden', 'false');
  const result = parseProfileContactInfo(ctx.document, PROFILE_URL, { observedAt: NOW });
  assert.equal(result.status, 'OK');
  assert.deepEqual(result.fields.contacts.map(({ type, value }) => ({ type, value })), [
    { type: 'email', value: 'alex.chen@example.com' },
    { type: 'phone', value: '+86 138 0000 0000' },
    { type: 'website', value: 'https://example.com/about' },
  ]);
  assert.deepEqual(result.evidence.map(({ fieldPath, status, section, operatorVersion }) => ({ fieldPath, status, section, operatorVersion })), [
    { fieldPath: 'contacts.email', status: 'OBSERVED', section: 'CONTACT_INFO', operatorVersion: 'profile.read-contact-info@1' },
    { fieldPath: 'contacts.phone', status: 'OBSERVED', section: 'CONTACT_INFO', operatorVersion: 'profile.read-contact-info@1' },
    { fieldPath: 'contacts.website', status: 'OBSERVED', section: 'CONTACT_INFO', operatorVersion: 'profile.read-contact-info@1' },
  ]);
  assert.ok(result.evidence.every((item) => item.subjectKey === PROFILE_URL && item.sourceUrl === PROFILE_URL && item.observedAt === NOW && item.excerpt.length <= 500));
});

test('contact parser distinguishes explicit not-public/not-loaded/unknown and never reads hidden or duplicate values', async (t) => {
  const ctx = await context(t, CONTACT_FIXTURE);
  const dialog = ctx.document.querySelector('main [data-contact-info-dialog]');
  dialog.setAttribute('aria-hidden', 'false');
  dialog.querySelector('[data-contact-type="phone"]').remove();
  dialog.setAttribute('data-contact-phone-state', 'not-public');
  dialog.querySelector('[data-contact-type="website"]').style.visibility = 'hidden';
  dialog.insertAdjacentHTML('beforeend', '<div data-contact-type="email"><span data-contact-value>other@example.com</span></div>');
  const result = parseProfileContactInfo(ctx.document, PROFILE_URL, { observedAt: NOW });
  assert.deepEqual(result.fields.contacts.map((item) => item.type), []);
  assert.equal(result.evidence.find((item) => item.fieldPath === 'contacts.phone').status, 'NOT_PUBLIC');
  assert.equal(result.evidence.find((item) => item.fieldPath === 'contacts.website').status, 'UNKNOWN');
  assert.equal(result.evidence.find((item) => item.fieldPath === 'contacts.email').status, 'UNKNOWN');
});

test('contact parser blocks identity mismatch and challenge pages', async (t) => {
  const mismatch = await context(t, CONTACT_FIXTURE);
  mismatch.document.querySelector('main [data-contact-info-dialog]').setAttribute('aria-hidden', 'false');
  mismatch.document.querySelector('main [data-contact-info-dialog]').setAttribute('data-profile-url', 'https://www.linkedin.com/in/other-person/');
  assert.equal(parseProfileContactInfo(mismatch.document, PROFILE_URL, { observedAt: NOW }).blockedReason, 'IDENTITY_MISMATCH');
  const challenge = await context(t, CONTACT_FIXTURE);
  challenge.document.body.insertAdjacentHTML('afterbegin', '<div data-security-challenge>checkpoint</div>');
  const result = parseProfileContactInfo(challenge.document, PROFILE_URL, { observedAt: NOW });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'CAPTCHA_REQUIRED');
});

test('activity parser reads visible activities with strict 0/3/5 limits and excludes promoted content', async (t) => {
  const ctx = await context(t, ACTIVITY_FIXTURE);
  ctx.document.querySelector('main [data-activity-panel]').setAttribute('aria-hidden', 'false');
  const three = parseProfileActivity(ctx.document, PROFILE_URL, { limit: 3, observedAt: NOW });
  assert.equal(three.status, 'OK');
  assert.equal(three.fields.activities.length, 3);
  assert.equal(three.fields.activities[0].type, 'POST');
  assert.equal(three.fields.activities[0].likeCount, 12);
  assert.ok(three.evidence.every((item) => item.subjectType === 'ACTIVITY' && item.sourceUrl === PROFILE_URL));
  assert.equal(parseProfileActivity(ctx.document, PROFILE_URL, { limit: 0, observedAt: NOW }).fields.activities.length, 0);
  assert.equal(parseProfileActivity(ctx.document, PROFILE_URL, { limit: 5, observedAt: NOW }).fields.activities.length, 3);
  assert.throws(() => parseProfileActivity(ctx.document, PROFILE_URL, { limit: 6, observedAt: NOW }), /limit|上限/iu);
});

test('activity parser records unknown fields and blocks absent identity/challenge', async (t) => {
  const ctx = await context(t, ACTIVITY_FIXTURE);
  ctx.document.querySelector('main [data-activity-panel]').setAttribute('aria-hidden', 'false');
  ctx.document.querySelector('main [data-activity]').querySelector('[data-field="publishedAt"]').remove();
  const result = parseProfileActivity(ctx.document, PROFILE_URL, { limit: 1, observedAt: NOW });
  assert.equal(result.evidence.find((item) => item.fieldPath === 'activities[0].publishedAt').status, 'UNKNOWN');
  assert.equal(result.fields.activities[0].publishedAt, undefined);
  const blocked = await context(t, ACTIVITY_FIXTURE);
  blocked.document.body.insertAdjacentHTML('afterbegin', '<div data-checkpoint>checkpoint</div>');
  assert.equal(parseProfileActivity(blocked.document, PROFILE_URL, { limit: 3, observedAt: NOW }).blockedReason, 'CAPTCHA_REQUIRED');
});

test('native snapshots preserve challenge and missing-or-ambiguous view states', () => {
  const contactBlocked = parseProfileContactInfoSnapshot({
    url: PROFILE_URL, mainCount: 1, dialogCount: 1, profileUrl: PROFILE_URL, contacts: [], states: {}, challenge: true,
  }, PROFILE_URL, { observedAt: NOW });
  assert.equal(contactBlocked.status, 'BLOCKED');
  assert.equal(contactBlocked.blockedReason, 'CAPTCHA_REQUIRED');

  const contactNotOpen = parseProfileContactInfoSnapshot({
    url: PROFILE_URL, mainCount: 1, dialogCount: 0, profileUrl: null, contacts: [], states: {},
  }, PROFILE_URL, { observedAt: NOW });
  assert.equal(contactNotOpen.status, 'BLOCKED');
  assert.equal(contactNotOpen.blockedReason, 'CONTACT_INFO_NOT_OPEN');

  const activityNotLoaded = parseProfileActivitySnapshot({
    url: PROFILE_URL, mainCount: 1, activityListCount: 0, activities: [],
  }, PROFILE_URL, { limit: 3, observedAt: NOW });
  assert.equal(activityNotLoaded.status, 'OK');
  assert.equal(activityNotLoaded.evidence[0].status, 'NOT_LOADED');

  const activityAmbiguous = parseProfileActivitySnapshot({
    url: PROFILE_URL, mainCount: 1, activityListCount: 2, activities: [],
  }, PROFILE_URL, { limit: 3, observedAt: NOW });
  assert.equal(activityAmbiguous.status, 'OK');
  assert.equal(activityAmbiguous.evidence[0].status, 'UNKNOWN');
});

test('open contact and activity refuse to act on a security challenge', async (t) => {
  const contact = await context(t, CONTACT_FIXTURE, { input: {} });
  contact.document.body.insertAdjacentHTML('afterbegin', '<div data-security-challenge>checkpoint</div>');
  assert.equal((await openContactInfo(contact)).blockedReason, 'CAPTCHA_REQUIRED');
  assert.equal(contact.document.querySelector('main [data-contact-info-dialog]').getAttribute('aria-hidden'), 'true');

  const activity = await context(t, ACTIVITY_FIXTURE, { input: { limit: 3 } });
  activity.document.body.insertAdjacentHTML('afterbegin', '<div data-security-challenge>checkpoint</div>');
  assert.equal((await openActivity(activity)).blockedReason, 'CAPTCHA_REQUIRED');
  assert.equal(activity.document.querySelector('main [data-activity-panel]').getAttribute('aria-hidden'), 'true');
});

test('native contact snapshot does not silently choose a duplicate type', () => {
  const result = parseProfileContactInfoSnapshot({
    url: PROFILE_URL, mainCount: 1, dialogCount: 1, profileUrl: PROFILE_URL,
    contacts: [
      { type: 'email', value: 'first@example.com' },
      { type: 'email', value: 'second@example.com' },
    ], states: {},
  }, PROFILE_URL, { observedAt: NOW });
  assert.deepEqual(result.fields.contacts, []);
  assert.equal(result.evidence.find((item) => item.fieldPath === 'contacts.email').status, 'UNKNOWN');
});

test('open triggers exclude hidden ancestors and excluded containers in DOM and native paths', async (t) => {
  for (const [name, applyHidden] of [
    ['hidden', (node) => { node.hidden = true; }],
    ['aria-hidden', (node) => node.setAttribute('aria-hidden', 'true')],
    ['display-none', (node) => { node.style.display = 'none'; }],
    ['visibility-hidden', (node) => { node.style.visibility = 'hidden'; }],
  ]) {
    const contact = await context(t, CONTACT_FIXTURE, { input: {} });
    applyHidden(contact.document.querySelector('[data-contact-info-trigger]'));
    assert.equal((await openContactInfo(contact)).blockedReason, 'CONTACT_INFO_TRIGGER_NOT_LOADED', name);
    const activity = await context(t, ACTIVITY_FIXTURE, { input: { limit: 3 } });
    applyHidden(activity.document.querySelector('[data-activity-trigger]'));
    assert.equal((await openActivity(activity)).blockedReason, 'ACTIVITY_TRIGGER_NOT_LOADED', name);
  }
  const native = await context(t, CONTACT_FIXTURE);
  native.document.querySelector('[data-contact-info-trigger]').parentElement.setAttribute('aria-hidden', 'true');
  assert.equal(native.window.eval(CONTACT_OPEN_SCRIPT).reason, 'CONTACT_INFO_TRIGGER_NOT_LOADED');
  const excluded = await context(t, ACTIVITY_FIXTURE, { input: { limit: 3 } });
  excluded.document.querySelector('[data-activity-trigger]').parentElement.setAttribute('data-sponsored', 'true');
  assert.equal(excluded.window.eval(ACTIVITY_OPEN_SCRIPT).reason, 'ACTIVITY_TRIGGER_NOT_LOADED');
  const selfExcluded = await context(t, CONTACT_FIXTURE, { input: {} });
  selfExcluded.document.querySelector('main [data-contact-info-trigger]').setAttribute('data-sponsored', 'true');
  assert.equal((await openContactInfo(selfExcluded)).blockedReason, 'CONTACT_INFO_TRIGGER_NOT_LOADED');
  assert.equal(selfExcluded.window.eval(CONTACT_OPEN_SCRIPT).reason, 'CONTACT_INFO_TRIGGER_NOT_LOADED');
});

test('open postconditions require a unique current-profile contact dialog or activity list', async (t) => {
  const contact = await context(t, CONTACT_FIXTURE, { input: {} });
  contact.document.querySelector('main [data-contact-info-dialog]').setAttribute('data-profile-url', 'https://www.linkedin.com/in/other-person/');
  assert.equal((await openContactInfo(contact)).blockedReason, 'IDENTITY_MISMATCH');

  const activity = await context(t, ACTIVITY_FIXTURE, { input: { limit: 3 } });
  activity.document.querySelector('main [data-activity-list]').setAttribute('data-profile-url', 'https://www.linkedin.com/in/other-person/');
  assert.equal((await openActivity(activity)).blockedReason, 'IDENTITY_MISMATCH');

  const nativeContact = await context(t, CONTACT_FIXTURE, { input: {} });
  nativeContact.document.querySelector('main [data-contact-info-dialog]').setAttribute('data-profile-url', 'https://www.linkedin.com/in/other-person/');
  const nativeContactResult = await openContactInfo({ ...nativeContact, document: undefined, webContents: { executeJavaScript: async (script) => nativeContact.window.eval(script), getURL: () => PROFILE_URL } });
  assert.equal(nativeContactResult.blockedReason, 'IDENTITY_MISMATCH');

  const nativeActivity = await context(t, ACTIVITY_FIXTURE, { input: { limit: 3 } });
  nativeActivity.document.querySelector('main [data-activity-list]').setAttribute('data-profile-url', 'https://www.linkedin.com/in/other-person/');
  const nativeActivityResult = await openActivity({ ...nativeActivity, document: undefined, webContents: { executeJavaScript: async (script) => nativeActivity.window.eval(script), getURL: () => PROFILE_URL } });
  assert.equal(nativeActivityResult.blockedReason, 'IDENTITY_MISMATCH');
});

test('contact values require typed public formats and website URLs are safely normalized', async (t) => {
  const ctx = await context(t, CONTACT_FIXTURE);
  const dialog = ctx.document.querySelector('main [data-contact-info-dialog]');
  dialog.setAttribute('aria-hidden', 'false');
  dialog.querySelector('[data-contact-type="email"] [data-contact-value]').textContent = 'not-an-email';
  dialog.querySelector('[data-contact-type="phone"] [data-contact-value]').textContent = 'call me maybe';
  const website = dialog.querySelector('[data-contact-type="website"] [data-contact-value]');
  website.textContent = 'https://example.com/about?utm_source=synthetic#contact';
  website.setAttribute('href', 'https://example.com/about?utm_source=synthetic#contact');
  const invalid = parseProfileContactInfo(ctx.document, PROFILE_URL, { observedAt: NOW });
  assert.deepEqual(invalid.fields.contacts.map((item) => item.type), ['website']);
  assert.deepEqual(invalid.evidence.map((item) => item.status), ['UNKNOWN', 'UNKNOWN', 'OBSERVED']);
  assert.equal(invalid.evidence.find((item) => item.fieldPath === 'contacts.website').value, 'https://example.com/about');

  for (const value of ['javascript:alert(1)', 'https://localhost/private', 'https://127.0.0.1/private', 'https://user:pass@example.com/secret']) {
    website.textContent = value;
    website.setAttribute('href', value);
    const result = parseProfileContactInfo(ctx.document, PROFILE_URL, { observedAt: NOW });
    assert.equal(result.fields.contacts.some((item) => item.type === 'website'), false, value);
    assert.equal(result.evidence.find((item) => item.fieldPath === 'contacts.website').status, 'UNKNOWN', value);
  }
});

test('a contact row with multiple values remains UNKNOWN and activity order stays page-visible', async (t) => {
  const contact = await context(t, CONTACT_FIXTURE);
  const dialog = contact.document.querySelector('main [data-contact-info-dialog]');
  dialog.setAttribute('aria-hidden', 'false');
  dialog.querySelector('[data-contact-type="email"]').insertAdjacentHTML('beforeend', '<span data-contact-value>second@example.com</span>');
  const contactResult = parseProfileContactInfo(contact.document, PROFILE_URL, { observedAt: NOW });
  assert.equal(contactResult.fields.contacts.some((item) => item.type === 'email'), false);
  assert.equal(contactResult.evidence.find((item) => item.fieldPath === 'contacts.email').status, 'UNKNOWN');

  const activity = await context(t, ACTIVITY_FIXTURE);
  activity.document.querySelector('[data-activity-panel]').setAttribute('aria-hidden', 'false');
  const rows = [...activity.document.querySelectorAll('main [data-activity]')];
  rows[0].querySelector('[data-field="publishedAt"]').textContent = '2026-01-01';
  rows[1].querySelector('[data-field="publishedAt"]').textContent = '2026-12-31';
  const result = parseProfileActivity(activity.document, PROFILE_URL, { limit: 3, observedAt: NOW });
  assert.deepEqual(result.fields.activities.map((item) => item.title), ['Automation trends in export manufacturing', 'Building a reliable sales process', 'Third synthetic update']);
});

test('self-excluded empty views retain the same aggregate missing evidence in DOM and native readers', async (t) => {
  const contact = await context(t, CONTACT_FIXTURE);
  const dialog = contact.document.querySelector('main [data-contact-info-dialog]');
  dialog.setAttribute('aria-hidden', 'false');
  dialog.setAttribute('data-sponsored', 'true');
  const contactDom = parseProfileContactInfo(contact.document, PROFILE_URL, { observedAt: NOW });
  const contactNative = parseProfileContactInfoSnapshot(contact.window.eval(CONTACT_INFO_READ_SCRIPT), PROFILE_URL, { observedAt: NOW });
  assert.equal(contactDom.blockedReason, 'CONTACT_INFO_NOT_OPEN');
  assert.equal(contactNative.blockedReason, 'CONTACT_INFO_NOT_OPEN');

  const activity = await context(t, ACTIVITY_FIXTURE);
  activity.document.querySelector('main [data-activity-panel]').setAttribute('aria-hidden', 'false');
  const list = activity.document.querySelector('main [data-activity-list]');
  list.setAttribute('aria-hidden', 'false');
  list.setAttribute('data-sponsored', 'true');
  list.setAttribute('role', 'dialog');
  const activityDom = parseProfileActivity(activity.document, PROFILE_URL, { limit: 3, observedAt: NOW });
  const activityNative = parseProfileActivitySnapshot(activity.window.eval(ACTIVITY_READ_SCRIPT), PROFILE_URL, { limit: 3, observedAt: NOW });
  assert.deepEqual(activityDom.fields, activityNative.fields);
  assert.equal(activityDom.evidence[0].fieldPath, 'activities');
  assert.equal(activityDom.evidence[0].status, 'NOT_LOADED');
  assert.deepEqual(activityDom.evidence.map((item) => item.status), activityNative.evidence.map((item) => item.status));

  list.removeAttribute('data-sponsored');
  list.removeAttribute('role');
  list.replaceChildren();
  list.setAttribute('data-activity-state', 'not-public');
  const notPublicDom = parseProfileActivity(activity.document, PROFILE_URL, { limit: 3, observedAt: NOW });
  const notPublicNative = parseProfileActivitySnapshot(activity.window.eval(ACTIVITY_READ_SCRIPT), PROFILE_URL, { limit: 3, observedAt: NOW });
  assert.equal(notPublicDom.status, 'OK');
  assert.equal(notPublicDom.evidence[0].fieldPath, 'activities');
  assert.equal(notPublicDom.evidence[0].status, 'NOT_PUBLIC');
  assert.deepEqual(notPublicDom.evidence.map((item) => item.status), notPublicNative.evidence.map((item) => item.status));

  list.setAttribute('data-activity-state', 'blocked');
  const blockedDom = parseProfileActivity(activity.document, PROFILE_URL, { limit: 3, observedAt: NOW });
  const blockedNative = parseProfileActivitySnapshot(activity.window.eval(ACTIVITY_READ_SCRIPT), PROFILE_URL, { limit: 3, observedAt: NOW });
  assert.equal(blockedDom.status, 'BLOCKED');
  assert.equal(blockedNative.status, 'BLOCKED');
  assert.equal(blockedDom.evidence[0].fieldPath, 'activities');
  assert.equal(blockedDom.evidence[0].status, 'BLOCKED');
});

test('role-dialog self and ancestor containers are excluded consistently for open and read paths', async (t) => {
  const triggerAncestor = await context(t, CONTACT_FIXTURE, { input: {} });
  triggerAncestor.document.querySelector('main [data-top-card]').setAttribute('role', 'dialog');
  assert.equal((await openContactInfo(triggerAncestor)).blockedReason, 'CONTACT_INFO_TRIGGER_NOT_LOADED');

  const contactViewAncestor = await context(t, CONTACT_FIXTURE);
  contactViewAncestor.document.querySelector('main').setAttribute('role', 'dialog');
  contactViewAncestor.document.querySelector('main [data-contact-info-dialog]').setAttribute('aria-hidden', 'false');
  const contactDom = parseProfileContactInfo(contactViewAncestor.document, PROFILE_URL, { observedAt: NOW });
  const contactNative = parseProfileContactInfoSnapshot(contactViewAncestor.window.eval(CONTACT_INFO_READ_SCRIPT), PROFILE_URL, { observedAt: NOW });
  assert.equal(contactDom.blockedReason, 'CONTACT_INFO_NOT_OPEN');
  assert.equal(contactNative.blockedReason, 'CONTACT_INFO_NOT_OPEN');

  const activityViewAncestor = await context(t, ACTIVITY_FIXTURE, { input: { limit: 3 } });
  activityViewAncestor.document.querySelector('main [data-activity-panel]').setAttribute('role', 'dialog');
  activityViewAncestor.document.querySelector('main [data-activity-panel]').setAttribute('aria-hidden', 'false');
  assert.equal((await openActivity(activityViewAncestor)).blockedReason, 'ACTIVITY_VIEW_NOT_OPEN');
  const activityDom = parseProfileActivity(activityViewAncestor.document, PROFILE_URL, { limit: 3, observedAt: NOW });
  const activityNative = parseProfileActivitySnapshot(activityViewAncestor.window.eval(ACTIVITY_READ_SCRIPT), PROFILE_URL, { limit: 3, observedAt: NOW });
  assert.deepEqual(activityDom.fields, activityNative.fields);
  assert.deepEqual(activityDom.evidence.map((item) => item.fieldPath), ['activities']);
  assert.deepEqual(activityDom.evidence.map((item) => item.status), activityNative.evidence.map((item) => item.status));

  const selfTrigger = await context(t, ACTIVITY_FIXTURE, { input: { limit: 3 } });
  selfTrigger.document.querySelector('main [data-activity-trigger]').setAttribute('role', 'dialog');
  assert.equal((await openActivity(selfTrigger)).blockedReason, 'ACTIVITY_TRIGGER_NOT_LOADED');
});

test('registry rejects complete project private/local website hostname set', () => {
  const task = createTaskPlan({ taskId: 'private-host-output-task', search: { keyword: 'x', title: '', location: '' }, scope: ['CONTACTS'], targetCount: 1, activityLimit: 3 }, { now: NOW });
  const snapshot = { pageType: 'CONTACT_INFO', anchorKey: 'CONTACT_INFO_DIALOG', currentUrl: PROFILE_URL, targetUrl: null };
  const evidence = ['email', 'phone', 'website'].map((type) => createEvidence({ subjectType: 'CONTACT', subjectKey: PROFILE_URL, fieldPath: `contacts.${type}`, value: null, sourceUrl: PROFILE_URL, pageType: 'PERSON_PROFILE', section: 'CONTACT_INFO', observedAt: NOW, operatorVersion: 'profile.read-contact-info@1', excerpt: null, confidence: 0, status: 'UNKNOWN' }));
  const base = { result: { contacts: [], status: 'OK' }, errorCode: null, evidenceRefs: [], evidence, before: snapshot, after: snapshot };
  const outputContext = { task: { currentContact: { profileUrl: PROFILE_URL } }, pageState: { currentUrl: PROFILE_URL, allowedTargets: [PROFILE_URL] } };
  for (const value of ['https://169.254.169.254/metadata', 'https://[fc00::1]/', 'https://[fe80::1]/', 'https://[::ffff:7f00:1]/', 'https://[::ffff:192.168.1.1]/', 'https://internal.example/']) {
    const websiteEvidence = createEvidence({ subjectType: 'CONTACT', subjectKey: PROFILE_URL, fieldPath: 'contacts.website', value, sourceUrl: PROFILE_URL, pageType: 'PERSON_PROFILE', section: 'CONTACT_INFO', observedAt: NOW, operatorVersion: 'profile.read-contact-info@1', excerpt: value, confidence: 1, status: 'OBSERVED' });
    assert.throws(() => getOperatorDefinition('profile.read-contact-info@1').outputSchema.validate({ ...base, evidence: [evidence[0], evidence[1], websiteEvidence], result: { ...base.result, contacts: [{ type: 'website', value, observedAt: NOW, sourceUrl: PROFILE_URL }] } }, outputContext), /格式|规范|private|local|无效/iu, value);
  }
});

test('activity limit zero avoids open/read page execution and registry binds limit to immutable plan', async (t) => {
  let calls = 0;
  const zero = await context(t, ACTIVITY_FIXTURE, { input: { limit: 0 }, task: { taskId: 'zero-activity-task', currentContact: { profileUrl: PROFILE_URL }, plan: { scope: ['ACTIVITIES'], activityLimit: 0 } }, webContents: { getURL: () => PROFILE_URL, executeJavaScript: async () => { calls += 1; throw new Error('must not execute'); } } });
  assert.equal((await openActivity(zero)).status, 'OK');
  assert.equal((await readActivity(zero)).fields.activities.length, 0);
  assert.equal(calls, 0);
  const task = createTaskPlan({ taskId: 'limit-binding-task', search: { keyword: 'x', title: '', location: '' }, scope: ['ACTIVITIES'], targetCount: 1, activityLimit: 3 }, { now: NOW });
  const definition = getOperatorDefinition('profile.read-activity@1');
  assert.throws(() => validateOperatorInvocation({ operatorId: definition.name, taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'ACTIVITY', anchorKey: 'ACTIVITY_LIST', input: { limit: 2 } }, { pageType: 'ACTIVITY', anchorKey: 'ACTIVITY_LIST', currentUrl: PROFILE_URL, allowedTargets: [] }, task), /limit|计划|INVALID_INPUT/iu);

  const zeroTask = createTaskPlan({ taskId: 'limit-zero-driver-task', search: task.plan.search, scope: ['ACTIVITIES'], targetCount: 1, activityLimit: 0 }, { now: NOW });
  const driverTask = { ...zeroTask, status: 'RUNNING', phase: 'PROFILE_SECTION', currentContact: { profileUrl: PROFILE_URL }, counts: { target: 1, discovered: 0, completed: 0, failed: 0, blocked: 0 }, safeNextStep: 'PROFILE' };
  calls = 0;
  const session = {};
  const webContents = { session, getURL: () => PROFILE_URL, executeJavaScript: async () => { calls += 1; throw new Error('must not execute'); } };
  const driver = createNativePageDriver({ webContents, viewId: 'limit-zero-view', sessionPartition: 'persist:limit-zero', expectedSession: session, registry: OPERATOR_REGISTRY, taskStore: { async readTask() { return driverTask; } } });
  const output = await driver.execute({ operatorId: 'profile.open-activity@1', taskId: zeroTask.taskId, epoch: zeroTask.epoch, planHash: zeroTask.planHash, pageType: 'PROFILE', anchorKey: 'ACTIVITY_LINK', input: { limit: 0 } });
  assert.equal(output.result.status, 'OK');
  assert.equal(calls, 0);
});

test('registry rejects unsupported contact and activity evidence paths', () => {
  const task = createTaskPlan({ taskId: 'evidence-path-task', search: { keyword: 'x', title: '', location: '' }, scope: ['CONTACTS', 'ACTIVITIES'], targetCount: 1, activityLimit: 3 }, { now: NOW });
  const snapshot = { pageType: 'CONTACT_INFO', anchorKey: 'CONTACT_INFO_DIALOG', currentUrl: PROFILE_URL, targetUrl: null };
  const makeEvidence = (subjectType, fieldPath, operatorVersion, section, value = null, status = 'UNKNOWN') => createEvidence({ subjectType, subjectKey: PROFILE_URL, fieldPath, value, sourceUrl: PROFILE_URL, pageType: 'PERSON_PROFILE', section, observedAt: NOW, operatorVersion, excerpt: status === 'OBSERVED' ? String(value) : null, confidence: status === 'OBSERVED' ? 1 : 0, status });
  const contactEvidence = ['email', 'phone', 'website'].map((type) => makeEvidence('CONTACT', `contacts.${type}`, 'profile.read-contact-info@1', 'CONTACT_INFO', type === 'email' ? 'a@example.com' : null, type === 'email' ? 'OBSERVED' : 'UNKNOWN'));
  const valid = { result: { contacts: [{ type: 'email', value: 'a@example.com', observedAt: NOW, sourceUrl: PROFILE_URL }], status: 'OK' }, errorCode: null, evidenceRefs: [], evidence: contactEvidence, before: snapshot, after: snapshot };
  const outputContext = { task: { currentContact: { profileUrl: PROFILE_URL } }, pageState: { currentUrl: PROFILE_URL, allowedTargets: [PROFILE_URL] } };
  assert.throws(() => getOperatorDefinition('profile.read-contact-info@1').outputSchema.validate({ ...valid, evidence: [...contactEvidence, makeEvidence('CONTACT', 'contacts.address', 'profile.read-contact-info@1', 'CONTACT_INFO')] }, outputContext), /path|字段|contacts\.address/iu);
  for (const value of ['not-an-email', '123', 'javascript:alert(1)', 'https://localhost/private', 'https://user:pass@example.com/secret', 'https://example.com/about?utm_source=test']) {
    assert.throws(() => getOperatorDefinition('profile.read-contact-info@1').outputSchema.validate({ ...valid, result: { ...valid.result, contacts: [{ ...valid.result.contacts[0], value }] } }, outputContext), /格式|规范|invalid|无效/iu, value);
  }
  const activitySnapshot = { pageType: 'ACTIVITY', anchorKey: 'ACTIVITY_LIST', currentUrl: PROFILE_URL, targetUrl: null };
  const activityValid = { result: { activities: [], status: 'OK' }, errorCode: null, evidenceRefs: [], evidence: [], before: activitySnapshot, after: activitySnapshot };
  const blockedActivityOutput = { ...activityValid, result: { activities: [], status: 'BLOCKED' }, evidence: [makeEvidence('ACTIVITY', 'activities', 'profile.read-activity@1', 'ACTIVITY', null, 'BLOCKED')] };
  assert.doesNotThrow(() => getOperatorDefinition('profile.read-activity@1').outputSchema.validate(blockedActivityOutput, outputContext));
  assert.throws(() => getOperatorDefinition('profile.read-activity@1').outputSchema.validate({ ...activityValid, evidence: [makeEvidence('ACTIVITY', 'activities[0].bogus', 'profile.read-activity@1', 'ACTIVITY')] }, outputContext), /path|字段|bogus/iu);
  assert.throws(() => getOperatorDefinition('profile.read-activity@1').outputSchema.validate({ ...activityValid, evidence: [makeEvidence('ACTIVITY', 'activities[0].title', 'profile.read-activity@1', 'ACTIVITY')] }, outputContext), /path|字段|title/iu);
});

test('contact and activity readers never touch network APIs', async (t) => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  const originalXHR = globalThis.XMLHttpRequest;
  globalThis.fetch = (...args) => { calls.push(['fetch', args]); throw new Error('network forbidden'); };
  globalThis.XMLHttpRequest = class ForbiddenXHR { open(...args) { calls.push(['xhr.open', args]); } send(...args) { calls.push(['xhr.send', args]); } };
  t.after(() => { globalThis.fetch = originalFetch; globalThis.XMLHttpRequest = originalXHR; });
  const contact = await context(t, CONTACT_FIXTURE);
  contact.document.querySelector('[data-contact-info-dialog]').setAttribute('aria-hidden', 'false');
  const activity = await context(t, ACTIVITY_FIXTURE);
  activity.document.querySelector('[data-activity-panel]').setAttribute('aria-hidden', 'false');
  parseProfileContactInfo(contact.document, PROFILE_URL, { observedAt: NOW });
  parseProfileActivity(activity.document, PROFILE_URL, { limit: 5, observedAt: NOW });
  contact.window.eval(CONTACT_INFO_READ_SCRIPT);
  activity.window.eval(ACTIVITY_READ_SCRIPT);
  assert.equal(calls.length, 0);
});

test('fixed native scripts execute in JSDOM and normalize deeply equal to DOM adapters', async (t) => {
  const contact = await context(t, CONTACT_FIXTURE);
  contact.document.querySelector('main [data-contact-info-dialog]').setAttribute('aria-hidden', 'false');
  const contactRaw = contact.window.eval(CONTACT_INFO_READ_SCRIPT);
  assert.equal(contactRaw.url, PROFILE_URL);
  assert.equal(contactRaw.contacts[0].value, 'alex.chen@example.com');
  assert.deepEqual(parseProfileContactInfoSnapshot(contactRaw, PROFILE_URL, { observedAt: NOW }).fields, parseProfileContactInfo(contact.document, PROFILE_URL, { observedAt: NOW }).fields);
  const activity = await context(t, ACTIVITY_FIXTURE);
  activity.document.querySelector('main [data-activity-panel]').setAttribute('aria-hidden', 'false');
  const activityRaw = activity.window.eval(ACTIVITY_READ_SCRIPT);
  assert.equal(activityRaw.activities.length, 3);
  assert.deepEqual(parseProfileActivitySnapshot(activityRaw, PROFILE_URL, { limit: 3, observedAt: NOW }).fields, parseProfileActivity(activity.document, PROFILE_URL, { limit: 3, observedAt: NOW }).fields);
  assert.equal(Object.hasOwn(activityRaw, 'html'), false);
});

test('open operators require a unique trigger and bounded postcondition, and cleanly abort', async (t) => {
  const ctx = await context(t, CONTACT_FIXTURE, { input: {} });
  const opened = await openContactInfo(ctx);
  assert.equal(opened.status, 'OK');
  assert.equal(ctx.document.querySelector('main [data-contact-info-dialog]').getAttribute('aria-hidden'), 'false');
  const duplicate = await context(t, CONTACT_FIXTURE, { input: {} });
  duplicate.document.querySelector('main').insertAdjacentHTML('beforeend', '<button data-contact-info-trigger>Duplicate</button>');
  assert.equal((await openContactInfo(duplicate)).blockedReason, 'CONTACT_INFO_TRIGGER_NOT_UNIQUE');
  const abort = await context(t, CONTACT_FIXTURE, { input: {}, signal: AbortSignal.abort() });
  assert.equal((await openContactInfo(abort)).blockedReason, 'ABORT_ERR');
  const timeout = await context(t, CONTACT_FIXTURE, { input: {}, timeoutMs: 5 });
  const trigger = timeout.document.querySelector('main [data-contact-info-trigger]');
  trigger.replaceWith(trigger.cloneNode(true));
  assert.equal((await openContactInfo(timeout)).blockedReason, 'NO_PROGRESS');
});

test('activity open/read operator preserves evidence, rejects cross-profile and limits output', async (t) => {
  const ctx = await context(t, ACTIVITY_FIXTURE, { input: { limit: 3 } });
  assert.equal((await openActivity(ctx)).status, 'OK');
  const result = await readActivity({ ...ctx, input: { limit: 3 } });
  assert.equal(result.fields.activities.length, 3);
  const foreign = await context(t, ACTIVITY_FIXTURE, { input: { limit: 3 }, expectedProfileUrl: 'https://www.linkedin.com/in/other-person/' });
  assert.equal((await readActivity(foreign)).blockedReason, 'TARGET_NOT_ALLOWED');
});

test('contact/activity registry schemas reject missing evidence, cross-profile provenance, and unsupported payload keys', () => {
  assert.equal(getOperatorDefinition('profile.read-contact-info@1').outputSchema.kind, 'object');
  assert.equal(getOperatorDefinition('profile.read-activity@1').outputSchema.kind, 'object');
  const task = createTaskPlan({ taskId: 'registry-contact-task', search: { keyword: 'x', title: '', location: '' }, scope: ['CONTACTS', 'ACTIVITIES'], targetCount: 1, activityLimit: 3 }, { now: NOW });
  const snapshot = { pageType: 'CONTACT_INFO', anchorKey: 'CONTACT_INFO_DIALOG', currentUrl: PROFILE_URL, targetUrl: null };
  const evidence = createEvidence({ subjectType: 'CONTACT', subjectKey: PROFILE_URL, fieldPath: 'contacts.email', value: 'alex.chen@example.com', sourceUrl: PROFILE_URL, pageType: 'PERSON_PROFILE', section: 'CONTACT_INFO', observedAt: NOW, operatorVersion: 'profile.read-contact-info@1', excerpt: 'alex.chen@example.com', confidence: 1, status: 'OBSERVED' });
  const missingPhone = createEvidence({ subjectType: 'CONTACT', subjectKey: PROFILE_URL, fieldPath: 'contacts.phone', value: null, sourceUrl: PROFILE_URL, pageType: 'PERSON_PROFILE', section: 'CONTACT_INFO', observedAt: NOW, operatorVersion: 'profile.read-contact-info@1', excerpt: null, confidence: 0, status: 'UNKNOWN' });
  const missingWebsite = createEvidence({ subjectType: 'CONTACT', subjectKey: PROFILE_URL, fieldPath: 'contacts.website', value: null, sourceUrl: PROFILE_URL, pageType: 'PERSON_PROFILE', section: 'CONTACT_INFO', observedAt: NOW, operatorVersion: 'profile.read-contact-info@1', excerpt: null, confidence: 0, status: 'UNKNOWN' });
  const valid = { result: { contacts: [{ type: 'email', value: 'alex.chen@example.com', observedAt: NOW, sourceUrl: PROFILE_URL }], status: 'OK' }, errorCode: null, evidenceRefs: [], evidence: [evidence, missingPhone, missingWebsite], before: snapshot, after: snapshot };
  assert.doesNotThrow(() => getOperatorDefinition('profile.read-contact-info@1').outputSchema.validate(valid, { task: { currentContact: { profileUrl: PROFILE_URL } }, pageState: { currentUrl: PROFILE_URL, allowedTargets: [PROFILE_URL] } }));
  assert.throws(() => getOperatorDefinition('profile.read-contact-info@1').outputSchema.validate({ ...valid, result: { ...valid.result, contacts: [{ ...valid.result.contacts[0], script: 'x' }] } }, { task, pageState: { currentUrl: PROFILE_URL, allowedTargets: [PROFILE_URL] } }), /unknown|键|script/iu);
});

test('native driver executes fixed contact/activity scripts against fake webContents and returns matching evidence depth', async (t) => {
  const html = await readFile(CONTACT_FIXTURE, 'utf8');
  const dom = new JSDOM(html, { url: PROFILE_URL, runScripts: 'dangerously' });
  t.after(() => dom.window.close());
  const task = createTaskPlan({ taskId: 'native-contact-task', search: { keyword: 'x', title: '', location: '' }, scope: ['CONTACTS'], targetCount: 1, activityLimit: 3 }, { now: NOW });
  const runningTask = { ...task, status: 'RUNNING', phase: 'PROFILE_SECTION', currentContact: { profileUrl: PROFILE_URL }, counts: { target: 1, discovered: 0, completed: 0, failed: 0, blocked: 0 }, safeNextStep: 'PROFILE' };
  const session = {};
  const calls = [];
  const webContents = { session, getURL: () => PROFILE_URL, async executeJavaScript(script) { calls.push(script); return dom.window.eval(script); } };
  const driver = createNativePageDriver({ webContents, viewId: 'contact-view', sessionPartition: 'persist:contact', expectedSession: session, registry: OPERATOR_REGISTRY, taskStore: { async readTask() { return runningTask; } }, eventStore: { async append(_taskId, event) { return { eventId: `native-${event.type}-${calls.length}` }; } } });
  const open = await driver.execute({ operatorId: 'profile.open-contact-info@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'PROFILE', anchorKey: 'CONTACT_INFO_TRIGGER', input: {} });
  assert.equal(open.result.status, 'OK');
  const read = await driver.execute({ operatorId: 'profile.read-contact-info@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'CONTACT_INFO', anchorKey: 'CONTACT_INFO_DIALOG', input: {} });
  assert.equal(read.result.contacts.length, 3);
  assert.equal(read.evidence.filter((item) => item.subjectType === 'CONTACT').length, 3);
  assert.ok(calls.some((script) => script.includes('CONTACT_INFO_READ_SCRIPT') === false && script.includes('data-contact-info-dialog')));
  assert.equal(calls.some((script) => /outerHTML|fetch\s*\(/iu.test(script)), false);
});
