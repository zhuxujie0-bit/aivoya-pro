import assert from 'node:assert/strict';
import test from 'node:test';

import { createBoardServer } from '../server.mjs';

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

test('页面只保留实时采集监控所需区域', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const html = await (await fetch(`${await listen(server)}/`)).text();

  for (const id of ['collection-overview', 'browser-status', 'field-list', 'recent-results', 'poll-status']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  for (const oldId of ['truth-banner', 'milestone-list', 'connection-list', 'task-stats', 'task-list', 'task-detail', 'event-list']) {
    assert.doesNotMatch(html, new RegExp(`id="${oldId}"`));
  }
});

test('页面可见文案使用中文且不包含模拟与工程装饰文案', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const html = await (await fetch(`${await listen(server)}/`)).text();
  const visibleText = html.replace(/<script[\s\S]*?<\/script>/giu, '').replace(/<style[\s\S]*?<\/style>/giu, '').replace(/<[^>]+>/gu, ' ');

  assert.match(visibleText, /LinkedIn 实时采集/);
  assert.match(visibleText, /等待采集任务/);
  assert.doesNotMatch(visibleText, /synthetic|fixture|mock|local read|board|truth boundary|模拟|演示/iu);
});

test('页面在严格内容策略下继续使用外部脚本和样式', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const html = await (await fetch(`${await listen(server)}/`)).text();
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/iu);
  assert.doesNotMatch(html, /<style\b/iu);
  assert.match(html, /<script type="module" src="\/app\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/styles\.css">/);
});

