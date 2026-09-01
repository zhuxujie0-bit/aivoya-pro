import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createBoardServer, loadBoardState } from '../server.mjs';

const SAMPLE_RUNTIME = {
  schemaVersion: 2,
  updatedAt: '2026-09-01T15:36:00+08:00',
  browser: { status: '等待登录', currentUrl: null, aiStatus: '等待任务', needsHuman: false },
  job: {
    status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0,
    currentName: null, currentAction: '等待开始',
  },
  currentRecord: null,
  recentResults: [],
};

async function makeFixture() {
  const root = await mkdtemp(join(tmpdir(), 'linkedin-local-board-'));
  const publicDir = join(root, 'public');
  const dataDir = join(root, 'data');
  await mkdir(publicDir);
  await mkdir(dataDir);
  await writeFile(join(publicDir, 'index.html'), '<!doctype html><title>看板</title>');
  await writeFile(join(publicDir, 'styles.css'), 'body { color: #111; }');
  await writeFile(join(publicDir, 'app.js'), 'globalThis.boardLoaded = true;');
  await writeFile(join(dataDir, 'runtime-snapshot.json'), JSON.stringify(SAMPLE_RUNTIME));
  await writeFile(join(root, 'secret.txt'), 'must-not-leak');
  return { root, publicDir, dataDir };
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.equal(typeof address, 'object');
  return `http://127.0.0.1:${address.port}`;
}

test('状态接口返回真实采集快照和中文语义', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const response = await fetch(`${await listen(server)}/api/state`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const state = await response.json();
  assert.equal(state.runtime.job.status, '等待任务');
  assert.equal(state.truth.unknownMeaning, '证据不足不代表否定');
  assert.equal(state.truth.storageBoundary, '密码、Cookie 和验证码不会进入看板数据');
});

test('状态接口每次请求重新读取原子替换的运行快照', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);
  assert.equal((await (await fetch(`${baseUrl}/api/state`)).json()).runtime.job.total, 0);
  const replacement = structuredClone(SAMPLE_RUNTIME);
  replacement.job.total = 12;
  const tempPath = join(fixture.dataDir, 'runtime-snapshot.json.tmp');
  await writeFile(tempPath, JSON.stringify(replacement));
  await rename(tempPath, join(fixture.dataDir, 'runtime-snapshot.json'));
  assert.equal((await (await fetch(`${baseUrl}/api/state`)).json()).runtime.job.total, 12);
});

test('HEAD 返回响应头但没有响应体', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);
  for (const route of ['/api/state', '/styles.css']) {
    const response = await fetch(`${baseUrl}${route}`, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '');
  }
});

test('写请求、路径穿越和非白名单文件全部关闭', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);
  assert.equal((await fetch(`${baseUrl}/api/state`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${baseUrl}/%2e%2e%2fsecret.txt`)).status, 403);
  const secretResponse = await fetch(`${baseUrl}/secret.txt`);
  assert.equal(secretResponse.status, 404);
  assert.doesNotMatch(await secretResponse.text(), /must-not-leak/);
});

test('状态文件损坏时关闭失败而不是显示旧数据', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  await writeFile(join(fixture.dataDir, 'runtime-snapshot.json'), '{not-json');
  await assert.rejects(() => loadBoardState(fixture.dataDir), /Invalid JSON/);
});

