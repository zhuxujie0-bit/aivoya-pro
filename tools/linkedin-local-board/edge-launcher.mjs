import { spawn as nativeSpawn } from 'node:child_process';

const PAIR_PATH = /^\/pair\/[0-9a-f-]{36}$/u;

export function createEdgeLauncher({ spawn = nativeSpawn } = {}) {
  const launchOne = (appName, args) => new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/open', ['-a', appName, ...args], { shell: false, stdio: 'ignore' });
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`退出码 ${code ?? '未知'}`)));
  });
  const launch = async (args) => {
    const failures = [];
    for (const appName of ['Microsoft Edge', 'Microsoft Edge Dev']) {
      try { await launchOne(appName, args); return; } catch (error) { failures.push(`${appName}: ${error.message}`); }
    }
    throw new Error(`无法打开 Microsoft Edge：${failures.join('；')}`);
  };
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
