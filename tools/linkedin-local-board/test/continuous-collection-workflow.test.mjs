import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createEvidence, createTaskPlan } from '../collector-v3-contract.mjs';
import { createCollectorEventStore } from '../collector-event-store.mjs';
import { createCollectorTaskStore } from '../collector-task-store.mjs';
import { createContinuousCollectionWorkflow } from '../continuous-collection-workflow.mjs';

const NOW = '2026-09-02T02:00:00.000Z';
const PROFILES = ['one', 'two'].map((slug) => `https://www.linkedin.com/in/${slug}/`);

function plan(taskId = 'continuous-001') {
  return createTaskPlan({ taskId, search: { keyword: 'industrial automation', title: '', location: '' }, scope: ['PERSON_BASIC'], targetCount: 2, activityLimit: 0 }, { now: NOW });
}

function fakeDriver() {
  const calls = [];
  return {
    calls, viewId: 'view-synthetic', sessionPartition: 'persist:synthetic',
    async assertSession() { calls.push('session.assert@1'); },
    async snapshot() { calls.push('page.snapshot@1'); return { pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', currentUrl: 'https://www.linkedin.com/feed/', allowedTargets: [] }; },
    async execute(invocation) {
      calls.push(invocation.operatorId);
      if (invocation.operatorId === 'search.apply@1') return { result: { status: 'OK' } };
      if (invocation.operatorId === 'results.read@1') return { result: { status: 'OK', discoveredCandidates: PROFILES.map((profileUrl, index) => ({ profileUrl, fullName: `Person ${index + 1}`, rank: index + 1, page: 1, sourceUrl: 'https://www.linkedin.com/search/results/people/', observedAt: NOW, evidenceRefs: [`candidate-${index + 1}`] })) }, evidence: [createEvidence({ subjectType: 'PERSON', subjectKey: PROFILES[0], fieldPath: 'identity.fullName', value: 'Person 1', sourceUrl: 'https://www.linkedin.com/search/results/people/', pageType: 'SEARCH_RESULTS', section: 'RESULTS_LIST', observedAt: NOW, operatorVersion: 'results.read@1', excerpt: 'Person 1', confidence: 1, status: 'OBSERVED' })] };
      if (invocation.operatorId === 'results.select-next@1') return { result: { status: 'OK', selected: invocation.input.profileUrl } };
      if (invocation.operatorId === 'profile.enter-standard@1') return { result: { status: 'OK', profileUrl: invocation.input.profileUrl, fullName: invocation.input.fullName } };
      return { result: { status: 'OK' } };
    },
    abort() {},
  };
}

test('一次启动连续执行到 target=2，并在逐人 commit 后完成', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'continuous-workflow-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const eventStore = createCollectorEventStore(dataDir);
  const taskStore = createCollectorTaskStore(dataDir, eventStore);
  const driver = fakeDriver();
  const workflow = createContinuousCollectionWorkflow({ taskStore, eventStore, driver, clock: () => NOW });
  const task = await taskStore.createTask(plan());

  const completed = await workflow.run({ task, epoch: task.epoch });

  assert.equal(completed.status, 'COMPLETED');
  assert.equal(completed.counts.completed, 2);
  assert.equal(completed.checkpoint.candidateCursor, 2);
  assert.equal(driver.calls.filter((call) => call === 'results.read@1').length, 1);
  assert.equal(driver.calls.filter((call) => call === 'profile.enter-standard@1').length, 2);
  const secondSelect = driver.calls.indexOf('results.select-next@1', driver.calls.indexOf('results.select-next@1') + 1);
  const restoreBeforeSecond = driver.calls.lastIndexOf('navigation.restore-results@1', secondSelect);
  assert.ok(restoreBeforeSecond >= 0 && restoreBeforeSecond < secondSelect);
  assert.equal(driver.calls.slice(restoreBeforeSecond, secondSelect).includes('profile.enter-standard@1'), false);
  const events = await eventStore.readVerified(task.taskId);
  assert.equal(events.filter((event) => event.type === 'CONTACT_COMMITTED').length, 2);
  assert.equal(events.at(-1).type, 'TASK_COMPLETED');
  const evidenceEvents = events.filter((event) => event.type === 'OPERATOR_FINISHED' && event.payload.evidenceRefs?.length);
  assert.ok(evidenceEvents.length > 0);
  const projection = await taskStore.deriveRuntimeSnapshot(task.taskId);
  assert.ok(projection.currentEvidence.length > 0);
  const evidenceFiles = await readdir(join(dataDir, 'evidence'));
  assert.ok(evidenceFiles.length > 0);
  assert.equal((await stat(join(dataDir, 'evidence', evidenceFiles[0]))).mode & 0o777, 0o600);
});

test('多条当前任职不猜测公司且不调用公司算子', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'continuous-company-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const eventStore = createCollectorEventStore(dataDir); const taskStore = createCollectorTaskStore(dataDir, eventStore); const driver = fakeDriver();
  driver.execute = async (invocation) => {
    driver.calls.push(invocation.operatorId);
    if (invocation.operatorId === 'search.apply@1') return { result: { status: 'OK' } };
    if (invocation.operatorId === 'results.read@1') return { result: { status: 'OK', discoveredCandidates: [{ profileUrl: PROFILES[0], fullName: 'Person', rank: 1, page: 1, sourceUrl: 'https://www.linkedin.com/search/results/people/', observedAt: NOW, evidenceRefs: ['candidate-one'] }] } };
    if (invocation.operatorId === 'profile.read-section@1') return { result: { status: 'OK', fields: { currentRoles: [{ title: 'A', companyName: 'A Co', isCurrent: true }, { title: 'B', companyName: 'B Co', isCurrent: true }] }, evidence: [] } };
    return { result: { status: 'OK', profileUrl: PROFILES[0], fullName: 'Person' } };
  };
  const workflow = createContinuousCollectionWorkflow({ taskStore, eventStore, driver, clock: () => NOW });
  const task = await taskStore.createTask(createTaskPlan({ taskId: 'continuous-company-001', search: { keyword: 'automation', title: '', location: '' }, scope: ['PERSON_BASIC', 'EXPERIENCE', 'COMPANY_OVERVIEW'], targetCount: 1, activityLimit: 0 }, { now: NOW }));
  const completed = await workflow.run({ task, epoch: 0 });
  assert.equal(completed.status, 'COMPLETED');
  assert.equal(driver.calls.some((call) => call.startsWith('company.')), false);
});

test('登录阻断立即落盘 BLOCKED 且不发送搜索命令', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'continuous-blocked-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const eventStore = createCollectorEventStore(dataDir); const taskStore = createCollectorTaskStore(dataDir, eventStore); const driver = fakeDriver();
  driver.assertSession = async () => { const error = new Error('需要登录'); error.code = 'LOGIN_REQUIRED'; throw error; };
  const workflow = createContinuousCollectionWorkflow({ taskStore, eventStore, driver, clock: () => NOW });
  const task = await taskStore.createTask(plan('continuous-blocked-001'));
  await assert.rejects(() => workflow.run({ task, epoch: 0 }), { code: 'LOGIN_REQUIRED' });
  assert.equal((await taskStore.readTask(task.taskId)).status, 'BLOCKED');
  assert.equal(driver.calls.includes('search.apply@1'), false);
});

test('外部 epoch abort 只停止 workflow，不把任务改写成 BLOCKED', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'continuous-abort-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const eventStore = createCollectorEventStore(dataDir); const taskStore = createCollectorTaskStore(dataDir, eventStore); const driver = fakeDriver();
  driver.execute = async (invocation, { signal }) => { driver.calls.push(invocation.operatorId); await new Promise((_, reject) => signal.addEventListener('abort', () => { const error = new Error('aborted'); error.code = 'ABORT_ERR'; reject(error); }, { once: true })); };
  const workflow = createContinuousCollectionWorkflow({ taskStore, eventStore, driver, clock: () => NOW });
  const task = await taskStore.createTask(plan('continuous-abort-001')); const controller = new AbortController();
  const running = workflow.run({ task, epoch: 0, signal: controller.signal });
  for (let attempt = 0; attempt < 50 && !driver.calls.includes('search.apply@1'); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  controller.abort();
  await assert.rejects(() => running, { code: 'ABORT_ERR' });
  assert.equal((await taskStore.readTask(task.taskId)).status, 'RUNNING');
});
