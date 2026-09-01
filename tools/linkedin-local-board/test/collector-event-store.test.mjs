import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  assert.equal((await (await import('node:fs/promises')).stat(join(dataDir, 'tasks'))).mode & 0o777, 0o700);
  assert.equal((await (await import('node:fs/promises')).stat(eventsDir)).mode & 0o777, 0o700);
  assert.equal((await (await import('node:fs/promises')).stat(join(eventsDir, eventFiles[0]))).mode & 0o777, 0o600);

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

test('写入父目录权限不足时 append 失败，不创建半个正式事件', async (t) => {
  const { dataDir, store } = await makeStore(t);
  await store.append(TASK_ID, { type: 'TASK_CREATED', payload: {}, occurredAt: '2026-09-02T01:00:00.000Z' });
  const eventsDir = join(dataDir, 'tasks', TASK_ID, 'events');
  await chmod(eventsDir, 0o500);
  try {
    await assert.rejects(() => store.append(TASK_ID, { type: 'TASK_STARTED', payload: {}, occurredAt: '2026-09-02T01:00:01.000Z' }));
  } finally {
    await chmod(eventsDir, 0o700);
  }
  assert.equal((await store.readVerified(TASK_ID)).length, 1);
});
