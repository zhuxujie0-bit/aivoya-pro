import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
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

async function makeStores(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'collector-task-store-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const eventStore = createCollectorEventStore(dataDir);
  const store = createCollectorTaskStore(dataDir, eventStore);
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

test('相同 createTask 重试读取已有正式 task 且只保留一条 TASK_CREATED', async (t) => {
  const { dataDir, eventStore, store } = await makeStores(t);
  const planned = task();
  const first = await store.createTask(planned);
  const taskPath = join(dataDir, 'tasks', `${planned.taskId}.json`);
  const originalBytes = await readFile(taskPath);
  const retried = await store.createTask(planned);
  assert.deepEqual(retried, first);
  assert.deepEqual(await readFile(taskPath), originalBytes);
  assert.equal((await stat(taskPath)).mode & 0o777, 0o600);
  assert.equal((await eventStore.readVerified(planned.taskId)).filter((event) => event.type === 'TASK_CREATED').length, 1);
});

test('恢复时把 RUNNING 任务安全暂停为 HUMAN 且不自动执行', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'collector-recovery-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const eventStore = createCollectorEventStore(dataDir); const taskStore = createCollectorTaskStore(dataDir, eventStore);
  const created = await taskStore.createTask(task());
  const running = { ...created, status: 'RUNNING', safeNextStep: 'CONTINUE' };
  await taskStore.commitTaskTransition({ taskId: created.taskId, expectedEpoch: 0, transitionId: 'start-recovery', eventType: 'TASK_STARTED', nextTask: running, occurredAt: NOW });
  const paused = await taskStore.pauseIncompleteTasks();
  assert.equal(paused[0].status, 'PAUSED'); assert.equal(paused[0].controlOwner, 'HUMAN'); assert.equal(paused[0].epoch, 1);
  assert.equal((await taskStore.readTask(created.taskId)).safeNextStep, 'RERUN_CURRENT');
});

test('createTask 重试遇到 0644 正式 task 时 fail closed 且不修改历史', async (t) => {
  const { dataDir, eventStore, store } = await makeStores(t);
  const planned = task();
  await store.createTask(planned);
  const taskPath = join(dataDir, 'tasks', `${planned.taskId}.json`);
  const originalBytes = await readFile(taskPath);
  await chmod(taskPath, 0o644);
  try {
    await assert.rejects(() => store.createTask(planned), { code: 'STORAGE_BLOCKED' });
    assert.deepEqual(await readFile(taskPath), originalBytes);
    assert.equal((await stat(taskPath)).mode & 0o777, 0o644);
    assert.equal((await eventStore.readVerified(planned.taskId)).filter((event) => event.type === 'TASK_CREATED').length, 1);
  } finally {
    await chmod(taskPath, 0o600);
  }
});

test('createTask 重试遇到 symlink 或非 regular task 时 fail closed 且不修改原文件', async (t) => {
  for (const replacement of ['symlink', 'directory']) {
    await t.test(replacement, async (subtest) => {
      const { dataDir, eventStore, store } = await makeStores(subtest);
      const planned = task();
      await store.createTask(planned);
      const taskPath = join(dataDir, 'tasks', `${planned.taskId}.json`);
      const savedPath = `${taskPath}.saved`;
      const originalBytes = await readFile(taskPath);
      await rename(taskPath, savedPath);
      if (replacement === 'symlink') await symlink(savedPath, taskPath);
      else await mkdir(taskPath, { mode: 0o700 });
      try {
        await assert.rejects(() => store.createTask(planned), { code: 'STORAGE_BLOCKED' });
        const replacementInfo = await lstat(taskPath);
        assert.equal(replacement === 'symlink' ? replacementInfo.isSymbolicLink() : replacementInfo.isDirectory(), true);
        assert.deepEqual(await readFile(savedPath), originalBytes);
        assert.equal((await stat(savedPath)).mode & 0o777, 0o600);
        assert.equal((await eventStore.readVerified(planned.taskId)).filter((event) => event.type === 'TASK_CREATED').length, 1);
      } finally {
        await rm(taskPath, { recursive: replacement === 'directory', force: true });
        await rename(savedPath, taskPath);
      }
    });
  }
});

test('提交顺序是 record→CONTACT_COMMITTED→checkpoint→runtime，故障不会提前计数', async (t) => {
  const { dataDir, eventStore, store } = await makeStores(t);
  const created = await store.createTask(task());
  const committed = await store.commitContact({ task: created, record: record() });
  assert.equal(committed.created, true);
  assert.equal((await stat(join(dataDir, 'records', record().recordId + '.json'))).mode & 0o777, 0o600);
  assert.equal((await stat(join(dataDir, 'tasks', created.taskId + '.json'))).mode & 0o777, 0o600);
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

test('相同幂等键但 incoming record 内容不同返回稳定冲突，不覆盖原记录', async (t) => {
  const { eventStore, store } = await makeStores(t);
  const created = await store.createTask(task());
  await store.commitContact({ task: created, record: record() });
  const { contentHash: ignoredContentHash, ...recordWithoutHash } = record();
  const changed = createCollectorRecord({ ...recordWithoutHash, identity: { fullName: 'Changed Person', headline: 'Director', location: 'Shenzhen' } });
  await assert.rejects(() => store.commitContact({ task: created, record: changed }), /冲突|contentHash|内容|幂等/iu);
  assert.equal((await eventStore.readVerified(created.taskId)).filter((event) => event.type === 'CONTACT_COMMITTED').length, 1);
});

test('commitContact 先核对磁盘权威 task，planHash 不同不得写 record 或 event', async (t) => {
  const { dataDir, eventStore, store } = await makeStores(t);
  const created = await store.createTask(task());
  const differentPlan = createTaskPlan({
    taskId: created.taskId, search: { keyword: 'different', title: 'Director', location: 'Shenzhen' },
    scope: ['PERSON_BASIC', 'EXPERIENCE'], targetCount: 2, activityLimit: 3,
  }, { now: NOW });
  await assert.rejects(() => store.commitContact({ task: differentPlan, record: record() }), /计划|planHash|权威|不一致/iu);
  assert.equal((await readdir(join(dataDir, 'records')).catch(() => [])).filter((name) => name.endsWith('.json')).length, 0);
  assert.equal((await eventStore.readVerified(created.taskId)).filter((event) => event.type === 'CONTACT_COMMITTED').length, 0);
});

test('TASK_CREATED 事件存在而 task 文件缺失时重试补写 task，不追加重复事件', async (t) => {
  const { dataDir, eventStore, store } = await makeStores(t);
  const planned = task();
  await eventStore.append(planned.taskId, { type: 'TASK_CREATED', payload: { task: planned }, occurredAt: NOW });
  const created = await store.createTask(planned);
  assert.deepEqual(created, planned);
  assert.equal((await eventStore.readVerified(planned.taskId)).filter((event) => event.type === 'TASK_CREATED').length, 1);
  assert.deepEqual(await store.readTask(planned.taskId), planned);
});

test('任务与 records 目录已有宽权限时创建和提交会收紧为 0700', async (t) => {
  const { dataDir, store } = await makeStores(t);
  const planned = task();
  await store.createTask(planned);
  await chmod(join(dataDir, 'tasks'), 0o755);
  await chmod(join(dataDir, 'tasks', planned.taskId), 0o755);
  await chmod(join(dataDir, 'tasks', planned.taskId, 'events'), 0o755);
  await chmod(join(dataDir, 'records'), 0o755);
  await store.commitContact({ task: planned, record: record() });
  for (const path of [join(dataDir, 'tasks'), join(dataDir, 'tasks', planned.taskId), join(dataDir, 'tasks', planned.taskId, 'events'), join(dataDir, 'records')]) {
    assert.equal((await stat(path)).mode & 0o777, 0o700);
  }
});

test('真实 FS 事件目录阻断发生在 record 原子写入后，恢复后重试不计孤儿且仅一条提交', async (t) => {
  const { dataDir, eventStore, store } = await makeStores(t);
  const planned = task();
  await store.createTask(planned);
  const eventsDir = join(dataDir, 'tasks', planned.taskId, 'events');
  const movedDir = `${eventsDir}.saved`;
  await rename(eventsDir, movedDir);
  await writeFile(eventsDir, 'blocking-file', { mode: 0o600 });
  try {
    await assert.rejects(() => store.commitContact({ task: planned, record: record() }));
    assert.equal((await readdir(join(dataDir, 'records'))).filter((name) => name.endsWith('.json')).length, 1);
  } finally {
    await rm(eventsDir, { force: true });
    await rename(movedDir, eventsDir);
  }
  assert.equal((await eventStore.readVerified(planned.taskId)).filter((event) => event.type === 'CONTACT_COMMITTED').length, 0);
  await store.commitContact({ task: planned, record: record() });
  assert.equal((await eventStore.readVerified(planned.taskId)).filter((event) => event.type === 'CONTACT_COMMITTED').length, 1);
  assert.equal((await store.readTask(planned.taskId)).counts.completed, 1);
});

test('正式 task 与 record 文件带 group/other 权限时读取进入 storage block 且不自动 chmod', async (t) => {
  const { dataDir, store } = await makeStores(t);
  const planned = task();
  await store.createTask(planned);
  const taskPath = join(dataDir, 'tasks', `${planned.taskId}.json`);
  const recordValue = record();
  await store.commitContact({ task: planned, record: recordValue });
  const recordPath = join(dataDir, 'records', `${recordValue.recordId}.json`);
  try {
    await chmod(taskPath, 0o644);
    await assert.rejects(() => store.readTask(planned.taskId), /权限|0600|storage|文件/iu);
    assert.equal((await stat(taskPath)).mode & 0o777, 0o644);
    await chmod(taskPath, 0o600);
    await chmod(recordPath, 0o644);
    assert.equal((await store.deriveRuntimeSnapshot(planned.taskId)).storageStatus, 'BLOCKED');
    assert.equal((await stat(recordPath)).mode & 0o777, 0o644);
  } finally {
    await chmod(taskPath, 0o600);
    await chmod(recordPath, 0o600);
  }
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

test('commitTaskTransition 事件先行并以稳定 payload 原子推进 task', async (t) => {
  const { eventStore, store } = await makeStores(t);
  const planned = await store.createTask(task());
  const next = structuredClone(planned);
  next.status = 'RUNNING';
  next.phase = 'SEARCH';
  next.safeNextStep = 'CONTINUE';
  const committed = await store.commitTaskTransition({
    taskId: planned.taskId,
    expectedEpoch: 0,
    transitionId: 'start.task-commit-001.0.0',
    eventType: 'TASK_STARTED',
    nextTask: next,
    occurredAt: NOW,
  });
  assert.deepEqual(committed, next);
  const event = (await eventStore.readVerified(planned.taskId)).find((item) => item.type === 'TASK_STARTED');
  assert.deepEqual(event?.payload, {
    transitionId: 'start.task-commit-001.0.0',
    from: { status: 'IDLE', controlOwner: 'AUTOMATION', epoch: 0 },
    to: { status: 'RUNNING', controlOwner: 'AUTOMATION', epoch: 0 },
    nextTaskHash: '7e719d083f83f4b65ccfcee750bcf2e2a220996089e4980e69fceb1207fac006',
  });
});

test('commitTaskTransition 在 task 写入失败后以相同 transitionId 补写且不重复事件', async (t) => {
  const { dataDir, eventStore: realEventStore } = await makeStores(t);
  const taskPath = join(dataDir, 'tasks', `${task().taskId}.json`);
  let faultInjected = true;
  const eventStore = {
    readVerified: (...args) => realEventStore.readVerified(...args),
    append: async (...args) => {
      const event = await realEventStore.append(...args);
      if (!faultInjected) {
        faultInjected = true;
        await rename(taskPath, `${taskPath}.saved`);
        await mkdir(taskPath, { mode: 0o700 });
      }
      return event;
    },
  };
  const store = createCollectorTaskStore(dataDir, eventStore);
  const planned = await store.createTask(task());
  faultInjected = false;
  const next = structuredClone(planned);
  next.status = 'RUNNING';
  const input = {
    taskId: planned.taskId, expectedEpoch: 0,
    transitionId: 'start.task-commit-001.0.0', eventType: 'TASK_STARTED', nextTask: next, occurredAt: NOW,
  };
  await assert.rejects(() => store.commitTaskTransition(input));
  assert.equal((await eventStore.readVerified(planned.taskId)).filter((item) => item.type === 'TASK_STARTED').length, 1);
  await rm(taskPath, { recursive: true, force: true });
  await rename(`${taskPath}.saved`, taskPath);
  const retried = await store.commitTaskTransition(input);
  assert.deepEqual(retried, next);
  assert.equal((await eventStore.readVerified(planned.taskId)).filter((item) => item.type === 'TASK_STARTED').length, 1);
});

test('commitTaskTransition 对 transitionId 或计划冲突 fail closed', async (t) => {
  const { eventStore, store } = await makeStores(t);
  const planned = await store.createTask(task());
  const next = structuredClone(planned);
  next.status = 'RUNNING';
  const input = {
    taskId: planned.taskId, expectedEpoch: 0,
    transitionId: 'start.task-commit-001.0.0', eventType: 'TASK_STARTED', nextTask: next, occurredAt: NOW,
  };
  await store.commitTaskTransition(input);
  const conflicting = structuredClone(next);
  conflicting.safeNextStep = 'DIFFERENT';
  await assert.rejects(() => store.commitTaskTransition({ ...input, nextTask: conflicting }), /冲突|transition|一致/iu);
  const differentPlan = structuredClone(next);
  differentPlan.plan.search.keyword = 'tampered';
  await assert.rejects(() => store.commitTaskTransition({ ...input, nextTask: differentPlan }), /计划|planHash|冲突/iu);
  assert.equal((await eventStore.readVerified(planned.taskId)).filter((item) => item.type === 'TASK_STARTED').length, 1);
});

test('commitTaskTransition 拒绝同一 from epoch 的第二个 transitionId', async (t) => {
  const { eventStore, store } = await makeStores(t);
  const planned = await store.createTask(task());
  const started = structuredClone(planned);
  started.status = 'RUNNING';
  await store.commitTaskTransition({
    taskId: planned.taskId, expectedEpoch: 0, transitionId: 'start.task-commit-001.0.0',
    eventType: 'TASK_STARTED', nextTask: started, occurredAt: NOW,
  });
  const marked = structuredClone(started);
  marked.currentOperator = 'search.apply@1';
  await store.commitTaskTransition({
    taskId: planned.taskId, expectedEpoch: 0, transitionId: 'runtime.task-commit-001.0.a',
    eventType: 'TASK_RECOVERED', nextTask: marked, occurredAt: NOW,
  });
  const paused = structuredClone(marked);
  paused.currentOperator = null;
  await assert.rejects(() => store.commitTaskTransition({
    taskId: planned.taskId, expectedEpoch: 0, transitionId: 'runtime.task-commit-001.0.b',
    eventType: 'TASK_RECOVERED', nextTask: paused, occurredAt: NOW,
  }), /from|transition|冲突|epoch/iu);
  assert.equal((await eventStore.readVerified(planned.taskId)).filter((item) => item.type === 'TASK_RECOVERED').length, 1);
});

test('commitTaskTransition 已有 event 且 task 已到位时忽略过期 expectedEpoch 并幂等返回', async (t) => {
  const { store } = await makeStores(t);
  const planned = await store.createTask(task());
  const started = structuredClone(planned); started.status = 'RUNNING';
  const input = {
    taskId: planned.taskId, expectedEpoch: 0, transitionId: 'start.task-commit-001.0.0',
    eventType: 'TASK_STARTED', nextTask: started, occurredAt: NOW,
  };
  await store.commitTaskTransition(input);
  await assert.doesNotReject(() => store.commitTaskTransition({ ...input, expectedEpoch: 99 }));
});
