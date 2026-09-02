import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('production desktop entry uses the external Edge bridge and does not create an embedded LinkedIn session', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.main, 'system-browser-desktop.mjs');
  const source = await readFile(new URL('../system-browser-desktop.mjs', import.meta.url), 'utf8');
  assert.match(source, /startBrowserBridgeServer/u);
  assert.match(source, /registerBrowserBridgeIpc/u);
  assert.match(source, /createEdgeLauncher/u);
  assert.match(source, /profileDir: join\(app\.getPath\('userData'\), '浏览器数据'\)/u);
  assert.match(source, /extensionDir: fileURLToPath\(new URL\('\.\/edge-extension\/', import\.meta\.url\)\)/u);
  assert.match(source, /activeLauncher\.close\(\)/u);
  assert.match(source, /downloadPublicAccountAvatar/u);
  assert.match(source, /updateAccountSnapshot/u);
  assert.match(source, /observation\.account/u);
  assert.equal([...source.matchAll(/new WebContentsView/gu)].length, 1, '只允许本地看板 WebContentsView');
  assert.doesNotMatch(source, /session\.fromPartition|createNativePageDriver|configureWebAuthn/iu);
  assert.doesNotMatch(source, /password|cookie|captcha|mfa/iu);
});

test('production package includes the Edge extension and bridge modules', async () => {
  const config = await readFile(new URL('../electron-builder.yml', import.meta.url), 'utf8');
  for (const expected of ['system-browser-desktop.mjs', 'browser-bridge-server.mjs', 'browser-bridge-ipc.mjs', 'edge-launcher.mjs', 'edge-extension/**']) assert.match(config, new RegExp(expected.replaceAll('*', '\\*'), 'u'));
});

test('root development command launches the system-browser desktop entry', async () => {
  const root = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'));
  assert.match(root.scripts['dev:linkedin-board'], /system-browser-desktop\.mjs/u);
  assert.doesNotMatch(root.scripts['dev:linkedin-board'], /\/desktop\.mjs/u);
});
