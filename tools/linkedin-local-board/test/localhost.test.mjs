import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  buildEdgeOpenCommand,
  ensureLocalhostDataDir,
  openInEdge,
  resolveLocalhostDataDir,
  startLocalhostBoard,
} from '../localhost.mjs';

const BOARD_URL = 'http://127.0.0.1:3377';

test('个人数据目录与 Electron 应用使用同一路径', () => {
  assert.equal(
    resolveLocalhostDataDir('/Users/example'),
    '/Users/example/Library/Application Support/Aivoya LinkedIn 采集/看板数据',
  );
});

test('缺失的个人数据目录从空模板安全初始化', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'linkedin-localhost-init-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const homeDir = join(root, 'home');
  const templatePath = join(root, 'empty-runtime.json');
  const template = '{"schemaVersion":2,"account":null,"recentResults":[]}\n';
  await writeFile(templatePath, template);

  const dataDir = await ensureLocalhostDataDir({ homeDir, templatePath });
  const runtimePath = join(dataDir, 'runtime-snapshot.json');

  assert.equal(dataDir, join(
    homeDir,
    'Library',
    'Application Support',
    'Aivoya LinkedIn 采集',
    '看板数据',
  ));
  assert.equal(await readFile(runtimePath, 'utf8'), template);
  assert.equal((await stat(runtimePath)).mode & 0o777, 0o600);
});

test('已有个人运行快照不会被模板覆盖', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'linkedin-localhost-preserve-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const homeDir = join(root, 'home');
  const templatePath = join(root, 'empty-runtime.json');
  await writeFile(templatePath, '{"template":true}\n');
  const dataDir = await ensureLocalhostDataDir({ homeDir, templatePath });
  const runtimePath = join(dataDir, 'runtime-snapshot.json');
  await writeFile(runtimePath, '{"personal":"preserve"}\n');

  await ensureLocalhostDataDir({ homeDir, templatePath });

  assert.equal(await readFile(runtimePath, 'utf8'), '{"personal":"preserve"}\n');
});

test('默认浏览器命令只用 Microsoft Edge 打开本地 URL', () => {
  assert.deepEqual(buildEdgeOpenCommand(BOARD_URL), {
    command: '/usr/bin/open',
    args: ['-a', 'Microsoft Edge', BOARD_URL],
    options: { stdio: 'ignore' },
  });
});

test('Edge opener 执行固定本地命令并等待成功退出', async () => {
  const child = new EventEmitter();
  const calls = [];
  const opening = openInEdge(BOARD_URL, {
    spawnImpl: (...args) => {
      calls.push(args);
      queueMicrotask(() => child.emit('exit', 0));
      return child;
    },
  });

  await opening;
  assert.deepEqual(calls, [[
    '/usr/bin/open',
    ['-a', 'Microsoft Edge', BOARD_URL],
    { stdio: 'ignore' },
  ]]);
});

test('正式 Edge 失败后只回退一次 Edge Dev', async () => {
  const calls = [];
  await openInEdge(BOARD_URL, {
    spawnImpl: (...args) => {
      const child = new EventEmitter();
      calls.push(args);
      const application = args[1][1];
      queueMicrotask(() => child.emit('exit', application === 'Microsoft Edge' ? 1 : 0));
      return child;
    },
  });

  assert.deepEqual(calls.map(([, args]) => args), [
    ['-a', 'Microsoft Edge', BOARD_URL],
    ['-a', 'Microsoft Edge Dev', BOARD_URL],
  ]);
});

test('正式 Edge 和 Edge Dev 都失败时返回包含两个候选的错误', async () => {
  const applications = [];
  await assert.rejects(() => openInEdge(BOARD_URL, {
    spawnImpl: (_command, args) => {
      const child = new EventEmitter();
      applications.push(args[1]);
      queueMicrotask(() => child.emit('exit', 1));
      return child;
    },
  }), /Microsoft Edge：退出码 1；Microsoft Edge Dev：退出码 1/);

  assert.deepEqual(applications, ['Microsoft Edge', 'Microsoft Edge Dev']);
});

test('--no-open 只在 loopback 启动且不调用浏览器 opener', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'linkedin-localhost-no-open-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = await createLauncherFixture(root);
  let openerCalls = 0;

  const result = await startLocalhostBoard({
    argv: ['--no-open'],
    homeDir: fixture.homeDir,
    templatePath: fixture.templatePath,
    createServer: fixture.createServer,
    openBrowser: async () => { openerCalls += 1; },
    stdout: { write() {} },
  });

  assert.deepEqual(fixture.listenCalls, [{ port: 3377, host: '127.0.0.1' }]);
  assert.equal(fixture.serverOptions.dataDir, resolveLocalhostDataDir(fixture.homeDir));
  assert.equal(openerCalls, 0);
  assert.equal(result.url, BOARD_URL);
  assert.equal(result.opened, false);
});

test('默认启动在监听成功后打开 Edge', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'linkedin-localhost-open-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = await createLauncherFixture(root);
  const opened = [];

  const result = await startLocalhostBoard({
    argv: [],
    homeDir: fixture.homeDir,
    templatePath: fixture.templatePath,
    createServer: fixture.createServer,
    openBrowser: async (url) => { opened.push(url); },
    stdout: { write() {} },
  });

  assert.deepEqual(opened, [BOARD_URL]);
  assert.equal(result.opened, true);
});

test('监听启动失败时返回明确错误且不打开浏览器', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'linkedin-localhost-failure-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = await createLauncherFixture(root, {
    listenError: Object.assign(new Error('address already in use'), { code: 'EADDRINUSE' }),
  });
  let openerCalls = 0;

  await assert.rejects(() => startLocalhostBoard({
    argv: ['--no-open'],
    homeDir: fixture.homeDir,
    templatePath: fixture.templatePath,
    createServer: fixture.createServer,
    openBrowser: async () => { openerCalls += 1; },
    stdout: { write() {} },
  }), /localhost 看板启动失败：address already in use/);
  assert.equal(openerCalls, 0);
});

async function createLauncherFixture(root, { listenError = null } = {}) {
  const homeDir = join(root, 'home');
  const templatePath = join(root, 'runtime-template.json');
  await writeFile(templatePath, '{"empty":true}\n');
  const listenCalls = [];
  const serverOptions = {};
  const server = new EventEmitter();
  server.listen = (port, host, callback) => {
    listenCalls.push({ port, host });
    queueMicrotask(() => {
      if (listenError) server.emit('error', listenError);
      else callback();
    });
    return server;
  };
  const createServer = (options) => {
    Object.assign(serverOptions, options);
    return server;
  };
  return { homeDir, templatePath, listenCalls, serverOptions, createServer };
}
