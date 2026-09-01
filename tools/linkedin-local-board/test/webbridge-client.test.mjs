import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

import {
  createWebBridgeClient,
  WebBridgeLiveDisabledError,
} from '../webbridge-client.mjs';

test('默认关闭真实 WebBridge 且不会调用 fetch', async () => {
  let fetchCount = 0;
  const client = createWebBridgeClient({
    session: 'linkedin-known-profiles',
    fetchImpl: async () => {
      fetchCount += 1;
      throw new Error('不应触达网络');
    },
  });

  await assert.rejects(
    () => client.navigateProfile('https://www.linkedin.com/in/sample-person/'),
    WebBridgeLiveDisabledError,
  );
  assert.equal(fetchCount, 0);
});

test('同一任务复用一个 session 和一个标签并严格串行', async () => {
  const bodies = [];
  let active = 0;
  let maxActive = 0;
  const client = createWebBridgeClient({
    session: 'linkedin-known-profiles',
    groupTitle: 'LinkedIn 只读采集',
    liveEnabled: true,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:10086/command');
      active += 1;
      maxActive = Math.max(maxActive, active);
      const body = JSON.parse(options.body);
      bodies.push(body);
      await delay(2);
      active -= 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          data: body.action === 'snapshot'
            ? { url: body.args.url ?? 'https://www.linkedin.com/in/second-person/', title: 'Profile | LinkedIn', tree: [{ role: 'main', name: 'Profile' }] }
            : { success: true, url: body.args.url, tabId: 'tab-1' },
        }),
      };
    },
  });

  await Promise.all([
    client.navigateProfile('https://www.linkedin.com/in/first-person/?trk=test'),
    client.navigateProfile('https://www.linkedin.com/in/second-person/'),
    client.snapshot(),
  ]);

  assert.equal(maxActive, 1);
  assert.deepEqual(bodies.map(({ action }) => action), ['navigate', 'navigate', 'snapshot']);
  assert.ok(bodies.every(({ session }) => session === 'linkedin-known-profiles'));
  assert.deepEqual(bodies[0].args, {
    url: 'https://www.linkedin.com/in/first-person/',
    newTab: true,
    group_title: 'LinkedIn 只读采集',
  });
  assert.deepEqual(bodies[1].args, {
    url: 'https://www.linkedin.com/in/second-person/',
    newTab: false,
  });
  assert.deepEqual(Object.keys(client).sort(), ['findProfileTab', 'navigateProfile', 'snapshot']);
});

test('非 LinkedIn 个人主页在触达 daemon 前被拒绝', async () => {
  let fetchCount = 0;
  const client = createWebBridgeClient({
    session: 'linkedin-known-profiles',
    liveEnabled: true,
    fetchImpl: async () => {
      fetchCount += 1;
      throw new Error('不应触达网络');
    },
  });

  await assert.rejects(
    () => client.navigateProfile('https://example.com/in/sample-person/'),
    /LinkedIn 个人主页/,
  );
  assert.equal(fetchCount, 0);
});

test('解包真实 daemon 的 ok/data 响应并拒绝畸形 envelope', async () => {
  const responses = [
    { ok: true, data: { success: true, url: 'https://www.linkedin.com/in/sample-person/', tabId: 'tab-1' } },
    { ok: true, data: null },
  ];
  const client = createWebBridgeClient({
    session: 'linkedin-known-profiles',
    liveEnabled: true,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => responses.shift(),
    }),
  });

  assert.deepEqual(
    await client.navigateProfile('https://www.linkedin.com/in/sample-person/'),
    { success: true, url: 'https://www.linkedin.com/in/sample-person/', tabId: 'tab-1' },
  );
  await assert.rejects(() => client.snapshot(), /WebBridge 返回了无效响应/);
});
