import assert from 'node:assert/strict';
import { access, chmod, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

import { createCollectorEventStore } from '../collector-event-store.mjs';

const TASK_ID = 'task-events-001';

async function makeStore(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'collector-event-store-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  return { dataDir, store: createCollectorEventStore(dataDir) };
}

test('事件目录及文件使用受限权限，序号连续且哈希链可验证', async (t) => {
  const { dataDir, store } = await makeStore(t);
  await store.append(TASK_ID, { type: 'TASK_CREATED', payload: { taskId: TASK_ID }, occurredAt: '2026-09-02T01:00:00.000Z' });
  await store.append(TASK_ID, { type: 'TASK_STARTED', payload: { source: 'test' }, occurredAt: '2026-09-02T01:00:01.000Z' });

  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  const eventFiles = (await readdir(eventsDir)).filter((name) => name.endsWith('.json')).sort();
  assert.match(eventFiles[0], /^000000000001-[0-9a-f-]{36}\.json$/u);
  assert.match(eventFiles[1], /^000000000002-[0-9a-f-]{36}\.json$/u);
  assert.equal((await stat(join(dataDir, 'tasks'))).mode & 0o777, 0o700);
  assert.equal((await stat(eventsDir)).mode & 0o777, 0o700);
  assert.equal((await stat(join(eventsDir, eventFiles[0]))).mode & 0o777, 0o600);

  const events = await store.readVerified(TASK_ID);
  assert.equal(events.length, 2);
  assert.equal(events[0].schemaVersion, 1);
  assert.equal(events[0].previousHash, '0'.repeat(64));
  assert.equal(events[1].previousHash, events[0].eventHash);
  assert.deepEqual(Object.keys(events[0]).sort(), [
    'eventHash', 'eventId', 'occurredAt', 'payload', 'previousHash', 'schemaVersion', 'sequence', 'taskId', 'type',
  ]);
});

test('恢复忽略临时文件但返回 warning，正式事件损坏则 storage blocked 且不修补历史', async (t) => {
  const { dataDir, store } = await makeStore(t);
  await store.append(TASK_ID, { type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  await writeFile(join(eventsDir, '000000000002-crash.tmp'), '{"partial":true}', { mode: 0o600 });
  const recovered = await store.recover(TASK_ID);
  assert.equal(recovered.storageStatus, 'READY');
  assert.match(recovered.warnings.join('\n'), /temporary|临时|tmp/iu);
  assert.equal(recovered.events.length, 1);

  const first = (await readdir(eventsDir)).find((name) => name.endsWith('.json'));
  await writeFile(join(eventsDir, first), '{broken', { mode: 0o600 });
  const blocked = await store.recover(TASK_ID);
  assert.equal(blocked.storageStatus, 'BLOCKED');
  assert.equal(blocked.events.length, 0);
  assert.match(blocked.reason, /JSON|解析|损坏/iu);
  await assert.rejects(() => store.readVerified(TASK_ID), /JSON|解析|损坏/iu);
});

test('缺序号、重复序号、前哈希和当前哈希错误均 fail closed', async (t) => {
  const { dataDir, store } = await makeStore(t);
  await store.append(TASK_ID, { type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  await store.append(TASK_ID, { type: 'TASK_STARTED', payload: {}, occurredAt: '2026-09-02T01:00:01.000Z' });
  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  const files = (await readdir(eventsDir)).filter((name) => name.endsWith('.json')).sort();
  const firstEvent = JSON.parse(await readFile(join(eventsDir, files[0]), 'utf8'));
  const second = JSON.parse(await readFile(join(eventsDir, files[1]), 'utf8'));

  await rm(join(eventsDir, files[0]));
  await assert.rejects(() => store.readVerified(TASK_ID), /序号|缺口|缺失/iu);
  await writeFile(join(eventsDir, files[0]), JSON.stringify({ ...firstEvent, eventId: second.eventId }), { mode: 0o600 });
  await assert.rejects(() => store.readVerified(TASK_ID), /哈希|重复|previous|前|eventId/iu);
  await writeFile(join(eventsDir, files[0]), JSON.stringify(firstEvent), { mode: 0o600 });
  await writeFile(join(eventsDir, files[1]), JSON.stringify({ ...second, previousHash: 'f'.repeat(64) }), { mode: 0o600 });
  await assert.rejects(() => store.readVerified(TASK_ID), /哈希|previous|前/iu);
  await writeFile(join(eventsDir, files[1]), JSON.stringify({ ...second, eventHash: 'f'.repeat(64) }), { mode: 0o600 });
  await assert.rejects(() => store.readVerified(TASK_ID), /哈希|eventHash/iu);
});

test('事件目录权限较宽时 append 会先收紧并保持事件链完整', async (t) => {
  const { dataDir, store } = await makeStore(t);
  await store.append(TASK_ID, { type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  await chmod(eventsDir, 0o500);
  await store.append(TASK_ID, { type: 'TASK_STARTED', payload: {}, occurredAt: '2026-09-02T01:00:01.000Z' });
  assert.equal((await stat(eventsDir)).mode & 0o777, 0o700);
  assert.equal((await store.readVerified(TASK_ID)).length, 2);
});

test('既有宽权限目录会在后续写入前收紧，畸形正式 JSON 文件名 fail closed', async (t) => {
  const { dataDir, store } = await makeStore(t);
  await store.append(TASK_ID, { type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  const tasksDir = join(dataDir, 'tasks');
  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  await chmod(tasksDir, 0o755);
  await chmod(eventsDir, 0o755);
  await store.append(TASK_ID, { type: 'TASK_STARTED', payload: {}, occurredAt: '2026-09-02T01:00:01.000Z' });
  assert.equal((await stat(tasksDir)).mode & 0o777, 0o700);
  assert.equal((await stat(eventsDir)).mode & 0o777, 0o700);
  await writeFile(join(eventsDir, '000000000003-bad.json'), '{}', { mode: 0o600 });
  for (const name of ['000000000003-bad.json', '0000000000033-00000000-0000-4000-8000-000000000000.json']) {
    if (name !== '000000000003-bad.json') await writeFile(join(eventsDir, name), '{}', { mode: 0o600 });
    await assert.rejects(() => store.readVerified(TASK_ID), /文件名|正式|序号/iu);
    await rm(join(eventsDir, name), { force: true });
  }
});

test('活跃 PID 的过期 lock 不按 mtime 回收，释放后才允许 append', async (t) => {
  const { dataDir, store } = await makeStore(t);
  await store.append(TASK_ID, { type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  const lockPath = join(eventsDir, '.lock');
  await writeFile(lockPath, `${process.pid}:active`, { mode: 0o600 });
  const old = new Date(Date.now() - 60_000);
  await utimes(lockPath, old, old);
  const pending = store.append(TASK_ID, { type: 'TASK_STARTED', payload: {}, occurredAt: '2026-09-02T01:00:01.000Z' });
  await delay(100);
  await access(lockPath);
  await rm(lockPath);
  await pending;
  assert.equal((await store.readVerified(TASK_ID)).length, 2);
});

test('同一序号的两个正式 UUID 文件 fail closed', async (t) => {
  const { dataDir, store } = await makeStore(t);
  await store.append(TASK_ID, { type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  const original = (await readdir(eventsDir)).find((name) => name.endsWith('.json'));
  await writeFile(join(eventsDir, `000000000001-${randomUUID()}.json`), await readFile(join(eventsDir, original)), { mode: 0o600 });
  await assert.rejects(() => store.readVerified(TASK_ID), /重复|序号|eventId/iu);
});

test('重复 sequence 先由文件名元数据稳定检测，不依赖事件内容校验顺序', async (t) => {
  const { dataDir, store } = await makeStore(t);
  const firstId = '11111111-1111-4111-8111-111111111111';
  const secondId = '22222222-2222-4222-8222-222222222222';
  await store.append(TASK_ID, { eventId: firstId, type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  await store.append(TASK_ID, { eventId: secondId, type: 'TASK_STARTED', payload: {}, occurredAt: '2026-09-02T01:00:01.000Z' });
  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  const secondPath = join(eventsDir, `000000000002-${secondId}.json`);
  const duplicatePath = join(eventsDir, `000000000001-${secondId}.json`);
  await writeFile(duplicatePath, await readFile(secondPath), { mode: 0o600 });
  await assert.rejects(() => store.readVerified(TASK_ID), /重复.*序号|序号.*重复/iu);
});

test('事件 payload 递归拒绝敏感字段、完整 HTML、超深、超长和超大数组', async (t) => {
  const { store } = await makeStore(t);
  for (const payload of [
    { nested: { token: 'secret' } },
    { nested: { password: 'secret' } },
    { html: '<html><body>secret</body></html>' },
    { nested: { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } } },
    { long: 'x'.repeat(5001) },
    { list: Array.from({ length: 201 }, () => 1) },
  ]) {
    await assert.rejects(() => store.append(TASK_ID, { type: 'TASK_CREATED', payload }), /payload|敏感|HTML|深度|长度|数组/iu);
  }
});

test('正式事件即使手工重算 hash，payload 总 canonical bytes 超限仍进入 storage block', async (t) => {
  const { dataDir, store } = await makeStore(t);
  await store.append(TASK_ID, { eventId: '33333333-3333-4333-8333-333333333333', type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  const path = join(eventsDir, '000000000001-33333333-3333-4333-8333-333333333333.json');
  const saved = JSON.parse(await readFile(path, 'utf8'));
  const unsigned = { ...saved, payload: { blob: 'x'.repeat(100_001) } };
  delete unsigned.eventHash;
  const canonical = JSON.stringify(Object.fromEntries(Object.keys(unsigned).sort().map((key) => [key, unsigned[key]])));
  await writeFile(path, JSON.stringify({ ...unsigned, eventHash: createHash('sha256').update(canonical).digest('hex') }), { mode: 0o600 });
  const recovered = await store.recover(TASK_ID);
  assert.equal(recovered.storageStatus, 'BLOCKED');
  assert.match(recovered.reason, /payload|体积|上限/iu);
});

test('多个各自未超长的 payload 字段合计 canonical bytes 超限仍被读取阻断', async (t) => {
  const { dataDir, store } = await makeStore(t);
  const eventId = '44444444-4444-4444-8444-444444444444';
  await store.append(TASK_ID, { eventId, type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  const path = join(dataDir, 'tasks', TASK_ID, 'events', `000000000001-${eventId}.json`);
  const saved = JSON.parse(await readFile(path, 'utf8'));
  const payload = Object.fromEntries(Array.from({ length: 22 }, (_, index) => [String.fromCharCode(97 + index), 'x'.repeat(5_000)]));
  const unsigned = { ...saved, payload };
  delete unsigned.eventHash;
  const canonical = JSON.stringify(Object.fromEntries(Object.keys(unsigned).sort().map((key) => [key, unsigned[key]])));
  await writeFile(path, JSON.stringify({ ...unsigned, eventHash: createHash('sha256').update(canonical).digest('hex') }), { mode: 0o600 });
  await assert.rejects(() => store.readVerified(TASK_ID), /payload|体积|上限/iu);
  assert.equal((await store.recover(TASK_ID)).storageStatus, 'BLOCKED');
});

test('正式 event 文件非 regular 或带 group/other 权限时读取阻断且不自动 chmod', async (t) => {
  const { dataDir, store } = await makeStore(t);
  await store.append(TASK_ID, { type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  const eventFile = join(eventsDir, (await readdir(eventsDir)).find((name) => name.endsWith('.json')));
  try {
    await chmod(eventFile, 0o644);
    await assert.rejects(() => store.readVerified(TASK_ID), /权限|0600|storage|文件/iu);
    assert.equal((await stat(eventFile)).mode & 0o777, 0o644);
  } finally { await chmod(eventFile, 0o600); }
});
