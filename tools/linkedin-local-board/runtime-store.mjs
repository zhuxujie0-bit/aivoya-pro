import { randomUUID } from 'node:crypto';
import {
  open,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const runtimeQueues = new Map();
const LOCK_TIMEOUT_MS = 5_000;
const STALE_LOCK_MS = 30_000;

const AUTHENTICATED_PATHS = [
  '/feed',
  '/jobs',
  '/mynetwork',
  '/messaging',
  '/notifications',
  '/in/',
  '/company/',
  '/search/',
];

export function deriveBrowserObservation({ url, hasAuthenticatedNavigation, hasSignedOutSurface = false }) {
  const parsed = parseLinkedInUrl(url);
  const path = parsed?.pathname.toLocaleLowerCase('en-US') ?? '';
  if (path.includes('/checkpoint/') || path.includes('/challenge/')) {
    return {
      status: '需要人工处理',
      aiStatus: '请在右侧完成 LinkedIn 验证',
      needsHuman: true,
    };
  }
  if (
    path.startsWith('/login')
    || path.startsWith('/signup')
    || path.startsWith('/authwall')
    || path.includes('/uas/login')
  ) {
    return {
      status: '等待登录',
      aiStatus: '请先登录 LinkedIn',
      needsHuman: false,
    };
  }
  if (hasSignedOutSurface === true && !hasAuthenticatedNavigation) {
    return {
      status: '等待登录',
      aiStatus: '请先登录 LinkedIn',
      needsHuman: false,
    };
  }
  if (hasAuthenticatedNavigation || AUTHENTICATED_PATHS.some((prefix) => path.startsWith(prefix))) {
    return {
      status: '已登录',
      aiStatus: '等待采集任务',
      needsHuman: false,
    };
  }
  return {
    status: '页面已打开',
    aiStatus: '等待登录或采集任务',
    needsHuman: false,
  };
}

export async function updateBrowserSnapshot(
  dataDir,
  observation,
  now = () => new Date().toISOString(),
) {
  const browser = deriveBrowserObservation(observation);
  return updateRuntimeSnapshot(dataDir, (runtime) => ({
    ...runtime,
    updatedAt: now(),
    browser: {
      ...browser,
      currentUrl: sanitizeLinkedInUrl(observation.url),
    },
  }));
}

export function updateRuntimeSnapshot(dataDir, updater) {
  const pathname = join(dataDir, 'runtime-snapshot.json');
  return enqueueRuntimeUpdate(pathname, async () => {
    const release = await acquireRuntimeLock(pathname);
    try {
      const runtime = JSON.parse(await readFile(pathname, 'utf8'));
      const next = await updater(runtime);
      if (next === null || typeof next !== 'object' || Array.isArray(next)) {
        throw new TypeError('运行快照更新器必须返回对象');
      }
      await writeRuntimeSnapshot(pathname, next);
      return next;
    } finally {
      await release();
    }
  });
}

function enqueueRuntimeUpdate(pathname, operation) {
  const previous = runtimeQueues.get(pathname) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  runtimeQueues.set(pathname, current);
  return current.finally(() => {
    if (runtimeQueues.get(pathname) === current) runtimeQueues.delete(pathname);
  });
}

async function acquireRuntimeLock(pathname) {
  const lockPath = `${pathname}.lock`;
  const token = `${process.pid}:${randomUUID()}`;
  const startedAt = Date.now();

  while (true) {
    try {
      const handle = await open(lockPath, 'wx', 0o600);
      try {
        await handle.writeFile(token, 'utf8');
      } catch (error) {
        await handle.close().catch(() => undefined);
        await rm(lockPath, { force: true }).catch(() => undefined);
        throw error;
      }
      return async () => {
        await handle.close();
        try {
          if (await readFile(lockPath, 'utf8') === token) await rm(lockPath);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const lock = await stat(lockPath);
        if (Date.now() - lock.mtimeMs > STALE_LOCK_MS) {
          await rm(lockPath);
          continue;
        }
      } catch (inspectionError) {
        if (inspectionError.code === 'ENOENT') continue;
        throw inspectionError;
      }
      if (Date.now() - startedAt >= LOCK_TIMEOUT_MS) {
        throw new Error('运行快照正被另一个进程占用');
      }
      await delay(10);
    }
  }
}

async function writeRuntimeSnapshot(pathname, runtime) {
  const temporary = `${pathname}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(runtime, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, pathname);
  } finally {
    await rm(temporary, { force: true });
  }
}

function parseLinkedInUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return null;
    if (url.hostname !== 'linkedin.com' && !url.hostname.endsWith('.linkedin.com')) return null;
    return url;
  } catch {
    return null;
  }
}

function sanitizeLinkedInUrl(value) {
  const url = parseLinkedInUrl(value);
  return url ? `${url.origin}${url.pathname}` : null;
}
