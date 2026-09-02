import { spawn as nativeSpawn } from 'node:child_process';

const PAIR_PATH = /^\/pair\/[0-9a-f-]{36}$/u;

export function createEdgeLauncher({ spawn = nativeSpawn } = {}) {
  const launch = (args) => new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/open', ['-a', 'Microsoft Edge', ...args], { shell: false, stdio: 'ignore', detached: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
  return Object.freeze({
    openPairing(value) {
      let url;
      try { url = new URL(value); } catch { return Promise.reject(new TypeError('配对地址无效')); }
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !PAIR_PATH.test(url.pathname) || url.hash.length < 40 || url.username || url.password) return Promise.reject(new TypeError('只允许本机 loopback 配对地址'));
      return launch([url.href]);
    },
    focus() { return launch([]); },
  });
}

