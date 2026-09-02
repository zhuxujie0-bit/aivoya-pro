import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { createEdgeLauncher } from '../edge-launcher.mjs';

const PAIRING_URL = 'http://127.0.0.1:43210/pair/123e4567-e89b-12d3-a456-426614174000#abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

function fixture({ exists = () => true, exitCode = 0 } = {}) {
  const calls = [];
  const launcher = createEdgeLauncher({
    profileDir: '/tmp/aivoya-profile',
    extensionDir: '/tmp/aivoya-extension',
    exists,
    spawn(command, args, options) {
      calls.push({ command, args, options });
      const child = new EventEmitter();
      child.pid = 4321;
      child.kill = (signal) => { calls.push({ killed: signal }); };
      child.unref = () => undefined;
      queueMicrotask(() => { child.emit('spawn'); if (exitCode !== null) child.emit('exit', exitCode); });
      return child;
    },
  });
  return { launcher, calls };
}

test('专属实例使用独立用户目录并自动加载本地扩展', async () => {
  const { launcher, calls } = fixture({ exitCode: null });
  await launcher.openPairing(PAIRING_URL);
  const [launch] = calls;
  assert.equal(launch.command, '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  assert.ok(launch.args.includes('--user-data-dir=/tmp/aivoya-profile'));
  assert.ok(launch.args.includes('--load-extension=/tmp/aivoya-extension'));
  assert.ok(launch.args.includes('--no-first-run'));
  assert.equal(launch.args.at(-1), PAIRING_URL);
  assert.equal(launch.options.shell, false);
  assert.ok(launch.args.every((value) => !/--remote-debugging|--headless|--disable-web-security/u.test(value)));
});

test('本机没有正式版时回退到 Edge Dev 可执行文件', async () => {
  const { launcher, calls } = fixture({ exists: (path) => path.includes('Edge Dev'), exitCode: null });
  await launcher.openPairing(PAIRING_URL);
  assert.equal(calls[0].command, '/Applications/Microsoft Edge Dev.app/Contents/MacOS/Microsoft Edge Dev');
});

test('两个候选都不存在时给出可读的中文错误', async () => {
  const { launcher } = fixture({ exists: () => false, exitCode: null });
  await assert.rejects(() => launcher.openPairing(PAIRING_URL), /未找到.*Edge/u);
});

test('只接受本机 loopback 配对地址', async () => {
  const { launcher } = fixture({ exitCode: null });
  await assert.rejects(() => launcher.openPairing('https://www.linkedin.com/'), /配对|loopback/iu);
});

test('已经启动后再次请求只复用同一实例并聚焦当前页面', async () => {
  const { launcher, calls } = fixture({ exitCode: null });
  await launcher.openPairing(PAIRING_URL);
  await launcher.focus();
  assert.equal(calls.filter((item) => item.command).length, 2);
  assert.equal(calls[1].args.at(-1), '--activate');
});

test('关闭会话时整体退出我们启动的实例', async () => {
  const { launcher, calls } = fixture({ exitCode: null });
  await launcher.openPairing(PAIRING_URL);
  await launcher.close();
  assert.deepEqual(calls.filter((item) => item.killed).map((item) => item.killed), ['SIGTERM']);
  await launcher.openPairing(PAIRING_URL);
  assert.equal(calls.filter((item) => item.command).length, 2);
});
