import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import { canonicalizeLinkedInProfileUrl } from './collection-contract.mjs';

export const EDGE_EXTENSION_ID = 'knnkdegomofdfenknpeiaembejppbbcf';
export const BRIDGE_PROTOCOL_VERSION = 1;

const HOST = '127.0.0.1';
const BODY_LIMIT = 4_096;
const PAIR_TTL_MS = 5 * 60_000;
const EXTENSION_ID = /^[a-p]{32}$/u;
const STATUS_VALUES = new Set(['LOGIN_REQUIRED', 'SECURITY_CHECK', 'AUTHENTICATED', 'UNKNOWN']);

export async function startBrowserBridgeServer({
  expectedExtensionId = EDGE_EXTENSION_ID,
  clock = () => Date.now(),
  onStatus = () => undefined,
} = {}) {
  if (!EXTENSION_ID.test(expectedExtensionId)) throw new TypeError('Edge 扩展 ID 无效');
  if (typeof clock !== 'function' || typeof onStatus !== 'function') throw new TypeError('浏览器桥接依赖无效');
  const extensionOrigin = `chrome-extension://${expectedExtensionId}`;
  const pairings = new Map();
  const sessions = new Map();
  let origin = null;

  const server = createServer(async (request, response) => {
    applySecurityHeaders(response);
    const requestOrigin = request.headers.origin;
    if (requestOrigin === extensionOrigin) response.setHeader('Access-Control-Allow-Origin', extensionOrigin);
    if (request.method === 'OPTIONS') {
      if (requestOrigin !== extensionOrigin) return send(response, 403, { error: 'ORIGIN_NOT_ALLOWED' });
      response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      response.setHeader('Access-Control-Max-Age', '300');
      response.statusCode = 204;
      response.end();
      return;
    }

    let url;
    try { url = new URL(request.url ?? '/', origin ?? `http://${HOST}`); } catch { return send(response, 400, { error: 'BAD_URL' }); }
    const pairingMatch = /^\/pair\/([0-9a-f-]{36})$/u.exec(url.pathname);
    if (request.method === 'GET' && pairingMatch) {
      const pairing = pairings.get(pairingMatch[1]);
      if (!pairing || pairing.used || pairing.expiresAt <= now(clock)) return send(response, 410, { error: 'PAIRING_EXPIRED' });
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.statusCode = 200;
      response.end(pairingPage(pairing.pairId));
      return;
    }
    if (request.method !== 'POST') return send(response, 405, { error: 'METHOD_NOT_ALLOWED' });
    if (requestOrigin !== extensionOrigin) return send(response, 403, { error: 'ORIGIN_NOT_ALLOWED' });

    let body;
    try { body = await readJsonBody(request); } catch (error) { return send(response, error.code === 'BODY_TOO_LARGE' ? 413 : 400, { error: error.code ?? 'INVALID_JSON' }); }
    if (url.pathname === '/v1/pair') {
      if (!exactKeys(body, ['protocolVersion', 'pairId', 'code']) || body.protocolVersion !== BRIDGE_PROTOCOL_VERSION || typeof body.pairId !== 'string' || typeof body.code !== 'string') return send(response, 400, { error: 'INVALID_PAIRING' });
      const pairing = pairings.get(body.pairId);
      if (!pairing || pairing.expiresAt <= now(clock)) return send(response, 401, { error: 'PAIRING_INVALID' });
      if (pairing.used) return send(response, 409, { error: 'PAIRING_USED' });
      if (!constantTimeEqual(pairing.code, body.code)) return send(response, 401, { error: 'PAIRING_INVALID' });
      pairing.used = true;
      const sessionId = randomUUID();
      const sessionToken = randomBytes(32).toString('base64url');
      sessions.clear();
      sessions.set(sessionId, { sessionId, token: sessionToken, sequence: 0, status: null });
      return send(response, 200, { protocolVersion: BRIDGE_PROTOCOL_VERSION, sessionId, sessionToken, nextSequence: 1 });
    }
    if (url.pathname === '/v1/status') {
      const session = authorize(request, sessions);
      if (!session) return send(response, 401, { error: 'SESSION_INVALID' });
      let status;
      try { status = normalizeStatus(body, session); } catch (error) { return send(response, error.code === 'SEQUENCE_INVALID' ? 409 : 400, { error: error.code ?? 'INVALID_STATUS' }); }
      if (body.sequence !== session.sequence + 1) return send(response, 409, { error: 'SEQUENCE_INVALID' });
      try { await onStatus(Object.freeze({ ...status })); } catch { return send(response, 503, { error: 'PROJECTION_UNAVAILABLE' }); }
      session.sequence = body.sequence;
      session.status = status;
      response.statusCode = 204;
      response.end();
      return;
    }
    return send(response, 404, { error: 'NOT_FOUND' });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, HOST, () => { server.removeListener('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('浏览器桥接未绑定随机端口');
  origin = `http://${HOST}:${address.port}`;

  return Object.freeze({
    origin,
    extensionOrigin,
    createPairing() {
      const pairId = randomUUID();
      const code = randomBytes(32).toString('base64url');
      const expiresAt = now(clock) + PAIR_TTL_MS;
      for (const [id, pairing] of pairings) if (pairing.used || pairing.expiresAt <= now(clock)) pairings.delete(id);
      pairings.set(pairId, { pairId, code, expiresAt, used: false });
      return Object.freeze({ pairId, expiresAt: new Date(expiresAt).toISOString(), url: `${origin}/pair/${pairId}#${code}` });
    },
    getState() {
      const session = [...sessions.values()][0] ?? null;
      return Object.freeze({ paired: Boolean(session), sessionId: session?.sessionId ?? null, status: session?.status ? { ...session.status } : null });
    },
    close() { return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); },
  });
}

function normalizeStatus(body, session) {
  const baseKeys = ['protocolVersion', 'sequence', 'status', 'profileUrl', 'observedAt'];
  if (!exactKeys(body, baseKeys) && !exactKeys(body, [...baseKeys, 'account'])) throw bridgeError('INVALID_STATUS');
  if (body.protocolVersion !== BRIDGE_PROTOCOL_VERSION || !Number.isSafeInteger(body.sequence) || body.sequence < 1 || !STATUS_VALUES.has(body.status)) throw bridgeError('INVALID_STATUS');
  if (typeof body.observedAt !== 'string' || new Date(body.observedAt).toISOString() !== body.observedAt) throw bridgeError('INVALID_STATUS');
  let profileUrl = null;
  if (body.status === 'AUTHENTICATED') {
    try { profileUrl = canonicalizeLinkedInProfileUrl(body.profileUrl); } catch { throw bridgeError('INVALID_PROFILE'); }
    if (profileUrl !== body.profileUrl) throw bridgeError('INVALID_PROFILE');
  } else if (body.profileUrl !== null) throw bridgeError('INVALID_STATUS');
  let account;
  if (Object.hasOwn(body, 'account')) {
    if (body.status !== 'AUTHENTICATED') throw bridgeError('INVALID_STATUS');
    account = normalizeAccount(body.account, profileUrl);
  }
  if (body.sequence <= session.sequence) throw bridgeError('SEQUENCE_INVALID');
  return { status: body.status, profileUrl, observedAt: body.observedAt, ...(account ? { account } : {}) };
}

function normalizeAccount(value, profileUrl) {
  const keys = ['profileUrl', 'fullName', 'headline', 'title', 'companyName', 'location', 'avatarUrl'];
  if (!exactKeys(value, keys) || value.profileUrl !== profileUrl) throw bridgeError('INVALID_ACCOUNT');
  const fullName = boundedText(value.fullName, 200, false);
  const account = { profileUrl, fullName };
  for (const key of ['headline', 'title', 'companyName', 'location']) account[key] = boundedText(value[key], 500, true);
  if (value.avatarUrl === null) account.avatarUrl = null;
  else {
    if (typeof value.avatarUrl !== 'string' || value.avatarUrl.length > 2_048) throw bridgeError('INVALID_ACCOUNT');
    let url;
    try { url = new URL(value.avatarUrl); } catch { throw bridgeError('INVALID_ACCOUNT'); }
    if (url.protocol !== 'https:' || !/^(?:[^.]+\.)*licdn\.(?:com|cn)$/u.test(url.hostname)) throw bridgeError('INVALID_ACCOUNT');
    account.avatarUrl = url.href;
  }
  return account;
}

function boundedText(value, max, nullable) {
  if (value === null && nullable) return null;
  if (typeof value !== 'string') throw bridgeError('INVALID_ACCOUNT');
  const text = value.replaceAll(/\s+/gu, ' ').trim();
  if (!text || text.length > max) throw bridgeError('INVALID_ACCOUNT');
  return text;
}

function authorize(request, sessions) {
  const value = request.headers.authorization;
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) return null;
  const token = value.slice(7);
  return [...sessions.values()].find((session) => constantTimeEqual(session.token, token)) ?? null;
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw bridgeError('BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw bridgeError('INVALID_JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw bridgeError('INVALID_JSON');
  return value;
}

function pairingPage(pairId) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="aivoya-pair-id" content="${pairId}"><title>Aivoya 浏览器配对</title></head><body><main><h1>正在连接 Aivoya</h1><p>请保持此页打开，扩展将自动完成本机配对。</p></main></body></html>`;
}

function applySecurityHeaders(response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'none'; img-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
}

function send(response, statusCode, value) {
  const body = `${JSON.stringify(value)}\n`;
  response.statusCode = statusCode;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Content-Length', Buffer.byteLength(body));
  response.end(body);
}

function exactKeys(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function bridgeError(code) { const error = new Error(code); error.code = code; return error; }
function now(clock) { const value = clock(); return value instanceof Date ? value.getTime() : Number(value); }
