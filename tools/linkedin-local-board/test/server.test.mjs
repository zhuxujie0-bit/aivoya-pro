import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createBoardServer, loadBoardState, startBoardServer, PORT } from '../server.mjs';

const SAMPLE_RUNTIME = {
  schemaVersion: 2,
  updatedAt: '2026-09-01T15:36:00+08:00',
  browser: { status: '等待登录', currentUrl: null, aiStatus: '等待任务', needsHuman: false },
  account: null,
  job: {
    status: '等待任务', total: 0, completed: 0, failed: 0, needsHuman: 0,
    currentName: null, currentAction: '等待开始',
  },
  currentRecord: null,
  recentResults: [
    {
      recordId: 'record-1',
      fullName: '张三',
      title: '采购经理',
      companyName: '甲公司',
      linkedinUrl: 'https://www.linkedin.com/in/zhang-san',
      sourceUrl: 'https://www.linkedin.com/in/zhang-san',
      collectedAt: '2026-09-01T15:36:00+08:00',
      status: '采集成功',
    },
    {
      recordId: 'record-2',
      fullName: '李四',
      title: '质量总监',
      companyName: '乙公司',
      linkedinUrl: 'https://www.linkedin.com/in/li-si',
      sourceUrl: 'https://www.linkedin.com/in/li-si',
      collectedAt: '2026-09-01T15:37:00+08:00',
      status: '需要人工处理',
    },
  ],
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

test('状态接口接受 v3 runtime projection 并保留控制能力', async (t) => {
  const fixture = await makeFixture();
  const dataDir = fixture.dataDir;
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  await writeFile(join(dataDir, 'runtime-snapshot.json'), JSON.stringify({
    schemaVersion: 3, taskId: 'server-v3', status: 'IDLE', controlOwner: 'HUMAN', epoch: 0, phase: 'SEARCH', currentOperator: null, currentOperatorLabel: '等待下一步',
    counts: { target: 5, discovered: 0, completed: 0, failed: 0, blocked: 0 }, currentContact: null, currentRecord: null, recentResults: [], blockedReason: null, safeNextStep: 'START',
    browser: { status: '等待登录', currentUrl: null, needsHuman: false }, account: null, executionMode: 'PREVIEW_READONLY', controlAvailability: { startTask: false, pauseAndTakeOver: false, rerunCurrent: false, endTask: false },
  }));
  const server = createBoardServer({ dataDir, publicDir: fixture.publicDir });
  t.after(() => server.close());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/state`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).schemaVersion, 3);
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

test('记录查询接口可按姓名、公司和状态筛选 JSON 数据', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);

  const byName = await (await fetch(`${baseUrl}/api/records?name=%E5%BC%A0`)).json();
  assert.deepEqual(byName.items.map(({ recordId }) => recordId), ['record-1']);

  const byCompany = await (await fetch(`${baseUrl}/api/records?company=%E4%B9%99`)).json();
  assert.deepEqual(byCompany.items.map(({ recordId }) => recordId), ['record-2']);

  const byStatus = await (await fetch(`${baseUrl}/api/records?status=%E9%9C%80%E8%A6%81%E4%BA%BA%E5%B7%A5%E5%A4%84%E7%90%86`)).json();
  assert.deepEqual(byStatus.items.map(({ recordId }) => recordId), ['record-2']);
});

test('账号头像只从本机字节文件提供且没有文件时返回 404', async (t) => {
  const fixture = await makeFixture();
  t.after(() => rm(fixture.root, { recursive: true, force: true }));
  const server = createBoardServer(fixture);
  t.after(() => server.close());
  const baseUrl = await listen(server);

  assert.equal((await fetch(`${baseUrl}/api/account/avatar`)).status, 404);
  const runtime = structuredClone(SAMPLE_RUNTIME);
  runtime.account = {
    publicId: 'sample-person',
    fullName: 'Sample Person',
    headline: 'Product Manager at Example Manufacturing',
    title: 'Product Manager',
    companyName: 'Example Manufacturing',
    location: 'Hong Kong SAR',
    profileUrl: 'https://www.linkedin.com/in/sample-person/',
    sourceUrl: 'https://www.linkedin.com/in/sample-person/',
    observedAt: '2026-09-01T16:40:00+08:00',
    avatarAvailable: true,
    avatarContentType: 'image/jpeg',
  };
  await writeFile(join(fixture.dataDir, 'runtime-snapshot.json'), JSON.stringify(runtime));
  await writeFile(join(fixture.dataDir, 'account-avatar.bin'), Buffer.from([1, 2, 3]));

  const response = await fetch(`${baseUrl}/api/account/avatar`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from([1, 2, 3]));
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

test('正式 server 默认使用 3377、显式 port 0 返回动态 origin，且运行期 error 不会成为未处理事件', async (t) => {
  const fixture = await makeFixture();
  let defaultServer;
  try {
    defaultServer = await startBoardServer(fixture);
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
  }
  if (defaultServer) {
    t.after(() => defaultServer.dispose());
    assert.equal(defaultServer.port, PORT);
    await defaultServer.dispose();
  }
  let runtimeError = null;
  const dynamic = await startBoardServer({ ...fixture, port: 0, onRuntimeError: (error) => { runtimeError = error; } });
  t.after(() => dynamic.dispose());
  assert.notEqual(dynamic.port, PORT);
  assert.equal(dynamic.origin, `http://127.0.0.1:${dynamic.port}`);
  dynamic.server.emit('error', new Error('runtime-test'));
  assert.equal(runtimeError?.message, 'runtime-test');
});

test('server listen 失败会关闭新 server 并 reject', async (t) => {
  const fixture = await makeFixture();
  const blocker = createBoardServer(fixture);
  blocker.listen(45823, '127.0.0.1');
  await new Promise((resolve) => blocker.once('listening', resolve));
  t.after(() => blocker.close());
  await assert.rejects(() => startBoardServer({ ...fixture, port: 45823 }), /EADDRINUSE/);
});
