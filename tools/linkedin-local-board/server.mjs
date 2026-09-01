import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOST = '127.0.0.1';
export const PORT = 3377;

const ROOT = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = join(ROOT, 'public');
const DEFAULT_DATA_DIR = join(ROOT, 'data');
const ALLOWED_FIELDS = new Set([
  '联系人姓名',
  '当前职位',
  '所属公司',
  'LinkedIn 主页',
  '采集来源',
  '采集时间',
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

export function validateRuntimeSnapshot(runtime) {
  assertObject(runtime, 'runtime snapshot');
  if (runtime.schemaVersion !== 2) {
    throw new TypeError('runtime snapshot schemaVersion must be 2');
  }
  assertString(runtime.updatedAt, 'updatedAt');
  assertObject(runtime.browser, 'browser');
  assertString(runtime.browser.status, 'browser.status');
  assertNullableString(runtime.browser.currentUrl, 'browser.currentUrl');
  assertString(runtime.browser.aiStatus, 'browser.aiStatus');
  if (typeof runtime.browser.needsHuman !== 'boolean') {
    throw new TypeError('browser.needsHuman must be a boolean');
  }
  assertObject(runtime.job, 'job');
  assertString(runtime.job.status, 'job.status');
  assertNullableString(runtime.job.currentName, 'job.currentName');
  assertString(runtime.job.currentAction, 'job.currentAction');
  for (const key of ['total', 'completed', 'failed', 'needsHuman']) {
    assertCount(runtime.job[key], `job.${key}`);
  }

  if (runtime.currentRecord !== null) {
    assertObject(runtime.currentRecord, 'currentRecord');
    assertString(runtime.currentRecord.recordId, 'currentRecord.recordId');
    assertArray(runtime.currentRecord.fields, 'currentRecord.fields');
    const seen = new Set();
    for (const field of runtime.currentRecord.fields) {
      assertObject(field, 'field');
      assertString(field.name, 'field.name');
      if (!ALLOWED_FIELDS.has(field.name)) {
        throw new TypeError(`不支持的采集字段：${field.name}`);
      }
      if (seen.has(field.name)) {
        throw new TypeError(`重复的采集字段：${field.name}`);
      }
      seen.add(field.name);
      if (!FIELD_STATUSES.has(field.status)) {
        throw new TypeError(`不支持的字段状态：${field.status}`);
      }
      assertNullableString(field.value, 'field.value');
      assertNullableString(field.evidence, 'field.evidence');
    }
  }
  assertArray(runtime.recentResults, 'recentResults');
  return runtime;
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
    schemaVersion: 2,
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

    let pathname;
    try {
      pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    } catch {
      sendJson(response, method, 400, { error: 'BAD_REQUEST' });
      return;
    }

    try {
      if (pathname === '/api/state') {
        sendJson(response, method, 200, await loadBoardState(dataDir));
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

export function startBoardServer() {
  const server = createBoardServer();
  server.listen(PORT, HOST, () => {
    process.stdout.write(`LinkedIn local board: http://${HOST}:${PORT}\n`);
  });
  return server;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = startBoardServer();
  server.on('error', (error) => {
    process.stderr.write(`Server failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}
