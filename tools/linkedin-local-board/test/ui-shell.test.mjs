import assert from 'node:assert/strict';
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

test('页面只保留实时采集监控所需区域', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const html = await (await fetch(`${await listen(server)}/`)).text();

  for (const id of [
    'collection-overview',
    'browser-status',
    'account-avatar',
    'account-name',
    'account-role',
    'account-company',
    'account-observed',
    'field-list',
    'recent-results',
    'poll-status',
  ]) {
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

test('监控台使用浅色系统主题与统一线性图标', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const baseUrl = await listen(server);
  const html = await (await fetch(`${baseUrl}/`)).text();
  const css = await (await fetch(`${baseUrl}/styles.css`)).text();
  const dom = new JSDOM(html);
  const style = dom.window.document.createElement('style');
  style.textContent = css;
  dom.window.document.head.append(style);

  assert.equal(
    dom.window.document.querySelector('meta[name="color-scheme"]')?.content,
    'light',
  );
  const rootStyle = [...style.sheet.cssRules].find((rule) => rule.selectorText === ':root')?.style;
  assert.equal(rootStyle?.getPropertyValue('--canvas').trim(), '#f4f2ee');
  assert.equal(rootStyle?.getPropertyValue('--surface').trim(), '#ffffff');
  assert.equal(rootStyle?.getPropertyValue('--primary').trim(), '#0a66c2');
  assert.match(rootStyle?.fontFamily ?? '', /-apple-system/);

  const icons = [...dom.window.document.querySelectorAll('svg.ui-icon')];
  assert.ok(icons.length >= 5);
  for (const icon of icons) {
    assert.equal(icon.getAttribute('fill'), 'none');
    assert.equal(icon.getAttribute('stroke'), 'currentColor');
    assert.equal(icon.getAttribute('stroke-linecap'), 'round');
    assert.equal(icon.getAttribute('stroke-linejoin'), 'round');
  }
});

test('无需人工处理时提示必须真正隐藏', async (t) => {
  const server = createBoardServer();
  t.after(() => server.close());
  const baseUrl = await listen(server);
  const html = await (await fetch(`${baseUrl}/`)).text();
  const css = await (await fetch(`${baseUrl}/styles.css`)).text();
  const dom = new JSDOM(html);
  const style = dom.window.document.createElement('style');
  style.textContent = css;
  dom.window.document.head.append(style);
  const alert = dom.window.document.querySelector('#human-alert');
  const hasExplicitHiddenRule = [...style.sheet.cssRules].some((rule) => (
    rule.selectorText === '.human-alert[hidden]'
    && rule.style.display === 'none'
  ));

  assert.equal(hasExplicitHiddenRule, true);
  assert.equal(dom.window.getComputedStyle(alert).display, 'none');
  alert.hidden = false;
  assert.notEqual(dom.window.getComputedStyle(alert).display, 'none');
});
