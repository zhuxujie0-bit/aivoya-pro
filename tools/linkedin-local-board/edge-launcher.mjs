import { spawn as nativeSpawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const PAIR_PATH = /^\/pair\/[0-9a-f-]{36}$/u;
const EDGE_BINARIES = Object.freeze([
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Microsoft Edge Dev.app/Contents/MacOS/Microsoft Edge Dev',
]);

export function createEdgeLauncher({
  profileDir,
  extensionDir,
  spawn = nativeSpawn,
  exists = existsSync,
} = {}) {
  if (typeof profileDir !== 'string' || !profileDir) throw new TypeError('专属浏览器数据目录无效');
  if (typeof extensionDir !== 'string' || !extensionDir) throw new TypeError('本地扩展目录无效');

  let instance = null;

  const resolveBinary = () => {
    const binary = EDGE_BINARIES.find((path) => exists(path));
    if (!binary) throw new Error('未找到 Microsoft Edge，请先安装后重试。');
    return binary;
  };

  const baseArguments = () => [
    `--user-data-dir=${profileDir}`,
    `--load-extension=${extensionDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--no-service-autorun',
    '--disable-features=Translate',
  ];

  const start = (target) => new Promise((resolve, reject) => {
    const binary = resolveBinary();
    const child = spawn(binary, [...baseArguments(), target], { shell: false, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref?.();
      instance = child;
      child.once('exit', () => { if (instance === child) instance = null; });
      resolve();
    });
  });

  const activate = () => new Promise((resolve, reject) => {
    const binary = resolveBinary();
    const child = spawn(binary, [...baseArguments(), '--activate'], { shell: false, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref?.(); resolve(); });
  });

  return Object.freeze({
    openPairing(value) {
      let url;
      try { url = new URL(value); } catch { return Promise.reject(new TypeError('配对地址无效')); }
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !PAIR_PATH.test(url.pathname) || url.hash.length < 40 || url.username || url.password) {
        return Promise.reject(new TypeError('只允许本机 loopback 配对地址'));
      }
      return instance ? activate() : start(url.href);
    },
    focus() { return instance ? activate() : Promise.reject(new Error('专属浏览器尚未启动。')); },
    close() {
      if (!instance) return Promise.resolve(false);
      instance.kill('SIGTERM');
      instance = null;
      return Promise.resolve(true);
    },
    get running() { return Boolean(instance); },
  });
}
