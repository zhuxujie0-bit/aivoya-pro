import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOST = '127.0.0.1';
export const PORT = 3377;

const ROOT = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = join(ROOT, 'public');
const DEFAULT_DATA_DIR = join(ROOT, 'data');
const PRESENT_DISPLAY = '资料声明当前任职';
const UNKNOWN_DISPLAY = '未知（证据不足，不代表否定）';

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

function assertPercent(value, label) {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new TypeError(`${label} must be between 0 and 100`);
  }
}

export function validateProjectState(project) {
  assertObject(project, 'project state');
  if (project.schemaVersion !== 1) {
    throw new TypeError('project state schemaVersion must be 1');
  }
  assertString(project.projectName, 'projectName');
  assertString(project.updatedAt, 'updatedAt');
  assertPercent(project.overallProgress, 'overallProgress');
  assertArray(project.milestones, 'milestones');
  for (const milestone of project.milestones) {
    assertObject(milestone, 'milestone');
    assertString(milestone.id, 'milestone.id');
    assertString(milestone.title, 'milestone.title');
    assertString(milestone.status, 'milestone.status');
    assertPercent(milestone.progress, 'milestone.progress');
    assertString(milestone.note, 'milestone.note');
  }
  return project;
}

export function validateRuntimeSnapshot(runtime) {
  assertObject(runtime, 'runtime snapshot');
  if (runtime.schemaVersion !== 1) {
    throw new TypeError('runtime snapshot schemaVersion must be 1');
  }
  for (const key of ['snapshotId', 'generatedAt', 'sourceMode', 'liveAccess']) {
    assertString(runtime[key], key);
  }
  for (const key of ['connections', 'tasks', 'evidence', 'events']) {
    assertArray(runtime[key], key);
  }

  for (const task of runtime.tasks) {
    assertObject(task, 'task');
    for (const key of ['id', 'title', 'target', 'status', 'stage']) {
      assertString(task[key], `task.${key}`);
    }
    assertObject(task.result, 'task.result');
    assertString(task.result.summary, 'task.result.summary');
    assertString(task.result.confidence, 'task.result.confidence');
    assertArray(task.evidenceIds, 'task.evidenceIds');

    if (task.employmentClaim !== undefined) {
      assertObject(task.employmentClaim, 'task.employmentClaim');
      const { state, display } = task.employmentClaim;
      if (state === 'PRESENT' && display !== PRESENT_DISPLAY) {
        throw new TypeError('PRESENT must display exactly “资料声明当前任职”');
      }
      if (state === 'UNKNOWN' && display !== UNKNOWN_DISPLAY) {
        throw new TypeError('UNKNOWN must remain evidence-insufficient, never false');
      }
      if (!['PRESENT', 'UNKNOWN', 'NOT_PRESENT'].includes(state)) {
        throw new TypeError('employmentClaim.state is unsupported');
      }
      assertString(display, 'employmentClaim.display');
    }
  }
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
  const [project, runtime] = await Promise.all([
    readJson(join(dataDir, 'project-state.json')),
    readJson(join(dataDir, 'runtime-snapshot.json')),
  ]);
  validateProjectState(project);
  validateRuntimeSnapshot(runtime);
  return {
    schemaVersion: 1,
    truth: {
      unknownMeaning: 'UNKNOWN ≠ FALSE',
      presentMeaning: PRESENT_DISPLAY,
      networkBoundary: '看板仅读取本地 JSON；不访问 LinkedIn，不读取 .env，不调用外部服务。',
    },
    project,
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
