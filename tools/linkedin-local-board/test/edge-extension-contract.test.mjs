import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const ROOT = new URL('../edge-extension/', import.meta.url);
const EXPECTED_ID = 'knnkdegomofdfenknpeiaembejppbbcf';

test('Manifest V3 extension requests only the narrow bridge and LinkedIn permissions', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.json', ROOT), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  // 布局方向收敛为一个页面内悬浮层 + 可选的独立弹窗窗口后，浏览器原生侧边栏
  // （sidePanel 权限 / side_panel 清单项）已经整体删除——独立弹窗改用
  // chrome.windows.create 打开一个普通扩展页面（sidepanel.html，见
  // service-worker.js 的 openOrFocusPopupWindow），不需要这个权限。
  assert.deepEqual([...manifest.permissions].sort(), ['scripting', 'storage', 'tabs']);
  assert.equal('sidePanel' in manifest, false);
  assert.equal('side_panel' in manifest, false);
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

  // 实机教训：aside 里的 /in/ 链接在新版资料页是「More profiles for you」推荐卡，
  // 把它当本人会把第三方（Chris Hao 实锤）当成登录者。身份宁缺勿错：aside 不再是身份来源。
  const currentFeed = new JSDOM('<nav class="global-nav"><a href="/feed/">Home</a></nav><main><a href="/in/someone-else/">Recommendation</a></main><aside><a href="/in/third-party/?trk=feed-identity">Third Party</a></aside>', { url: 'https://www.linkedin.com/feed/' });
  assert.deepEqual(structuredClone(observe(currentFeed.window.document, currentFeed.window.location.href)), { status: 'AUTHENTICATED', profileUrl: null });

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

test('新版导航没有本人主页链接时，从顶栏 Me 控件兜底读取姓名与头像（不点击、不猜测其余字段）', async () => {
  const source = await readFile(new URL('content-auth.js', ROOT), 'utf8');
  const context = vm.createContext({ globalThis: {}, URL });
  vm.runInContext(source, context);
  const observe = context.globalThis.AivoyaAuthState.observe;

  const dom = new JSDOM(`<!doctype html><nav class="global-nav"><a href="/feed/">Home</a><button data-test-global-nav-link="me" aria-label="View Ming Sir's profile"><img alt="Ming Sir" src="https://media.licdn.com/dms/image/me-avatar.jpg" /></button></nav><main><section><a href="/in/someone-else/">Recommendation</a></section></main>`, { url: 'https://www.linkedin.com/feed/' });
  const observed = observe(dom.window.document, dom.window.location.href);
  assert.deepEqual(structuredClone(observed), {
    status: 'AUTHENTICATED',
    profileUrl: null,
    account: {
      fullName: 'Ming Sir',
      headline: null,
      title: null,
      companyName: null,
      location: null,
      avatarUrl: 'https://media.licdn.com/dms/image/me-avatar.jpg',
    },
  });

  // 没有头像图片、或图片不是 licdn CDN 时，如实报告身份待读取，不编造账号信息。
  const noAvatar = new JSDOM('<nav class="global-nav"><a href="/feed/">Home</a><button data-test-global-nav-link="me" aria-label="Me">Me</button></nav>', { url: 'https://www.linkedin.com/feed/' });
  assert.deepEqual(structuredClone(observe(noAvatar.window.document, noAvatar.window.location.href)), { status: 'AUTHENTICATED', profileUrl: null });

  const untrustedAvatar = new JSDOM('<nav class="global-nav"><a href="/feed/">Home</a><button data-test-global-nav-link="me" aria-label="Me"><img alt="Me" src="https://evil.example.com/avatar.jpg" /></button></nav>', { url: 'https://www.linkedin.com/feed/' });
  assert.deepEqual(structuredClone(observe(untrustedAvatar.window.document, untrustedAvatar.window.location.href)), { status: 'AUTHENTICATED', profileUrl: null });
});

test('真机复现：img.alt 为空且控件自身没有 aria-label 时，从父级元素的 aria-label 兜底读取姓名', async () => {
  const source = await readFile(new URL('content-auth.js', ROOT), 'utf8');
  const context = vm.createContext({ globalThis: {}, URL });
  vm.runInContext(source, context);
  const observe = context.globalThis.AivoyaAuthState.observe;

  const dom = new JSDOM(`<!doctype html><nav class="global-nav"><a href="/feed/">Home</a><div aria-label="View Andreas Feng's profile"><button data-test-global-nav-link="me"><img alt="" src="https://media.licdn.com/dms/image/v2/D4D03AQH4Bz7b-avatar.jpg" /></button></div></nav>`, { url: 'https://www.linkedin.com/feed/' });
  const observed = observe(dom.window.document, dom.window.location.href);
  assert.deepEqual(structuredClone(observed), {
    status: 'AUTHENTICATED',
    profileUrl: null,
    account: {
      fullName: 'Andreas Feng',
      headline: null,
      title: null,
      companyName: null,
      location: null,
      avatarUrl: 'https://media.licdn.com/dms/image/v2/D4D03AQH4Bz7b-avatar.jpg',
    },
  });
});

test('所有姓名来源均拿不到但头像可信时，返回 fullName: null 的部分账号而不是整体丢弃', async () => {
  const source = await readFile(new URL('content-auth.js', ROOT), 'utf8');
  const context = vm.createContext({ globalThis: {}, URL });
  vm.runInContext(source, context);
  const observe = context.globalThis.AivoyaAuthState.observe;

  const dom = new JSDOM('<nav class="global-nav"><a href="/feed/">Home</a><button data-test-global-nav-link="me"><img src="https://media.licdn.com/dms/image/v2/D4D03AQH4Bz7b-avatar.jpg" /></button></nav>', { url: 'https://www.linkedin.com/feed/' });
  const observed = observe(dom.window.document, dom.window.location.href);
  assert.deepEqual(structuredClone(observed), {
    status: 'AUTHENTICATED',
    profileUrl: null,
    account: {
      fullName: null,
      headline: null,
      title: null,
      companyName: null,
      location: null,
      avatarUrl: 'https://media.licdn.com/dms/image/v2/D4D03AQH4Bz7b-avatar.jpg',
    },
  });
});

test('控件自身有 title 属性、没有 aria-label 时，从控件自身 title 读取姓名', async () => {
  const source = await readFile(new URL('content-auth.js', ROOT), 'utf8');
  const context = vm.createContext({ globalThis: {}, URL });
  vm.runInContext(source, context);
  const observe = context.globalThis.AivoyaAuthState.observe;

  const dom = new JSDOM(`<!doctype html><nav class="global-nav"><a href="/feed/">Home</a><button data-test-global-nav-link="me" title="View Priya Nair's profile"><img alt="" src="https://media.licdn.com/dms/image/v2/priya-avatar.jpg" /></button></nav>`, { url: 'https://www.linkedin.com/feed/' });
  const observed = observe(dom.window.document, dom.window.location.href);
  assert.deepEqual(structuredClone(observed), {
    status: 'AUTHENTICATED',
    profileUrl: null,
    account: {
      fullName: 'Priya Nair',
      headline: null,
      title: null,
      companyName: null,
      location: null,
      avatarUrl: 'https://media.licdn.com/dms/image/v2/priya-avatar.jpg',
    },
  });
});

test('content scripts contain no automatic login clicks, form submissions, credential or cookie access', async () => {
  const sources = await Promise.all(['content-auth.js', 'linkedin-content.js', 'pair-content.js'].map((name) => readFile(new URL(name, ROOT), 'utf8')));
  const source = sources.join('\n');
  assert.doesNotMatch(source, /\.click\s*\(|requestSubmit|\.submit\s*\(|document\.cookie|chrome\.cookies|type\s*=\s*["']password|password\s*\.\s*value/iu);
});

test('pairing injects the content bridge into an existing LinkedIn tab without refreshing the page', async () => {
  const source = await readFile(new URL('service-worker.js', ROOT), 'utf8');
  assert.match(source, /chrome\.scripting\.executeScript/u);
  // 面板 bundle 依赖 content-auth.js 暴露的 AivoyaAuthState，顺序不可调换。
  assert.match(source, /files:\s*\['content-auth\.js', 'linkedin-content\.js', 'panel\.bundle\.js'\]/u);
  assert.doesNotMatch(source, /chrome\.tabs\.reload/u);
  assert.match(source, /aivoyaDiagnostics/u);
  assert.match(source, /chrome\.tabs\.onActivated\.addListener\(\(\{ tabId \}\) => \{ void ensureContentBridge\(tabId\); \}\)/u);
});

test('注入的面板源码不点击页面、不提交表单、不触碰凭据或 Cookie', async () => {
  const panelDir = new URL('../src/panel/', import.meta.url);
  const names = (await readdir(panelDir)).filter((name) => /\.tsx?$/u.test(name) && !name.endsWith('.test.ts') && !name.endsWith('.test.tsx'));
  assert.ok(names.length > 0, '面板源码目录不应为空');
  const source = (await Promise.all(names.map((name) => readFile(new URL(name, panelDir), 'utf8')))).join('\n');

  // 面板只渲染界面和读取观察结果，任何对宿主页面的操作都属于越界。
  assert.doesNotMatch(source, /document\.cookie|chrome\.cookies|localStorage|sessionStorage/iu);
  assert.doesNotMatch(source, /type\s*=\s*["']password|password\s*\.\s*value/iu);
  assert.doesNotMatch(source, /requestSubmit|document\.forms/iu);
  // 允许面板自身按钮的 onClick 回调，禁止对宿主页面元素调用 .click()
  assert.doesNotMatch(source, /document\.querySelector[^\n]*\.click\s*\(/u);
});

test('面板 bundle 与 manifest 内容脚本清单一致', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.json', ROOT), 'utf8'));
  const linkedInScripts = manifest.content_scripts.find((entry) => entry.matches.includes('https://www.linkedin.com/*'));
  assert.deepEqual(linkedInScripts.js, ['content-auth.js', 'collector-content.js', 'search-content.js', 'linkedin-content.js', 'panel.bundle.js']);

  // bundle 是 npm run build:panel 的产物，缺失会让扩展装上但没有面板。
  const bundle = await readFile(new URL('panel.bundle.js', ROOT), 'utf8');
  assert.ok(bundle.length > 0);
  assert.match(bundle, /aivoya-linkedin-panel-host/u);
  // 内容脚本不能是 ES module，MV3 会直接拒绝加载。
  assert.doesNotMatch(bundle, /^\s*import\s|^\s*export\s/mu);
});
