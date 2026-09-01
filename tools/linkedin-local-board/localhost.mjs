import { spawn } from 'node:child_process';
import {
  access,
  mkdir,
  readFile,
  writeFile,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createBoardServer,
  HOST,
  PORT,
} from './server.mjs';

const BOARD_URL = `http://${HOST}:${PORT}`;
const EDGE_APPLICATIONS = Object.freeze([
  'Microsoft Edge',
  'Microsoft Edge Dev',
]);
const DEFAULT_TEMPLATE_PATH = fileURLToPath(
  new URL('./data/runtime-snapshot.json', import.meta.url),
);

export function resolveLocalhostDataDir(homeDir = homedir()) {
  if (typeof homeDir !== 'string' || !isAbsolute(homeDir)) {
    throw new TypeError('个人目录必须是绝对路径');
  }
  return join(
    homeDir,
    'Library',
    'Application Support',
    'Aivoya LinkedIn 采集',
    '看板数据',
  );
}

export async function ensureLocalhostDataDir({
  homeDir = homedir(),
  templatePath = DEFAULT_TEMPLATE_PATH,
} = {}) {
  const dataDir = resolveLocalhostDataDir(homeDir);
  const runtimePath = join(dataDir, 'runtime-snapshot.json');
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  try {
    await access(runtimePath);
    return dataDir;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const template = await readFile(templatePath);
  try {
    await writeFile(runtimePath, template, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return dataDir;
}

export function buildEdgeOpenCommand(url = BOARD_URL, application = EDGE_APPLICATIONS[0]) {
  if (url !== BOARD_URL) throw new TypeError('只允许打开本地看板 URL');
  if (!EDGE_APPLICATIONS.includes(application)) {
    throw new TypeError('只允许使用受支持的 Microsoft Edge');
  }
  return {
    command: '/usr/bin/open',
    args: ['-a', application, url],
    options: { stdio: 'ignore' },
  };
}

export async function openInEdge(url = BOARD_URL, { spawnImpl = spawn } = {}) {
  buildEdgeOpenCommand(url);
  const failures = [];
  for (const application of EDGE_APPLICATIONS) {
    try {
      await runEdgeOpenCommand(buildEdgeOpenCommand(url, application), spawnImpl);
      return;
    } catch (error) {
      failures.push(`${application}：${error.message}`);
    }
  }
  throw new Error(`无法用 Microsoft Edge 打开本地看板（${failures.join('；')}）`);
}

function runEdgeOpenCommand({ command, args, options }, spawnImpl) {
  return new Promise((resolveOpen, rejectOpen) => {
    let child;
    try {
      child = spawnImpl(command, args, options);
    } catch (error) {
      rejectOpen(error);
      return;
    }
    const cleanup = () => {
      child.off('error', onError);
      child.off('exit', onExit);
    };
    const onError = (error) => {
      cleanup();
      rejectOpen(error);
    };
    const onExit = (code) => {
      cleanup();
      if (code === 0) resolveOpen();
      else rejectOpen(new Error(`退出码 ${code ?? '未知'}`));
    };
    child.once('error', onError);
    child.once('exit', onExit);
  });
}

export async function startLocalhostBoard({
  argv = process.argv.slice(2),
  homeDir = homedir(),
  templatePath = DEFAULT_TEMPLATE_PATH,
  createServer = createBoardServer,
  openBrowser = openInEdge,
  stdout = process.stdout,
} = {}) {
  const openBrowserOnStart = parseArguments(argv);
  let dataDir;
  let server;
  try {
    dataDir = await ensureLocalhostDataDir({ homeDir, templatePath });
    server = createServer({ dataDir });
    await listenOnLoopback(server);
  } catch (error) {
    throw startupError(error);
  }

  if (openBrowserOnStart) {
    try {
      await openBrowser(BOARD_URL);
    } catch (error) {
      await closeServer(server);
      throw startupError(error);
    }
  }
  stdout.write(`LinkedIn localhost 看板：${BOARD_URL}\n`);
  return {
    server,
    url: BOARD_URL,
    dataDir,
    opened: openBrowserOnStart,
  };
}

function parseArguments(argv) {
  if (!Array.isArray(argv)) throw new TypeError('启动参数无效');
  for (const argument of argv) {
    if (argument !== '--no-open') throw new TypeError(`不支持的启动参数：${argument}`);
  }
  return !argv.includes('--no-open');
}

function listenOnLoopback(server) {
  return new Promise((resolveListen, rejectListen) => {
    const cleanup = () => server.off('error', onError);
    const onError = (error) => {
      cleanup();
      rejectListen(error);
    };
    const onListening = () => {
      cleanup();
      resolveListen();
    };
    server.once('error', onError);
    try {
      server.listen(PORT, HOST, onListening);
    } catch (error) {
      cleanup();
      rejectListen(error);
    }
  });
}

async function closeServer(server) {
  if (typeof server?.close !== 'function') return;
  await new Promise((resolveClose) => {
    try {
      server.close(() => resolveClose());
    } catch {
      resolveClose();
    }
  });
}

function startupError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(`localhost 看板启动失败：${message}`, { cause: error });
}

const isMain = process.argv[1]
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startLocalhostBoard().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
