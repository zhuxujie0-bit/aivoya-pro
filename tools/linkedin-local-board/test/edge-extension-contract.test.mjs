import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const ROOT = new URL('../edge-extension/', import.meta.url);
const EXPECTED_ID = 'knnkdegomofdfenknpeiaembejppbbcf';

test('Manifest V3 extension requests only the narrow bridge and LinkedIn permissions', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.json', ROOT), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual([...manifest.permissions].sort(), ['scripting', 'storage', 'tabs']);
  assert.deepEqual([...manifest.host_permissions].sort(), ['http://127.0.0.1/*', 'https://www.linkedin.com/*']);
  for (const forbidden of ['cookies', 'debugger', 'webRequest', 'downloads', 'history', 'clipboardRead', '<all_urls>']) {
    assert.equal(JSON.stringify(manifest).includes(forbidden), false, forbidden);
  }
  assert.equal(typeof manifest.key, 'string');
  assert.ok(manifest.key.length > 100);
  const digest = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest().subarray(0, 16);
  const derivedId = [...digest].map((byte) => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))).join('');
  assert.equal(derivedId, EXPECTED_ID);
});

test('auth observer returns only bounded state and canonical own profile identity', async () => {
  const source = await readFile(new URL('content-auth.js', ROOT), 'utf8');
  const context = vm.createContext({ globalThis: {}, URL });
  vm.runInContext(source, context);
  const observe = context.globalThis.AivoyaAuthState.observe;

  const authenticated = new JSDOM(`<!doctype html><main><nav class="global-nav"><a data-aivoya-own-profile href="https://www.linkedin.com/in/real-user/?trk=nav">Me</a></nav><input type="password" value="never-return" /></main>`, { url: 'https://www.linkedin.com/feed/' });
  assert.deepEqual(structuredClone(observe(authenticated.window.document, authenticated.window.location.href)), { status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/real-user/' });

  const challenge = new JSDOM('<div data-captcha>secret challenge text</div><input name="otp" value="123456">', { url: 'https://www.linkedin.com/checkpoint/challenge/' });
  assert.deepEqual(structuredClone(observe(challenge.window.document, challenge.window.location.href)), { status: 'SECURITY_CHECK', profileUrl: null });
  assert.doesNotMatch(JSON.stringify(observe(challenge.window.document, challenge.window.location.href)), /123456|secret challenge/u);
});

test('content scripts contain no automatic login clicks, form submissions, credential or cookie access', async () => {
  const sources = await Promise.all(['content-auth.js', 'linkedin-content.js', 'pair-content.js'].map((name) => readFile(new URL(name, ROOT), 'utf8')));
  const source = sources.join('\n');
  assert.doesNotMatch(source, /\.click\s*\(|requestSubmit|\.submit\s*\(|document\.cookie|chrome\.cookies|type\s*=\s*["']password|password\s*\.\s*value/iu);
});
