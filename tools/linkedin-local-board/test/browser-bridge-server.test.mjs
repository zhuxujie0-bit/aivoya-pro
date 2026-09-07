import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EDGE_EXTENSION_ID,
  startBrowserBridgeServer,
} from '../browser-bridge-server.mjs';

const EXTENSION_ORIGIN = `chrome-extension://${EDGE_EXTENSION_ID}`;
const NOW = Date.parse('2026-09-02T09:15:00.000Z');

async function fixture(t, options = {}) {
  const statuses = [];
  const bridge = await startBrowserBridgeServer({
    expectedExtensionId: EDGE_EXTENSION_ID,
    clock: () => NOW,
    onStatus: (status) => statuses.push(status),
    ...options,
  });
  t.after(() => bridge.close());
  return { bridge, statuses };
}

async function jsonRequest(url, { origin = EXTENSION_ORIGIN, token, body, method = 'POST' } = {}) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function pairSession(bridge) {
  const pairing = bridge.createPairing();
  const parsed = new URL(pairing.url);
  const response = await jsonRequest(`${bridge.origin}/v1/pair`, { body: { protocolVersion: 1, pairId: pairing.pairId, code: parsed.hash.slice(1) } });
  return response.json();
}

test('pairing URL keeps the one-time code in the fragment and the served page never renders it', async (t) => {
  const { bridge } = await fixture(t);
  const pairing = bridge.createPairing();
  const parsed = new URL(pairing.url);
  assert.equal(parsed.origin, bridge.origin);
  assert.match(parsed.pathname, /^\/pair\/[a-f0-9-]+$/u);
  assert.ok(parsed.hash.length > 40);
  const code = parsed.hash.slice(1);
  const response = await fetch(`${parsed.origin}${parsed.pathname}`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.doesNotMatch(html, new RegExp(code, 'u'));
  assert.match(response.headers.get('referrer-policy') ?? '', /no-referrer/u);
});

test('pairing requires the fixed extension origin and a fresh one-time code', async (t) => {
  const { bridge } = await fixture(t);
  const pairing = bridge.createPairing();
  const parsed = new URL(pairing.url);
  const input = { protocolVersion: 1, pairId: pairing.pairId, code: parsed.hash.slice(1) };

  assert.equal((await jsonRequest(`${bridge.origin}/v1/pair`, { origin: 'https://evil.example', body: input })).status, 403);
  assert.equal((await jsonRequest(`${bridge.origin}/v1/pair`, { body: { ...input, code: 'wrong' } })).status, 401);

  const response = await jsonRequest(`${bridge.origin}/v1/pair`, { body: input });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), EXTENSION_ORIGIN);
  const session = await response.json();
  assert.equal(session.protocolVersion, 1);
  assert.match(session.sessionId, /^[a-f0-9-]{36}$/u);
  assert.ok(typeof session.sessionToken === 'string' && session.sessionToken.length >= 40);
  assert.equal((await jsonRequest(`${bridge.origin}/v1/pair`, { body: input })).status, 409);
});

test('status channel accepts monotonic sanitized auth observations and rejects replay or credential-shaped payloads', async (t) => {
  const { bridge, statuses } = await fixture(t);
  const pairing = bridge.createPairing();
  const parsed = new URL(pairing.url);
  const paired = await jsonRequest(`${bridge.origin}/v1/pair`, { body: { protocolVersion: 1, pairId: pairing.pairId, code: parsed.hash.slice(1) } });
  const session = await paired.json();
  const statusUrl = `${bridge.origin}/v1/status`;
  const observedAt = '2026-09-02T09:15:00.000Z';

  const accepted = await jsonRequest(statusUrl, { token: session.sessionToken, body: { protocolVersion: 1, sequence: 1, status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/bridge-user/', observedAt } });
  assert.equal(accepted.status, 204);
  assert.deepEqual(statuses, [{ status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/bridge-user/', observedAt }]);
  assert.equal((await jsonRequest(statusUrl, { token: session.sessionToken, body: { protocolVersion: 1, sequence: 1, status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/bridge-user/', observedAt } })).status, 409);
  assert.equal((await jsonRequest(statusUrl, { token: session.sessionToken, body: { protocolVersion: 1, sequence: 2, status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/bridge-user/', observedAt, password: 'secret' } })).status, 400);
});

test('已登录但尚未识别本人资料页时，状态可无账号通过且禁止挂空地址账号', async (t) => {
  const { bridge, statuses } = await fixture(t);
  const session = await pairSession(bridge);
  const base = { protocolVersion: 1, status: 'AUTHENTICATED', profileUrl: null, observedAt: '2026-09-02T09:15:00.000Z' };
  assert.equal((await jsonRequest(`${bridge.origin}/v1/status`, { token: session.sessionToken, body: { ...base, sequence: 1 } })).status, 204);
  assert.deepEqual(statuses, [{ status: 'AUTHENTICATED', profileUrl: null, observedAt: base.observedAt }]);

  const response = await jsonRequest(`${bridge.origin}/v1/status`, {
    token: session.sessionToken,
    body: {
      ...base,
      sequence: 2,
      account: { profileUrl: null, fullName: 'Ming Sir', headline: null, title: null, companyName: null, location: null, avatarUrl: null },
    },
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'INVALID_STATUS' });
});

test('status channel accepts only bounded public signed-in account fields', async (t) => {
  const { bridge, statuses } = await fixture(t);
  const pairing = bridge.createPairing();
  const parsed = new URL(pairing.url);
  const paired = await jsonRequest(`${bridge.origin}/v1/pair`, { body: { protocolVersion: 1, pairId: pairing.pairId, code: parsed.hash.slice(1) } });
  const { sessionToken } = await paired.json();
  const profileUrl = 'https://www.linkedin.com/in/ming-sir-892b56432/';
  const account = { profileUrl, fullName: 'Ming Sir', headline: 'Product Manager at NB Engintel Artifical Intelligence', title: null, companyName: null, location: 'HONG KONG SAR, China', avatarUrl: 'https://media.licdn.com/dms/image/avatar.jpg' };
  const base = { protocolVersion: 1, status: 'AUTHENTICATED', profileUrl, observedAt: '2026-09-02T09:15:00.000Z' };
  assert.equal((await jsonRequest(`${bridge.origin}/v1/status`, { token: sessionToken, body: { ...base, sequence: 1, account } })).status, 204);
  assert.deepEqual(statuses[0], { status: 'AUTHENTICATED', profileUrl, observedAt: base.observedAt, account });
  assert.equal((await jsonRequest(`${bridge.origin}/v1/status`, { token: sessionToken, body: { ...base, sequence: 2, account: { ...account, password: 'secret' } } })).status, 400);
});

test('security-check status carries no page contents and invalid authenticated profile URLs fail closed', async (t) => {
  const { bridge, statuses } = await fixture(t);
  const pairing = bridge.createPairing();
  const parsed = new URL(pairing.url);
  const paired = await jsonRequest(`${bridge.origin}/v1/pair`, { body: { protocolVersion: 1, pairId: pairing.pairId, code: parsed.hash.slice(1) } });
  const { sessionToken } = await paired.json();
  const statusUrl = `${bridge.origin}/v1/status`;
  const observedAt = '2026-09-02T09:15:00.000Z';
  assert.equal((await jsonRequest(statusUrl, { token: sessionToken, body: { protocolVersion: 1, sequence: 1, status: 'SECURITY_CHECK', profileUrl: null, observedAt } })).status, 204);
  assert.deepEqual(statuses[0], { status: 'SECURITY_CHECK', profileUrl: null, observedAt });
  const nonAuthenticated = await jsonRequest(statusUrl, { token: sessionToken, body: { protocolVersion: 1, sequence: 2, status: 'LOGIN_REQUIRED', profileUrl: 'https://www.linkedin.com/in/user/', observedAt } });
  assert.equal(nonAuthenticated.status, 400);
  assert.deepEqual(await nonAuthenticated.json(), { error: 'INVALID_STATUS' });
  assert.equal((await jsonRequest(statusUrl, { token: sessionToken, body: { protocolVersion: 1, sequence: 2, status: 'AUTHENTICATED', profileUrl: 'https://evil.example/in/user/', observedAt } })).status, 400);
});

test('a failed runtime projection leaves the sequence retryable and returns a controlled service error', async (t) => {
  let attempts = 0;
  const { bridge } = await fixture(t, { onStatus: async () => { attempts += 1; if (attempts === 1) throw new Error('projection failed'); } });
  const pairing = bridge.createPairing();
  const parsed = new URL(pairing.url);
  const paired = await jsonRequest(`${bridge.origin}/v1/pair`, { body: { protocolVersion: 1, pairId: pairing.pairId, code: parsed.hash.slice(1) } });
  const { sessionToken } = await paired.json();
  const body = { protocolVersion: 1, sequence: 1, status: 'LOGIN_REQUIRED', profileUrl: null, observedAt: '2026-09-02T09:15:00.000Z' };
  assert.equal((await jsonRequest(`${bridge.origin}/v1/status`, { token: sessionToken, body })).status, 503);
  assert.equal((await jsonRequest(`${bridge.origin}/v1/status`, { token: sessionToken, body })).status, 204);
  assert.equal(attempts, 2);
});

test('搜索意图缺少 key 时 HTTP 200 只降级模型来源，响应不泄露 key', async (t) => {
  const keyFragment = 'search-intent-test-key-fragment';
  const previous = { LLM_API_KEY: process.env.LLM_API_KEY, LLM_BASE_URL: process.env.LLM_BASE_URL, LLM_MODEL: process.env.LLM_MODEL };
  delete process.env.LLM_API_KEY;
  process.env.LLM_BASE_URL = 'https://llm.invalid/v1';
  process.env.LLM_MODEL = 'test-model';
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value;
  });
  const { bridge } = await fixture(t);
  const { sessionToken } = await pairSession(bridge);
  const response = await jsonRequest(`${bridge.origin}/v1/search-intent`, { token: sessionToken, body: { protocolVersion: 1, text: '墨西哥灭蚊器' } });
  assert.equal(response.status, 200);
  const raw = await response.text();
  assert.doesNotMatch(raw, new RegExp(keyFragment, 'u'));
  assert.deepEqual(JSON.parse(raw), {
    variants: [{ query: '墨西哥灭蚊器', lang: 'zh', kind: 'ORIGINAL' }],
    degraded: true,
    reason: 'LLM_NOT_CONFIGURED',
    activeSources: ['A'],
    activeSourceCount: 1,
  });
});

test('搜索意图模型返回非法 JSON 时 HTTP 200 降级且不回显响应正文或 key', async (t) => {
  const keyFragment = 'search-intent-secret-fragment';
  const previous = { LLM_API_KEY: process.env.LLM_API_KEY, LLM_BASE_URL: process.env.LLM_BASE_URL, LLM_MODEL: process.env.LLM_MODEL };
  process.env.LLM_API_KEY = keyFragment;
  process.env.LLM_BASE_URL = 'https://llm.invalid/v1';
  process.env.LLM_MODEL = 'test-model';
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value;
  });
  const { bridge } = await fixture(t, { llmFetch: async () => ({ ok: true, text: async () => `not-json ${keyFragment}` }) });
  const { sessionToken } = await pairSession(bridge);
  const response = await jsonRequest(`${bridge.origin}/v1/search-intent`, { token: sessionToken, body: { protocolVersion: 1, text: '灭蚊器' } });
  assert.equal(response.status, 200);
  const raw = await response.text();
  assert.doesNotMatch(raw, new RegExp(keyFragment, 'u'));
  assert.doesNotMatch(raw, /not-json/u);
  assert.deepEqual(JSON.parse(raw), {
    variants: [{ query: '灭蚊器', lang: 'zh', kind: 'ORIGINAL' }],
    degraded: true,
    reason: 'LLM_INVALID_JSON',
    activeSources: ['A'],
    activeSourceCount: 1,
  });
});

test('厂商不支持 json_schema 时退到 json_object，不因此丢掉模型这一路', async (t) => {
  // 真机实测：DeepSeek 对 json_schema 直接回 400「This response_format type is
  // unavailable now」，而 json_object 正常返回。写死 json_schema 会让整条模型来源
  // 在这类厂商上永远降级，和 spec §5「接口定死、实现可换」相矛盾。
  const previous = { LLM_API_KEY: process.env.LLM_API_KEY, LLM_BASE_URL: process.env.LLM_BASE_URL, LLM_MODEL: process.env.LLM_MODEL };
  process.env.LLM_API_KEY = 'fallback-test-key';
  process.env.LLM_BASE_URL = 'https://llm.invalid/v1';
  process.env.LLM_MODEL = 'test-model';
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value;
  });
  const formats = [];
  const llmFetch = async (_url, init) => {
    const format = JSON.parse(init.body).response_format?.type;
    formats.push(format);
    if (format === 'json_schema') return { ok: false, status: 400, text: async () => '{"error":"unavailable"}' };
    return {
      ok: true,
      text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ variants: [
        { query: '灭蚊器', lang: 'zh', kind: 'ORIGINAL' },
        { query: 'mosquito killer', lang: 'en', kind: 'TRANSLATION' },
        { query: 'pest control', lang: 'en', kind: 'RELATED' },
      ] }) } }] }),
    };
  };
  const { bridge } = await fixture(t, { llmFetch });
  const { sessionToken } = await pairSession(bridge);
  const response = await jsonRequest(`${bridge.origin}/v1/search-intent`, { token: sessionToken, body: { protocolVersion: 1, text: '灭蚊器' } });
  assert.equal(response.status, 200);
  const payload = JSON.parse(await response.text());

  assert.deepEqual(formats, ['json_schema', 'json_object'], '必须先试严格模式再退到通用模式');
  assert.equal(payload.degraded, false, '退到 json_object 拿到结果就不算降级');
  assert.deepEqual(payload.activeSources, ['A', 'B'], '模型这一路仍然生效');
  assert.ok(payload.variants.length >= 3);
  assert.equal(payload.variants[0].query, '灭蚊器', '原词必须还在第一位');
});
