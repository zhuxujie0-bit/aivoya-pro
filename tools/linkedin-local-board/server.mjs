import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateCollectionRecord } from './collection-contract.mjs';
import { validateCollectorRecord, validateEvidence } from './collector-v3-contract.mjs';

export const HOST = '127.0.0.1';
export const PORT = 3377;

const ROOT = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = join(ROOT, 'dist', 'renderer');
const DEFAULT_DATA_DIR = join(ROOT, 'data');
const STORED_FIELD_KEYS = [
  'fullName',
  'title',
  'companyName',
  'linkedinUrl',
  'sourceUrl',
  'collectedAt',
];
const RECORD_KEYS = new Set([
  'recordId',
  ...STORED_FIELD_KEYS,
  'fieldStates',
  'evidence',
]);
const RECENT_RESULT_KEYS = new Set([
  'recordId',
  ...STORED_FIELD_KEYS,
  'status',
]);
const RUNTIME_KEYS = new Set([
  'schemaVersion',
  'updatedAt',
  'browser',
  'account',
  'job',
  'currentRecord',
  'recentResults',
  'collectionCache',
]);
const BROWSER_KEYS = new Set(['status', 'currentUrl', 'aiStatus', 'needsHuman']);
const JOB_KEYS = new Set([
  'status',
  'total',
  'completed',
  'failed',
  'needsHuman',
  'currentName',
  'currentAction',
]);
const EVIDENCE_KEYS = new Set([
  'field',
  'value',
  'sourceUrl',
  'pageTitle',
  'collectedAt',
  'method',
  'excerpt',
]);
const ACCOUNT_KEYS = new Set([
  'publicId',
  'fullName',
  'headline',
  'title',
  'companyName',
  'location',
  'profileUrl',
  'sourceUrl',
  'observedAt',
  'avatarAvailable',
  'avatarContentType',
]);
const FIELD_STATUSES = new Set([
  '等待获取',
  '正在获取',
  '已获取',
  '未获取',
  '需要人工处理',
]);

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/assets/renderer.js', ['assets/renderer.js', 'text/javascript; charset=utf-8']],
  ['/assets/styles.css', ['assets/styles.css', 'text/css; charset=utf-8']],
  // 保持测试夹具和旧版本机静态资源的显式兼容；生产根目录已经切至 Vite 产物。
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/poll-state.js', ['poll-state.js', 'text/javascript; charset=utf-8']],
  ['/view-model.js', ['view-model.js', 'text/javascript; charset=utf-8']],
]);

const SECURITY_HEADERS = Object.freeze({
  'Cache-Control': 'no-store',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "img-src 'self' data:",
    "font-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
    "manifest-src 'none'",
    "worker-src 'none'",
  ].join('; '),
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
});

function assertObject(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
}

function assertString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function assertArray(value, label) {
  if (!Array.isArray(value)) {
    throw new TypeError(`${label} must be an array`);
  }
}

function assertNullableString(value, label) {
  if (value !== null && typeof value !== 'string') {
    throw new TypeError(`${label} must be a string or null`);
  }
}

function assertCount(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative integer`);
  }
}

function assertOnlyKeys(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new TypeError(`不支持的${label}字段：${key}`);
  }
}

export function validateRuntimeSnapshot(runtime) {
  assertObject(runtime, 'runtime snapshot');
  if (runtime.schemaVersion === 3) return validateV3RuntimeSnapshot(runtime);
  assertOnlyKeys(runtime, RUNTIME_KEYS, '运行快照');
  if (runtime.schemaVersion !== 2) {
    throw new TypeError('runtime snapshot schemaVersion must be 2');
  }
  assertString(runtime.updatedAt, 'updatedAt');
  assertObject(runtime.browser, 'browser');
  assertOnlyKeys(runtime.browser, BROWSER_KEYS, '浏览器');
  assertString(runtime.browser.status, 'browser.status');
  assertNullableString(runtime.browser.currentUrl, 'browser.currentUrl');
  assertString(runtime.browser.aiStatus, 'browser.aiStatus');
  if (typeof runtime.browser.needsHuman !== 'boolean') {
    throw new TypeError('browser.needsHuman must be a boolean');
  }
  assertObject(runtime.job, 'job');
  assertOnlyKeys(runtime.job, JOB_KEYS, '任务');
  assertString(runtime.job.status, 'job.status');
  assertNullableString(runtime.job.currentName, 'job.currentName');
  assertString(runtime.job.currentAction, 'job.currentAction');
  for (const key of ['total', 'completed', 'failed', 'needsHuman']) {
    assertCount(runtime.job[key], `job.${key}`);
  }

  if (runtime.account !== null) {
    assertObject(runtime.account, 'account');
    for (const key of Object.keys(runtime.account)) {
      if (!ACCOUNT_KEYS.has(key)) throw new TypeError(`不支持的账号字段：${key}`);
    }
    for (const key of ['publicId', 'fullName', 'profileUrl', 'sourceUrl', 'observedAt']) {
      assertString(runtime.account[key], `account.${key}`);
    }
    for (const key of ['headline', 'title', 'companyName', 'location', 'avatarContentType']) {
      assertNullableString(runtime.account[key], `account.${key}`);
    }
    if (typeof runtime.account.avatarAvailable !== 'boolean') {
      throw new TypeError('account.avatarAvailable must be a boolean');
    }
  }

  if (runtime.currentRecord !== null) {
    validateRecord(runtime.currentRecord, 'currentRecord', true);
  }
  assertArray(runtime.recentResults, 'recentResults');
  for (const result of runtime.recentResults) {
    validateRecord(result, 'recentResult', false);
  }
  if (runtime.collectionCache !== undefined) {
    assertArray(runtime.collectionCache, 'collectionCache');
    for (const record of runtime.collectionCache) validateCollectionRecord(record);
  }
  return runtime;
}

function validateV3RuntimeSnapshot(runtime) {
  assertOnlyKeys(runtime, new Set(['schemaVersion', 'taskId', 'storageStatus', 'status', 'controlOwner', 'epoch', 'phase', 'checkpoint', 'currentOperator', 'currentOperatorLabel', 'counts', 'currentContact', 'currentRecord', 'currentEvidence', 'recentResults', 'blockedReason', 'safeNextStep', 'browser', 'account', 'executionMode', 'controlAvailability', 'browserBridge', 'warnings', 'updatedAt']), '运行快照');
  assertNullableString(runtime.taskId, 'taskId'); if (runtime.storageStatus !== undefined) assertString(runtime.storageStatus, 'storageStatus');
  assertString(runtime.status, 'status'); assertString(runtime.controlOwner, 'controlOwner'); assertCount(runtime.epoch, 'epoch');
  assertString(runtime.phase, 'phase'); assertNullableString(runtime.currentOperator, 'currentOperator'); assertString(runtime.currentOperatorLabel, 'currentOperatorLabel');
  if (runtime.updatedAt !== undefined) assertString(runtime.updatedAt, 'updatedAt');
  if (runtime.checkpoint !== undefined) assertObject(runtime.checkpoint, 'checkpoint');
  if (runtime.warnings !== undefined) assertArray(runtime.warnings, 'warnings');
  assertObject(runtime.counts, 'counts'); for (const key of ['target', 'discovered', 'completed', 'failed', 'blocked']) assertCount(runtime.counts[key], `counts.${key}`);
  if (runtime.currentContact !== null) assertObject(runtime.currentContact, 'currentContact');
  if (runtime.currentRecord !== null) validateCollectorRecord(runtime.currentRecord);
  if (runtime.currentEvidence !== undefined) { assertArray(runtime.currentEvidence, 'currentEvidence'); for (const evidence of runtime.currentEvidence) validateEvidence(evidence); }
  assertArray(runtime.recentResults, 'recentResults');
  assertObject(runtime.browser, 'browser'); assertString(runtime.browser.status, 'browser.status'); assertNullableString(runtime.browser.currentUrl, 'browser.currentUrl'); if (typeof runtime.browser.needsHuman !== 'boolean') throw new TypeError('browser.needsHuman must be a boolean');
  if (runtime.account !== null) assertObject(runtime.account, 'account');
  assertString(runtime.executionMode, 'executionMode'); assertObject(runtime.controlAvailability, 'controlAvailability');
  for (const key of ['startTask', 'pauseAndTakeOver', 'rerunCurrent', 'endTask']) if (typeof runtime.controlAvailability[key] !== 'boolean') throw new TypeError(`controlAvailability.${key} must be boolean`);
  if (runtime.browserBridge !== undefined) {
    assertObject(runtime.browserBridge, 'browserBridge');
    assertOnlyKeys(runtime.browserBridge, new Set(['status', 'paired', 'profileUrl', 'observedAt', 'pairingExpiresAt']), '浏览器桥接');
    if (!['UNPAIRED', 'PAIRING', 'WAITING_FOR_LOGIN', 'SECURITY_CHECK', 'AUTHENTICATED', 'UNKNOWN'].includes(runtime.browserBridge.status)) throw new TypeError('browserBridge.status 无效');
    if (typeof runtime.browserBridge.paired !== 'boolean') throw new TypeError('browserBridge.paired 必须为 boolean');
    for (const key of ['profileUrl', 'observedAt', 'pairingExpiresAt']) assertNullableString(runtime.browserBridge[key], `browserBridge.${key}`);
  }
  return runtime;
}

function validateRecord(record, label, withEvidence) {
  assertObject(record, label);
  assertOnlyKeys(record, withEvidence ? RECORD_KEYS : RECENT_RESULT_KEYS, '记录');
  assertString(record.recordId, `${label}.recordId`);
  for (const key of STORED_FIELD_KEYS) {
    assertNullableString(record[key], `${label}.${key}`);
  }
  if (!withEvidence) {
    assertString(record.status, `${label}.status`);
    return;
  }
  assertObject(record.fieldStates, `${label}.fieldStates`);
  assertOnlyKeys(record.fieldStates, new Set(STORED_FIELD_KEYS), '字段状态');
  for (const key of STORED_FIELD_KEYS) {
    if (!FIELD_STATUSES.has(record.fieldStates[key])) {
      throw new TypeError(`不支持的字段状态：${key}`);
    }
  }
  assertArray(record.evidence, `${label}.evidence`);
  for (const evidence of record.evidence) {
    assertObject(evidence, 'evidence');
    assertOnlyKeys(evidence, EVIDENCE_KEYS, '证据');
    for (const key of ['field', 'value', 'sourceUrl', 'pageTitle', 'collectedAt', 'method', 'excerpt']) {
      assertString(evidence[key], `evidence.${key}`);
    }
    if (!STORED_FIELD_KEYS.includes(evidence.field)) {
      throw new TypeError(`不支持的证据字段：${evidence.field}`);
    }
  }
}

async function readJson(pathname) {
  let source;
  try {
    source = await readFile(pathname, 'utf8');
  } catch (error) {
    throw new Error(`Unable to read required state file: ${error.code ?? 'UNKNOWN'}`);
  }

  try {
    return JSON.parse(source);
  } catch {
    throw new SyntaxError(`Invalid JSON in required state file: ${pathname.split('/').at(-1)}`);
  }
}

export async function loadBoardState(dataDir = DEFAULT_DATA_DIR) {
  const runtime = await readJson(join(dataDir, 'runtime-snapshot.json'));
  validateRuntimeSnapshot(runtime);
  return {
    schemaVersion: runtime.schemaVersion,
    truth: {
      unknownMeaning: '证据不足不代表否定',
      storageBoundary: '密码、Cookie 和验证码不会进入看板数据',
    },
    runtime,
  };
}

function rawPathIsUnsafe(rawUrl) {
  const rawPath = (rawUrl ?? '/').split(/[?#]/u, 1)[0];
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return true;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return true;
  }
  return decoded.split('/').some((segment) => segment === '..' || segment === '.');
}

function send(response, method, statusCode, body, contentType, extraHeaders = {}) {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(body ?? '');
  response.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    ...extraHeaders,
    'Content-Type': contentType,
    'Content-Length': payload.byteLength,
  });
  if (method === 'HEAD') {
    response.end();
    return;
  }
  response.end(payload);
}

function sendJson(response, method, statusCode, value, extraHeaders) {
  send(
    response,
    method,
    statusCode,
    `${JSON.stringify(value)}\n`,
    'application/json; charset=utf-8',
    extraHeaders,
  );
}

export function createBoardServer({
  publicDir = DEFAULT_PUBLIC_DIR,
  dataDir = DEFAULT_DATA_DIR,
} = {}) {
  return createServer(async (request, response) => {
    const method = request.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(
        response,
        method,
        405,
        { error: 'METHOD_NOT_ALLOWED' },
        { Allow: 'GET, HEAD' },
      );
      return;
    }

    if (rawPathIsUnsafe(request.url)) {
      sendJson(response, method, 403, { error: 'FORBIDDEN_PATH' });
      return;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(request.url ?? '/', 'http://localhost');
    } catch {
      sendJson(response, method, 400, { error: 'BAD_REQUEST' });
      return;
    }
    const { pathname } = parsedUrl;

    try {
      if (pathname === '/api/state') {
        sendJson(response, method, 200, await loadBoardState(dataDir));
        return;
      }
      if (pathname === '/api/records') {
        const { runtime } = await loadBoardState(dataDir);
        const name = (parsedUrl.searchParams.get('name') ?? '').trim().toLocaleLowerCase('zh-CN');
        const company = (parsedUrl.searchParams.get('company') ?? '').trim().toLocaleLowerCase('zh-CN');
        const status = (parsedUrl.searchParams.get('status') ?? '').trim();
        const limit = Math.min(100, Math.max(1, Number.parseInt(parsedUrl.searchParams.get('limit') ?? '50', 10) || 50));
        const items = runtime.recentResults
          .filter((item) => !name || (item.fullName ?? '').toLocaleLowerCase('zh-CN').includes(name))
          .filter((item) => !company || (item.companyName ?? '').toLocaleLowerCase('zh-CN').includes(company))
          .filter((item) => !status || item.status === status)
          .slice(0, limit);
        sendJson(response, method, 200, { items, total: items.length });
        return;
      }
      if (pathname === '/api/account/avatar') {
        const { runtime } = await loadBoardState(dataDir);
        if (!runtime.account?.avatarAvailable || !runtime.account.avatarContentType) {
          sendJson(response, method, 404, { error: 'ACCOUNT_AVATAR_NOT_FOUND' });
          return;
        }
        try {
          const bytes = await readFile(join(dataDir, 'account-avatar.bin'));
          send(response, method, 200, bytes, runtime.account.avatarContentType);
        } catch {
          sendJson(response, method, 404, { error: 'ACCOUNT_AVATAR_NOT_FOUND' });
        }
        return;
      }

      const staticEntry = STATIC_FILES.get(pathname);
      if (!staticEntry) {
        sendJson(response, method, 404, { error: 'NOT_FOUND' });
        return;
      }
      const [filename, contentType] = staticEntry;
      const candidate = resolve(publicDir, filename);
      const root = resolve(publicDir);
      if (candidate !== root && !candidate.startsWith(`${root}/`)) {
        sendJson(response, method, 403, { error: 'FORBIDDEN_PATH' });
        return;
      }
      send(response, method, 200, await readFile(candidate), contentType);
    } catch {
      sendJson(response, method, 500, { error: 'STATE_UNAVAILABLE' });
    }
  });
}

export async function startBoardServer({ port = PORT, host = HOST, onRuntimeError, ...options } = {}) {
  const server = createBoardServer(options);
  let runtimeErrorHandler;
  await new Promise((resolveListen, rejectListen) => {
    const onError = (error) => {
      server.off('listening', onListening);
      void closeServer(server).finally(() => rejectListen(error));
    };
    const onListening = () => {
      server.off('error', onError);
      resolveListen();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    try {
      server.listen(port, host);
    } catch (error) {
      void closeServer(server).finally(() => rejectListen(error));
    }
  });
  const address = server.address();
  if (!address || typeof address !== 'object' || !Number.isSafeInteger(address.port)) {
    await new Promise((resolve) => server.close(resolve));
    throw new Error('无法确认本地看板监听端口');
  }
  runtimeErrorHandler = (error) => {
    try { onRuntimeError?.(error); } catch { /* runtime errors must not become unhandled events */ }
  };
  server.on('error', runtimeErrorHandler);
  const origin = `http://${host}:${address.port}`;
  process.stdout.write(`LinkedIn local board: ${origin}\n`);
  let disposed = false;
  return {
    server,
    origin,
    port: address.port,
    async dispose() {
      if (disposed) return;
      disposed = true;
      server.off('error', runtimeErrorHandler);
      await closeServer(server);
    },
  };
}

function closeServer(server) {
  if (!server || !server.listening) return Promise.resolve();
  return new Promise((resolveClose) => server.close(() => resolveClose()));
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startBoardServer({ port: PORT }).then(({ server }) => {
    server.on('error', (error) => {
      process.stderr.write(`Server failed: ${error.message}\n`);
      process.exitCode = 1;
    });
  }).catch((error) => {
    process.stderr.write(`Server failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
