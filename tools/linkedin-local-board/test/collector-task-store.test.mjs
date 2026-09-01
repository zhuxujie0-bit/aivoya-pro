import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createCollectorRecord, createTaskPlan } from '../collector-v3-contract.mjs';
import { createCollectorEventStore } from '../collector-event-store.mjs';
import { createCollectorTaskStore } from '../collector-task-store.mjs';

const NOW = '2026-09-02T01:00:00.000Z';
const PROFILE_URL = 'https://www.linkedin.com/in/task-store-person/';

function task() {
  return createTaskPlan({
    taskId: 'task-commit-001',
    search: { keyword: 'industrial automation', title: 'Director', location: 'Shenzhen' },
    scope: ['PERSON_BASIC', 'EXPERIENCE'], targetCount: 2, activityLimit: 3,
  }, { now: NOW });
}

function record() {
  return createCollectorRecord({
    taskId: 'task-commit-001', canonicalProfileUrl: PROFILE_URL,
    identity: { fullName: 'Task Store Person', headline: 'Director', location: 'Shenzhen' },
    currentRoles: [{ title: 'Director', companyName: 'Synthetic Manufacturing', isCurrent: true }],
    experiences: [], education: [], skills: [], certifications: [], languages: [], contacts: [], activities: [], companies: [],
    evidenceRefs: [], operatorEventRefs: [], observedAt: NOW,
  });
}

async function makeStores(t, options) {
  const dataDir = await mkdtemp(join(tmpdir(), 'collector-task-store-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const eventStore = createCollectorEventStore(dataDir, options);
  const store = createCollectorTaskStore(dataDir, eventStore, options);
  return { dataDir, eventStore, store };
}

test('createTask 写入可恢复任务与 TASK_CREATED 事件，任务文件为 0600', async (t) => {
  const { dataDir, eventStore, store } = await makeStores(t);
  const created = await store.createTask(task());
  assert.equal(created.taskId, 'task-commit-001');
  assert.equal((await eventStore.readVerified(created.taskId))[0]?.type, 'TASK_CREATED');
  const taskPath = join(dataDir, 'tasks', created.taskId + '.json');
  assert.equal((await stat(taskPath)).mode & 0o777, 0o600);
  assert.deepEqual(await store.readTask(created.taskId), created);
});

test('提交顺序是 record→CONTACT_COMMITTED→checkpoint→runtime，故障不会提前计数', async (t) => {
  const stages = [];
  const { dataDir, eventStore, store } = await makeStores(t, { faultHook: (stage) => stages.push(stage) });
  const created = await store.createTask(task());
  stages.length = 0;
  const committed = await store.commitContact({ task: created, record: record() });
  assert.equal(committed.created, true);
  assert.deepEqual(stages.filter((stage) => /record|event|checkpoint|runtime/iu.test(stage)).slice(0, 6), [
    'record.temp.write', 'record.temp.sync', 'record.rename', 'record.directory.sync', 'event.temp.write', 'event.temp.sync',
  ]);
  const events = await eventStore.readVerified(created.taskId);
  assert.equal(events.filter((event) => event.type === 'CONTACT_COMMITTED').length, 1);
  const current = await store.readTask(created.taskId);
  assert.equal(current.counts.completed, 1);
  assert.equal(JSON.parse(await readFile(join(dataDir, 'runtime-snapshot.json'), 'utf8')).currentRecord.recordId, record().recordId);
});

test('相同幂等键重复提交读取并验证原记录，只产生一条事件且不重复计数', async (t) => {
  const { eventStore, store } = await makeStores(t);
  const created = await store.createTask(task());
  const first = await store.commitContact({ task: created, record: record() });
  const second = await store.commitContact({ task: created, record: record() });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.record.recordId, first.record.recordId);
  assert.equal((await eventStore.readVerified(created.taskId)).filter((event) => event.type === 'CONTACT_COMMITTED').length, 1);
  assert.equal((await store.readTask(created.taskId)).counts.completed, 1);
});

test('事件 fsync 故障在提交中止，保留孤儿记录但重试只产生一次提交', async (t) => {
  let fail = false;
  const { dataDir, eventStore, store } = await makeStores(t, { faultHook: (stage) => {
    if (fail && stage === 'event.temp.sync') { fail = false; throw new Error('injected fsync fault'); }
  } });
  const created = await store.createTask(task());
  fail = true;
  await assert.rejects(() => store.commitContact({ task: created, record: record() }), /fsync|injected/iu);
  const recordPath = join(dataDir, 'records', record().recordId + '.json');
  assert.equal(JSON.parse(await readFile(recordPath, 'utf8')).recordId, record().recordId);
  assert.equal((await eventStore.readVerified(created.taskId)).filter((event) => event.type === 'CONTACT_COMMITTED').length, 0);
  await store.commitContact({ task: created, record: record() });
  assert.equal((await eventStore.readVerified(created.taskId)).filter((event) => event.type === 'CONTACT_COMMITTED').length, 1);
});

test('record 没有 CONTACT_COMMITTED 事件时是孤儿，不计入 runtime；事件指向缺失或错误记录时阻断', async (t) => {
  const { dataDir, eventStore, store } = await makeStores(t);
  const created = await store.createTask(task());
  const orphan = record();
  await (await import('node:fs/promises')).mkdir(join(dataDir, 'records'), { recursive: true, mode: 0o700 });
  await (await import('node:fs/promises')).writeFile(join(dataDir, 'records', orphan.recordId + '.json'), JSON.stringify(orphan), { mode: 0o600 });
  assert.equal((await store.deriveRuntimeSnapshot(created.taskId)).counts.completed, 0);
  await eventStore.append(created.taskId, {
    type: 'CONTACT_COMMITTED', payload: { recordId: orphan.recordId, contentHash: orphan.contentHash, idempotencyKey: 'deadbeef' }, occurredAt: NOW,
  });
  await rm(join(dataDir, 'records', orphan.recordId + '.json'));
  const projection = await store.deriveRuntimeSnapshot(created.taskId);
  assert.equal(projection.storageStatus, 'BLOCKED');
  assert.match(projection.blockedReason, /record|记录|缺失/iu);
});

test('记录哈希不符进入 storage block，恢复不自动修补正式文件', async (t) => {
  const { dataDir, store } = await makeStores(t);
  const created = await store.createTask(task());
  await store.commitContact({ task: created, record: record() });
  const recordPath = join(dataDir, 'records', record().recordId + '.json');
  const saved = JSON.parse(await readFile(recordPath, 'utf8'));
  await (await import('node:fs/promises')).writeFile(recordPath, JSON.stringify({ ...saved, contentHash: 'f'.repeat(64) }));
  const projection = await store.deriveRuntimeSnapshot(created.taskId);
  assert.equal(projection.storageStatus, 'BLOCKED');
  assert.equal(JSON.parse(await readFile(recordPath, 'utf8')).contentHash, 'f'.repeat(64));
});
