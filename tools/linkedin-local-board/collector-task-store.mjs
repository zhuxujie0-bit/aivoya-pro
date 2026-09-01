import { createHash, randomUUID } from 'node:crypto';
import {
  open as nativeOpen,
  readFile as nativeReadFile,
  rename as nativeRename,
  mkdir as nativeMkdir,
  rm as nativeRm,
  stat as nativeStat,
} from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import {
  projectV3RecordToLegacy,
  validateCollectorRecord,
  validateTask,
} from './collector-v3-contract.mjs';

const nativeFsOps = Object.freeze({ open: nativeOpen, readFile: nativeReadFile, rename: nativeRename, mkdir: nativeMkdir, rm: nativeRm, stat: nativeStat });
const QUEUES = new Map();

export function createCollectorTaskStore(dataDir, eventStore, options = {}) {
  if (!eventStore || typeof eventStore.append !== 'function' || typeof eventStore.readVerified !== 'function') throw new TypeError('事件存储无效');
  const fsOps = { ...nativeFsOps, ...(options.fsOps ?? {}) };
  const faultHook = typeof options.faultHook === 'function' ? options.faultHook : null;
  return Object.freeze({
    createTask(task) { return enqueue(task.taskId, () => createTask(dataDir, eventStore, task, fsOps, faultHook)); },
    commitContact(input) {
      if (!input || !input.task) return Promise.reject(new TypeError('提交缺少 task'));
      return enqueue(input.task.taskId, () => commitContact(dataDir, eventStore, input, fsOps, faultHook));
    },
    readTask(taskId) { return readTask(dataDir, taskId, fsOps); },
    writeCheckpoint(task) { return enqueue(task.taskId, () => writeCheckpoint(dataDir, task, fsOps, faultHook)); },
    deriveRuntimeSnapshot(taskId) { return deriveRuntimeSnapshot(dataDir, eventStore, taskId, fsOps); },
  });
}

async function createTask(dataDir, eventStore, input, fsOps, faultHook) {
  validateTask(input);
  await ensureDirectories(dataDir, input.taskId, fsOps);
  const release = await acquireTaskLock(dataDir, input.taskId, fsOps);
  try {
    const pathname = taskPath(dataDir, input.taskId);
    try { await fsOps.readFile(pathname, 'utf8'); throw new Error('任务已存在'); } catch (error) { if (error.message === '任务已存在') throw error; if (error.code !== 'ENOENT') throw error; }
    await eventStore.append(input.taskId, { type: 'TASK_CREATED', payload: { task: input }, occurredAt: new Date().toISOString() });
    await writeJsonAtomic(pathname, input, join(dataDir, 'tasks'), fsOps, faultHook, 'task');
    return input;
  } finally { await release(); }
}

async function commitContact(dataDir, eventStore, input, fsOps, faultHook) {
  validateTask(input.task);
  validateCollectorRecord(input.record);
  if (input.task.taskId !== input.record.taskId) throw new TypeError('任务与记录 taskId 不一致');
  const taskId = input.task.taskId;
  await ensureDirectories(dataDir, taskId, fsOps);
  const release = await acquireTaskLock(dataDir, taskId, fsOps);
  try {
    const events = await eventStore.readVerified(taskId);
    const idempotencyKey = deriveIdempotencyKey(input.task, input.record);
    let existingEvent = null;
    for (const event of events.filter((item) => item.type === 'CONTACT_COMMITTED')) {
      const existing = await readRecord(dataDir, event.payload?.recordId, fsOps);
      const expectedKey = deriveIdempotencyKey(input.task, existing);
      if (event.payload?.idempotencyKey !== expectedKey || event.payload?.contentHash !== existing.contentHash) {
        throw blocked('提交事件幂等键或记录哈希不符');
      }
      if (event.payload.idempotencyKey === idempotencyKey) existingEvent = { event, record: existing };
    }
    if (existingEvent) {
      return { created: false, idempotencyKey, event: existingEvent.event, record: existingEvent.record, task: await readTask(dataDir, taskId, fsOps) };
    }
    const recordPathname = recordPath(dataDir, input.record.recordId);
    await writeJsonAtomic(recordPathname, input.record, join(dataDir, 'records'), fsOps, faultHook, 'record');
    const event = await eventStore.append(taskId, {
      type: 'CONTACT_COMMITTED',
      payload: { idempotencyKey, recordId: input.record.recordId, contentHash: input.record.contentHash },
      occurredAt: input.record.observedAt,
    });
    const current = await readTask(dataDir, taskId, fsOps);
    const next = {
      ...current,
      checkpoint: { ...current.checkpoint, candidateCursor: current.checkpoint.candidateCursor + 1 },
      counts: { ...current.counts, completed: current.counts.completed + 1 },
      currentContact: { profileUrl: input.record.canonicalProfileUrl },
      phase: 'ADVANCE',
    };
    validateTask(next);
    await writeJsonAtomic(taskPath(dataDir, taskId), next, join(dataDir, 'tasks'), fsOps, faultHook, 'checkpoint');
    const runtime = await deriveRuntimeSnapshot(dataDir, eventStore, taskId, fsOps);
    if (runtime.storageStatus === 'BLOCKED') throw blocked(runtime.blockedReason);
    await writeJsonAtomic(join(dataDir, 'runtime-snapshot.json'), runtime, dataDir, fsOps, faultHook, 'runtime');
    return { created: true, idempotencyKey, event, record: input.record, task: next, runtime };
  } finally { await release(); }
}

async function readTask(dataDir, taskIdInput, fsOps) {
  const taskId = validateTaskId(taskIdInput);
  let parsed;
  try { parsed = JSON.parse(await fsOps.readFile(taskPath(dataDir, taskId), 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`任务不存在：${taskId}`);
    throw blocked(`任务 JSON 损坏：${error.message}`);
  }
  try { return validateTask(parsed); } catch (error) { throw blocked(`任务校验失败：${error.message}`); }
}

async function writeCheckpoint(dataDir, task, fsOps, faultHook) {
  validateTask(task);
  await ensureDirectories(dataDir, task.taskId, fsOps);
  const release = await acquireTaskLock(dataDir, task.taskId, fsOps);
  try { await writeJsonAtomic(taskPath(dataDir, task.taskId), task, join(dataDir, 'tasks'), fsOps, faultHook, 'checkpoint'); return task; } finally { await release(); }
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
    const latest = committed.at(-1)?.record ?? null;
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
      blockedReason: task.blockedReason,
      safeNextStep: task.safeNextStep,
      currentRecord: latest,
      recentResults,
      warnings: [],
    };
  } catch (error) {
    return {
      schemaVersion: 3,
      taskId: taskIdInput,
      storageStatus: 'BLOCKED',
      blockedReason: error instanceof Error ? error.message : String(error),
      counts: { target: 0, discovered: 0, completed: 0, failed: 0, blocked: 0 },
      recentResults: [], currentRecord: null, warnings: [],
    };
  }
}

async function readRecord(dataDir, recordId, fsOps) {
  if (typeof recordId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(recordId)) throw blocked('记录 recordId 无效');
  let parsed;
  try { parsed = JSON.parse(await fsOps.readFile(recordPath(dataDir, recordId), 'utf8')); } catch (error) {
    throw blocked(error.code === 'ENOENT' ? `记录缺失：${recordId}` : `记录 JSON 损坏：${error.message}`);
  }
  try { return validateCollectorRecord(parsed); } catch (error) { throw blocked(`记录校验失败：${error.message}`); }
}

async function writeJsonAtomic(pathname, value, parentDir, fsOps, faultHook, kind) {
  await ensureDirectory(parentDir, fsOps);
  const temporary = `${pathname}.${process.pid}.${randomUUID()}.tmp`;
  let handle;
  try {
    handle = await fsOps.open(temporary, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(value)}\n`, 'utf8');
    await callFault(faultHook, `${kind}.temp.write`);
    await handle.sync();
    await callFault(faultHook, `${kind}.temp.sync`);
    await handle.close();
    await fsOps.rename(temporary, pathname);
    await callFault(faultHook, `${kind}.rename`);
    await syncDirectory(parentDir, fsOps);
    await callFault(faultHook, `${kind}.directory.sync`);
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
async function ensureDirectory(pathname, fsOps) { await fsOps.mkdir(pathname, { recursive: true, mode: 0o700 }); }
async function acquireTaskLock(dataDir, taskId, fsOps) {
  const lockPath = join(dataDir, 'tasks', taskId, '.task.lock');
  const token = `${process.pid}:${randomUUID()}`;
  const started = Date.now();
  while (true) {
    try {
      const handle = await fsOps.open(lockPath, 'wx', 0o600);
      await handle.writeFile(token, 'utf8');
      await handle.sync();
      return async () => {
        await handle.close();
        try { if ((await fsOps.readFile(lockPath, 'utf8')) === token) await fsOps.rm(lockPath, { force: true }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try { const info = await fsOps.stat(lockPath); if (Date.now() - info.mtimeMs > 30_000) { await fsOps.rm(lockPath, { force: true }); continue; } } catch (inspectionError) { if (inspectionError.code === 'ENOENT') continue; throw inspectionError; }
      if (Date.now() - started > 5_000) throw blocked('任务正被另一个进程占用');
      await delay(10);
    }
  }
}
async function callFault(hook, stage) { if (hook) await hook(stage); }
function enqueue(key, operation) { const previous = QUEUES.get(key) ?? Promise.resolve(); const current = previous.catch(() => undefined).then(operation); QUEUES.set(key, current); return current.finally(() => { if (QUEUES.get(key) === current) QUEUES.delete(key); }); }
function deriveIdempotencyKey(task, record) { return sha256(canonicalJson({ taskId: task.taskId, canonicalProfileUrl: record.canonicalProfileUrl, planHash: task.planHash, recordSchemaVersion: record.recordSchemaVersion })); }
function canonicalJson(value) { return JSON.stringify(sortJson(value)); }
function sortJson(value) { if (value === null || typeof value !== 'object') return value; if (Array.isArray(value)) return value.map(sortJson); return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortJson(value[key])])); }
function sha256(value) { return createHash('sha256').update(value, 'utf8').digest('hex'); }
function taskPath(dataDir, taskId) { return join(dataDir, 'tasks', `${validateTaskId(taskId)}.json`); }
function recordPath(dataDir, recordId) { return join(dataDir, 'records', `${recordId}.json`); }
function validateTaskId(value) { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value)) throw new TypeError('taskId 无效'); return value; }
function blocked(message) { const error = new Error(message); error.code = 'STORAGE_BLOCKED'; return error; }

export { deriveIdempotencyKey };
