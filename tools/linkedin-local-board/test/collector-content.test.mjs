import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

const SOURCE_URL = new URL('../edge-extension/collector-content.js', import.meta.url);

async function loadCollectorApi() {
  const source = await readFile(SOURCE_URL, 'utf8');
  const context = vm.createContext({ URL, setTimeout, clearTimeout, console });
  context.globalThis = context;
  vm.runInContext(source, context);
  return context.globalThis.AivoyaCollector;
}

async function loadCollectorWithRuntime(dom, runtime, intervals, timeouts = [], frames = []) {
  const source = await readFile(SOURCE_URL, 'utf8');
  const context = vm.createContext({
    document: dom.window.document,
    location: { href: dom.window.location.href },
    chrome: { runtime }, URL, console,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame: () => {},
  });
  context.globalThis = context;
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
  <div role="dialog" aria-label="Contact info">
    <h2>Contact Info</h2>
    <div><div><p>Your profile</p><p><a href="https://www.linkedin.com/in/ming-sir/">linkedin.com/in/ming-sir</a></p></div></div>
    <button aria-label="Dismiss">Dismiss</button>
  </div>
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
  assert.equal(result.data.avatar, null);
  assert.equal(result.data.followers, null);
  assert.equal(result.data.connections, null);
  assert.equal(result.data.verifiedBadge, null);
  assert.equal(result.data.openToWorkVisible, null);
  assert.equal(result.data.aboutText, null);
  assert.deepEqual(structuredClone(result.data.topSkills), []);
  assert.deepEqual(structuredClone(result.data.experience), []);
  assert.deepEqual(structuredClone(result.data.education), []);
  assert.deepEqual(structuredClone(result.data.skills), []);
  assert.equal(result.data.skillsTotal, null);
  assert.equal(result.data.skillsShownCount, 0);
  assert.deepEqual(structuredClone(result.data.activity), []);
  assert.equal(result.data.website, null);
  assert.equal(result.data.email, null);
  assert.equal(result.data.phone, null);
  assert.deepEqual(structuredClone(result.data.sections), []);
});

test('READ_PROFILE 修复同公司多段任职时公司名/职位与日期错位的 bug（Andreas Feng 场景）', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Andreas Feng | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h1>Andreas Feng</h1></div></div></div></section>
    <section id="experience"><h2>Experience</h2><ul>
      <li><div>
        <div><span aria-hidden="true">Nordwerk Industrie</span></div>
        <ul>
          <li><div>
            <span aria-hidden="true">Head of Procurement</span>
            <span><span aria-hidden="true">Full-time</span></span>
            <span><span aria-hidden="true">Aug 2024 - Present · 1 yr 1 mo</span></span>
            <span><span aria-hidden="true">Hamburg, Germany</span></span>
          </div></li>
          <li><div>
            <span aria-hidden="true">Senior Buyer</span>
            <span><span aria-hidden="true">Full-time</span></span>
            <span><span aria-hidden="true">Jan 2021 - Jul 2024 · 3 yrs 7 mos</span></span>
          </div></li>
        </ul>
      </div></li>
    </ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/andreas-feng/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  // 根因回归：之前直接取「顶层条目前两行」，同公司多段任职时公司名在外层、
  // 职位在嵌套层，会把嵌套层的日期行错当成公司名。
  assert.notEqual(result.data.currentCompany, 'Aug 2024 - Present · 1 yr 1 mo');
  assert.equal(result.data.currentCompany, 'Nordwerk Industrie');
  assert.equal(result.data.currentTitle, 'Head of Procurement');
  assert.equal(result.data.presentConfirmed, true);
  assert.deepEqual(structuredClone(result.data.experience), [
    { title: 'Head of Procurement', company: 'Nordwerk Industrie', dateLine: 'Aug 2024 - Present · 1 yr 1 mo', present: true },
    { title: 'Senior Buyer', company: 'Nordwerk Industrie', dateLine: 'Jan 2021 - Jul 2024 · 3 yrs 7 mos', present: false }
  ]);
});

test('READ_PROFILE 提取头像/关注者/人脉数/认证徽章/开放求职标记', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Dana Lin | LinkedIn</title>${NAV}<main>
    <section><div id="dana-identity">
      <img src="https://media.licdn.com/dms/image/avatar123.jpg" alt="Dana Lin">
      <div><div><h2>Dana Lin</h2></div></div>
      <p class="text-body-medium break-words">VP Product at Helios</p>
      <div><span class="text-body-small inline t-black--light break-words">Austin, TX</span></div>
      <span aria-label="Open to work">#OPEN_TO_WORK</span>
      <a href="/in/dana-lin/overlay/contact-info/">Contact info</a>
    </div><div id="dana-stats">
      <p>1,234 followers</p><p>·</p><p>500+</p><p>connections</p>
      <svg aria-label="View Dana Lin’s verifications"></svg>
      <button>Follow</button>
    </div></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/dana-lin/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.data.avatar, 'https://media.licdn.com/dms/image/avatar123.jpg');
  assert.equal(result.data.followers, 1234);
  assert.deepEqual(structuredClone(result.data.connections), { rawValue: '500+ connections', lowerBound: 500, isCapped: true });
  assert.equal(result.data.verifiedBadge, true);
  assert.equal(result.data.openToWorkVisible, true);
});

test('READ_PROFILE 只信 licdn 域名的头像地址，其余一律丢弃', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Fake Avatar | LinkedIn</title>${NAV}<main>
    <section><div>
      <img src="https://evil.example.com/avatar.jpg" alt="">
      <div><div><h1>Fake Avatar</h1></div></div>
    </div></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/fake-avatar/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  assert.equal(result.data.avatar, null);
});

test('READ_PROFILE 展开 About 的 see more 后提取简介与 Top skills', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Priya Nair | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h1>Priya Nair</h1></div></div></div></section>
    <section id="about"><h2>About</h2>
      <p id="about-text">Procurement leader with 12 years scaling supplier programs.</p>
      <button id="about-see-more" aria-label="see more">…see more</button>
      <div>Top skills</div>
      <ul><li>Strategic Sourcing</li><li>Supplier Negotiation</li><li>Category Management</li></ul>
    </section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/priya-nair/' });
  const document = dom.window.document;
  document.getElementById('about-see-more').addEventListener('click', () => {
    const extra = document.createElement('p');
    extra.textContent = 'Also led a $40M dual-sourcing initiative across three regions.';
    document.getElementById('about-see-more').replaceWith(extra);
  });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.data.aboutText, 'Procurement leader with 12 years scaling supplier programs. Also led a $40M dual-sourcing initiative across three regions.');
  assert.deepEqual(structuredClone(result.data.topSkills), ['Strategic Sourcing', 'Supplier Negotiation', 'Category Management']);
});

test('新版 SDUI 资料页恢复顶部卡、About、Experience、Skills 与 Activity', async () => {
  const api = await loadCollectorApi();
  const html = await readFile(new URL('./fixtures/linkedin-sim/in/sdui-sample/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/luna-sample/', runScripts: 'dangerously' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const data = result.data;

  assert.equal(data.followers, 114713);
  assert.equal(data.connections.lowerBound, 500);
  assert.equal(data.experience.length, 5);
  assert.deepEqual(structuredClone(data.experience[0]), {
    title: 'Talent Acquisition Specialist', company: 'Unison Pharmaceuticals Pvt. Ltd.', dateLine: 'Aug 2026 - Present', present: true
  });
  assert.match(data.aboutText, /humane hiring systems/);
  assert.match(data.aboutText, /durable operating advantage/);
  assert.equal(data.aboutText.includes('…'), false);
  assert.deepEqual(structuredClone(data.skills.map((item) => item.name)), ['Talent Acquisition', 'Inclusive Hiring']);
  assert.equal(data.skillsTotal, 34);
  assert.equal(data.skillsShownCount, 2);
  assert.equal(data.activity[0].body, 'Hiring works best when candidates can see the humans behind the process.');
  assert.deepEqual(structuredClone(data.activity[0].interactionCounts), ['12 reactions', '3 comments', '1 reposts']);
  assert.equal(data.activity[0].countsSource, 'LABELED');
});

test('虚拟滚动使用六字段轻量快照，最终完整读取仍保留顶部卡与证据', async () => {
  const api = await loadCollectorApi();
  const html = await readFile(new URL('./fixtures/linkedin-sim/in/sdui-sample/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/luna-sample/', runScripts: 'dangerously' });
  const snapshot = api.readSectionsSnapshot(dom.window.document);

  assert.deepEqual(Object.keys(snapshot).sort(), ['aboutText', 'activity', 'education', 'experience', 'skills', 'topSkills']);
  assert.equal(Object.hasOwn(snapshot, 'followers'), false);
  assert.equal(Object.hasOwn(snapshot, 'evidence'), false);
  assert.equal(Object.hasOwn(snapshot, 'contact'), false);
  assert.equal(snapshot.experience.length, 5);
  assert.equal(snapshot.skills.length, 2);

  const result = await api.createCollector(fakeEnv(dom).env).exec('READ_PROFILE', {});
  assert.equal(result.data.followers, 114713);
  assert.equal(result.data.experience.length, 5);
  assert.match(result.data.aboutText, /humane hiring systems/);
  assert.ok(result.data.evidence.length > 0);
});

test('主体就绪闸门等待 About/Experience 和高度变化后才开始滚动', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Ready Gate User | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h2>Ready Gate User</h2></section>
  </main>`, { url: 'https://www.linkedin.com/in/ready-gate-user/' });
  const document = dom.window.document;
  const workspace = document.getElementById('workspace');
  let scrollTop = 0;
  let scrollHeight = 500;
  let gateTicks = 0;
  let firstScrollAt = null;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    sleep: (ms) => {
      state.now += ms;
      state.sleeps.push(ms);
      if (ms === 600 && gateTicks < 2) {
        gateTicks += 1;
        if (gateTicks === 1) {
          scrollHeight = 700;
          workspace.insertAdjacentHTML('beforeend', '<section id="about"><h2>About</h2><p>Loaded about text.</p></section>');
        } else {
          scrollHeight = 1000;
          workspace.insertAdjacentHTML('beforeend', '<section id="experience"><h2>Experience</h2><ul><li><div><span>Loaded Role</span><span>Loaded Company · Full-time</span><span>2024 - Present</span></div></li></ul></section>');
        }
      }
      return Promise.resolve();
    },
    scrollStep: () => {
      if (firstScrollAt === null) firstScrollAt = state.now;
      scrollTop = Math.min(scrollTop + 240, scrollHeight - workspace.clientHeight);
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(result.status, 'OK');
  assert.equal(result.data.aboutText, 'Loaded about text.');
  assert.ok(firstScrollAt >= 1800, '主体未就绪前不得调用滚动');
  assert.equal(diagnostics.readyGate.satisfied, true);
  assert.equal(diagnostics.readyGate.startedBeforeReady, false);
  assert.ok(diagnostics.readyGate.heightSamples.some((height, index, samples) => index > 0 && height !== samples[index - 1]));
});

test('主体高度永远增长时就绪闸门超时放行，并记录未满足的高度判据', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Growing Gate User | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h2>Growing Gate User</h2></section>
    <section id="about"><h2>About</h2><p>About is present.</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/growing-gate-user/' });
  const document = dom.window.document;
  const workspace = document.getElementById('workspace');
  let scrollTop = 0;
  let scrollHeight = 600;
  let gateActive = true;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    sleep: (ms) => {
      state.now += ms;
      state.sleeps.push(ms);
      if (gateActive && ms === 600) {
        scrollHeight += 100;
        if (state.now >= 15_000) gateActive = false;
      }
      return Promise.resolve();
    },
    scrollStep: () => { scrollTop = scrollHeight - workspace.clientHeight; }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(result.status, 'OK');
  assert.equal(diagnostics.readyGate.satisfied, false);
  assert.equal(diagnostics.readyGate.startedBeforeReady, true);
  assert.ok(diagnostics.readyGate.missingAtStart.includes('heightStable'));
  assert.ok(diagnostics.readyGate.waitedMs >= 15_000);
  assert.ok(diagnostics.readyGate.heightSamples.some((height, index, samples) => index > 0 && height !== samples[index - 1]));
});

test('只有顶部卡且没有主体区块时不会被就绪闸门永久卡住', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Top Only User | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h2>Top Only User</h2></section>
  </main>`, { url: 'https://www.linkedin.com/in/top-only-user/' });
  const workspace = dom.window.document.getElementById('workspace');
  let scrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 600 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => { scrollTop = 300; }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(result.status, 'OK');
  assert.equal(diagnostics.readyGate.startedBeforeReady, true);
  assert.equal(diagnostics.readyGate.satisfied, false);
  assert.ok(diagnostics.readyGate.missingAtStart.includes('about'));
});

test('滚回顶部等待内容稳定后，能拍到只在顶部重新挂载的 About', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Top Remount User | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h2>Top Remount User</h2></section>
    <section id="experience"><h2>Experience</h2><ul><li><div><span>Bottom Role</span><span>Bottom Company · Full-time</span><span>2024 - Present</span></div></li></ul></section>
  </main>`, { url: 'https://www.linkedin.com/in/top-remount-user/' });
  const document = dom.window.document;
  const workspace = document.getElementById('workspace');
  let scrollTop = 0;
  let restored = false;
  let restoreRequested = false;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    sleep: (ms) => {
      state.now += ms;
      state.sleeps.push(ms);
      if (restoreRequested && !restored && ms === 600) {
        restored = true;
        workspace.insertAdjacentHTML('beforeend', '<section id="about"><h2>About</h2><p>Remounted at the top.</p></section>');
      }
      return Promise.resolve();
    },
    scrollStep: () => {
      scrollTop = 700;
      document.getElementById('experience')?.remove();
    },
    scrollToTop: () => {
      scrollTop = 0;
      restoreRequested = true;
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.status, 'OK');
  assert.equal(result.data.aboutText, 'Remounted at the top.');
  assert.equal(restored, true);
});

test('content script 的 aivoya-step Port 返回 stepId/response，并用 nextTick 发送心跳', async () => {
  const dom = new JSDOM(`<!doctype html><title>Port User | LinkedIn</title>${NAV}<main><h1>Port User</h1></main>`, { url: 'https://www.linkedin.com/in/port-user/' });
  const connectListeners = [];
  const incoming = [];
  const outgoing = [];
  const intervals = [];
  const timeouts = [];
  const frames = [];
  const runtime = {
    onMessage: { addListener: () => {} },
    onConnect: { addListener: (fn) => connectListeners.push(fn) },
  };
  const port = {
    name: 'aivoya-step',
    onMessage: { addListener: (fn) => incoming.push(fn) },
    onDisconnect: { addListener: () => {} },
    postMessage: (message) => outgoing.push(message),
  };
  await loadCollectorWithRuntime(dom, runtime, intervals, timeouts, frames);
  assert.equal(connectListeners.length, 1);

  connectListeners[0](port);
  incoming.forEach((fn) => fn({ stepId: 'step-1', step: 'DETECT_PAGE', input: {} }));
  assert.equal(intervals.length, 0, 'Port 心跳不能依赖会被后台标签页节流的 setInterval');
  const heartbeatTimeout = timeouts.find((item) => item.ms === 5_000);
  assert.ok(heartbeatTimeout, 'nextTick 应挂起可触发的 5 秒心跳守卫');
  assert.equal(frames.length, 0, '长间隔心跳不得启动逐帧回调');
  heartbeatTimeout.fn();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.ok(outgoing.some((message) => message.stepId === 'step-1' && message.heartbeat === true));
  const response = outgoing.find((message) => message.stepId === 'step-1' && message.response);
  assert.equal(response.response.status, 'OK');
});

test('READ_PROFILE 总超时返回 NAVIGATION_TIMEOUT，并保留懒加载阶段已抓到的 partial 快照', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Partial User | LinkedIn</title>${NAV}<main>
    <section><h1>Partial User</h1></section>
    <section id="experience"><h2>Experience</h2><ul><li><span>Role already visible</span></li></ul></section>
  </main>`, { url: 'https://www.linkedin.com/in/partial-user/' });
  const { env } = fakeEnv(dom, {
    now: () => Date.now(),
    sleep: () => new Promise(() => {}),
    stepTimeoutMs: 20,
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.ok, false);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'NAVIGATION_TIMEOUT');
  assert.equal(result.data.timeoutAt, 'LAZY_LOAD');
  assert.ok(Array.isArray(result.data.snapshots));
  assert.ok(result.data.snapshots.length >= 1);
  assert.equal(result.data.snapshots[0].experience[0].title, 'Role already visible');
});

test('nextTick 长延迟不忙等，短延迟仍保留三路竞速', async () => {
  let currentNow = 0;
  let rafCalls = 0;
  const frames = [];
  const timers = [];
  const source = await readFile(SOURCE_URL, 'utf8');
  const context = vm.createContext({
    URL, console,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => {
      rafCalls += 1;
      frames.push(fn);
      if (rafCalls <= 3) Promise.resolve().then(fn);
      return rafCalls;
    },
    cancelAnimationFrame: () => {},
  });
  context.globalThis = context;
  vm.runInContext(source, context);
  const collector = context.globalThis.AivoyaCollector.createCollector({ now: () => currentNow });

  const longTick = collector.nextTick(10_000);
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(rafCalls <= 2, `10 秒等待期间 rAF 不应忙等，实际调用 ${rafCalls} 次`);
  assert.deepEqual(timers.map((item) => item.ms), [10_000]);
  timers[0].fn();
  await longTick;

  rafCalls = 0;
  currentNow = 0;
  const shortTick = collector.nextTick(300);
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(rafCalls > 0, '300ms 短等待仍应使用 rAF 竞速');
  currentNow = 300;
  for (const frame of frames) frame();
  timers.at(-1)?.fn();
  await shortTick;
});

test('nextTick 长延迟的分段轮询不低于 250ms', async () => {
  let currentNow = 0;
  const timers = [];
  let postCount = 0;
  class FakeMessageChannel {
    constructor() {
      this.port1 = { onmessage: null, close() {} };
      this.port2 = {
        postMessage: () => {
          postCount += 1;
          if (postCount !== 1) return;
          queueMicrotask(() => {
            currentNow = 10;
            this.port1.onmessage?.();
          });
        },
        close() {},
      };
    }
  }
  const source = await readFile(SOURCE_URL, 'utf8');
  const context = vm.createContext({
    URL, console, MessageChannel: FakeMessageChannel,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
  });
  context.globalThis = context;
  vm.runInContext(source, context);
  const collector = context.globalThis.AivoyaCollector.createCollector({ now: () => currentNow });
  const tick = collector.nextTick(1_000);
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(timers.every((item) => item.ms >= 250), `长等待 timer 间隔不得小于 250ms: ${timers.map((item) => item.ms)}`);
  timers[0].fn();
  await tick;
});

test('nextTick 短延迟仍在 MessageChannel 快通道中按 now 判断', async () => {
  let currentNow = 0;
  let postCount = 0;
  class FakeMessageChannel {
    constructor() {
      this.port1 = { onmessage: null, close() {} };
      this.port2 = {
        postMessage: () => {
          postCount += 1;
          queueMicrotask(() => {
            currentNow = postCount === 1 ? 10 : 60;
            this.port1.onmessage?.();
          });
        },
        close() {},
      };
    }
  }
  const source = await readFile(SOURCE_URL, 'utf8');
  const timers = [];
  const context = vm.createContext({
    URL, console, MessageChannel: FakeMessageChannel,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
  });
  context.globalThis = context;
  vm.runInContext(source, context);
  const collector = context.globalThis.AivoyaCollector.createCollector({ now: () => currentNow });
  await collector.nextTick(50);

  assert.equal(postCount, 2);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 50);
});

test('nextTick 在 setTimeout 主回调失效时可由 MessageChannel 降级完成', async () => {
  let currentNow = 0;
  let postCount = 0;
  let timerCalls = 0;
  class OneShotMessageChannel {
    constructor() {
      this.port1 = { onmessage: null, close() {} };
      this.port2 = {
        postMessage: () => {
          postCount += 1;
          if (postCount !== 1) return;
          queueMicrotask(() => {
            currentNow += 1_001;
            this.port1.onmessage?.();
          });
        },
        close() {},
      };
    }
  }
  const source = await readFile(SOURCE_URL, 'utf8');
  const context = vm.createContext({
    URL, console, MessageChannel: OneShotMessageChannel,
    setTimeout: (fn, ms) => {
      timerCalls += 1;
      if (timerCalls === 1) return timerCalls;
      queueMicrotask(() => { currentNow += ms; fn(); });
      return timerCalls;
    },
    clearTimeout: () => {},
  });
  context.globalThis = context;
  vm.runInContext(source, context);
  const collector = context.globalThis.AivoyaCollector.createCollector({ now: () => currentNow });

  await Promise.race([
    collector.nextTick(1_000),
    new Promise((_, reject) => setTimeout(() => reject(new Error('MessageChannel fallback did not complete')), 250)),
  ]);
  assert.equal(timerCalls > 1, true, '主 setTimeout 失效后应进入分段轮询');
  assert.equal(postCount, 1, 'MessageChannel 探测只应投递一次');
});

test('新版 SDUI Contact info 行异步出现后才解析 rawLines', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Async Contact | LinkedIn</title>${NAV}<main><section><h2>Async Contact</h2><a id="contact" href="/in/async-contact/overlay/contact-info/">Contact info</a></section></main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/async-contact/' });
  const document = dom.window.document;
  document.getElementById('contact').addEventListener('click', (event) => {
    event.preventDefault();
    const dialog = document.createElement('dialog');
    dialog.open = true;
    dialog.innerHTML = '<h2>Contact Info</h2><button aria-label="Dismiss">Dismiss</button>';
    document.body.append(dialog);
  });
  const { env, state } = fakeEnv(dom, {
    sleep: (ms) => {
      state.now += ms;
      state.sleeps.push(ms);
      const dialog = document.querySelector('dialog[open]');
      if (dialog && !dialog.querySelector('p') && state.sleeps.length > 1) {
        dialog.insertAdjacentHTML('afterbegin', '<div><p>Async Contact’s profile</p><p>linkedin.com/in/async-contact</p></div>');
      }
      return Promise.resolve();
    }
  });
  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  assert.deepEqual(structuredClone(result.data.contact.rawLines), [{ label: 'Async Contact’s profile', values: ['linkedin.com/in/async-contact'] }]);
});

test('READ_PROFILE 提取 Education 条目', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Marco Ricci | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h1>Marco Ricci</h1></div></div></div></section>
    <section id="education"><h2>Education</h2><ul>
      <li><div>
        <span aria-hidden="true">University of Melbourne</span>
        <span><span aria-hidden="true">Bachelor of Commerce, Supply Chain Management</span></span>
        <span><span aria-hidden="true">2014 - 2018</span></span>
      </div></li>
    </ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/marco-ricci/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.deepEqual(structuredClone(result.data.education), [
    { school: 'University of Melbourne', degree: 'Bachelor of Commerce', fieldOfStudy: 'Supply Chain Management', startDate: '2014', endDate: '2018' }
  ]);
});

test('READ_PROFILE 提取 Skills 条目，技能分类不臆造保持 null', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Erin Wu | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h1>Erin Wu</h1></div></div></div></section>
    <section id="skills"><h2>Skills</h2><ul>
      <li><div><span aria-hidden="true">Supplier Negotiation</span><span>Endorsed by 12</span></div></li>
      <li><div><span aria-hidden="true">Category Management</span></div></li>
    </ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/erin-wu/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.deepEqual(structuredClone(result.data.skills), [
    { name: 'Supplier Negotiation', category: null },
    { name: 'Category Management', category: null }
  ]);
});

test('READ_PROFILE 展开动态的 see more 后提取正文/时间/互动计数', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Lena Hoff | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h1>Lena Hoff</h1></div></div></div></section>
    <section id="activity"><h2>Activity</h2><ul>
      <li>
        <div id="post-1-body">Excited to share our new supplier onboarding playbook</div>
        <button id="post-1-more" aria-label="see more">…see more</button>
        <div>2w</div>
        <div>128 likes</div>
        <div>14 comments</div>
      </li>
    </ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/lena-hoff/' });
  const document = dom.window.document;
  document.getElementById('post-1-more').addEventListener('click', () => {
    document.getElementById('post-1-body').textContent = 'Excited to share our new supplier onboarding playbook, now covering three new plants.';
    document.getElementById('post-1-more').remove();
  });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.deepEqual(structuredClone(result.data.activity), [
    { body: 'Excited to share our new supplier onboarding playbook, now covering three new plants.', time: '2w', interactionCounts: ['128 likes', '14 comments'], countsSource: 'LABELED' }
  ]);
});

test('READ_PROFILE 跳过带非当前资料锚点祖先的 Activity 展开按钮，仍点击安全的 About 展开按钮', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Anchor Guard Target | LinkedIn</title>${NAV}<main>
    <section><h1>Anchor Guard Target</h1></section>
    <section id="about"><h2>About</h2><p id="about-body">Short about</p><button id="about-more" aria-label="see more">… more</button></section>
    <section id="activity"><h2>Activity</h2><ul><li>
      <a id="activity-link" href="/feed/update/urn:li:activity:123"><button id="activity-more" aria-label="see more">… more</button></a>
      <p>Safe profile activity</p>
    </li></ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/anchor-guard-target/' });
  const document = dom.window.document;
  let aboutClicks = 0;
  let activityClicks = 0;
  document.getElementById('activity-link').addEventListener('click', (event) => event.preventDefault());
  document.getElementById('about-more').addEventListener('click', () => { aboutClicks += 1; });
  document.getElementById('activity-more').addEventListener('click', () => { activityClicks += 1; });
  const { env } = fakeEnv(dom);

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.status, 'OK');
  assert.equal(aboutClicks, 1);
  assert.equal(activityClicks, 0);
});

test('READ_PROFILE 点击后导航到别的资料页时返回 UNEXPECTED_NAVIGATION 并保留部分快照', async () => {
  const api = await loadCollectorApi();
  const target = 'https://www.linkedin.com/in/navigation-guard-target/';
  const other = 'https://www.linkedin.com/in/unexpected-destination/';
  const html = `<!doctype html><title>Navigation Guard Target | LinkedIn</title>${NAV}<main>
    <section><h1>Navigation Guard Target</h1></section>
    <section id="activity"><h2>Activity</h2><ul><li>
      <button id="activity-more" aria-label="see more">… more</button><p>Partial activity data</p>
    </li></ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: target });
  const document = dom.window.document;
  document.getElementById('activity-more').addEventListener('click', () => { state.href = other; });
  const { env, state } = fakeEnv(dom, { backTo: target });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'UNEXPECTED_NAVIGATION');
  assert.equal(result.data.navigatedTo, other);
  assert.equal(result.data.recovered, true);
  assert.ok(Array.isArray(result.data.snapshots));
  assert.equal(result.data.fullName, undefined);
  assert.equal(state.href, target);
});

test('纯 More 菜单按钮带 aria-haspopup=true 时不被当成正文展开按钮', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`${NAV}<main><button id="menu-more" aria-haspopup="true">More</button></main>`, { url: 'https://www.linkedin.com/in/menu-guard-target/' });
  const button = dom.window.document.getElementById('menu-more');
  let clicks = 0;
  button.addEventListener('click', () => { clicks += 1; });
  const collector = api.createCollector(fakeEnv(dom).env);

  assert.throws(() => collector.clickExpandButton(button), /AIVOYA_UNSAFE_CLICK/u);
  assert.equal(clicks, 0);
});

test('Contact info overlay URL 变化但仍属于同一资料页时不触发导航守卫', async () => {
  const api = await loadCollectorApi();
  const target = 'https://www.linkedin.com/in/contact-overlay-target/';
  const overlayUrl = 'https://www.linkedin.com/in/contact-overlay-target/overlay/contact-info/';
  const dom = new JSDOM(`<!doctype html><title>Contact Overlay Target | LinkedIn</title>${NAV}<main>
    <section><h1>Contact Overlay Target</h1><a id="contact" href="/in/contact-overlay-target/overlay/contact-info/">Contact info</a></section>
  </main>`, { url: target });
  const document = dom.window.document;
  const { env, state } = fakeEnv(dom);
  document.getElementById('contact').addEventListener('click', (event) => {
    event.preventDefault();
    state.href = overlayUrl;
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.innerHTML = '<h2>Contact Info</h2><p>Website</p><p>https://example.invalid</p><button aria-label="Dismiss">Dismiss</button>';
    dialog.querySelector('button').addEventListener('click', (closeEvent) => {
      closeEvent.preventDefault();
      state.href = target;
      dialog.remove();
    });
    document.body.appendChild(dialog);
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.status, 'OK');
  assert.equal(result.blockedReason, null);
  assert.equal(result.data.profileUrl, target);
  assert.equal(state.href, target);
});

test('READ_PROFILE 拼接 Activity 混排兄弟节点并排除卡片头部/计数噪声', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Mixed Activity | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h1>Mixed Activity</h1></div></div></div></section>
    <section id="activity"><h2>Activity</h2><ul><li>
      <div class="post-shell">
        <div><a href="/in/reposter-example/">Reposter Example</a><span> reposted this</span><a href="/in/author-example/">Author Example</a><span>• 3rd+</span><p>Hiring leader</p></div>
        <a href="/feed/update/urn:li:activity:123456">View post</a>
        <p id="mixed-body">We at <strong>Example Corp</strong> are hiring - Executive / Sr. Executive – Regulatory Affairs<br>
          <span>Market: Emerging Markets</span><br><span>Experience: 2–5 Years</span><br>
          We are looking for an experienced regulatory affairs professional to join our growing team and help build reliable processes across regions.<br>
          Interested candidates should review the role details and share their relevant experience with the hiring team.<br>
          <strong>#Hiring</strong> <strong>#RegulatoryAffairs</strong> <strong>Tagged Candidate</strong>
        </p>
        <span>184 reactions</span><span>11 comments</span><span>9 reposts</span>
      </div>
    </li></ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/mixed-activity/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const post = result.data.activity[0];

  assert.match(post.body, /^We at Example Corp are hiring/u);
  assert.ok(post.body.length > 100);
  assert.doesNotMatch(post.body, /Reposter Example|Author Example|reposted this|3rd\+/u);
  assert.equal(post.bodyTruncated, undefined);
  assert.deepEqual(structuredClone(post.interactionCounts), ['184 reactions', '11 comments', '9 reposts']);
  assert.equal(post.countsSource, 'LABELED');
});

test('READ_PROFILE Activity 正文上限 2000 字符，裸数字计数按位置回退', async () => {
  const api = await loadCollectorApi();
  const longBody = `${'A'.repeat(2100)}<br><span>Keep this out of the returned body</span>`;
  const html = `<!doctype html><title>Long Activity | LinkedIn</title>${NAV}<main>
    <section><h1>Long Activity</h1></section>
    <section id="activity"><h2>Activity</h2><ul><li>
      <a href="/feed/update/urn:li:activity:654321">View post</a>
      <p class="activity-body">${longBody}</p>
      <span>184</span><span>11</span><span>9</span>
    </li></ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/long-activity/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const post = result.data.activity[0];

  assert.equal(post.body.length, 2000);
  assert.equal(post.bodyTruncated, true);
  assert.deepEqual(structuredClone(post.interactionCounts), ['184 reactions', '11 comments', '9 reposts']);
  assert.equal(post.countsSource, 'POSITIONAL');
});

test('READ_PROFILE 点开 Contact info 浮层读取网站/邮箱后关闭浮层，电话未展示保持 null', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Elin Kowalski | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h1>Elin Kowalski</h1></div></div>
      <a href="/in/elin-kowalski/overlay/contact-info/">Send</a>
      <div><a id="contact-link" href="/in/elin-kowalski/overlay/contact-info/">Contact info</a></div>
    </div></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/elin-kowalski/' });
  const document = dom.window.document;
  document.getElementById('contact-link').addEventListener('click', (event) => {
    event.preventDefault();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.innerHTML = `<h2>Contact Info</h2><div>
      <div><p>Website</p><p><a href="https://elinkowalski.example.com">elinkowalski.example.com</a></p></div>
      <div><p>Email</p><p>elin@example.com</p></div>
    </div><button aria-label="Dismiss">Dismiss</button>`;
    dialog.querySelector('button').addEventListener('click', () => dialog.remove());
    document.body.appendChild(dialog);
  });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.data.website, 'https://elinkowalski.example.com');
  assert.equal(result.data.email, 'elin@example.com');
  assert.equal(result.data.phone, null);
  assert.ok(result.data.evidence.some((item) => item.field === 'website' && item.excerpt === 'https://elinkowalski.example.com'));
  assert.ok(result.data.evidence.some((item) => item.field === 'email' && item.excerpt === 'elin@example.com'));
  // 读完必须关闭浮层，不留在页面上。
  assert.equal(document.querySelector('[role="dialog"]'), null);
});

test('READ_PROFILE 找不到 Contact info 入口就返回 null，不强求', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>No Contact | LinkedIn</title>${NAV}<main><h1>No Contact</h1></main>`, { url: 'https://www.linkedin.com/in/no-contact/' });
  const { env, state } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  assert.equal(result.data.website, null);
  assert.equal(result.data.email, null);
  assert.equal(result.data.phone, null);
  assert.equal(result.data.collectionDiagnostics.contactSkippedReason, 'CONTACT_TRIGGER_NOT_FOUND_AFTER_SCROLL_TO_TOP');
});

test('READ_PROFILE 仿真字段尾巴：Contact 多值、顶部卡语义、WeChat 来源与反例', async () => {
  const api = await loadCollectorApi();
  const loadFixture = async (slug) => readFile(new URL(`./fixtures/linkedin-sim/in/${slug}/index.html`, import.meta.url), 'utf8');

  const annaDom = new JSDOM(await loadFixture('anna-becker'), {
    url: 'https://www.linkedin.com/in/anna-becker/', runScripts: 'dangerously'
  });
  const anna = (await api.createCollector(fakeEnv(annaDom).env).exec('READ_PROFILE', {})).data;
  assert.deepEqual(structuredClone(anna.connections), { rawValue: '500+ connections', lowerBound: 500, isCapped: true });
  assert.equal(anna.followers, 1842);
  assert.equal(anna.verifiedBadge, true);
  assert.equal(anna.openToWorkVisible, true);
  assert.equal(anna.contact.profileUrl, 'https://www.linkedin.com/in/anna-becker/');
  assert.deepEqual(structuredClone(anna.contact.rawLines.find((line) => line.label === 'Anna’s profile')), {
    label: 'Anna’s profile', values: ['linkedin.com/in/anna-becker']
  });
  assert.deepEqual(structuredClone(anna.contact.websites.map((item) => [item.url, item.label])), [
    ['https://annabecker-procurement.example.com', 'Company'],
    ['https://anna-becker.example.net/about', 'Personal'],
  ]);
  assert.deepEqual(structuredClone(anna.contact.emails), [
    { value: 'anna.becker@example.com', source: 'MAILTO' },
    { value: 'anna.alt@example.com', source: 'TEXT' },
  ]);
  assert.deepEqual(structuredClone(anna.contact.phones), [
    { value: '+491701234567', type: 'Mobile', source: 'TEL' },
    { value: '+49 40 555010', type: 'Mobile', source: 'TEXT' },
  ]);
  assert.equal(anna.contact.connectedOn, 'Aug 12, 2024');
  assert.deepEqual(structuredClone(anna.contact.instantMessengers), [{ type: 'WeChat', id: 'wx_anna_88' }]);
  assert.ok(anna.contact.socialLinks.some((item) => item.platform === 'X' && item.url === null && item.handle === '@anna_becker'));
  assert.ok(anna.contact.socialLinks.some((item) => item.platform === 'FACEBOOK' && item.url === 'https://facebook.com/anna.becker'));
  assert.equal(anna.contact.rawLines.find((line) => line.label === 'Birthday').values[0], '[withheld]');
  assert.deepEqual(structuredClone(anna.wechat), { id: 'wx_anna_88', sourceKind: 'STRUCTURED_CONTACT', excerpt: 'WeChat · wx_anna_88' });
  assert.ok(anna.evidence.every((item) => item.excerpt.length <= 120));

  const marcoDom = new JSDOM(await loadFixture('marco-ricci'), {
    url: 'https://www.linkedin.com/in/marco-ricci/', runScripts: 'dangerously'
  });
  const marco = (await api.createCollector(fakeEnv(marcoDom).env).exec('READ_PROFILE', {})).data;
  assert.deepEqual(structuredClone(marco.connections), { rawValue: '347 connections', lowerBound: 347, isCapped: false });
  assert.equal(marco.verifiedBadge, null);
  assert.equal(marco.openToWorkVisible, null);
  assert.deepEqual(structuredClone(marco.contact.rawLines), [{ label: 'Marco’s profile', values: ['linkedin.com/in/marco-ricci'] }]);
  assert.deepEqual(structuredClone(marco.wechat), { id: null, sourceKind: 'ABOUT_TEXT', excerpt: '欢迎加微信' });

  const priyaDom = new JSDOM(await loadFixture('priya-nair'), {
    url: 'https://www.linkedin.com/in/priya-nair/', runScripts: 'dangerously'
  });
  const priya = (await api.createCollector(fakeEnv(priyaDom).env).exec('READ_PROFILE', {})).data;
  assert.equal(priya.contact.websites.length, 0);
  assert.equal(priya.contact.emails.length, 0);
  assert.equal(priya.contact.phones.length, 0);
  assert.deepEqual(structuredClone(priya.contact.rawLines), [{ label: 'Priya’s profile', values: ['linkedin.com/in/priya-nair'] }]);
  assert.equal(priya.wechat.id, null);
  assert.equal(priya.wechat.sourceKind, null);

  const aboutDom = new JSDOM(`<!doctype html><title>About ID | LinkedIn</title>${NAV}<main>
    <section><h1>About ID</h1><a href="/in/about-id/overlay/contact-info/">Contact info</a></section>
    <section><h2>About</h2><p>WeChat: about_id88</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/about-id/' });
  const about = (await api.createCollector(fakeEnv(aboutDom).env).exec('READ_PROFILE', {})).data;
  assert.deepEqual(structuredClone(about.wechat), { id: 'about_id88', sourceKind: 'ABOUT_TEXT', excerpt: 'WeChat: about_id88' });

  const headlineDom = new JSDOM(`<!doctype html><title>Headline ID | LinkedIn</title>${NAV}<main>
    <section><h1>Headline ID</h1><a href="/in/headline-id/overlay/contact-info/">Contact info</a><p class="text-body-medium break-words">Weixin: head_id88</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/headline-id/' });
  const headline = (await api.createCollector(fakeEnv(headlineDom).env).exec('READ_PROFILE', {})).data;
  assert.deepEqual(structuredClone(headline.wechat), { id: 'head_id88', sourceKind: 'HEADLINE_TEXT', excerpt: 'Weixin: head_id88' });
});

test('READ_PROFILE 通用 sections 兜底捕获未类型化区块并按上限截断', async () => {
  const api = await loadCollectorApi();
  const items = Array.from({ length: 35 }, (_, i) => `<li>Certification ${i + 1}</li>`).join('');
  const html = `<!doctype html><title>Certi Fied | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h1>Certi Fied</h1></div></div></div></section>
    <section id="licenses"><h2>Licenses &amp; certifications</h2><ul>${items}</ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/certi-fied/' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  const licenses = result.data.sections.find((item) => item.heading === 'Licenses & certifications');
  assert.ok(licenses, 'generic sections 应捕获地图标 O1 的 Licenses & certifications');
  assert.equal(licenses.lines.length, 30);
  assert.equal(licenses.truncated, true);
  assert.equal(licenses.lines[0], 'Certification 1');
});

test('READ_PROFILE 懒加载滚动：内容不再增长就提前停止，不做无限滚动', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Gigi Grower | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><div><div><div><h1>Gigi Grower</h1></div></div></div></section>
    <section id="experience"><h2>Experience</h2><ul id="exp-list">
      <li><div><span aria-hidden="true">Role 1</span><span><span aria-hidden="true">Company 1 · Full-time</span></span><span><span aria-hidden="true">Jan 2020 - Dec 2020</span></span></div></li>
    </ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/gigi-grower/' });
  const document = dom.window.document;
  const workspace = document.getElementById('workspace');
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, value: 0, writable: true }
  });
  let scrollCalls = 0;
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => {
      scrollCalls += 1;
      workspace.scrollTop = Math.min(workspace.scrollTop + 240, 700);
      if (scrollCalls <= 2) {
        const li = document.createElement('li');
        li.innerHTML = `<div><span aria-hidden="true">Role ${scrollCalls + 1}</span><span><span aria-hidden="true">Company ${scrollCalls + 1} · Full-time</span></span><span><span aria-hidden="true">Jan 202${scrollCalls} - Dec 202${scrollCalls}</span></span></div>`;
        document.getElementById('exp-list').appendChild(li);
      }
    }
  });
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(scrollCalls, 6, '首次到底后仍执行三轮驻留贴底滚动，再在高度和位置稳定后停止');
  assert.equal(state.sleeps.filter((ms) => ms === 350).length, 3, '滚动步间停顿必须使用 scrollPace 的 350ms 下限');
  assert.equal(result.data.experience.length, 3);
});

test('READ_PROFILE 懒加载滚动超过 30 秒预算就提前退出并标记 budgetExhausted', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Budget User | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Budget User</h1></section>
    <section id="experience"><h2>Experience</h2><ul id="exp-list"><li><span>Role 0</span></li></ul></section>
  </main>`, { url: 'https://www.linkedin.com/in/budget-user/' });
  const workspace = dom.window.document.getElementById('workspace');
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1200 },
    scrollTop: { configurable: true, value: 0, writable: true }
  });
  let scrollCalls = 0;
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    sleep: (ms) => { state.now += 6000; state.sleeps.push(ms); return Promise.resolve(); },
    scrollStep: () => {
      scrollCalls += 1;
      workspace.scrollTop = Math.min(workspace.scrollTop + 1, workspace.scrollHeight - workspace.clientHeight);
    },
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(scrollCalls, 5, '30 秒预算耗尽后不应开始第六次滚动');
  assert.equal(result.data.budgetExhausted, true);
  assert.ok(state.sleeps.every((ms) => ms === 600 || ms === 350 || ms === 120));
});

test('READ_PROFILE 懒加载滚动：一直增长也要在步数上限处停止', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>Cap Grower | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h1>Cap Grower</h1></div></div></div></section>
    <section id="experience"><h2>Experience</h2><ul id="exp-list">
      <li><div><span aria-hidden="true">Role 0</span><span><span aria-hidden="true">Company 0 · Full-time</span></span><span><span aria-hidden="true">Jan 2010 - Dec 2010</span></span></div></li>
    </ul></section>
  </main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/in/cap-grower/' });
  const document = dom.window.document;
  let scrollCalls = 0;
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => {
      scrollCalls += 1;
      const li = document.createElement('li');
      li.innerHTML = `<div><span aria-hidden="true">Role ${scrollCalls}</span><span><span aria-hidden="true">Company ${scrollCalls} · Full-time</span></span><span><span aria-hidden="true">Jan 201${scrollCalls % 10} - Dec 201${scrollCalls % 10}</span></span></div>`;
      document.getElementById('exp-list').appendChild(li);
    }
  });
  await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(scrollCalls, 14, '即使内容一直增长，也必须在 MAX_SCROLL_STEPS(14) 处硬停，不能无限滚');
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

test('READ_RESULT_CARDS 解析新版 SDUI 卡片的 headline/location/current 字段', async () => {
  const api = await loadCollectorApi();
  const html = await readFile(new URL('./fixtures/linkedin-sim/search-sdui.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/search/results/people/?keywords=partnerships' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});
  assert.deepEqual(structuredClone(result.data.cards), [{
    profileUrl: 'https://www.linkedin.com/in/iris-example/', fullName: 'Iris Example', headline: 'Strategic Partnerships Lead', location: 'Singapore', connectionDegree: '3rd+',
    currentTitle: 'Partnerships Director', currentCompany: 'Fictional Labs'
  }]);
});

test('翻页后停顿发生在落地确认之后、首次滚动之前', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML.replace(' disabled', ''), {
    url: 'https://www.linkedin.com/search/results/people/?keywords=quality'
  });
  const events = [];
  const firstCard = dom.window.document.querySelector('#results li a');
  dom.window.document.querySelector('#pager button').addEventListener('click', () => {
    events.push('landing-confirmed');
    firstCard.href = '/in/new-page-card/';
    firstCard.textContent = 'New Page Card';
  });
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    sleep: (ms) => {
      state.now += ms;
      state.sleeps.push(ms);
      if (events.includes('landing-confirmed') && !events.includes('landing-wait')) events.push('landing-wait');
      return Promise.resolve();
    },
    scrollStep: () => events.push('first-scroll')
  });
  const collector = api.createCollector(env);

  const next = await collector.exec('NEXT_RESULTS_PAGE', {});
  assert.equal(next.status, 'OK');
  assert.equal(state.sleeps.includes(1200), true, '落地确认后必须等待 1200ms 下限');
  assert.ok(events.indexOf('landing-wait') > events.indexOf('landing-confirmed'));
  assert.equal(events.includes('first-scroll'), false, 'NEXT_RESULTS_PAGE 自身确认完成前不应滚动');

  await collector.exec('READ_RESULT_CARDS', {});
  assert.ok(events.indexOf('first-scroll') > events.indexOf('landing-wait'));
});

test('默认结果页滚动使用内层容器分帧推进，而不是 document/window 一步瞬移', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML.replace(' disabled', '').replace('<main>', '<main id="workspace" style="overflow-y:auto">'), {
    url: 'https://www.linkedin.com/search/results/people/?keywords=quality'
  });
  const documentScroll = { scrollTop: 0 };
  Object.defineProperty(dom.window.document, 'scrollingElement', { configurable: true, value: documentScroll });
  const workspace = dom.window.document.getElementById('workspace');
  const innerWrites = [];
  let innerScrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 900 },
    scrollTop: {
      configurable: true,
      get: () => innerScrollTop,
      set: (value) => {
        innerScrollTop = Math.min(Number(value), 600);
        innerWrites.push(innerScrollTop);
      }
    }
  });
  const { env } = fakeEnv(dom, { random: () => 0 });

  await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  const forward = innerWrites.filter((value, index) => index === 0 || value > innerWrites[index - 1]);
  assert.ok(forward.length >= 2, `应有多个内层容器中间值，实际 ${innerWrites}`);
  assert.ok(forward.every((value, index) => index === 0 || value - forward[index - 1] >= 80 && value - forward[index - 1] <= 140), `每帧应推进 80–140px，实际 ${forward}`);
  assert.ok(innerWrites.includes(0), '结果页读取结束后应在同一内层容器回顶');
  assert.equal(documentScroll.scrollTop, 0, 'document.scrollingElement 不应被滚动');
});

test('默认回顶同样使用内层容器的多帧小步推进', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML.replace(' disabled', '').replace('<main>', '<main id="workspace" style="overflow-y:auto">'), {
    url: 'https://www.linkedin.com/search/results/people/?keywords=quality'
  });
  const workspace = dom.window.document.getElementById('workspace');
  const writes = [];
  let scrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 900 },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value) => { scrollTop = Math.max(0, Math.min(Number(value), 600)); writes.push(scrollTop); }
    }
  });
  const { env } = fakeEnv(dom, { random: () => 0 });

  await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  const peakIndex = writes.reduce((best, value, index) => value >= (writes[best] ?? -1) ? index : best, 0);
  const returnWrites = writes.slice(peakIndex + 1);
  assert.ok(returnWrites.length >= 2, `回顶必须有多个中间值，实际 ${writes}`);
  assert.equal(returnWrites.at(-1), 0);
  assert.ok(returnWrites.slice(1).every((value, index) => returnWrites[index] - value >= 80 && returnWrites[index] - value <= 140), `回顶每帧应推进 80–140px，实际 ${returnWrites}`);
});

test('新版 SDUI 整卡姓名锚点包裹正文时仍解析 headline/location，并记录 skipOverreach', async () => {
  const api = await loadCollectorApi();
  const html = await readFile(new URL('./fixtures/linkedin-sim/search-sdui-overreach.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/search/results/people/?keywords=operations' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.deepEqual(structuredClone(result.data.cards), [{
    profileUrl: 'https://www.linkedin.com/in/overreach-example/',
    fullName: 'Overreach Example',
    headline: 'Global Operations Director with a long descriptive headline',
    location: 'Shenzhen, China',
    connectionDegree: '2nd',
    currentTitle: null,
    currentCompany: null
  }]);

  const diagnostics = result.data.collectionDiagnostics.skipOverreach;
  assert.equal(diagnostics.length, 1);
  assert.ok(diagnostics[0].ratio > 0.8);
  assert.ok(diagnostics[0].linesWithSkip > 0);
  assert.ok(diagnostics[0].linesWithoutSkip > diagnostics[0].linesWithSkip);
});

test('textLines 不传 skip 时保留固定叶子行输出，传 skip 时排除重复姓名但保留锚点内正文', async () => {
  const api = await loadCollectorApi();
  const html = await readFile(new URL('./fixtures/linkedin-sim/search-sdui-overreach.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/search/results/people/?keywords=operations' });
  const container = dom.window.document.querySelector('[data-result-card]');
  const anchor = container.querySelector('a[href*="/in/"]');

  assert.deepEqual(structuredClone(api.textLines(container)), [
    'Overreach Example',
    'Global Operations Director with a long descriptive headline',
    'Shenzhen, China',
    '· 2nd'
  ]);
  assert.deepEqual(structuredClone(api.textLines(container, anchor)), [
    'Global Operations Director with a long descriptive headline',
    'Shenzhen, China',
    '· 2nd'
  ]);
});

test('旧版姓名锚点只裹姓名时仍排除姓名，skipOverreach ratio 明显小于整卡结构', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const { env } = fakeEnv(dom);
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});
  const diagnostics = result.data.collectionDiagnostics.skipOverreach;

  assert.equal(result.data.cards[0].headline, 'Quality Engineer at Foo Ltd');
  assert.equal(result.data.cards[0].location, 'Shenzhen, China');
  assert.ok(diagnostics.every((item) => item.ratio < 0.8));
});

test('新版 SDUI 滚动使用可滚动容器而不是 window', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Scroll Sample | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto"><h2>Scroll Sample</h2></main>`, { url: 'https://www.linkedin.com/in/scroll-sample/' });
  const document = dom.window.document;
  const workspace = document.getElementById('workspace');
  Object.defineProperties(workspace, { clientHeight: { value: 500 }, scrollHeight: { value: 1200 }, scrollTop: { value: 0, writable: true } });
  let windowScrollCalls = 0;
  dom.window.scrollTo = () => { windowScrollCalls += 1; };
  const { env } = fakeEnv(dom);
  await api.createCollector(env).exec('READ_PROFILE', {});
  assert.equal(workspace.scrollTop, 0, '到底后必须滚回顶部，补抓顶部虚拟区块');
  assert.equal(windowScrollCalls, 0);
});

test('虚拟滚动分批渲染时跨快照保留 About、Experience 与 Skills', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Virtual Sections | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Virtual Sections</h1></section>
    <section id="about"><h2>About</h2><p>About survives only in the first viewport.</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/virtual-sections/' });
  const document = dom.window.document;
  const workspace = document.getElementById('workspace');
  let scrollTop = 0;
  let stage = 0;
  let scrollHeight = 700;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const renderStage = () => {
    const section = stage === 0
      ? '<section id="about"><h2>About</h2><p>About survives only in the first viewport.</p></section>'
      : stage === 1
        ? '<section id="experience"><h2>Experience</h2><ul><li><div><span>Senior Buyer</span><span>Example Corp · Full-time</span><span>2020 - Present</span></div></li></ul></section>'
        : '<section id="skills"><h2>Skills (34)</h2><ul><li><div><span>Supplier Negotiation</span></div></li></ul></section>';
    workspace.innerHTML = `<section><h1>Virtual Sections</h1></section>${section}`;
  };
  let scrollCalls = 0;
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => {
      scrollCalls += 1;
      scrollTop = Math.min(scrollTop + 240, scrollHeight - workspace.clientHeight);
      if (scrollCalls === 1) { stage = 1; scrollHeight = 900; renderStage(); }
      if (scrollCalls === 2) { stage = 2; scrollHeight = 1100; renderStage(); }
    },
    scrollToTop: () => {
      scrollTop = 0;
      stage = 0;
      scrollHeight = 700;
      renderStage();
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.status, 'OK');
  assert.equal(result.data.aboutText, 'About survives only in the first viewport.');
  assert.deepEqual(structuredClone(result.data.experience).map((item) => item.title), ['Senior Buyer']);
  assert.deepEqual(structuredClone(result.data.skills).map((item) => item.name), ['Supplier Negotiation']);
  assert.equal(result.data.skillsTotal, 34);
  assert.ok(scrollCalls >= 4);
  assert.ok(result.data.collectionDiagnostics.snapshotCount >= 4);
  assert.equal(result.data.collectionDiagnostics.reachedBottom, true);
});

test('到底后驻留等待新增 Experience，直到高度稳定才完成采集', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Dwell Growth | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Dwell Growth</h1></section>
    <section id="about"><h2>About</h2><p>About content</p></section>
    <section id="activity"><h2>Activity</h2><p>Activity content</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/dwell-growth/' });
  const document = dom.window.document;
  const workspace = document.getElementById('workspace');
  let scrollTop = 0;
  let scrollHeight = 2925;
  let appended = false;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 900 },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => { scrollTop = scrollHeight - workspace.clientHeight; },
    sleep: (ms) => {
      state.now += ms;
      state.sleeps.push(ms);
      if (!appended && ms === 800) {
        appended = true;
        scrollHeight = 3905;
        const section = document.createElement('section');
        section.id = 'experience';
        section.innerHTML = '<h2>Experience</h2><ul>'
          + Array.from({ length: 5 }, (_, index) => `<li><div><span>Role ${index + 1}</span><span>Company ${index + 1} · Full-time</span><span>202${index} - Present</span></div></li>`).join('')
          + '</ul>';
        workspace.append(section);
      }
      return Promise.resolve();
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(result.status, 'OK');
  assert.equal(result.data.experience.length, 5);
  assert.equal(diagnostics.dwell.grewDuringDwell, true);
  assert.equal(diagnostics.dwell.exitReason, 'STABLE');
  assert.ok(diagnostics.dwell.rounds >= 2);
  assert.equal(diagnostics.dwell.heightAtFirstBottom, 2925);
  assert.equal(diagnostics.dwell.heightAtEnd, 3905);
  assert.equal(diagnostics.reachedBottom, true);
  assert.ok(diagnostics.scrollSteps.some((item) => item.phase === 'SCROLL'));
  assert.ok(diagnostics.scrollSteps.some((item) => item.phase === 'DWELL'));
});

test('底部高度持续增长时在 MAX_DWELL_ROUNDS 退出且不伪报 reachedBottom', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Infinite Dwell | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Infinite Dwell</h1></section>
  </main>`, { url: 'https://www.linkedin.com/in/infinite-dwell/' });
  const workspace = dom.window.document.getElementById('workspace');
  let scrollTop = 0;
  let scrollHeight = 1200;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => { scrollTop = scrollHeight - workspace.clientHeight; },
    sleep: (ms) => {
      state.now += ms;
      state.sleeps.push(ms);
      if (ms === 800) scrollHeight += 100;
      return Promise.resolve();
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(diagnostics.dwell.rounds, 12);
  assert.equal(diagnostics.dwell.exitReason, 'MAX_ROUNDS');
  assert.equal(diagnostics.reachedBottom, false);
});

test('驻留期间预算耗尽时返回 budgetExhausted 且不伪报到底', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Dwell Budget | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Dwell Budget</h1></section>
  </main>`, { url: 'https://www.linkedin.com/in/dwell-budget/' });
  const workspace = dom.window.document.getElementById('workspace');
  let scrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1200 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => { scrollTop = 900; },
    sleep: (ms) => {
      state.now += ms;
      state.sleeps.push(ms);
      if (ms === 800) state.now += 30_000;
      return Promise.resolve();
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(result.data.budgetExhausted, true);
  assert.equal(diagnostics.budgetExhausted, true);
  assert.equal(diagnostics.reachedBottom, false);
  assert.equal(diagnostics.dwell.exitReason, 'BUDGET');
});

test('Contact 行从 0 增长到 2 后才返回，不在浮层刚出现时提前解析', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Contact Growth | LinkedIn</title>${NAV}<main>
    <section><h1>Contact Growth</h1><a id="contact-link" href="/in/contact-growth/overlay/contact-info/">Contact info</a></section>
  </main>`, { url: 'https://www.linkedin.com/in/contact-growth/' });
  const document = dom.window.document;
  let dialog = null;
  let rowPolls = 0;
  const appendRow = (index) => {
    const row = document.createElement('div');
    row.innerHTML = `<p>Website</p><p><a href="https://example.invalid/site-${index}">site-${index}</a></p>`;
    dialog.append(row);
  };
  document.getElementById('contact-link').addEventListener('click', (event) => {
    event.preventDefault();
    dialog = document.createElement('dialog');
    dialog.open = true;
    dialog.innerHTML = '<h2>Contact Info</h2><button aria-label="Dismiss">Dismiss</button>';
    dialog.querySelector('button').addEventListener('click', () => dialog.remove());
    document.body.append(dialog);
  });
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    sleep: (ms) => {
      state.now += ms;
      state.sleeps.push(ms);
      if (dialog && ms === 120) {
        rowPolls += 1;
        if (rowPolls === 1) appendRow(1);
        if (rowPolls === 2) appendRow(2);
      }
      return Promise.resolve();
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.status, 'OK');
  assert.equal(result.data.contact.rawLines.length, 2);
  assert.equal(result.data.website, 'https://example.invalid/site-1');
  assert.equal(result.data.collectionDiagnostics.contactSkippedReason, null);
});

test('Contact 浮层始终没有完整行时报告 CONTACT_ROWS_NEVER_RENDERED', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Contact Empty | LinkedIn</title>${NAV}<main>
    <section><h1>Contact Empty</h1><a id="contact-link" href="/in/contact-empty/overlay/contact-info/">Contact info</a></section>
  </main>`, { url: 'https://www.linkedin.com/in/contact-empty/' });
  const document = dom.window.document;
  document.getElementById('contact-link').addEventListener('click', (event) => {
    event.preventDefault();
    const dialog = document.createElement('dialog');
    dialog.open = true;
    dialog.innerHTML = '<h2>Contact Info</h2><button aria-label="Dismiss">Dismiss</button>';
    dialog.querySelector('button').addEventListener('click', () => dialog.remove());
    document.body.append(dialog);
  });
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    sleep: (ms) => { state.now += ms === 120 ? 1000 : ms; state.sleeps.push(ms); return Promise.resolve(); }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.data.contact.rawLines.length, 0);
  assert.equal(result.data.collectionDiagnostics.contactSkippedReason, 'CONTACT_ROWS_NEVER_RENDERED');
});

test('Contact 行持续增长至超时仍返回已解析行并报告增长中超时', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Contact Growing | LinkedIn</title>${NAV}<main>
    <section><h1>Contact Growing</h1><a id="contact-link" href="/in/contact-growing/overlay/contact-info/">Contact info</a></section>
  </main>`, { url: 'https://www.linkedin.com/in/contact-growing/' });
  const document = dom.window.document;
  let dialog = null;
  let nextRow = 0;
  document.getElementById('contact-link').addEventListener('click', (event) => {
    event.preventDefault();
    dialog = document.createElement('dialog');
    dialog.open = true;
    dialog.innerHTML = '<h2>Contact Info</h2><button aria-label="Dismiss">Dismiss</button>';
    dialog.querySelector('button').addEventListener('click', () => dialog.remove());
    document.body.append(dialog);
  });
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    sleep: (ms) => {
      state.now += ms === 120 ? 1000 : ms;
      state.sleeps.push(ms);
      if (dialog && ms === 120) {
        nextRow += 1;
        const row = document.createElement('div');
        row.innerHTML = `<p>Website</p><p><a href="https://example.invalid/growing-${nextRow}">growing-${nextRow}</a></p>`;
        dialog.append(row);
      }
      return Promise.resolve();
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.ok(result.data.contact.rawLines.length >= 1);
  assert.equal(result.data.collectionDiagnostics.contactSkippedReason, 'CONTACT_ROWS_TIMEOUT_WHILE_GROWING');
});

test('地址匹配但顶部姓名结构缺失时返回 CONTENT_NOT_READY', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Content Not Ready | LinkedIn</title>${NAV}<main>
    <section><h2>Experience</h2><p>Sections are not the profile identity.</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/content-not-ready/' });
  const { env } = fakeEnv(dom, { random: () => 0, navigationTimeoutMs: 240, stepTimeoutMs: 1000 });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'CONTENT_NOT_READY');
  assert.notEqual(result.blockedReason, 'IDENTITY_MISMATCH');
});

test('标题不带括号昵称、页面姓名带昵称时仍认得出身份，不误报 CONTENT_NOT_READY', async () => {
  // 真机取证（2026-09-07）：文档标题「Lucena Z. | LinkedIn」，页面姓名标题
  // 「Lucena (Lucie) Z.」。整页加载完好——姓名、简介、地区、About 全在——
  // 却因为要求两者完全相等而判成身份锚点缺失，白等 15 秒后报页面改版方向的原因。
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Lucena Z. | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h2>Lucena (Lucie) Z.</h2></div></div>
      <div>HVAC professional, Ningbo ICOOL group</div>
      <div>Ningbo, Zhejiang, China</div>
    </div></section>
    <section><h2>About</h2><p>HVACR equipment and tools.</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/lucena-icoolglobal/' });
  const { env } = fakeEnv(dom, { random: () => 0, navigationTimeoutMs: 240, stepTimeoutMs: 3000 });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.notEqual(result.blockedReason, 'CONTENT_NOT_READY');
  assert.equal(result.status, 'OK');
  // 姓名照页面原样记录，比对时的归一化不得改写落库内容。
  assert.equal(result.data.fullName, 'Lucena (Lucie) Z.');
});

test('窗口刚从最小化恢复、可见性还没生效时要等它，不能直接判成看不见', async () => {
  // 真机三轮实测：恢复窗口的调用返回后，页面还要 443/433/436 毫秒才变成 visible，
  // 而下一步是紧接着下发的。这里若直接判死，等于把「最小化时自动恢复」那条兜底
  // 作废掉——窗口回来了，任务却被打断，采集永远走不下去。
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Restored Tab | LinkedIn</title>${NAV}<main>
    <section><div><div><div><h2>Restored Tab</h2></div></div>
      <div>Procurement Lead</div><div>Shanghai, China</div>
    </div></section>
    <section><h2>About</h2><p>恢复之后内容照常渲染。</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/restored-tab/' });
  let reads = 0;
  Object.defineProperty(dom.window.document, 'visibilityState', {
    get() { reads += 1; return reads <= 3 ? 'hidden' : 'visible'; },
    configurable: true,
  });
  const { env } = fakeEnv(dom, { random: () => 0, navigationTimeoutMs: 240, stepTimeoutMs: 3000 });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.notEqual(result.blockedReason, 'TAB_NOT_VISIBLE', '可见性只是还没生效，不该判成看不见');
  assert.equal(result.status, 'OK');
});

test('DETECT_PAGE 用已有执行入口报告 hidden，供调度器轮询可见性', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Hidden Detect | LinkedIn</title>${NAV}<main><h1>Hidden Detect</h1></main>`, {
    url: 'https://www.linkedin.com/in/hidden-detect/'
  });
  Object.defineProperty(dom.window.document, 'visibilityState', { value: 'hidden', configurable: true });
  const result = await api.createCollector(fakeEnv(dom).env).exec('DETECT_PAGE', { visibilityProbe: true });

  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'TAB_NOT_VISIBLE');
  assert.equal(result.data.visibilityState, 'hidden');
});

test('页面被判为不可见时报 TAB_NOT_VISIBLE，不白等就绪门也不误报页面改版', async () => {
  // 真机：采集窗口在另一个桌面上，Chromium 节流渲染，资料头部始终没渲染出来
  // （正文 3923 字符全在、标题已是这个人的名字，h1 却是空的）。
  // 报成 CONTENT_NOT_READY 会把人引去查解析逻辑和页面改版，方向完全错。
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Hidden Tab | LinkedIn</title>${NAV}<main>
    <section><h2>Experience</h2><p>渲染被节流，顶部身份区没出来。</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/hidden-tab/' });
  Object.defineProperty(dom.window.document, 'visibilityState', { value: 'hidden', configurable: true });
  const { env } = fakeEnv(dom, { random: () => 0, navigationTimeoutMs: 240, stepTimeoutMs: 1000 });

  const started = Date.now();
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'TAB_NOT_VISIBLE');
  assert.notEqual(result.blockedReason, 'CONTENT_NOT_READY');
  assert.ok(Date.now() - started < 3_000, '不可见是立刻能判定的，不该先等满就绪门');
});

test('mergeProfileSnapshots 对互斥快照按稳定业务键逐项取并集且不重复', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Merge User | LinkedIn</title>${NAV}<main><h1>Merge User</h1></main>`, { url: 'https://www.linkedin.com/in/merge-user/' });
  const collector = api.createCollector(fakeEnv(dom).env);

  const merged = collector.mergeProfileSnapshots([
    { experience: [
      { title: 'Role 1', company: 'Company A', dateLine: '2020 - 2021', present: false },
      { title: 'Role 2', company: 'Company A', dateLine: '2021 - Present', present: true }
    ] },
    { experience: [
      { title: 'Role 2', company: 'Company A', dateLine: '2021 - Present', present: true },
      { title: 'Role 3', company: 'Company B', dateLine: '2018 - 2020', present: false }
    ] }
  ]);

  assert.deepEqual(structuredClone(merged.experience).map((item) => item.title), ['Role 1', 'Role 2', 'Role 3']);
});

test('mergeProfileSnapshots 的空文本不会覆盖已有非空文本', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Empty Merge | LinkedIn</title>${NAV}<main><h1>Empty Merge</h1></main>`, { url: 'https://www.linkedin.com/in/empty-merge/' });
  const collector = api.createCollector(fakeEnv(dom).env);

  const merged = collector.mergeProfileSnapshots([
    { aboutText: 'Existing about', headline: 'Existing headline', location: 'Existing location' },
    { aboutText: '', headline: null, location: null }
  ]);

  assert.equal(merged.aboutText, 'Existing about');
  assert.equal(merged.headline, 'Existing headline');
  assert.equal(merged.location, 'Existing location');
});

test('collectionDiagnostics 区分合并后条数与各快照贡献数组', async () => {
  const api = await loadCollectorApi();
  const experience = Array.from({ length: 5 }, (_, index) => `<li><div><span>Role ${index + 1}</span><span>Company ${index + 1} · Full-time</span><span>202${index} - Present</span></div></li>`).join('');
  const dom = new JSDOM(`<!doctype html><title>Contribution User | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h2>Contribution User</h2></section>
    <section id="experience"><h2>Experience</h2><ul>${experience}</ul></section>
  </main>`, { url: 'https://www.linkedin.com/in/contribution-user/' });
  const workspace = dom.window.document.getElementById('workspace');
  let scrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => { scrollTop = Math.min(scrollTop + 240, 700); }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(result.status, 'OK');
  assert.equal(diagnostics.mergedFrom.experience, 5);
  assert.ok(Array.isArray(diagnostics.contributions.experience));
  assert.ok(diagnostics.contributions.experience.length >= 2);
  assert.ok(diagnostics.contributions.experience.every((count) => count === 5));
});

test('懒加载首次到底后进入驻留，signal 不增长不能提前结束', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Bottom Guard | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Bottom Guard</h1></section><section id="experience"><h2>Experience</h2><ul><li><span>Role</span></li></ul></section>
  </main>`, { url: 'https://www.linkedin.com/in/bottom-guard/' });
  const workspace = dom.window.document.getElementById('workspace');
  let scrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  let scrollCalls = 0;
  const { env } = fakeEnv(dom, {
    scrollStep: () => { scrollCalls += 1; scrollTop = Math.min(scrollTop + 240, 700); }
  });
  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(scrollCalls, 6);
  assert.equal(result.data.collectionDiagnostics.dwell.scrollsIssued, 3);
  assert.deepEqual(structuredClone(result.data.collectionDiagnostics.scrollSteps).filter((item) => item.phase === 'SCROLL').map((item) => item.atBottom), [false, false, true]);
  assert.equal(result.data.collectionDiagnostics.reachedBottom, true);
});

test('驻留每轮贴底滚动才能触发后续 Experience 与 Skills 懒加载', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Dwell Self Lock | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Dwell Self Lock</h1></section>
    <section id="about"><h2>About</h2><p>About remains visible.</p></section>
    <section id="activity"><h2>Activity</h2><p>Activity remains visible.</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/dwell-self-lock/' });
  const document = dom.window.document;
  let workspace = document.getElementById('workspace');
  let scrollTop = 0;
  let scrollHeight = 2925;
  let loaded = false;
  let scrollCalls = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 900 },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => {
      scrollCalls += 1;
      const atBottomBeforeScroll = scrollTop + workspace.clientHeight >= scrollHeight - 24;
      if (atBottomBeforeScroll && !loaded) {
        loaded = true;
        scrollHeight = 3888;
        workspace.insertAdjacentHTML('beforeend', `
          <section id="experience"><h2>Experience</h2><ul><li><div><span>Senior Buyer</span><span>Example Corp · Full-time</span><span>2020 - Present</span></div></li></ul></section>
          <section id="skills"><h2>Skills (1)</h2><ul><li><div><span>Supplier Negotiation</span></div></li></ul></section>`);
      }
      scrollTop = Math.min(scrollTop + workspace.clientHeight * 0.8, scrollHeight - workspace.clientHeight);
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(result.status, 'OK');
  assert.equal(result.data.experience.length, 1);
  assert.equal(result.data.skills.length, 1);
  assert.ok(diagnostics.dwell.scrollsIssued > 0);
  assert.equal(diagnostics.dwell.topAdvanced, true);
  assert.ok(scrollCalls >= 5);
});

test('静态底部驻留在高度和位置都稳定后退出，topAdvanced 为 false', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Static Bottom | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Static Bottom</h1></section><section id="about"><h2>About</h2><p>Static content.</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/static-bottom/' });
  const workspace = dom.window.document.getElementById('workspace');
  let scrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => { scrollTop = Math.min(scrollTop + 240, 700); }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const dwell = result.data.collectionDiagnostics.dwell;

  assert.equal(result.status, 'OK');
  assert.equal(result.data.collectionDiagnostics.reachedBottom, true);
  assert.equal(dwell.exitReason, 'STABLE');
  assert.equal(dwell.topAdvanced, false);
  assert.equal(dwell.topAtDwellStart, 700);
  assert.equal(dwell.topAtDwellEnd, 700);
  assert.ok(dwell.scrollsIssued > 0);
});

test('驻留期间位置推进但高度不变时不会提前判定稳定', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Virtual Bottom | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Virtual Bottom</h1></section><section id="about"><h2>About</h2><p>Virtual content.</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/virtual-bottom/' });
  const workspace = dom.window.document.getElementById('workspace');
  let scrollTop = 0;
  let scrollCalls = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => {
      scrollCalls += 1;
      if (scrollCalls < 4) scrollTop = Math.min(scrollTop + 240, 700);
      else scrollTop = 720;
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const dwell = result.data.collectionDiagnostics.dwell;

  assert.equal(result.status, 'OK');
  assert.equal(result.data.collectionDiagnostics.reachedBottom, true);
  assert.equal(dwell.topAdvanced, true);
  assert.ok(dwell.rounds > 3);
  assert.equal(dwell.topAtDwellStart, 700);
  assert.equal(dwell.topAtDwellEnd, 720);
});

test('驻留贴底滚动复用容器失联检测路径', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Dwell Detached | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Dwell Detached</h1></section><section id="about"><h2>About</h2><p>Detached content.</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/dwell-detached/' });
  const document = dom.window.document;
  let workspace = document.getElementById('workspace');
  let scrollTop = 0;
  let scrollCalls = 0;
  const attachMetrics = (container) => Object.defineProperties(container, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  attachMetrics(workspace);
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => {
      scrollCalls += 1;
      if (scrollCalls === 4) {
        const replacement = document.createElement('main');
        replacement.id = 'workspace';
        replacement.style.overflowY = 'auto';
        replacement.innerHTML = workspace.innerHTML;
        workspace.replaceWith(replacement);
        workspace = replacement;
        attachMetrics(workspace);
        scrollTop = 700;
        return;
      }
      scrollTop = Math.min(scrollTop + 240, 700);
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(result.status, 'OK');
  assert.ok(diagnostics.dwell.scrollsIssued > 0);
  assert.ok(diagnostics.container.detachedDetected > 0);
  assert.equal(diagnostics.dwell.exitReason, 'STABLE');
});

test('Contact 触发器在滚到底后不可见时先滚回顶部再点击', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Contact Top | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Contact Top</h1><a id="contact-link" href="/in/contact-top/overlay/contact-info/">Contact info</a></section>
    <section id="about"><h2>About</h2><p>Top content</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/contact-top/' });
  const document = dom.window.document;
  const workspace = document.getElementById('workspace');
  let scrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const events = [];
  document.getElementById('contact-link').addEventListener('click', (event) => {
    event.preventDefault();
    events.push('click');
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.innerHTML = '<h2>Contact Info</h2><div><p>Contact Top’s profile</p><p>linkedin.com/in/contact-top</p></div><button aria-label="Dismiss">Dismiss</button>';
    dialog.querySelector('button').addEventListener('click', () => dialog.remove());
    document.body.append(dialog);
  });
  const { env } = fakeEnv(dom, {
    scrollStep: () => {
      scrollTop = 700;
      document.getElementById('contact-link')?.remove();
    },
    scrollToTop: () => {
      events.push('top');
      scrollTop = 0;
      if (!document.getElementById('contact-link')) {
        const top = document.querySelector('main > section');
        top.insertAdjacentHTML('beforeend', '<a id="contact-link" href="/in/contact-top/overlay/contact-info/">Contact info</a>');
        top.querySelector('#contact-link').addEventListener('click', (event) => {
          event.preventDefault();
          events.push('click');
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.innerHTML = '<h2>Contact Info</h2><div><p>Contact Top’s profile</p><p>linkedin.com/in/contact-top</p></div><button aria-label="Dismiss">Dismiss</button>';
          dialog.querySelector('button').addEventListener('click', () => dialog.remove());
          document.body.append(dialog);
        });
      }
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.status, 'OK');
  assert.deepEqual(structuredClone(result.data.contact.rawLines), [{ label: 'Contact Top’s profile', values: ['linkedin.com/in/contact-top'] }]);
  assert.ok(events.indexOf('top') >= 0);
  assert.ok(events.lastIndexOf('top') < events.lastIndexOf('click'));
  assert.equal(result.data.collectionDiagnostics.contactSkippedReason, null);
});

test('READ_RESULT_CARDS 滚动预加载：卡片数连续两次不再增长就提前停，读完滚回顶部', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>People | LinkedIn</title>${NAV}<main><ul id="results">
    <li><a href="https://www.linkedin.com/in/seed-1/">Seed One</a><div><span>Engineer</span></div><div><span>Shenzhen, China</span></div></li>
  </ul></main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const document = dom.window.document;
  let scrollCalls = 0;
  let scrolledToTop = false;
  const { env, state } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => {
      scrollCalls += 1;
      if (scrollCalls <= 2) {
        const li = document.createElement('li');
        li.innerHTML = `<a href="https://www.linkedin.com/in/lazy-${scrollCalls}/">Lazy ${scrollCalls}</a><div><span>Engineer</span></div><div><span>Shenzhen, China</span></div>`;
        document.getElementById('results').appendChild(li);
      }
    },
    scrollToTop: () => { scrolledToTop = true; }
  });
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.equal(scrollCalls, 4, '两次新增后连续两次没有增长就该停，不是滚到步数上限');
  assert.equal(state.sleeps.filter((ms) => ms === 350).length, 4, '结果卡滚动也必须使用 scrollPace');
  assert.equal(result.data.cards.length, 3);
  assert.equal(scrolledToTop, true, '读完要滚回顶部，后面点第一个候选需要它在可见区域内');
});

test('READ_RESULT_CARDS 就绪门：骨架屏后内容延迟出现时继续等待并读到卡片', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>People | LinkedIn</title>${NAV}<main id="results-main">Loading results…</main>`, {
    url: 'https://www.linkedin.com/search/results/people/?keywords=delayed'
  });
  const main = dom.window.document.querySelector('main');
  let samples = 0;
  const { env, state } = fakeEnv(dom, {
    sleep: (ms) => {
      state.now += ms;
      state.sleeps.push(ms);
      samples += 1;
      if (samples === 2) {
        main.innerHTML = `<p>${'Loaded result details '.repeat(18)}</p><ul><li>
          <a href="/in/delayed-result/"><span>Delayed Result</span></a>
          <span>Quality Engineer</span><span>Shenzhen, China</span>
        </li></ul>`;
      }
      return Promise.resolve();
    },
    scrollStep: () => {},
  });

  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.equal(result.status, 'OK');
  assert.equal(result.data.resultState, 'CARDS_FOUND');
  assert.equal(result.data.cards.length, 1);
  assert.ok(state.sleeps.includes(600), '内容门应在采样间隔内等待，而不是直接把骨架屏当空页');
  assert.ok(state.now < api.READY_GATE_TIMEOUT_MS, '内容出现后不应等满 15 秒');
});

test('READ_RESULT_CARDS 就绪门：只有骨架屏文本时超时为 NOT_READY，不静默返回零卡', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>People | LinkedIn</title>${NAV}<main>
    <div>${'Loading '.repeat(2)}</div>
  </main>`, { url: 'https://www.linkedin.com/search/results/people/?keywords=skeleton' });
  let scrollCalls = 0;
  const { env, state } = fakeEnv(dom, {
    scrollStep: () => { scrollCalls += 1; },
  });

  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'NOT_READY');
  assert.equal(result.data.cards, undefined);
  assert.equal(result.data.resultDiagnostics.anchorCount, 0);
  assert.equal(result.data.resultDiagnostics.parsedCardCount, 0);
  assert.equal(result.data.resultDiagnostics.currentUrl, dom.window.location.href);
  assert.ok(state.now >= api.READY_GATE_TIMEOUT_MS, '一直是骨架屏时必须走到就绪门超时');
  assert.equal(scrollCalls, 0, '未就绪时不得先滚动再把零卡当成功');
});

test('READ_RESULT_CARDS：已就绪但有可点 /in/ 锚点却解析出零卡时返回 PARSE_FAILED', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>People | LinkedIn</title>${NAV}<main>
    <p>${'Visible people and result details '.repeat(16)}</p>
    <aside><a href="/in/visible-but-unparsed/">Visible Person</a></aside>
  </main>`, { url: 'https://www.linkedin.com/search/results/people/?keywords=parse-failed' });
  const { env } = fakeEnv(dom, { scrollStep: () => {} });

  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'PARSE_FAILED');
  assert.equal(result.data.resultDiagnostics.anchorCount, 1);
  assert.equal(result.data.resultDiagnostics.parsedCardCount, 0);
  assert.equal(result.data.resultDiagnostics.currentUrl, dom.window.location.href);
});

test('READ_RESULT_CARDS：有实质内容、多条结果但零 /in/ 锚点时返回 NO_ACCESSIBLE_PROFILES，不白等超时', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>People | LinkedIn</title>${NAV}<main>
    <ul>${Array.from({ length: 10 }, (_, index) => `<li><strong>LinkedIn Member</strong>
      <span>Procurement Executive ${index}</span><span>Tianjin, China</span><span>View</span>
    </li>`).join('')}</ul>
    <p>${'Search result details loaded and visible. '.repeat(20)}</p>
  </main>`, { url: 'https://www.linkedin.com/search/results/people/?keywords=anonymous' });
  const { env, state } = fakeEnv(dom, { scrollStep: () => {} });

  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.equal(result.status, 'OK');
  assert.equal(result.data.resultState, 'NO_ACCESSIBLE_PROFILES');
  assert.deepEqual(structuredClone(result.data.cards), []);
  assert.equal(result.data.resultDiagnostics.anchorCount, 0);
  assert.equal(result.data.resultDiagnostics.parsedCardCount, 0);
  assert.ok(result.data.resultDiagnostics.mainTextLength > 160);
  assert.ok(state.now < api.READY_GATE_TIMEOUT_MS, '有实质内容但零锚点时不得误判 NOT_READY');
});

test('READ_RESULT_CARDS：滚动停止信号起点为零时不能把连续零误判为已稳定', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>People | LinkedIn</title>${NAV}<main id="inner-scroll" style="overflow-y:auto">
    <p>${'Loaded result page '.repeat(20)}</p>
  </main>`, { url: 'https://www.linkedin.com/search/results/people/?keywords=scroll-zero' });
  const main = dom.window.document.querySelector('main');
  let scrollHeight = 0;
  Object.defineProperties(main, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, get: () => scrollHeight },
  });
  let scrollCalls = 0;
  const { env } = fakeEnv(dom, {
    scrollStep: () => { scrollCalls += 1; },
  });

  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.equal(result.data.resultState, 'NO_ACCESSIBLE_PROFILES');
  assert.ok(scrollCalls > 2, `滚动信号从 0 开始时不应两轮退出，实际 ${scrollCalls} 轮`);
});

test('READ_RESULT_CARDS：滚动停止信号独立于已解析卡片，容器继续增长时不能提前停', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>People | LinkedIn</title>${NAV}<main id="inner-scroll" style="overflow-y:auto">
    <p>${'Loaded result page '.repeat(20)}</p><ul><li>
      <a href="/in/stable-card/"><span>Stable Card</span></a><span>Engineer</span><span>Shenzhen, China</span>
    </li></ul>
  </main>`, { url: 'https://www.linkedin.com/search/results/people/?keywords=independent-signal' });
  const main = dom.window.document.querySelector('main');
  let scrollHeight = 900;
  Object.defineProperties(main, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, get: () => scrollHeight },
  });
  let scrollCalls = 0;
  const { env } = fakeEnv(dom, {
    scrollStep: () => {
      scrollCalls += 1;
      scrollHeight = Math.min(900 + (scrollCalls * 100), 1200);
    },
  });

  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.equal(result.data.cards.length, 1);
  assert.equal(scrollCalls, 5, '容器高度增长三次后再稳定两次，不能因卡片数不变而两轮退出');
});

test('READ_RESULT_CARDS 滚动预加载：一直增长也要在 MAX_SEARCH_SCROLL_STEPS 处硬停', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>People | LinkedIn</title>${NAV}<main><ul id="results">
    <li><a href="https://www.linkedin.com/in/seed-0/">Seed Zero</a><div><span>Engineer</span></div><div><span>Shenzhen, China</span></div></li>
  </ul></main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const document = dom.window.document;
  let scrollCalls = 0;
  const { env } = fakeEnv(dom, {
    scrollStep: () => {
      scrollCalls += 1;
      const li = document.createElement('li');
      li.innerHTML = `<a href="https://www.linkedin.com/in/lazy-${scrollCalls}/">Lazy ${scrollCalls}</a><div><span>Engineer</span></div><div><span>Shenzhen, China</span></div>`;
      document.getElementById('results').appendChild(li);
    }
  });
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.equal(scrollCalls, 8, '即使一直增长，也必须在 MAX_SEARCH_SCROLL_STEPS(8) 处硬停，不能无限滚');
  assert.equal(result.data.cards.length, 9);
});

test('READ_RESULT_CARDS 滚动预加载期间弹出安全验证就立即停止并阻断，不继续读卡', async () => {
  const api = await loadCollectorApi();
  const html = `<!doctype html><title>People | LinkedIn</title>${NAV}<main><ul id="results">
    <li><a href="https://www.linkedin.com/in/seed-0/">Seed Zero</a><div><span>Engineer</span></div><div><span>Shenzhen, China</span></div></li>
  </ul></main>`;
  const dom = new JSDOM(html, { url: 'https://www.linkedin.com/search/results/people/?keywords=quality' });
  const document = dom.window.document;
  const { env } = fakeEnv(dom, {
    scrollStep: () => {
      const captcha = document.createElement('div');
      captcha.setAttribute('data-captcha', '');
      captcha.textContent = 'security challenge';
      document.body.appendChild(captcha);
    }
  });
  const result = await api.createCollector(env).exec('READ_RESULT_CARDS', {});

  assert.equal(result.ok, false);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'SECURITY_CHECK');
});

test('滚动容器在动作后被替换时重新定位，并在新容器上继续采集', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Relocated Container | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Relocated Container</h1></section>
    <section id="about"><h2>About</h2><p>Top viewport only</p></section>
  </main>`, { url: 'https://www.linkedin.com/in/relocated-container/' });
  const document = dom.window.document;
  let workspace = document.getElementById('workspace');
  let scrollTop = 0;
  let scrollHeight = 1200;
  const installMetrics = (node) => Object.defineProperties(node, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, get: () => scrollHeight },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  installMetrics(workspace);
  let scrollCalls = 0;
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => {
      scrollCalls += 1;
      if (scrollCalls === 1) {
        scrollTop = 240;
        return;
      }
      if (scrollCalls === 2) {
        workspace.remove();
        scrollTop = 0;
        workspace = document.createElement('main');
        workspace.id = 'workspace';
        workspace.style.overflowY = 'auto';
        workspace.innerHTML = '<section><h1>Relocated Container</h1></section><section id="experience"><h2>Experience</h2><ul><li><div><span>Recovered Role</span><span>Recovered Company · Full-time</span><span>2024 - Present</span></div></li></ul></section>';
        installMetrics(workspace);
        document.body.append(workspace);
        return;
      }
      scrollTop = Math.min(scrollTop + 240, scrollHeight - workspace.clientHeight);
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(result.status, 'OK');
  assert.deepEqual(structuredClone(result.data.experience).map((item) => item.title), ['Recovered Role']);
  assert.ok(diagnostics.container.detachedDetected > 0);
  assert.ok(diagnostics.container.relocations > 0);
  assert.ok(diagnostics.scrollSteps.some((item) => item.effective === false));
  assert.ok(diagnostics.scrollSteps.some((item) => item.effective === true));
  assert.equal(diagnostics.container.finalTag, 'MAIN#workspace');
});

test('孤儿容器即使接受 scrollTop 赋值并原样回读，也不能被判定为有效滚动', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Detached Readback | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Detached Readback</h1></section>
  </main>`, { url: 'https://www.linkedin.com/in/detached-readback/' });
  const document = dom.window.document;
  const workspace = document.getElementById('workspace');
  let scrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1200 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  let scrollCalls = 0;
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => {
      scrollCalls += 1;
      if (scrollCalls === 1) workspace.remove();
      scrollTop += 240;
    }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;

  assert.equal(result.status, 'BLOCKED');
  assert.ok(['SCROLL_INEFFECTIVE', 'SCROLL_CONTAINER_DETACHED'].includes(result.blockedReason));
  assert.ok(diagnostics.container.ineffectiveScrolls > 0);
  assert.ok(diagnostics.scrollSteps.some((item) => item.effective === false));
  const ineffective = diagnostics.scrollSteps.find((item) => item.effective === false);
  assert.equal(typeof ineffective.attemptedScrollTop, 'number');
  assert.equal(typeof ineffective.readbackScrollTop, 'number');
  assert.equal(ineffective.containerTag, 'MAIN');
  assert.equal(ineffective.containerId, 'workspace');
  assert.equal(ineffective.containerConnected, false);
});

test('正常滚动的 ineffectiveScrolls 为 0，证明计数器不是恒零', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Effective Counter | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Effective Counter</h1></section>
  </main>`, { url: 'https://www.linkedin.com/in/effective-counter/' });
  const workspace = dom.window.document.getElementById('workspace');
  let scrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, get: () => scrollTop, set: (value) => { scrollTop = value; } }
  });
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => { scrollTop = Math.min(scrollTop + 240, 700); }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});

  assert.equal(result.status, 'OK');
  assert.equal(result.data.collectionDiagnostics.container.ineffectiveScrolls, 0);
  assert.ok(result.data.collectionDiagnostics.container.mainScrollTopAtEnd > 0);
});

test('重新定位后仍无法回读滚动时返回 BLOCKED / SCROLL_INEFFECTIVE 并保留容器诊断', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`<!doctype html><title>Still Ineffective | LinkedIn</title>${NAV}<main id="workspace" style="overflow-y:auto">
    <section><h1>Still Ineffective</h1></section>
  </main>`, { url: 'https://www.linkedin.com/in/still-ineffective/' });
  const document = dom.window.document;
  const workspace = document.getElementById('workspace');
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 1200 },
    scrollTop: { configurable: true, value: 0, writable: true }
  });
  const { env } = fakeEnv(dom, {
    random: () => 0,
    scrollStep: () => { /* 夹具模拟赋值被吞掉：回读永远不变 */ }
  });

  const result = await api.createCollector(env).exec('READ_PROFILE', {});
  const diagnostics = result.data.collectionDiagnostics;
  const ineffective = diagnostics.scrollSteps.find((item) => item.effective === false);

  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'SCROLL_INEFFECTIVE');
  assert.ok(diagnostics.container.relocations > 0);
  assert.ok(diagnostics.container.ineffectiveScrolls >= 2);
  assert.equal(typeof ineffective.attemptedScrollTop, 'number');
  assert.equal(typeof ineffective.readbackScrollTop, 'number');
  assert.equal(ineffective.containerTag, 'MAIN');
  assert.equal(ineffective.containerId, 'workspace');
  assert.equal(ineffective.containerConnected, true);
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

test('安全判定：正常资料页的隐藏 reCAPTCHA 不阻断', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(PROFILE_HTML('Jan 2023 - Present'), { url: 'https://www.linkedin.com/in/ming-sir/' });
  const iframe = dom.window.document.createElement('iframe');
  iframe.src = 'https://www.google.com/recaptcha/enterprise/anchor';
  iframe.setAttribute('width', '256');
  iframe.setAttribute('height', '60');
  iframe.style.visibility = 'hidden';
  dom.window.document.querySelector('main').append(iframe);

  const result = await api.createCollector(fakeEnv(dom).env).exec('DETECT_PAGE', {});
  assert.equal(result.status, 'OK');
  assert.equal(result.data.pageType, 'PROFILE');
});

test('安全判定：checkpoint URL 优先于正常资料内容，仍阻断', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(PROFILE_HTML('Jan 2023 - Present'), { url: 'https://www.linkedin.com/checkpoint/challenge/' });
  const result = await api.createCollector(fakeEnv(dom).env).exec('DETECT_PAGE', {});
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'SECURITY_CHECK');
});

test('安全判定：无正常资料内容时可见 captcha iframe 阻断，隐藏改可见会翻转结果', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM('<!doctype html><nav class="global-nav"></nav><main></main>', {
    url: 'https://www.linkedin.com/in/unknown/'
  });
  const iframe = dom.window.document.createElement('iframe');
  iframe.src = 'https://www.google.com/recaptcha/enterprise/anchor';
  iframe.setAttribute('width', '256');
  iframe.setAttribute('height', '60');
  iframe.style.visibility = 'hidden';
  dom.window.document.body.append(iframe);
  const collector = api.createCollector(fakeEnv(dom).env);

  const hidden = await collector.exec('DETECT_PAGE', {});
  assert.equal(hidden.status, 'OK');
  assert.equal(hidden.data.pageType, 'PROFILE');

  iframe.style.visibility = 'visible';
  const visible = await collector.exec('DETECT_PAGE', {});
  assert.equal(visible.status, 'BLOCKED');
  assert.equal(visible.blockedReason, 'SECURITY_CHECK');
});

test('安全判定：无正常资料内容且文本含 security check 时阻断', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM('<!doctype html><nav class="global-nav"></nav><main>Security check</main>', {
    url: 'https://www.linkedin.com/in/unknown/'
  });
  const result = await api.createCollector(fakeEnv(dom).env).exec('DETECT_PAGE', {});
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'SECURITY_CHECK');
});

test('安全判定：正常资料内容含 security check 不能单独触发阻断', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`${PROFILE_HTML('Jan 2023 - Present')}<p>Security check is unrelated profile text.</p>`, {
    url: 'https://www.linkedin.com/in/ming-sir/'
  });
  const result = await api.createCollector(fakeEnv(dom).env).exec('DETECT_PAGE', {});
  assert.equal(result.status, 'OK');
  assert.equal(result.data.pageType, 'PROFILE');
});

test('安全判定：资料页验证说明超过 200 字符但没有姓名锚点仍识别 SECURITY_CHECK', async () => {
  const api = await loadCollectorApi();
  const explanation = 'We need to verify your identity before continuing. Please complete this security check to keep your account safe. If you have questions, contact support. '.repeat(3);
  const dom = new JSDOM(`<!doctype html><title>LinkedIn</title>${NAV}<main><p>${explanation}</p></main>`, {
    url: 'https://www.linkedin.com/in/unknown/'
  });
  const result = await api.createCollector(fakeEnv(dom).env).exec('DETECT_PAGE', {});
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'SECURITY_CHECK');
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

test('OPEN_PROFILE 点击前的滚动同样分帧，不是一次瞬移', async () => {
  // 这条路径比结果页滚动更敏感：它紧接着就是点进别人的资料页，
  // 也就是产生不可撤销社交成本的那一步。分帧在这里同样必须成立。
  const api = await loadCollectorApi();
  const dom = new JSDOM(SEARCH_HTML.replace('<main>', '<main id="workspace" style="overflow-y:auto">'), {
    url: 'https://www.linkedin.com/search/results/people/?keywords=quality'
  });
  const documentScroll = { scrollTop: 0 };
  Object.defineProperty(dom.window.document, 'scrollingElement', { configurable: true, value: documentScroll });
  const workspace = dom.window.document.getElementById('workspace');
  const writes = [];
  let innerScrollTop = 0;
  Object.defineProperties(workspace, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, value: 900 },
    scrollTop: {
      configurable: true,
      get: () => innerScrollTop,
      set: (value) => { innerScrollTop = Math.min(Number(value), 600); writes.push(innerScrollTop); }
    }
  });
  const { env, state } = fakeEnv(dom, { random: () => 0 });
  const target = 'https://www.linkedin.com/in/alice-chen-1/';
  for (const anchor of dom.window.document.querySelectorAll('a[href*="/in/"]')) {
    anchor.addEventListener('click', (event) => {
      event.preventDefault();
      state.href = target;
      workspace.innerHTML = '<h1>Alice Chen</h1>';
    });
  }

  const result = await api.createCollector(env).exec('OPEN_PROFILE', { profileUrl: target });

  assert.equal(result.status, 'OK');
  const forward = writes.filter((value, index) => index === 0 || value > writes[index - 1]);
  assert.ok(forward.length >= 2, `点击前应有多帧推进，实际 ${writes}`);
  assert.ok(
    forward.every((value, index) => index === 0 || (value - forward[index - 1] >= 80 && value - forward[index - 1] <= 140)),
    `每帧应推进 80–140px，实际 ${forward}`
  );
  assert.equal(documentScroll.scrollTop, 0, 'document.scrollingElement 不应被滚动');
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
  // READ_PROFILE 本身会做懒加载滚动、展开与 Contact info 浮层读取，这些都会节流停顿，
  // 但都是页内动作，不产生任何一次真实文档导航（href 全程不变）。
  assert.ok(state.sleeps.length > 0);
  assert.ok(state.sleeps.every((ms) => ms >= 0));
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

test('展开与 Contact info 点击入口只接受只读展开动作，其余一律拒绝', async () => {
  const api = await loadCollectorApi();
  const dom = new JSDOM(`${NAV}<main>
    <a id="own-contact" href="/in/alice-chen-1/overlay/contact-info/">Contact info</a>
    <a id="other-contact" href="/in/someone-else/overlay/contact-info/">Contact info</a>
    <button id="see-more" aria-label="see more">…see more</button>
    <button id="report" aria-label="Report">Report</button>
    <button id="dismiss" aria-label="Dismiss">Dismiss</button>
    <button id="like" aria-label="Like">Like</button>
  </main>`, { url: 'https://www.linkedin.com/in/alice-chen-1/' });
  const { env } = fakeEnv(dom);
  const collector = api.createCollector(env);
  const document = dom.window.document;
  let clicks = 0;
  for (const node of document.querySelectorAll('a, button')) node.addEventListener('click', (event) => { clicks += 1; event.preventDefault(); });

  assert.throws(() => collector.clickExpandButton(document.querySelector('#report')), /AIVOYA_UNSAFE_CLICK/u);
  assert.throws(() => collector.clickExpandButton(document.querySelector('#like')), /AIVOYA_UNSAFE_CLICK/u);
  assert.throws(() => collector.clickContactInfoLink(document.querySelector('#other-contact'), 'https://www.linkedin.com/in/alice-chen-1/'), /AIVOYA_UNSAFE_CLICK/u);
  assert.throws(() => collector.clickOverlayClose(document.querySelector('#like')), /AIVOYA_UNSAFE_CLICK/u);
  assert.equal(clicks, 0);

  collector.clickExpandButton(document.querySelector('#see-more'));
  collector.clickContactInfoLink(document.querySelector('#own-contact'), 'https://www.linkedin.com/in/alice-chen-1/');
  collector.clickOverlayClose(document.querySelector('#dismiss'));
  assert.equal(clicks, 3);
});

test('采集脚本不含写操作选择器且暴露六个 step', async () => {
  const api = await loadCollectorApi();
  assert.deepEqual([...api.STEPS], ['DETECT_PAGE', 'READ_RESULT_CARDS', 'OPEN_PROFILE', 'READ_PROFILE', 'NEXT_RESULTS_PAGE', 'GO_BACK']);
  const source = await readFile(SOURCE_URL, 'utf8');
  for (const forbidden of ['document.cookie', 'localStorage', 'sessionStorage', 'window.open', '.submit(', 'requestSubmit', 'type="password"', 'invitation', '/mynetwork/invite', 'location.assign', 'location.replace', 'location.href =']) {
    assert.equal(source.includes(forbidden), false, forbidden);
  }
  // 所有真实点击都收敛到唯一的 safeClick 调用点，每种动作各自的白名单判定单独测试覆盖。
  assert.equal((source.match(/\.click\(\)/gu) ?? []).length, 1);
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
