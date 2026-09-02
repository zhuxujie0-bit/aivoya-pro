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
