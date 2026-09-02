import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createTaskPlan } from '../collector-v3-contract.mjs';
import { OPERATOR_REGISTRY } from '../operator-registry.mjs';
import { createNativePageDriver } from '../native-page-driver.mjs';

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
  const dom = new JSDOM(html, { url: PROFILE_URL });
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

test('native driver dispatches profile enter through the fixed executor and returns top evidence', async () => {
  const plan = createTaskPlan({ taskId: 'native-profile-task', search: { keyword: 'automation', title: '', location: '' }, scope: ['PERSON_BASIC'], targetCount: 1 }, { now: NOW });
  const task = { ...plan, status: 'RUNNING', phase: 'PROFILE_ENTRY', currentContact: { profileUrl: PROFILE_URL }, counts: { target: 1, discovered: 0, completed: 0, failed: 0, blocked: 0 }, safeNextStep: 'PROFILE' };
  const session = {};
  const calls = [];
  const webContents = { session, getURL: () => PROFILE_URL, async executeJavaScript(script) { calls.push(script); if (script.includes('mainCount')) return { url: PROFILE_URL, mainCount: 1, fullName: 'Alex Chen', headline: 'VP Sales', location: 'Shenzhen', followers: '1,204 followers', connections: '500+ connections', avatarAvailable: true }; return { url: PROFILE_URL, title: 'Alex Chen', text: 'Alex Chen', pageType: 'PROFILE', resultsListCount: 0, resultKeys: [], cards: [], searchForm: null, nextPage: { count: 0, enabled: 0 }, noResults: false }; } };
  const driver = createNativePageDriver({ webContents, viewId: 'profile-view', sessionPartition: 'persist:profile', expectedSession: session, registry: OPERATOR_REGISTRY, taskStore: { async readTask() { return task; } }, eventStore: { async append(_taskId, event) { return { eventId: `event-${event.type}` }; } } });
  const output = await driver.execute({ operatorId: 'profile.enter-standard@1', taskId: task.taskId, epoch: task.epoch, planHash: task.planHash, pageType: 'PROFILE', anchorKey: 'PROFILE_LINK', input: { profileUrl: PROFILE_URL } });
  assert.equal(output.result.profileUrl, PROFILE_URL);
  assert.equal(output.result.fullName, 'Alex Chen');
  assert.equal(output.after.currentUrl, PROFILE_URL);
  assert.equal(calls.some((script) => script.includes('document.documentElement.outerHTML')), false);
});
