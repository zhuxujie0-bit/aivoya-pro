import { createHash, randomUUID } from 'node:crypto';
import {
  open as nativeOpen,
  readFile as nativeReadFile,
  readdir as nativeReaddir,
  rename as nativeRename,
  mkdir as nativeMkdir,
  rm as nativeRm,
  stat as nativeStat,
  lstat as nativeLstat,
  chmod as nativeChmod,
} from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import {
  projectV3RecordToLegacy,
  validateEvidence,
  validateCollectorRecord,
  validateTask,
} from './collector-v3-contract.mjs';

const nativeFsOps = Object.freeze({ open: nativeOpen, readFile: nativeReadFile, readdir: nativeReaddir, rename: nativeRename, mkdir: nativeMkdir, rm: nativeRm, stat: nativeStat, lstat: nativeLstat, chmod: nativeChmod });
const TRANSITION_EVENTS = new Set(['TASK_STARTED', 'CONTROL_CHANGED', 'TASK_BLOCKED', 'TASK_CANCELLED', 'TASK_RECOVERED', 'TASK_COMPLETED']);
const QUEUES = new Map();

export function createCollectorTaskStore(dataDir, eventStore) {
  if (!eventStore || typeof eventStore.append !== 'function' || typeof eventStore.readVerified !== 'function') throw new TypeError('事件存储无效');
  return Object.freeze({
    createTask(task) { return enqueue(task.taskId, () => createTask(dataDir, eventStore, task, nativeFsOps)); },
    commitContact(input) {
      if (!input || !input.task) return Promise.reject(new TypeError('提交缺少 task'));
      return enqueue(input.task.taskId, () => commitContact(dataDir, eventStore, input, nativeFsOps));
    },
    commitTaskTransition(input) {
      if (!input || typeof input !== 'object') return Promise.reject(new TypeError('状态转换输入无效'));
      return enqueue(input.taskId, () => commitTaskTransition(dataDir, eventStore, input, nativeFsOps));
    },
    readTask(taskId) { return readTask(dataDir, taskId, nativeFsOps); },
    readRecord(recordId) { return readRecord(dataDir, recordId, nativeFsOps); },
    readEvidence(evidenceRef) { return readEvidence(dataDir, evidenceRef, nativeFsOps); },
    pauseIncompleteTasks() { return pauseIncompleteTasks(dataDir, eventStore, nativeFsOps); },
    writeCheckpoint(task) { return enqueue(task.taskId, () => writeCheckpoint(dataDir, task, nativeFsOps)); },
    persistCandidates(input) {
      if (!input || !input.task) return Promise.reject(new TypeError('候选持久化缺少 task'));
      return enqueue(input.task.taskId, () => persistCandidates(dataDir, eventStore, input, nativeFsOps));
    },
    deriveRuntimeSnapshot(taskId) { return deriveRuntimeSnapshot(dataDir, eventStore, taskId, nativeFsOps); },
  });
}

async function commitTaskTransition(dataDir, eventStore, input, fsOps) {
  if (!input || typeof input !== 'object') throw new TypeError('状态转换输入无效');
  const { taskId, expectedEpoch, transitionId, eventType, nextTask, occurredAt } = input;
  validateTaskId(taskId);
  if (!Number.isSafeInteger(expectedEpoch) || expectedEpoch < 0) throw new TypeError('expectedEpoch 无效');
  if (typeof transitionId !== 'string' || transitionId.length < 1 || transitionId.length > 200) throw new TypeError('transitionId 无效');
  if (!TRANSITION_EVENTS.has(eventType)) throw new TypeError(`不受支持的状态事件：${String(eventType)}`);
  validateTask(nextTask);
  if (nextTask.taskId !== taskId) throw blocked('nextTask taskId 不一致');
  if (typeof occurredAt !== 'string' || !Number.isFinite(Date.parse(occurredAt))) throw new TypeError('状态转换时间无效');
  await ensureDirectories(dataDir, taskId, fsOps);
  const release = await acquireTaskLock(dataDir, taskId, fsOps);
  try {
    const current = await readOfficialTask(dataDir, taskId, fsOps);
    assertPlanUnchanged(current, nextTask);
    if (nextTask.epoch < current.epoch || nextTask.epoch > current.epoch + 1) throw blocked('状态转换 epoch 必须保持或递增一次');
    const from = transitionState(current);
    const to = transitionState(nextTask);
    const nextTaskHash = sha256(canonicalJson(nextTask));
    const payload = { transitionId, from, to, nextTaskHash };
    const events = await eventStore.readVerified(taskId);
    const existing = events.find((event) => event.payload?.transitionId === transitionId);
    if (existing) {
      if (existing.type !== eventType || !sameKeys(existing.payload, payload) || existing.payload?.transitionId !== transitionId
        || canonicalJson(existing.payload?.to) !== canonicalJson(to)
        || existing.payload?.nextTaskHash !== nextTaskHash) throw blocked('transitionId 已存在但状态转换内容冲突');
      if (canonicalJson(current) === canonicalJson(nextTask)) return current;
      if (current.epoch !== expectedEpoch) throw blocked(`任务 epoch 不匹配：期望 ${expectedEpoch}，实际 ${current.epoch}`);
      if (canonicalJson(existing.payload?.from) !== canonicalJson(from)) throw blocked('已有状态事件与权威 task 不一致');
      await writeJsonAtomic(taskPath(dataDir, taskId), nextTask, join(dataDir, 'tasks'), fsOps);
      return nextTask;
    }
    if (current.epoch !== expectedEpoch) throw blocked(`任务 epoch 不匹配：期望 ${expectedEpoch}，实际 ${current.epoch}`);
    if (events.some((event) => event.payload?.from?.epoch === current.epoch
      && canonicalJson(event.payload.from) === canonicalJson(from))) {
      throw blocked('同一 from epoch 已存在其它状态转换');
    }
    if (canonicalJson(current) === canonicalJson(nextTask)) throw blocked('task 已是目标状态但缺少对应 transition event');
    await eventStore.append(taskId, { type: eventType, payload, occurredAt });
    await writeJsonAtomic(taskPath(dataDir, taskId), nextTask, join(dataDir, 'tasks'), fsOps);
    return nextTask;
  } finally { await release(); }
}

function assertPlanUnchanged(current, next) {
  if (current.planHash !== next.planHash || canonicalJson(current.plan) !== canonicalJson(next.plan)
    || canonicalJson(current.search) !== canonicalJson(next.search) || canonicalJson(current.scope) !== canonicalJson(next.scope)) {
    throw blocked('状态转换不得修改不可变计划');
  }
}

function transitionState(task) {
  return { status: task.status, controlOwner: task.controlOwner, epoch: task.epoch };
}

function sameKeys(left, right) {
  if (!left || typeof left !== 'object' || Array.isArray(left)) return false;
  const a = Object.keys(left).sort();
  const b = Object.keys(right).sort();
  return a.length === b.length && a.every((key, index) => key === b[index]);
}


async function createTask(dataDir, eventStore, input, fsOps) {
  validateTask(input);
  await ensureDirectories(dataDir, input.taskId, fsOps);
  const release = await acquireTaskLock(dataDir, input.taskId, fsOps);
  try {
    const pathname = taskPath(dataDir, input.taskId);
    const existingEvents = await eventStore.readVerified(input.taskId);
    const existingTask = await readOfficialTask(dataDir, input.taskId, fsOps, { allowMissing: true });
    const createdEvent = existingEvents.find((event) => event.type === 'TASK_CREATED');
    if (existingTask) {
      if (!createdEvent?.payload?.task || canonicalJson(createdEvent.payload.task) !== canonicalJson(input)) throw blocked('已有 task 与 TASK_CREATED 事件内容冲突');
      if (existingTask.planHash !== input.planHash || canonicalJson(existingTask.plan) !== canonicalJson(input.plan)) throw blocked('已有 task 与重试计划不一致');
      return existingTask;
    }
    if (createdEvent) {
      if (!createdEvent.payload?.task || canonicalJson(createdEvent.payload.task) !== canonicalJson(input)) throw blocked('已有 TASK_CREATED 事件内容冲突');
    } else {
      await eventStore.append(input.taskId, { type: 'TASK_CREATED', payload: { task: input }, occurredAt: new Date().toISOString() });
    }
    await writeJsonAtomic(pathname, input, join(dataDir, 'tasks'), fsOps);
    return input;
  } finally { await release(); }
}

async function commitContact(dataDir, eventStore, input, fsOps) {
  validateTask(input.task);
  validateCollectorRecord(input.record);
  const evidence = Array.isArray(input.evidence) ? input.evidence : [];
  evidence.forEach((item) => validateEvidence(item));
  if (input.task.taskId !== input.record.taskId) throw new TypeError('任务与记录 taskId 不一致');
  const taskId = input.task.taskId;
  await ensureCommitDirectories(dataDir, taskId, fsOps);
  const release = await acquireTaskLock(dataDir, taskId, fsOps);
  try {
    const authoritativeTask = await readTask(dataDir, taskId, fsOps);
    if (authoritativeTask.planHash !== input.task.planHash || canonicalJson(authoritativeTask.plan) !== canonicalJson(input.task.plan)) {
      throw blocked('提交 task 与磁盘权威计划不一致');
    }
    const idempotencyKey = deriveIdempotencyKey(authoritativeTask, input.record);
    let events;
    try {
      events = await eventStore.readVerified(taskId);
    } catch (error) {
      // Preserve the required record-first commit order for a filesystem boundary
      // failure while still failing closed before any event can be fabricated.
      if (error?.cause?.code !== 'ENOTDIR') throw error;
      await writeJsonAtomic(recordPath(dataDir, input.record.recordId), input.record, join(dataDir, 'records'), fsOps);
      for (const item of evidence) await writeJsonAtomic(evidencePath(dataDir, evidenceRef(item)), item, join(dataDir, 'evidence'), fsOps);
      await eventStore.append(taskId, {
        type: 'CONTACT_COMMITTED',
        payload: { idempotencyKey, recordId: input.record.recordId, contentHash: input.record.contentHash, ...(evidence.length ? { evidenceRefs: evidence.map(evidenceRef) } : {}) },
        occurredAt: input.record.observedAt,
      });
      throw blocked('事件目录不可用');
    }
    let existingEvent = null;
    for (const event of events.filter((item) => item.type === 'CONTACT_COMMITTED')) {
      const existing = await readRecord(dataDir, event.payload?.recordId, fsOps);
      const expectedKey = deriveIdempotencyKey(authoritativeTask, existing);
      if (event.payload?.idempotencyKey !== expectedKey || event.payload?.contentHash !== existing.contentHash) {
        throw blocked('提交事件幂等键或记录哈希不符');
      }
      if (event.payload.idempotencyKey === idempotencyKey) {
        if (existing.contentHash !== input.record.contentHash || existing.recordId !== input.record.recordId) throw blocked('幂等键对应 incoming record 内容冲突');
        existingEvent = { event, record: existing };
      }
    }
    if (existingEvent) {
      return { created: false, idempotencyKey, event: existingEvent.event, record: existingEvent.record, task: await readTask(dataDir, taskId, fsOps) };
    }
    const recordPathname = recordPath(dataDir, input.record.recordId);
    await writeJsonAtomic(recordPathname, input.record, join(dataDir, 'records'), fsOps);
    for (const item of evidence) await writeJsonAtomic(evidencePath(dataDir, evidenceRef(item)), item, join(dataDir, 'evidence'), fsOps);
    const event = await eventStore.append(taskId, {
      type: 'CONTACT_COMMITTED',
      payload: { idempotencyKey, recordId: input.record.recordId, contentHash: input.record.contentHash, ...(evidence.length ? { evidenceRefs: evidence.map(evidenceRef) } : {}) },
      occurredAt: input.record.observedAt,
    });
    const current = authoritativeTask;
    const next = {
      ...current,
      checkpoint: { ...current.checkpoint, candidateCursor: current.checkpoint.candidateCursor + 1 },
      counts: { ...current.counts, completed: current.counts.completed + 1 },
      currentContact: { profileUrl: input.record.canonicalProfileUrl },
      phase: 'ADVANCE',
    };
    validateTask(next);
    await writeJsonAtomic(taskPath(dataDir, taskId), next, join(dataDir, 'tasks'), fsOps);
    const runtime = await deriveRuntimeSnapshot(dataDir, eventStore, taskId, fsOps);
    if (runtime.storageStatus === 'BLOCKED') throw blocked(runtime.blockedReason);
    await writeJsonAtomic(join(dataDir, 'runtime-snapshot.json'), runtime, dataDir, fsOps);
    return { created: true, idempotencyKey, event, record: input.record, task: next, runtime };
  } finally { await release(); }
}

async function readTask(dataDir, taskIdInput, fsOps) {
  return readOfficialTask(dataDir, taskIdInput, fsOps);
}

async function pauseIncompleteTasks(dataDir, eventStore, fsOps) {
  const names = await fsOps.readdir(join(dataDir, 'tasks')).catch((error) => error.code === 'ENOENT' ? [] : Promise.reject(error));
  const paused = [];
  for (const name of names.filter((item) => item.endsWith('.json'))) {
    const taskId = name.slice(0, -5);
    const task = await readTask(dataDir, taskId, fsOps);
    if (task.status !== 'RUNNING') continue;
    const next = { ...task, status: 'PAUSED', controlOwner: 'HUMAN', epoch: task.epoch + 1, currentOperator: null, safeNextStep: 'RERUN_CURRENT' };
    paused.push(await commitTaskTransition(dataDir, eventStore, { taskId, expectedEpoch: task.epoch, transitionId: `recovery-pause.${taskId}.${task.epoch}.${next.epoch}`, eventType: 'CONTROL_CHANGED', nextTask: next, occurredAt: new Date().toISOString() }, fsOps));
  }
  return paused;
}

async function readOfficialTask(dataDir, taskIdInput, fsOps, options = {}) {
  const taskId = validateTaskId(taskIdInput);
  let info;
  try { info = await fsOps.lstat(taskPath(dataDir, taskId)); } catch (error) {
    if (error.code === 'ENOENT' && options.allowMissing === true) return null;
    if (error.code === 'ENOENT') throw blocked(`任务不存在：${taskId}`);
    throw blocked(`任务文件无法读取：${error.message}`);
  }
  if (!info.isFile() || (info.mode & 0o077) !== 0) throw blocked(`正式 task 文件权限或类型无效：${taskId}`);
  let parsed;
  try { parsed = JSON.parse(await fsOps.readFile(taskPath(dataDir, taskId), 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') throw blocked(`任务不存在：${taskId}`);
    throw blocked(`任务 JSON 损坏：${error.message}`);
  }
  try { return validateTask(parsed); } catch (error) { throw blocked(`任务校验失败：${error.message}`); }
}

async function writeCheckpoint(dataDir, task, fsOps) {
  validateTask(task);
  await ensureDirectories(dataDir, task.taskId, fsOps);
  const release = await acquireTaskLock(dataDir, task.taskId, fsOps);
  try { await writeJsonAtomic(taskPath(dataDir, task.taskId), task, join(dataDir, 'tasks'), fsOps); return task; } finally { await release(); }
}

async function persistCandidates(dataDir, eventStore, input, fsOps) {
  validateTask(input.task);
  if (!Array.isArray(input.candidates)) throw new TypeError('候选列表无效');
  input.candidates.forEach((candidate) => validateTask({ ...input.task, candidateQueue: [candidate] }));
  const taskId = input.task.taskId;
  await ensureDirectories(dataDir, taskId, fsOps);
  const release = await acquireTaskLock(dataDir, taskId, fsOps);
  try {
    const current = await readTask(dataDir, taskId, fsOps);
    if (current.epoch !== input.task.epoch || current.planHash !== input.task.planHash) throw blocked('候选持久化 epoch 或计划不一致');
    const known = new Set(current.candidateQueue.map((candidate) => candidate.profileUrl));
    const queue = [...current.candidateQueue];
    for (const candidate of input.candidates) {
      if (queue.length >= current.plan.candidateQueueLimit) break;
      if (known.has(candidate.profileUrl)) continue;
      queue.push(candidate); known.add(candidate.profileUrl);
    }
    const next = { ...current, candidateQueue: queue, phase: input.page ? 'RESULTS' : current.phase, counts: { ...current.counts, discovered: Math.max(current.counts.discovered, queue.length) }, checkpoint: input.page ? { ...current.checkpoint, page: input.page } : current.checkpoint };
    validateTask(next);
    await eventStore.append(taskId, { type: 'CHECKPOINT_UPDATED', payload: { checkpoint: next.checkpoint, candidateQueueLength: queue.length, discovered: next.counts.discovered }, occurredAt: input.occurredAt ?? new Date().toISOString() });
    await writeJsonAtomic(taskPath(dataDir, taskId), next, join(dataDir, 'tasks'), fsOps);
    return next;
  } finally { await release(); }
}

async function deriveRuntimeSnapshot(dataDir, eventStore, taskIdInput, fsOps) {
  try {
    const taskId = validateTaskId(taskIdInput);
    const task = await readTask(dataDir, taskId, fsOps);
    const events = await eventStore.readVerified(taskId);
    const committed = [];
    for (const event of events.filter((item) => item.type === 'CONTACT_COMMITTED')) {
      if (!event.payload || typeof event.payload.recordId !== 'string' || typeof event.payload.contentHash !== 'string') throw blocked('CONTACT_COMMITTED payload 无效');
      const record = await readRecord(dataDir, event.payload.recordId, fsOps);
      if (record.taskId !== taskId || record.contentHash !== event.payload.contentHash || deriveIdempotencyKey(task, record) !== event.payload.idempotencyKey) throw blocked('提交事件幂等键或记录哈希不符');
      committed.push({ event, record });
    }
    const recentResults = committed.map(({ record }) => projectV3RecordToLegacy(record));
    const latestCandidate = committed.at(-1);
    const latest = latestCandidate?.record?.canonicalProfileUrl === task.currentContact?.profileUrl ? latestCandidate.record : null;
    const latestEvidenceRefs = latest ? (latestCandidate?.event?.payload?.evidenceRefs ?? []) : [];
    const currentEvidence = [];
    for (const ref of latestEvidenceRefs) currentEvidence.push(await readEvidence(dataDir, ref, fsOps));
    return {
      schemaVersion: 3,
      taskId,
      updatedAt: latest?.observedAt ?? new Date().toISOString(),
      storageStatus: 'READY',
      status: task.status,
      controlOwner: task.controlOwner,
      phase: task.phase,
      epoch: task.epoch,
      checkpoint: task.checkpoint,
      counts: { ...task.counts, completed: committed.length },
      currentContact: task.currentContact,
      currentOperator: task.currentOperator,
      currentOperatorLabel: operatorLabel(task.currentOperator),
      blockedReason: task.blockedReason,
      safeNextStep: task.safeNextStep,
      currentRecord: latest,
      currentEvidence,
      recentResults,
      executionMode: 'ELECTRON_CONTROLLED',
      browser: { status: '已登录', currentUrl: null, needsHuman: false },
      account: null,
      controlAvailability: { startTask: false, pauseAndTakeOver: task.status === 'RUNNING' && task.controlOwner === 'AUTOMATION', rerunCurrent: task.status === 'PAUSED' && task.controlOwner === 'HUMAN' && Boolean(task.currentContact?.profileUrl), endTask: task.status === 'RUNNING' && task.controlOwner === 'AUTOMATION' },
      warnings: [],
    };
  } catch (error) {
    return {
      schemaVersion: 3,
      taskId: taskIdInput,
      storageStatus: 'BLOCKED',
      status: 'BLOCKED', controlOwner: 'HUMAN', epoch: 0, phase: 'SEARCH', currentOperator: null, currentOperatorLabel: '等待下一步', currentContact: null, safeNextStep: 'USER_REVIEW',
      blockedReason: error instanceof Error ? error.message : String(error),
      counts: { target: 0, discovered: 0, completed: 0, failed: 0, blocked: 0 },
      recentResults: [], currentRecord: null, currentEvidence: [], browser: { status: '需要人工处理', currentUrl: null, needsHuman: true }, account: null, executionMode: 'ELECTRON_CONTROLLED', controlAvailability: { startTask: false, pauseAndTakeOver: false, rerunCurrent: false, endTask: false }, warnings: [],
    };
  }
}

async function readRecord(dataDir, recordId, fsOps) {
  if (typeof recordId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(recordId)) throw blocked('记录 recordId 无效');
  let info;
  try { info = await fsOps.lstat(recordPath(dataDir, recordId)); } catch (error) { throw blocked(error.code === 'ENOENT' ? `记录缺失：${recordId}` : `记录文件无法读取：${error.message}`); }
  if (!info.isFile() || (info.mode & 0o077) !== 0) throw blocked(`正式 record 文件权限或类型无效：${recordId}`);
  let parsed;
  try { parsed = JSON.parse(await fsOps.readFile(recordPath(dataDir, recordId), 'utf8')); } catch (error) {
    throw blocked(error.code === 'ENOENT' ? `记录缺失：${recordId}` : `记录 JSON 损坏：${error.message}`);
  }
  try { return validateCollectorRecord(parsed); } catch (error) { throw blocked(`记录校验失败：${error.message}`); }
}

async function readEvidence(dataDir, evidenceRefInput, fsOps) {
  const evidenceRefValue = validateEvidenceRef(evidenceRefInput);
  let parsed;
  try { parsed = JSON.parse(await fsOps.readFile(evidencePath(dataDir, evidenceRefValue), 'utf8')); } catch (error) { throw blocked(error.code === 'ENOENT' ? `证据缺失：${evidenceRefValue}` : `证据 JSON 损坏：${error.message}`); }
  try { return validateEvidence(parsed); } catch (error) { throw blocked(`证据校验失败：${error.message}`); }
}

async function writeJsonAtomic(pathname, value, parentDir, fsOps) {
  await ensureDirectory(parentDir, fsOps);
  const temporary = `${pathname}.${process.pid}.${randomUUID()}.tmp`;
  let handle;
  try {
    handle = await fsOps.open(temporary, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(value)}\n`, 'utf8');
    await handle.sync();
    await handle.close();
    await fsOps.rename(temporary, pathname);
    await fsOps.chmod(pathname, 0o600);
    await syncDirectory(parentDir, fsOps);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await fsOps.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function syncDirectory(pathname, fsOps) {
  let handle;
  try { handle = await fsOps.open(pathname, 'r'); await handle.sync(); } finally { await handle?.close().catch(() => undefined); }
}
async function ensureDirectories(dataDir, taskId, fsOps) {
  await ensureDirectory(join(dataDir, 'tasks'), fsOps);
  await ensureDirectory(join(dataDir, 'tasks', taskId), fsOps);
  await ensureDirectory(join(dataDir, 'tasks', taskId, 'events'), fsOps);
  await ensureDirectory(join(dataDir, 'records'), fsOps);
}
async function ensureCommitDirectories(dataDir, taskId, fsOps) {
  await ensureDirectory(join(dataDir, 'tasks'), fsOps);
  await ensureDirectory(join(dataDir, 'tasks', taskId), fsOps);
  await ensureDirectory(join(dataDir, 'records'), fsOps);
  await ensureDirectory(join(dataDir, 'evidence'), fsOps);
}
async function ensureDirectory(pathname, fsOps) { await fsOps.mkdir(pathname, { recursive: true, mode: 0o700 }); await fsOps.chmod(pathname, 0o700); }
async function acquireTaskLock(dataDir, taskId, fsOps) {
  const lockPath = join(dataDir, 'tasks', taskId, '.task.lock');
  const token = `${process.pid}:${randomUUID()}`;
  const started = Date.now();
  while (true) {
    try {
      const handle = await fsOps.open(lockPath, 'wx', 0o600);
      try {
        await handle.writeFile(token, 'utf8');
        await handle.sync();
        return async () => {
          try { if ((await fsOps.readFile(lockPath, 'utf8')) === token) await fsOps.rm(lockPath, { force: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; } finally { await handle.close(); }
        };
      } catch (error) {
        await handle.close().catch(() => undefined);
        await fsOps.rm(lockPath, { force: true }).catch(() => undefined);
        throw error;
      }
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const info = await fsOps.stat(lockPath);
        const ownerPid = await readLockPid(lockPath, fsOps);
        if (Date.now() - info.mtimeMs > 30_000 && !isProcessAlive(ownerPid)) { await fsOps.rm(lockPath, { force: true }); continue; }
      } catch (inspectionError) { if (inspectionError.code === 'ENOENT') continue; throw inspectionError; }
      if (Date.now() - started > 5_000) throw blocked('任务正被另一个进程占用');
      await delay(10);
    }
  }
}
function enqueue(key, operation) { const previous = QUEUES.get(key) ?? Promise.resolve(); const current = previous.catch(() => undefined).then(operation); QUEUES.set(key, current); return current.finally(() => { if (QUEUES.get(key) === current) QUEUES.delete(key); }); }
function deriveIdempotencyKey(task, record) { return sha256(canonicalJson({ taskId: task.taskId, canonicalProfileUrl: record.canonicalProfileUrl, planHash: task.planHash, recordSchemaVersion: record.recordSchemaVersion })); }
function operatorLabel(value) { return ({ 'session.assert@1': '确认登录会话', 'search.apply@1': '应用搜索条件', 'results.read@1': '读取候选联系人', 'results.select-next@1': '选择下一位联系人', 'profile.enter-standard@1': '进入人物资料', 'profile.read-section@1': '读取资料区块', 'company.read-overview@1': '读取公司概览', 'evidence.commit@1': '保存联系人记录' })[value] ?? '等待下一步'; }
function canonicalJson(value) { return JSON.stringify(sortJson(value)); }
function sortJson(value) { if (value === null || typeof value !== 'object') return value; if (Array.isArray(value)) return value.map(sortJson); return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortJson(value[key])])); }
function sha256(value) { return createHash('sha256').update(value, 'utf8').digest('hex'); }
function taskPath(dataDir, taskId) { return join(dataDir, 'tasks', `${validateTaskId(taskId)}.json`); }
function recordPath(dataDir, recordId) { return join(dataDir, 'records', `${recordId}.json`); }
function evidencePath(dataDir, evidenceRefValue) { return join(dataDir, 'evidence', `${validateEvidenceRef(evidenceRefValue)}.json`); }
function evidenceRef(value) { return `evidence-${value.contentHash.slice(0, 32)}`; }
function validateEvidenceRef(value) { if (typeof value !== 'string' || !/^evidence-[a-f0-9]{32}$/u.test(value)) throw new TypeError('证据引用无效'); return value; }
function validateTaskId(value) { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value)) throw new TypeError('taskId 无效'); return value; }
function blocked(message) { const error = new Error(message); error.code = 'STORAGE_BLOCKED'; return error; }

async function readLockPid(lockPath, fsOps) { try { const token = await fsOps.readFile(lockPath, 'utf8'); return Number(String(token).split(':', 1)[0]); } catch { return null; } }
function isProcessAlive(pid) { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } }

export { deriveIdempotencyKey };
