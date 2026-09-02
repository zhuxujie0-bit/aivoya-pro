import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const SOURCE_URL = new URL('../edge-extension/collector-content.js', import.meta.url);

async function loadCollectorApi() {
  const source = await readFile(SOURCE_URL, 'utf8');
  const context = vm.createContext({ globalThis: {}, URL, setTimeout, console });
  vm.runInContext(source, context);
  return context.globalThis.AivoyaCollector;
}

function fakeEnv(dom, overrides = {}) {
  const state = { now: 0, sleeps: [], href: dom.window.location.href };
  const env = {
    document: dom.window.document,
    location: { get href() { return state.href; } },
    history: { back() { state.href = overrides.backTo ?? state.href; } },
    random: () => 0.5,
    clock: () => state.now,
    stamp: () => '2026-09-03T00:00:00.000Z',
    sleep: (ms) => { state.now += ms; state.sleeps.push(ms); return Promise.resolve(); },
    ...overrides
  };
  return { env, state };
}

const NAV = '<nav class="global-nav"><a href="https://www.linkedin.com/feed/">Home</a></nav>';

const PROFILE_HTML = (dateLine) => `<!doctype html><title>Ming Sir | LinkedIn</title>${NAV}<main>
  <section><div><div><div><h1>Ming Sir</h1></div></div>
    <p>Quality Engineer at NB Engintel</p>
    <p>NB Engintel</p>
    <div><span>HONG KONG SAR, China</span><span>·</span><a href="/in/ming-sir/overlay/contact-info/">Contact info</a></div>
  </div></section>
  <section id="experience-section"><div><h2>Experience</h2></div><ul>
    <li><div><a href="/company/nb/"><span aria-hidden="true">Senior Quality Engineer</span></a>
      <span><span aria-hidden="true">NB Engintel · Full-time</span></span>
      <span><span aria-hidden="true">${dateLine}</span></span>
      <span><span aria-hidden="true">Hong Kong</span></span></div></li>
    <li><div><a href="/company/old/"><span aria-hidden="true">Process Engineer</span></a>
      <span><span aria-hidden="true">Old Corp · Full-time</span></span>
      <span><span aria-hidden="true">Jan 2018 - Dec 2019 · 2 yrs</span></span></div></li>
  </ul></section>
  <input type="password" value="never-return">
</main>`;

const SEARCH_HTML = `<!doctype html><title>People | LinkedIn</title>${NAV}<main>
  <div><ul id="results">
    <li><div><a href="/in/alice-chen-1/?miniProfileUrn=abc"><span aria-hidden="true">Alice Chen</span><span class="visually-hidden">View Alice Chen’s profile</span></a></div>
      <div><span>· 2nd</span></div><div><span>Quality Engineer at Foo Ltd</span></div><div><span>Shenzhen, China</span></div>
      <div><button aria-label="Invite Alice Chen to connect">Connect</button></div></li>
    <li><div><a href="https://cn.linkedin.com/in/bob-li-2/?trk=search"><span aria-hidden="true">Bob Li</span><span class="visually-hidden">View Bob Li’s profile</span></a></div>
      <div><span>· 3rd+</span></div><div><span>Supplier Quality Manager</span></div><div><span>Dongguan, China</span></div></li>
  </ul></div>
  <section><div><h2>People you may know</h2></div><ul>
    <li><div><a href="/in/carol-promo-9/"><span aria-hidden="true">Carol Promo</span></a></div><div><span>Recruiter</span></div></li>
  </ul></section>
  <aside><a href="/in/dave-sidebar-3/">Dave Sidebar</a></aside>
  <div id="pager"><button aria-label="Next" disabled>Next</button></div>
</main>`;

test('READ_PROFILE 从合成资料页提取姓名/职位/公司并给出证据', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(PROFILE_HTML('Jan 2023 - Present · 2 yrs 8 mos'), { url: 'https://www.linkedin.com/in/ming-sir/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.ok, true);
  assert.equal(result.status, 'OK');
  assert.equal(result.step, 'READ_PROFILE');
  assert.equal(result.pageType, 'PROFILE');
  assert.equal(result.blockedReason, null);
  assert.equal(result.data.profileUrl, 'https://www.linkedin.com/in/ming-sir/');
  assert.equal(result.data.fullName, 'Ming Sir');
  assert.equal(result.data.headline, 'Quality Engineer at NB Engintel');
  assert.equal(result.data.currentTitle, 'Senior Quality Engineer');
  assert.equal(result.data.currentCompany, 'NB Engintel');
  assert.equal(result.data.location, 'HONG KONG SAR, China');
  assert.equal(result.data.presentConfirmed, true);
  assert.ok(result.data.evidence.some((item) => item.field === 'currentTitle' && item.excerpt === 'Senior Quality Engineer'));
  assert.ok(result.data.evidence.every((item) => item.sourceUrl === 'https://www.linkedin.com/in/ming-sir/'));
  assert.doesNotMatch(JSON.stringify(result), /never-return/u);
});

test('presentConfirmed 在没有 Present 标记时为 false', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(PROFILE_HTML('Jan 2020 - Dec 2022 · 3 yrs'), { url: 'https://www.linkedin.com/in/ming-sir/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  assert.equal(result.data.presentConfirmed, false);
  assert.equal(result.data.currentTitle, 'Senior Quality Engineer');
  assert.equal(result.data.evidence.some((item) => item.field === 'presentConfirmed'), false);
});

test('presentConfirmed 支持中文至今标记', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(PROFILE_HTML('2023 年 1 月 - 至今 · 2 年 8 个月'), { url: 'https://www.linkedin.com/in/ming-sir/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  assert.equal(result.data.presentConfirmed, true);
});

test('读不到的字段返回 null 而不是空串', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Nobody | LinkedIn</title>${NAV}<main><h1>Nobody</h1></main>`, { url: 'https://www.linkedin.com/in/nobody/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  assert.equal(result.data.fullName, 'Nobody');
  assert.equal(result.data.headline, null);
  assert.equal(result.data.currentTitle, null);
  assert.equal(result.data.currentCompany, null);
  assert.equal(result.data.location, null);
  assert.equal(result.data.presentConfirmed, false);
});

test('READ_RESULT_CARDS 读出结果卡并排除推荐卡与侧栏', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.equal(result.status, 'OK');
  assert.equal(result.pageType, 'SEARCH_RESULTS');
  assert.deepEqual(structuredClone(result.data.cards), [
    { profileUrl: 'https://www.linkedin.com/in/alice-chen-1/', fullName: 'Alice Chen', headline: 'Quality Engineer at Foo Ltd', location: 'Shenzhen, China', connectionDegree: '2nd' },
    { profileUrl: 'https://www.linkedin.com/in/bob-li-2/', fullName: 'Bob Li', headline: 'Supplier Quality Manager', location: 'Dongguan, China', connectionDegree: '3rd+' }
  ]);
  assert.equal(JSON.stringify(result).includes('carol-promo'), false);
  assert.equal(JSON.stringify(result).includes('dave-sidebar'), false);
});

test('READ_RESULT_CARDS 姓名锚点内嵌连接度时不污染 fullName', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html>${NAV}<main><ul>
    <li><a class="name-line" href="https://www.linkedin.com/in/anna-becker/">Anna Becker<span class="degree">· 2nd</span></a><div><span>Quality Manager</span></div><div><span>Berlin, Germany</span></div></li>
    <li><a class="name-line" href="https://www.linkedin.com/in/marco-ricci/">Marco Ricci<span class="degree">· 3rd+</span></a><div><span>Supplier Auditor</span></div><div><span>Milan, Italy</span></div></li>
    <li><a class="name-line" href="https://www.linkedin.com/in/priya-nair/"><span>Priya Nair</span><span class="degree">· 2nd</span><span class="visually-hidden">View Priya Nair’s profile</span></a><div><span>Process Engineer</span></div><div><span>Pune, India</span></div></li>
  </ul></main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});
  assert.deepEqual(structuredClone(result.data.cards), [
    { profileUrl: 'https://www.linkedin.com/in/anna-becker/', fullName: 'Anna Becker', headline: 'Quality Manager', location: 'Berlin, Germany', connectionDegree: '2nd' },
    { profileUrl: 'https://www.linkedin.com/in/marco-ricci/', fullName: 'Marco Ricci', headline: 'Supplier Auditor', location: 'Milan, Italy', connectionDegree: '3rd+' },
    { profileUrl: 'https://www.linkedin.com/in/priya-nair/', fullName: 'Priya Nair', headline: 'Process Engineer', location: 'Pune, India', connectionDegree: '2nd' }
  ]);
});

test('姓名与连接度写在同一段纯文本里时也要拆开', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html>${NAV}<main><ul>
    <li><a href="https://www.linkedin.com/in/lena-hoff/">Lena Hoff · 2nd degree connection</a><div><span>Reliability Lead</span></div><div><span>Munich, Germany</span></div></li>
  </ul></main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/search/results/people/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});
  assert.equal(result.data.cards[0].fullName, 'Lena Hoff');
  assert.equal(result.data.cards[0].connectionDegree, '2nd');
});

test('READ_RESULT_CARDS 在非搜索页返回 PAGE_TYPE_MISMATCH', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(PROFILE_HTML('Jan 2023 - Present'), { url: 'https://www.linkedin.com/in/ming-sir/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});
  assert.equal(result.ok, false);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'PAGE_TYPE_MISMATCH');
});

test('checkpoint 页面所有步骤返回 SECURITY_CHECK 且不点击任何元素', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><div data-captcha>secret challenge 123456</div><main><a href="/in/alice-chen-1/">Alice Chen</a><button aria-label="Next">Next</button></main>`, { url: 'https://www.linkedin.com/checkpoint/challenge/' });
  let clicks = 0;
  for (const node of dom.window.document.querySelectorAll('a, button')) {
    node.addEventListener('click', (event) => { clicks += 1; event.preventDefault(); });
  }
  const { env, state } = fakeEnv(dom);
  const collector = api.createCollector(env);

  for (const step of ['DETECT_PAGE', 'READ_RESULT_CARDS', 'READ_PROFILE', 'NEXT_RESULTS_PAGE', 'GO_BACK']) {
    const result = await collector.exec(step, {});
    assert.equal(result.ok, false, step);
    assert.equal(result.status, 'BLOCKED', step);
    assert.equal(result.blockedReason, 'SECURITY_CHECK', step);
    assert.equal(result.pageType, 'CHECKPOINT', step);
  }
  const opened = await collector.exec('OPEN_PROFILE', { profileUrl: 'https://www.linkedin.com/in/alice-chen-1/' });
  assert.equal(opened.blockedReason, 'SECURITY_CHECK');
  assert.equal(clicks, 0);
  assert.equal(state.sleeps.length, 0);
  assert.doesNotMatch(JSON.stringify(opened), /123456|secret challenge/u);
});

test('未登录页面返回 LOGIN_REQUIRED', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM('<!doctype html><main><form><input name="session_key"><input type="password"></form></main>', { url: 'https://www.linkedin.com/login' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('DETECT_PAGE', {});
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'LOGIN_REQUIRED');
  assert.equal(result.pageType, 'LOGIN');
  assert.equal(result.data.loggedIn, false);
});

test('DETECT_PAGE 在正常页面报告类型与登录态且不产生动作', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const { env, state } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('DETECT_PAGE', {});
  assert.deepEqual(structuredClone(result.data), { pageType: 'SEARCH_RESULTS', loggedIn: true });
  assert.equal(result.observedAt, '2026-09-03T00:00:00.000Z');
  assert.equal(state.sleeps.length, 0);
});

test('OPEN_PROFILE 点击结果卡链接、先节流再等待资料页渲染', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const { env, state } = fakeEnv(dom);
  const target = 'https://www.linkedin.com/in/alice-chen-1/';
  const main = dom.window.document.querySelector('main');
  for (const anchor of dom.window.document.querySelectorAll('a[href*="/in/"]')) {
    anchor.addEventListener('click', (event) => {
      event.preventDefault();
      state.href = target;
      main.innerHTML = '<h1>Alice Chen</h1>';
    });
  }
  const result = await api.createCollector(env).exec('OPEN_PROFILE', { profileUrl: target });
  assert.equal(result.status, 'OK');
  assert.equal(result.data.profileUrl, target);
  assert.equal(result.currentUrl, target);
  assert.equal(result.pageType, 'PROFILE');
  assert.equal(state.sleeps.length, 1);
  assert.ok(state.sleeps[0] >= 1500 && state.sleeps[0] <= 4000, `pace ${state.sleeps[0]}`);
});

test('OPEN_PROFILE 在页面始终不变时返回 NAVIGATION_TIMEOUT', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const { env } = fakeEnv(dom);
  for (const anchor of dom.window.document.querySelectorAll('a[href*="/in/"]')) {
    anchor.addEventListener('click', (event) => event.preventDefault());
  }
  const result = await api.createCollector(env).exec('OPEN_PROFILE', { profileUrl: 'https://www.linkedin.com/in/alice-chen-1/' });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'NAVIGATION_TIMEOUT');
});

test('OPEN_PROFILE 拒绝非 /in/ 目标', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const { env, state } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('OPEN_PROFILE', { profileUrl: 'https://evil.example.com/in/x/' });
  assert.equal(result.blockedReason, 'ANCHOR_NOT_FOUND');
  assert.equal(state.sleeps.length, 0);
});

test('OPEN_PROFILE 页面上没有对应锚点时放弃，绝不退化成 URL 跳转', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const { env, state } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('OPEN_PROFILE', { profileUrl: 'https://www.linkedin.com/in/not-on-this-page/' });
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'ANCHOR_NOT_FOUND');
  assert.equal(state.href, 'https://www.linkedin.com/search/results/people/?keywords=quality');
  assert.equal(state.sleeps.length, 0);
});

test('OPEN_PROFILE 同一卡片内多个锚点视为唯一目标，跨卡片重复则拒绝', async () => {
  const api = await loadCollectorApi();
  const target = 'https://www.linkedin.com/in/alice-chen-1/';
  const withPhotoLink = SEARCH_HTML.replace('<li><div><a href="/in/alice-chen-1/?miniProfileUrn=abc">', '<li><div><a href="/in/alice-chen-1/"><img alt="Alice Chen"></a><a href="/in/alice-chen-1/?miniProfileUrn=abc">');
  const single = new JSDOM(withPhotoLink, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const singleEnv = fakeEnv(single);
  const main = single.window.document.querySelector('main');
  for (const anchor of single.window.document.querySelectorAll('a[href*="/in/"]')) {
    anchor.addEventListener('click', (event) => { event.preventDefault(); singleEnv.state.href = target; main.innerHTML = '<h1>Alice Chen</h1>'; });
  }
  const ok = await api.createCollector(singleEnv.env).exec('OPEN_PROFILE', { profileUrl: target });
  assert.equal(ok.status, 'OK');

  const duplicated = new JSDOM(SEARCH_HTML.replace('<a href="https://cn.linkedin.com/in/bob-li-2/?trk=search">', '<a href="/in/alice-chen-1/?trk=dup">'), { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  let clicks = 0;
  for (const anchor of duplicated.window.document.querySelectorAll('a')) anchor.addEventListener('click', (event) => { clicks += 1; event.preventDefault(); });
  const { env } = fakeEnv(duplicated);
  const conflict = await api.createCollector(env).exec('OPEN_PROFILE', { profileUrl: target });
  assert.equal(conflict.blockedReason, 'ANCHOR_NOT_UNIQUE');
  assert.equal(clicks, 0);
});

test('READ_PROFILE 在用户自己打开的资料页上不需要任何导航', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(PROFILE_HTML('Jan 2023 - Present · 2 yrs'), { url: 'https://www.linkedin.com/in/ming-sir/' });
  const { env, state } = fakeEnv(dom);
  const collector = api.createCollector(env);
  const detected = await collector.exec('DETECT_PAGE', {});
  assert.deepEqual(structuredClone(detected.data), { pageType: 'PROFILE', loggedIn: true });
  const read = await collector.exec('READ_PROFILE', {});
  assert.equal(read.status, 'OK');
  assert.equal(read.data.fullName, 'Ming Sir');
  assert.equal(state.sleeps.length, 0);
  assert.equal(state.href, 'https://www.linkedin.com/in/ming-sir/');
});

test('NEXT_RESULTS_PAGE 在按钮禁用时返回 NO_MORE 且不点击', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  let clicks = 0;
  dom.window.document.querySelector('#pager button').addEventListener('click', () => { clicks += 1; });
  const { env, state } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('NEXT_RESULTS_PAGE', {});
  assert.equal(result.ok, true);
  assert.equal(result.status, 'NO_MORE');
  assert.deepEqual(structuredClone(result.data), { hasNext: false });
  assert.equal(clicks, 0);
  assert.equal(state.sleeps.length, 0);
});

test('NEXT_RESULTS_PAGE 点击后等待结果列表真的换掉', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML.replace('<button aria-label="Next" disabled>', '<button aria-label="Next">'), { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const document = dom.window.document;
  document.querySelector('#pager button').addEventListener('click', () => {
    document.querySelector('#results').innerHTML = '<li><div><a href="/in/erin-wu-7/"><span aria-hidden="true">Erin Wu</span></a></div><div><span>· 2nd</span></div><div><span>Reliability Engineer</span></div><div><span>Suzhou, China</span></div></li>';
  });
  const { env, state } = fakeEnv(dom);
  const collector = api.createCollector(env);
  const result = await collector.exec('NEXT_RESULTS_PAGE', {});
  assert.equal(result.status, 'OK');
  assert.deepEqual(structuredClone(result.data), { hasNext: true });
  assert.ok(state.sleeps[0] >= 1500 && state.sleeps[0] <= 4000);
  const after = await collector.exec('READ_RESULT_CARDS', {});
  assert.deepEqual(structuredClone(after.data.cards).map((card) => card.profileUrl), ['https://www.linkedin.com/in/erin-wu-7/']);
});

test('NEXT_RESULTS_PAGE 在出现多个可用下一页控件时返回 ANCHOR_NOT_UNIQUE', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML.replace('<button aria-label="Next" disabled>Next</button>', '<button aria-label="Next">Next</button><button aria-label="Next">Next</button>'), { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  let clicks = 0;
  for (const button of dom.window.document.querySelectorAll('#pager button')) button.addEventListener('click', () => { clicks += 1; });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('NEXT_RESULTS_PAGE', {});
  assert.equal(result.blockedReason, 'ANCHOR_NOT_UNIQUE');
  assert.equal(clicks, 0);
});

test('GO_BACK 先节流再后退并等待回到结果页', async () => {
  const api = await loadCollectorApi();
  const searchUrl = 'https://www.linkedin.com/search/results/people/?keywords=quality';
  const dom = new JSDOM(SEARCH_HTML, { url: searchUrl });
  const { env, state } = fakeEnv(dom, { backTo: searchUrl });
  state.href = 'https://www.linkedin.com/in/alice-chen-1/';
  const result = await api.createCollector(env).exec('GO_BACK', {});
  assert.equal(result.status, 'OK');
  assert.equal(result.data.currentUrl, searchUrl);
  assert.equal(result.pageType, 'SEARCH_RESULTS');
  assert.ok(state.sleeps[0] >= 1500 && state.sleeps[0] <= 4000);
});

test('限流提示页返回 RATE_LIMITED', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`${NAV}<main><h2>You’ve reached the commercial use limit</h2></main>`, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});
  assert.equal(result.blockedReason, 'RATE_LIMITED');
});

test('点击入口只接受资料锚点和分页按钮', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`${NAV}<main><a id="connect" href="/mynetwork/invite/">Connect</a><a id="profile" href="/in/alice-chen-1/">Alice</a><button id="like" aria-label="Like">Like</button><button id="next" aria-label="Next">Next</button><button id="off" aria-label="Next" disabled>Next</button></main>`, { url: 'https://www.linkedin.com/search/results/people/' });
  const { env } = fakeEnv(dom);
  const collector = api.createCollector(env);
  const document = dom.window.document;
  let clicks = 0;
  for (const node of document.querySelectorAll('a, button')) node.addEventListener('click', (event) => { clicks += 1; event.preventDefault(); });

  assert.throws(() => collector.clickProfileAnchor(document.querySelector('#connect')), /AIVOYA_UNSAFE_CLICK/u);
  assert.throws(() => collector.clickProfileAnchor(document.querySelector('#next')), /AIVOYA_UNSAFE_CLICK/u);
  assert.throws(() => collector.clickPagerButton(document.querySelector('#like')), /AIVOYA_UNSAFE_CLICK/u);
  assert.throws(() => collector.clickPagerButton(document.querySelector('#off')), /AIVOYA_UNSAFE_CLICK/u);
  assert.equal(clicks, 0);
  collector.clickProfileAnchor(document.querySelector('#profile'));
  collector.clickPagerButton(document.querySelector('#next'));
  assert.equal(clicks, 2);
});

test('采集脚本不含写操作选择器且暴露六个 step', async () => {
  const api = await loadCollectorApi();
  assert.deepEqual([...api.STEPS], ['DETECT_PAGE', 'READ_RESULT_CARDS', 'OPEN_PROFILE', 'READ_PROFILE', 'NEXT_RESULTS_PAGE', 'GO_BACK']);
  const source = await readFile(SOURCE_URL, 'utf8');
  for (const forbidden of ['document.cookie', 'localStorage', 'sessionStorage', 'window.open', '.submit(', 'requestSubmit', 'type="password"', 'invitation', '/mynetwork/invite', 'location.assign', 'location.replace', 'location.href =']) {
    assert.equal(source.includes(forbidden), false, forbidden);
  }
  assert.equal((source.match(/\.click\(\)/gu) ?? []).length, 2);
});

test('未知 step 被拒绝', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML, { url: 'https://www.linkedin.com/search/results/people/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('SEND_MESSAGE', {});
  assert.equal(result.ok, false);
  assert.equal(result.status, 'BLOCKED');
});

test('manifest 注册了采集脚本', async () => {
  const manifest = JSON.parse(await readFile(new URL('../edge-extension/manifest.json', import.meta.url), 'utf8'));
  const linkedin = manifest.content_scripts.find((entry) => entry.matches.includes('https://www.linkedin.com/*'));
  assert.ok(linkedin.js.includes('collector-content.js'));
});
