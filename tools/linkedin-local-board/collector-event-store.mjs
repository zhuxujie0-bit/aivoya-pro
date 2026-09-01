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

const EVENT_TYPES = new Set([
  'TASK_CREATED', 'TASK_STARTED', 'OPERATOR_STARTED', 'OPERATOR_FINISHED',
  'CONTACT_COMMITTED', 'CHECKPOINT_UPDATED', 'CONTROL_CHANGED',
  'TASK_COMPLETED', 'TASK_BLOCKED', 'TASK_CANCELLED', 'TASK_RECOVERED',
]);
const EVENT_KEYS = new Set([
  'schemaVersion', 'sequence', 'eventId', 'previousHash', 'eventHash',
  'type', 'taskId', 'occurredAt', 'payload',
]);
const HASH = /^[a-f0-9]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const EVENT_FILE = /^(\d{12})-([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.json$/iu;
const QUEUES = new Map();
const LOCK_TIMEOUT_MS = 5_000;
const STALE_LOCK_MS = 30_000;
const SENSITIVE_KEYS = new Set(['password', 'cookie', 'token', 'csrf', 'secret', 'authorization', 'apikey', 'api_key', 'rawhtml', 'html', 'storage', 'headers']);

const nativeFsOps = Object.freeze({
  open: nativeOpen,
  readFile: nativeReadFile,
  readdir: nativeReaddir,
  rename: nativeRename,
  mkdir: nativeMkdir,
  rm: nativeRm,
  stat: nativeStat,
  lstat: nativeLstat,
  chmod: nativeChmod,
});

export function createCollectorEventStore(dataDir) {
  if (typeof dataDir !== 'string' || dataDir.length === 0) throw new TypeError('事件存储目录无效');
  return Object.freeze({
    append(taskId, event) {
      return enqueue(taskEventsPath(dataDir, taskId), () => appendEvent(dataDir, taskId, event, nativeFsOps));
    },
    readVerified(taskId) {
      return readVerifiedEvents(dataDir, taskId, nativeFsOps);
    },
    recover(taskId) {
      return recoverEvents(dataDir, taskId, nativeFsOps);
    },
  });
}

export async function readVerifiedEvents(dataDir, taskId, fsOps = nativeFsOps) {
  const task = validateTaskId(taskId);
  const eventsDir = taskEventsPath(dataDir, task);
  let names;
  try {
    names = await fsOps.readdir(eventsDir);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw storageError(`无法读取事件目录：${error.message}`, error);
  }
  const parsed = [];
  for (const name of names) {
    const match = EVENT_FILE.exec(name);
    if (!match) continue;
    parsed.push({ name, sequence: Number(match[1]), eventId: match[2] });
  }
  for (const name of names) if (name.endsWith('.json') && !EVENT_FILE.test(name)) throw storageError(`事件文件名无效：${name}`);
  parsed.sort((left, right) => left.sequence - right.sequence || left.name.localeCompare(right.name));
  const sequences = new Set();
  const events = [];
  let expectedSequence = 1;
  let previousHash = '0'.repeat(64);
  for (const item of parsed) {
    if (sequences.has(item.sequence)) throw storageError(`事件序号重复：${item.sequence}`);
    sequences.add(item.sequence);
    if (item.sequence !== expectedSequence) throw storageError(`事件序号缺口：期望 ${expectedSequence}，实际 ${item.sequence}`);
    let event;
    let info;
    try { info = await fsOps.lstat(join(eventsDir, item.name)); } catch (error) { throw storageError(`正式事件文件无法读取：${item.name}`, error); }
    if (!info.isFile() || (info.mode & 0o077) !== 0) throw storageError(`正式事件文件权限或类型无效：${item.name}`);
    try { event = JSON.parse(await fsOps.readFile(join(eventsDir, item.name), 'utf8')); } catch (error) { throw storageError(`事件 JSON 损坏：${item.name}`, error); }
    try {
      validateEvent(event, { taskId: task, sequence: item.sequence, eventId: item.eventId, previousHash });
    } catch (error) {
      throw storageError(`事件校验失败：${item.name}：${error.message}`, error);
    }
    events.push(event);
    previousHash = event.eventHash;
    expectedSequence += 1;
  }
  return events;
}

export async function recoverEvents(dataDir, taskId, fsOps = nativeFsOps) {
  const warnings = [];
  try {
    const eventsDir = taskEventsPath(dataDir, taskId);
    const names = await fsOps.readdir(eventsDir).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    if (names.some((name) => /\.tmp(?:\.|$)|\.partial(?:\.|$)/iu.test(name))) {
      warnings.push('发现遗留临时事件文件，已忽略，不参与历史恢复');
    }
    const events = await readVerifiedEvents(dataDir, taskId, fsOps);
    return { storageStatus: 'READY', events, warnings, reason: null };
  } catch (error) {
    return {
      storageStatus: 'BLOCKED', events: [], warnings,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

async function appendEvent(dataDir, taskIdInput, input, fsOps) {
  const taskId = validateTaskId(taskIdInput);
  const eventsDir = taskEventsPath(dataDir, taskId);
  await ensureDirectory(join(dataDir, 'tasks'), fsOps);
  await ensureDirectory(join(dataDir, 'tasks', taskId), fsOps);
  await ensureDirectory(eventsDir, fsOps);
  const release = await acquireLock(eventsDir, fsOps);
  try {
    const existing = await readVerifiedEvents(dataDir, taskId, fsOps);
    const sequence = existing.length + 1;
    const previousHash = existing.length ? existing[existing.length - 1].eventHash : '0'.repeat(64);
    const event = makeEvent(taskId, sequence, previousHash, input);
    const name = `${String(sequence).padStart(12, '0')}-${event.eventId}.json`;
    const finalPath = join(eventsDir, name);
    const temporary = `${finalPath}.${process.pid}.${randomUUID()}.tmp`;
    await writeDurably(temporary, finalPath, event, eventsDir, fsOps);
    return event;
  } finally {
    await release();
  }
}

function makeEvent(taskId, sequence, previousHash, input = {}) {
  if (!isPlainObject(input)) throw new TypeError('事件输入必须是对象');
  const allowed = new Set(['eventId', 'type', 'occurredAt', 'payload']);
  for (const key of Object.keys(input)) if (!allowed.has(key)) throw new TypeError(`事件输入字段不受支持：${key}`);
  const eventId = input.eventId ?? randomUUID();
  if (typeof eventId !== 'string' || !UUID.test(eventId)) throw new TypeError('eventId 必须是 UUID');
  if (typeof input.type !== 'string' || !EVENT_TYPES.has(input.type)) throw new TypeError(`未知事件类型：${String(input.type)}`);
  const occurredAt = input.occurredAt ?? new Date().toISOString();
  if (typeof occurredAt !== 'string' || !Number.isFinite(Date.parse(occurredAt))) throw new TypeError('事件时间无效');
  const payload = cloneJson(input.payload ?? {});
  const unsigned = { schemaVersion: 1, sequence, eventId, previousHash, type: input.type, taskId, occurredAt, payload };
  assertEventSize(unsigned);
  const eventHash = sha256(canonicalJson(unsigned));
  return deepFreeze({ ...unsigned, eventHash });
}

function validateEvent(event, expected) {
  if (!isPlainObject(event)) throw new TypeError('事件必须是对象');
  assertExactKeys(event, EVENT_KEYS, '事件');
  if (event.schemaVersion !== 1) throw new TypeError('事件 schemaVersion 无效');
  if (event.sequence !== expected.sequence) throw new TypeError('事件 sequence 不匹配');
  if (event.eventId !== expected.eventId || !UUID.test(event.eventId)) throw new TypeError('事件 eventId 不匹配');
  if (event.taskId !== expected.taskId) throw new TypeError('事件 taskId 不匹配');
  if (!HASH.test(event.previousHash) || event.previousHash !== expected.previousHash) throw new TypeError('事件 previousHash 不匹配');
  if (!EVENT_TYPES.has(event.type)) throw new TypeError(`未知事件类型：${String(event.type)}`);
  if (typeof event.occurredAt !== 'string' || !Number.isFinite(Date.parse(event.occurredAt))) throw new TypeError('事件时间无效');
  cloneJson(event.payload);
  if (!HASH.test(event.eventHash)) throw new TypeError('事件 eventHash 无效');
  const { eventHash: ignored, ...unsigned } = event;
  assertEventSize(unsigned);
  const computed = sha256(canonicalJson(unsigned));
  if (computed !== event.eventHash) throw new TypeError('事件 eventHash 不匹配');
}

async function writeDurably(temporary, finalPath, value, parentDir, fsOps) {
  let handle;
  try {
    handle = await fsOps.open(temporary, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(value)}\n`, 'utf8');
    await handle.sync();
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await fsOps.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  await handle.close();
  try {
    await fsOps.rename(temporary, finalPath);
    await fsOps.chmod(finalPath, 0o600);
    await syncDirectory(parentDir, fsOps);
  } catch (error) {
    await fsOps.rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function syncDirectory(pathname, fsOps) {
  let handle;
  try {
    handle = await fsOps.open(pathname, 'r');
    await handle.sync();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function ensureDirectory(pathname, fsOps) {
  await fsOps.mkdir(pathname, { recursive: true, mode: 0o700 });
  await fsOps.chmod(pathname, 0o700);
}

async function acquireLock(eventsDir, fsOps) {
  const lockPath = join(eventsDir, '.lock');
  const token = `${process.pid}:${randomUUID()}`;
  const startedAt = Date.now();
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
        if (Date.now() - info.mtimeMs > STALE_LOCK_MS && !isProcessAlive(ownerPid)) {
          await fsOps.rm(lockPath, { force: true });
          continue;
        }
      } catch (inspectionError) {
        if (inspectionError.code === 'ENOENT') continue;
        throw inspectionError;
      }
      if (Date.now() - startedAt >= LOCK_TIMEOUT_MS) throw storageError('事件目录正被另一个进程占用');
      await delay(10);
    }
  }
}

function enqueue(key, operation) {
  const previous = QUEUES.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  QUEUES.set(key, current);
  return current.finally(() => { if (QUEUES.get(key) === current) QUEUES.delete(key); });
}

function taskEventsPath(dataDir, taskId) { return join(dataDir, 'tasks', validateTaskId(taskId), 'events'); }
function validateTaskId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value)) throw new TypeError('taskId 无效');
  return value;
}
function storageError(message, cause) { const error = new Error(message, { cause }); error.code = 'STORAGE_BLOCKED'; return error; }
function sha256(value) { return createHash('sha256').update(value, 'utf8').digest('hex'); }
function canonicalJson(value) { return JSON.stringify(cloneJson(value)); }
function assertEventSize(event) { if (Buffer.byteLength(canonicalJson(event), 'utf8') > 100_000) throw new TypeError('事件 payload 总体积超过上限'); }
function cloneJson(value, ancestors = new WeakSet(), depth = 0) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value.length > 5_000) throw new TypeError('事件 payload 字符串超过上限');
    if (/<\/?(?:html|head|body|script|iframe|doctype)(?:\s|>)/iu.test(value)) throw new TypeError('事件 payload 不允许完整 HTML');
    return value;
  }
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new TypeError('事件 payload 含非有限数值'); return value; }
  if (typeof value !== 'object' || ancestors.has(value)) throw new TypeError('事件 payload 不可序列化');
  if (depth > 6) throw new TypeError('事件 payload 深度超过上限');
  ancestors.add(value);
  if (Array.isArray(value) && value.length > 200) throw new TypeError('事件 payload 数组超过上限');
  const result = Array.isArray(value) ? value.map((item) => cloneJson(item, ancestors, depth + 1)) : (() => {
    if (!isPlainObject(value)) throw new TypeError('事件 payload 必须是 JSON 对象');
    const object = {};
    for (const key of Object.keys(value).sort()) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) throw new TypeError(`事件 payload 含敏感字段：${key}`);
      object[key] = cloneJson(value[key], ancestors, depth + 1);
    }
    return object;
  })();
  ancestors.delete(value);
  return result;
}
async function readLockPid(lockPath, fsOps) { try { const token = await fsOps.readFile(lockPath, 'utf8'); return Number(String(token).split(':', 1)[0]); } catch { return null; } }
function isProcessAlive(pid) { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } }
function isPlainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype; }
function assertExactKeys(value, keys, label) { const actual = Object.keys(value); if (actual.length !== keys.size || actual.some((key) => !keys.has(key))) throw new TypeError(`${label} 字段不完整或不受支持`); }
function deepFreeze(value) { if (value && typeof value === 'object' && !Object.isFrozen(value)) { for (const child of Object.values(value)) deepFreeze(child); Object.freeze(value); } return value; }

export { EVENT_TYPES, canonicalJson as canonicalizeEventJson, sha256 as computeEventHash };
