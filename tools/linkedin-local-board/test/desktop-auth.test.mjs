import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const SOURCE = await readFile(new URL('../desktop.mjs', import.meta.url), 'utf8');

test('Electron login config uses app-scoped Touch ID WebAuthn settings and never guesses among multiple accounts', () => {
  assert.match(SOURCE, /configureWebAuthn\(\{ touchID: \{ keychainAccessGroup: 'KSVAY65C4W\.com\.aivoya\.linkedincollector\.personal\.webauthn', promptReason: '登录 \$1'/u);
  assert.match(SOURCE, /select-webauthn-account/u);
  assert.match(SOURCE, /callback\(count === 1 \? 0 : -1\)/u);
  assert.match(SOURCE, /configureWebAuthnForLogin\(\)/u);
});

test('login popup policy is session-bound, exact-domain allowlisted and depth limited', () => {
  assert.match(SOURCE, /loginPopupDecision\(url, linkedinSession, 0\)/u);
  assert.match(SOURCE, /loginPopupDecision\(url, linkedinSession, 1\)/u);
  assert.match(SOURCE, /depth > 1/u);
  assert.match(SOURCE, /session: linkedinSession/u);
  assert.match(SOURCE, /additionalArguments: \[`--aivoya-popup-depth=\$\{depth\}`\]/u);
});

test('登录容器不自动点击、输入或调用凭据 API', () => {
  assert.doesNotMatch(SOURCE, /webContents\.(?:sendInputEvent|insertText)|ipcRenderer\.(?:send|sendSync)|password|credential/iu);
  assert.doesNotMatch(SOURCE, /(?:login|mfa|totp)[^\n]{0,120}\.click\(/iu);
});

test('关闭窗口前等待安全暂停，暂停失败时不强制退出', () => {
  assert.match(SOURCE, /app\.on\('before-quit', \(event\) =>/u);
  assert.match(SOURCE, /event\.preventDefault\(\)/u);
  assert.match(SOURCE, /activeController\.pauseForShutdown\(\)/u);
  assert.match(SOURCE, /关闭前暂停任务失败/u);
  assert.match(SOURCE, /app\.quit\(\)/u);
});
