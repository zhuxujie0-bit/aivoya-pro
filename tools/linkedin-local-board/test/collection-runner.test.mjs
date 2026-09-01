import assert from 'node:assert/strict';
import test from 'node:test';

import { collectKnownProfiles } from '../collection-runner.mjs';
import { createWebBridgeClient } from '../webbridge-client.mjs';

function interpreterResult(name) {
  return {
    fields: {
      fullName: name,
      headline: `${name} headline`,
      title: 'Product Manager',
      companyName: 'Example Manufacturing',
      location: 'Hong Kong SAR',
    },
    evidence: {
      fullName: `heading ${name}`,
      headline: `text ${name} headline`,
      title: 'Experience Product Manager · Present',
      companyName: 'Experience Example Manufacturing · Present',
      location: 'location Hong Kong SAR',
    },
  };
}

test('未显式启用 live 时不调用 client、解释器或存储', async () => {
  const calls = [];
  const result = await collectKnownProfiles({
    profileUrls: ['https://www.linkedin.com/in/sample-person/'],
    client: {
      navigateProfile: async () => calls.push('navigate'),
      snapshot: async () => calls.push('snapshot'),
    },
    interpreter: { interpret: async () => calls.push('interpret') },
    store: {
      findFresh: async () => calls.push('findFresh'),
      save: async () => calls.push('save'),
    },
  });

  assert.deepEqual(result, {
    status: 'LIVE_DISABLED',
    reason: 'EXPLICIT_LIVE_FLAG_REQUIRED',
    commandsUsed: 0,
    items: [],
  });
  assert.deepEqual(calls, []);
});

test('已知主页按单并发顺序采集且解释器只看到有限可见证据', async () => {
  const profileUrls = [
    'https://www.linkedin.com/in/first-person/',
    'https://www.linkedin.com/in/second-person/',
  ];
  const events = [];
  const interpreterInputs = [];
  const saved = [];
  let currentUrl;
  const result = await collectKnownProfiles({
    liveEnabled: true,
    profileUrls,
    now: () => new Date('2026-09-01T18:00:00.000Z'),
    client: {
      navigateProfile: async (url) => {
        events.push(`navigate:${url}`);
        currentUrl = url;
        return { success: true, url, tabId: 'tab-1' };
      },
      snapshot: async () => {
        events.push(`snapshot:${currentUrl}`);
        const name = currentUrl.includes('first-') ? 'First Person' : 'Second Person';
        return {
          url: currentUrl,
          title: `${name} | LinkedIn`,
          tree: `main\n heading ${name}\n text ${name} headline\n Experience Product Manager · Present\n Example Manufacturing · Present\n location Hong Kong SAR`,
        };
      },
    },
    interpreter: {
      interpret: async (input) => {
        interpreterInputs.push(input);
        return interpreterResult(input.pageTitle.split(' | ')[0]);
      },
    },
    store: {
      findFresh: async () => null,
      save: async (record) => saved.push(record),
    },
    budget: { maxProfiles: 2, maxCommands: 4, maxSnapshotChars: 2_000 },
  });

  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.commandsUsed, 4);
  assert.deepEqual(events, [
    `navigate:${profileUrls[0]}`,
    `snapshot:${profileUrls[0]}`,
    `navigate:${profileUrls[1]}`,
    `snapshot:${profileUrls[1]}`,
  ]);
  assert.equal(saved.length, 2);
  assert.deepEqual(Object.keys(interpreterInputs[0]).sort(), [
    'accessibilitySnapshot', 'pageTitle', 'profileUrl', 'snapshotTruncated',
  ]);
  assert.equal('html' in interpreterInputs[0], false);
});

test('登录与验证码页面立即 NEEDS_USER 且不会解释、保存或重试', async () => {
  let navigateCount = 0;
  let snapshotCount = 0;
  let interpretCount = 0;
  let saveCount = 0;
  const result = await collectKnownProfiles({
    liveEnabled: true,
    profileUrls: [
      'https://www.linkedin.com/in/first-person/',
      'https://www.linkedin.com/in/second-person/',
    ],
    client: {
      navigateProfile: async () => {
        navigateCount += 1;
        return { success: true, tabId: 'tab-1' };
      },
      snapshot: async () => {
        snapshotCount += 1;
        return {
          url: 'https://www.linkedin.com/checkpoint/challenge/',
          title: 'Security verification | LinkedIn',
          tree: 'main CAPTCHA verification required',
        };
      },
    },
    interpreter: { interpret: async () => { interpretCount += 1; } },
    store: {
      findFresh: async () => null,
      save: async () => { saveCount += 1; },
    },
  });

  assert.equal(result.status, 'NEEDS_USER');
  assert.equal(result.reason, 'CHECKPOINT');
  assert.equal(navigateCount, 1);
  assert.equal(snapshotCount, 1);
  assert.equal(interpretCount, 0);
  assert.equal(saveCount, 0);
});

test('限流页面立即 BLOCKED 且缓存命中不消耗命令预算', async () => {
  const cached = { profileUrl: 'https://www.linkedin.com/in/cached-person/' };
  let navigateCount = 0;
  const result = await collectKnownProfiles({
    liveEnabled: true,
    profileUrls: [cached.profileUrl, 'https://www.linkedin.com/in/rate-limited-person/'],
    client: {
      navigateProfile: async () => {
        navigateCount += 1;
        return { success: true, tabId: 'tab-1' };
      },
      snapshot: async () => ({
        url: 'https://www.linkedin.com/in/rate-limited-person/',
        title: 'LinkedIn',
        tree: 'You have reached the weekly invitation limit. Too many requests.',
      }),
    },
    interpreter: { interpret: async () => assert.fail('限流时不应解释页面') },
    store: {
      findFresh: async (url) => url === cached.profileUrl ? cached : null,
      save: async () => assert.fail('限流时不应保存'),
    },
    budget: { maxProfiles: 2, maxCommands: 2, maxSnapshotChars: 2_000 },
  });

  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.reason, 'RATE_LIMIT');
  assert.equal(result.commandsUsed, 2);
  assert.equal(navigateCount, 1);
  assert.equal(result.items[0].status, 'CACHED');
});

test('页面落到其他个人主页时拒绝把证据归到目标 URL', async () => {
  let interpretCount = 0;
  let saveCount = 0;
  const result = await collectKnownProfiles({
    liveEnabled: true,
    profileUrls: ['https://www.linkedin.com/in/requested-person/'],
    client: {
      navigateProfile: async () => ({ success: true, tabId: 'tab-1' }),
      snapshot: async () => ({
        url: 'https://www.linkedin.com/in/different-person/',
        title: 'Different Person | LinkedIn',
        tree: 'main heading Different Person',
      }),
    },
    interpreter: { interpret: async () => { interpretCount += 1; } },
    store: {
      findFresh: async () => null,
      save: async () => { saveCount += 1; },
    },
  });

  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.reason, 'PROFILE_URL_MISMATCH');
  assert.equal(interpretCount, 0);
  assert.equal(saveCount, 0);
});

test('observedAt 使用 snapshot 返回后的观察时间', async () => {
  const clock = [
    new Date('2026-09-01T18:00:00.000Z'),
    new Date('2026-09-01T18:00:05.000Z'),
  ];
  let saved;
  await collectKnownProfiles({
    liveEnabled: true,
    profileUrls: ['https://www.linkedin.com/in/sample-person/'],
    now: () => clock.shift(),
    client: {
      navigateProfile: async () => ({ success: true, tabId: 'tab-1' }),
      snapshot: async () => ({
        url: 'https://www.linkedin.com/in/sample-person/',
        title: 'Sample Person | LinkedIn',
        tree: 'heading Sample Person\ntext Sample Person headline\nExperience Product Manager · Present\nExperience Example Manufacturing · Present\nlocation Hong Kong SAR',
      }),
    },
    interpreter: { interpret: async () => interpreterResult('Sample Person') },
    store: {
      findFresh: async () => null,
      save: async (record) => { saved = record; },
    },
  });

  assert.equal(saved.observedAt, '2026-09-01T18:00:05.000Z');
});

test('缓存文件不可读时关闭失败且不触达 WebBridge', async () => {
  let navigateCount = 0;
  const result = await collectKnownProfiles({
    liveEnabled: true,
    profileUrls: ['https://www.linkedin.com/in/sample-person/'],
    client: {
      navigateProfile: async () => { navigateCount += 1; },
      snapshot: async () => assert.fail('不应读取页面'),
    },
    interpreter: { interpret: async () => assert.fail('不应解释页面') },
    store: {
      findFresh: async () => { throw new Error('invalid cache'); },
      save: async () => assert.fail('不应保存'),
    },
  });

  assert.deepEqual(result, {
    status: 'BLOCKED',
    reason: 'STORAGE_UNAVAILABLE',
    commandsUsed: 0,
    items: [],
  });
  assert.equal(navigateCount, 0);
});

test('真实 ok/data envelope 与结构化 tree 可贯通 client 到 runner', async () => {
  const daemonData = [
    {
      success: true,
      url: 'https://www.linkedin.com/in/sample-person/',
      tabId: 'tab-1',
    },
    {
      url: 'https://www.linkedin.com/in/sample-person/',
      title: 'Sample Person | LinkedIn',
      tree: [{ role: 'heading', name: 'Sample Person' }],
    },
  ];
  const client = createWebBridgeClient({
    session: 'linkedin-envelope-integration',
    liveEnabled: true,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, data: daemonData.shift() }),
    }),
  });
  let saved;
  const result = await collectKnownProfiles({
    liveEnabled: true,
    profileUrls: ['https://www.linkedin.com/in/sample-person/'],
    client,
    interpreter: {
      interpret: async ({ accessibilitySnapshot }) => {
        assert.equal(accessibilitySnapshot, '[{"name":"Sample Person","role":"heading"}]');
        return {
          fields: {
            fullName: 'Sample Person',
            headline: null,
            title: null,
            companyName: null,
            location: null,
          },
          evidence: {
            fullName: '"name":"Sample Person"',
            headline: null,
            title: null,
            companyName: null,
            location: null,
          },
        };
      },
    },
    store: {
      findFresh: async () => null,
      save: async (record) => { saved = record; },
    },
  });

  assert.equal(result.status, 'COMPLETED');
  assert.equal(saved.fullName, 'Sample Person');
});
