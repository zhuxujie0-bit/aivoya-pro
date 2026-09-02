import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { JSDOM } from 'jsdom';

import { createBoardServer } from '../server.mjs';

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

test('React production renderer 提供中文 root', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const baseUrl = await listen(server);
  const response = await fetch(`${baseUrl}/`);
  const html = await response.text();
  const dom = new JSDOM(html);

  assert.equal(response.status, 200);
  assert.equal(dom.window.document.documentElement.lang, 'zh-CN');
  assert.ok(dom.window.document.querySelector('#root'));
  const rootPackage = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'));
  const workspacePackage = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(rootPackage.scripts['dev:linkedin-board:web'], 'npm run build:renderer --workspace @aivoya/linkedin-collector && node tools/linkedin-local-board/localhost.mjs');
  assert.equal(rootPackage.scripts['dev:linkedin-board'], 'npm run build:renderer --workspace @aivoya/linkedin-collector && npm exec --workspace @aivoya/desktop -- electron ../../tools/linkedin-local-board/system-browser-desktop.mjs');
  assert.deepEqual(workspacePackage.scripts.test.split(' && '), [
    'npm run build:renderer',
    'npm run build:panel',
    'npm run test:renderer',
    'node --test test/*.test.mjs',
  ]);
});

test('React production renderer 不内联可执行内容', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const html = await (await fetch(`${await listen(server)}/`)).text();

  assert.doesNotMatch(html, /<style\b/iu);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/iu);
  assert.doesNotMatch(html, /https?:\/\//iu);
});

test('React production renderer 仅引用同源外部资源', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const baseUrl = await listen(server);
  const response = await fetch(`${baseUrl}/`);
  const html = await response.text();
  const dom = new JSDOM(html);
  const resources = [...dom.window.document.querySelectorAll('script[src], link[href]')]
    .map((element) => element.getAttribute('src') ?? element.getAttribute('href'));

  assert.deepEqual(resources.sort(), ['./assets/renderer.js', './assets/styles.css']);

  for (const resource of resources) {
    const url = new URL(resource, `${baseUrl}/`);
    assert.equal(url.origin, baseUrl);
    assert.equal((await fetch(url)).status, 200);
  }
});

test('React production renderer 响应保留严格 CSP', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const response = await fetch(`${await listen(server)}/`);

  assert.match(response.headers.get('content-security-policy') ?? '', /script-src 'self'/);
  assert.match(response.headers.get('content-security-policy') ?? '', /style-src 'self'/);
});

test('React production renderer 静态服务维持 allowlist', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const baseUrl = await listen(server);

  assert.equal((await fetch(`${baseUrl}/public/app.js`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/secret.txt`)).status, 404);
});

test('Electron 壳层使用全窗口 renderer、固定 native slot 和视图同步事件', async () => {
  const source = await readFile(new URL('../desktop.mjs', import.meta.url), 'utf8');

  assert.match(source, /minWidth:\s*1100/u);
  assert.match(source, /minHeight:\s*700/u);
  assert.match(source, /createDesktopLayoutController/u);
  assert.match(source, /const layoutController = createDesktopLayoutController\(\{ window, boardView, linkedinView \}\)/u);
  assert.match(source, /layoutController\.dispose\(\)/u);
});
