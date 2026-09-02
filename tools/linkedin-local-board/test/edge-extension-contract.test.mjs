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

  const currentFeed = new JSDOM('<nav class="global-nav"><a href="/feed/">Home</a></nav><main><a href="/in/someone-else/">Recommendation</a></main><aside><a href="/in/real-user/?trk=feed-identity">Ming Sir</a></aside>', { url: 'https://www.linkedin.com/feed/' });
  assert.deepEqual(structuredClone(observe(currentFeed.window.document, currentFeed.window.location.href)), { status: 'AUTHENTICATED', profileUrl: 'https://www.linkedin.com/in/real-user/' });

  const challenge = new JSDOM('<div data-captcha>secret challenge text</div><input name="otp" value="123456">', { url: 'https://www.linkedin.com/checkpoint/challenge/' });
  assert.deepEqual(structuredClone(observe(challenge.window.document, challenge.window.location.href)), { status: 'SECURITY_CHECK', profileUrl: null });
  assert.doesNotMatch(JSON.stringify(observe(challenge.window.document, challenge.window.location.href)), /123456|secret challenge/u);
});

test('auth observer extracts only the signed-in account public card from its own profile page', async () => {
  const source = await readFile(new URL('content-auth.js', ROOT), 'utf8');
  const context = vm.createContext({ globalThis: {}, URL });
  vm.runInContext(source, context);
  const observe = context.globalThis.AivoyaAuthState.observe;
  const profileUrl = 'https://www.linkedin.com/in/ming-sir-892b56432/';
  const profile = new JSDOM(`<!doctype html><title>Ming Sir | LinkedIn</title><nav><a href="https://www.linkedin.com/feed/">Home</a></nav><main><a href="/in/ming-sir-892b56432/edit/intro/">Edit profile</a><section><img alt="" src="https://media.licdn.com/dms/image/avatar.jpg"><div><div><div><h2>Ming Sir</h2></div></div><p>Product Manager at NB Engintel Artifical Intelligence</p><p>NB Engintel Artifical Intelligence</p><div><span>HONG KONG SAR, China</span><span>·</span><a href="/in/ming-sir-892b56432/overlay/contact-info/">Contact info</a></div></div></section><input type="password" value="never-return"></main>`, { url: profileUrl });
  const expected = {
    status: 'AUTHENTICATED',
    profileUrl,
    account: {
      profileUrl,
      fullName: 'Ming Sir',
      headline: 'Product Manager at NB Engintel Artifical Intelligence',
      title: null,
      companyName: 'NB Engintel Artifical Intelligence',
      location: 'HONG KONG SAR, China',
      avatarUrl: 'https://media.licdn.com/dms/image/avatar.jpg',
    },
  };
  assert.deepEqual(structuredClone(observe(profile.window.document, profileUrl, profileUrl)), expected);
  assert.deepEqual(structuredClone(observe(profile.window.document, profileUrl)), expected);
  assert.doesNotMatch(JSON.stringify(observe(profile.window.document, profileUrl, profileUrl)), /never-return/u);
});

test('content scripts contain no automatic login clicks, form submissions, credential or cookie access', async () => {
  const sources = await Promise.all(['content-auth.js', 'linkedin-content.js', 'pair-content.js'].map((name) => readFile(new URL(name, ROOT), 'utf8')));
  const source = sources.join('\n');
  assert.doesNotMatch(source, /\.click\s*\(|requestSubmit|\.submit\s*\(|document\.cookie|chrome\.cookies|type\s*=\s*["']password|password\s*\.\s*value/iu);
});

test('pairing injects the content bridge into an existing LinkedIn tab without refreshing the page', async () => {
  const source = await readFile(new URL('service-worker.js', ROOT), 'utf8');
  assert.match(source, /chrome\.scripting\.executeScript/u);
  assert.match(source, /files:\s*\['content-auth\.js', 'linkedin-content\.js'\]/u);
  assert.doesNotMatch(source, /chrome\.tabs\.reload/u);
  assert.match(source, /aivoyaDiagnostics/u);
  assert.match(source, /chrome\.tabs\.onActivated\.addListener\(\(\{ tabId \}\) => \{ void ensureContentBridge\(tabId\); \}\)/u);
});
