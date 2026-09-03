import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const SOURCE_URL = new URL('../edge-extension/service-worker.js', import.meta.url);

/** 内存版 chrome.storage.local；storage.session 单独存，用来证明任务状态没写进去。 */
function createChromeStub({ steps = {}, tabId = 7 } = {}) {
  const local = new Map();
  const session = new Map();
  const sent = [];
  const injections = [];
  const area = (map) => ({
    get: async (key) => (map.has(key) ? { [key]: structuredClone(map.get(key)) } : {}),
    set: async (entries) => { for (const [key, value] of Object.entries(entries)) map.set(key, structuredClone(value)); },
  });
  const listeners = [];
  const chrome = {
    runtime: { onMessage: { addListener: (fn) => listeners.push(fn) } },
    storage: { local: area(local), session: area(session) },
    tabs: {
      onUpdated: { addListener() {} },
      onActivated: { addListener() {} },
      query: async () => [{ id: tabId, active: true, url: 'https://www.linkedin.com/in/a/' }],
      get: async () => ({ id: tabId, url: 'https://www.linkedin.com/in/a/' }),
      update: async () => undefined,
      create: async () => ({ id: tabId }),
      sendMessage: async (id, message) => {
        sent.push({ tabId: id, step: message.step, input: message.input });
        const handler = steps[message.step];
        if (!handler) throw new Error(`unknown step ${message.step}`);
        const call = sent.filter((item) => item.step === message.step).length - 1;
        return typeof handler === 'function' ? handler(call, message.input) : handler;
      },
    },
    scripting: { executeScript: async ({ files }) => { injections.push(files); } },
  };
  return { chrome, local, session, sent, listeners, injections };
}

async function loadScheduler(stub) {
  const source = await readFile(SOURCE_URL, 'utf8');
  const context = vm.createContext({ chrome: stub.chrome, console: { info() {} }, URL, fetch: async () => ({ ok: false, status: 0 }), structuredClone, clearTimeout, setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; } });
  context.globalThis = context;
  vm.runInContext(source, context);
  return context.globalThis.AivoyaScheduler;
}

const ok = (data, extra = {}) => ({ ok: true, status: 'OK', blockedReason: null, data, ...extra });

/**
 * 有状态的搜索结果页模拟：OPEN_PROFILE 把页面推进到资料页，GO_BACK 推回列表页。
 * 调度器判定落点靠 DETECT_PAGE，所以页型必须真实随导航变化。
 */
function listPageSteps(cards) {
  let pageType = 'SEARCH_RESULTS';
  let current = null;
  return {
    steps: {
      DETECT_PAGE: () => ok({ pageType, loggedIn: true }, { currentUrl: current ?? 'https://www.linkedin.com/search/results/people/' }),
      READ_RESULT_CARDS: () => ok({ cards }),
      OPEN_PROFILE: (call, input) => { pageType = 'PROFILE'; current = input.profileUrl; return ok({}); },
      READ_PROFILE: () => {
        const card = cards.find((item) => item.profileUrl === current) ?? cards[0];
        return ok({ profileUrl: card.profileUrl, fullName: card.fullName });
      },
      GO_BACK: () => { pageType = 'SEARCH_RESULTS'; current = null; return ok({}); },
      NEXT_RESULTS_PAGE: () => ok({ hasNext: false }),
    },
  };
}

test('单页模式：在资料页开始后读一条、存库、任务完成', async () => {
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }, { currentUrl: 'https://www.linkedin.com/in/real-user/' }),
      READ_PROFILE: ok({
        profileUrl: 'https://www.linkedin.com/in/real-user/',
        fullName: '真实联系人', headline: '采购负责人', currentTitle: '采购经理',
        currentCompany: '真实公司', location: '宁波', presentConfirmed: true, evidence: [{ field: 'currentTitle', excerpt: '采购经理' }],
      }),
    },
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 50));

  const state = await scheduler.projectState();
  assert.equal(state.status, 'COMPLETED');
  assert.equal(state.counts.completed, 1);
  assert.equal(state.records.length, 1);
  assert.equal(state.records[0].fullName, '真实联系人');
  assert.equal(state.records[0].profileUrl, 'https://www.linkedin.com/in/real-user/');
  assert.ok(state.log.some((entry) => entry.note?.includes('已保存')));
  // 单页模式不应该去打开别人或翻页。
  assert.deepEqual(stub.sent.map((item) => item.step), ['DETECT_PAGE', 'READ_PROFILE']);
});

test('任务状态写入 storage.local 而不是会被重载清空的 storage.session', async () => {
  const stub = createChromeStub({ steps: { DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }), READ_PROFILE: ok({ profileUrl: 'https://www.linkedin.com/in/a/', fullName: 'A' }) } });
  const scheduler = await loadScheduler(stub);
  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.ok(stub.local.has('aivoyaTask'));
  assert.ok(stub.local.has('aivoyaRecords'));
  assert.equal(stub.session.has('aivoyaTask'), false);
  assert.equal(stub.session.has('aivoyaRecords'), false);
  // 游标本身是持久化的：service worker 被休眠后能从这里续跑。
  assert.equal(typeof stub.local.get('aivoyaTask').phase, 'string');
});

test('搜索结果页批量循环：打开、读取、返回，逐个累加计数', async () => {
  const stub = createChromeStub(listPageSteps([
    { profileUrl: 'https://www.linkedin.com/in/one/', fullName: '一号' },
    { profileUrl: 'https://www.linkedin.com/in/two/', fullName: '二号' },
  ]));
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 2 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 200));

  const state = await scheduler.projectState();
  assert.equal(state.status, 'COMPLETED');
  assert.equal(state.counts.completed, 2);
  // 最新在前
  assert.deepEqual(Array.from(state.records, (record) => record.fullName), ['二号', '一号']);
  assert.equal(stub.sent.filter((item) => item.step === 'OPEN_PROFILE').length, 2);
});

test('OPEN_PROFILE 的响应因文档导航永远回不来时，靠 DETECT_PAGE 判定落点而不是判失败', async () => {
  const cards = [{ profileUrl: 'https://www.linkedin.com/in/one/', fullName: '一号' }];
  const steps = listPageSteps(cards);
  const openProfile = steps.steps.OPEN_PROFILE;
  // 真实文档导航：content script 被销毁，sendMessage 直接断开。
  steps.steps.OPEN_PROFILE = (call, input) => {
    openProfile(call, input);
    throw new Error('Could not establish connection. Receiving end does not exist.');
  };
  const stub = createChromeStub(steps);
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 200));

  const state = await scheduler.projectState();
  assert.equal(state.status, 'COMPLETED');
  assert.equal(state.counts.completed, 1, '连接断开不等于失败：导航其实成功了');
  assert.equal(state.counts.failed, 0);
});

test('点击没生效（仍停在列表页）时记一次失败并跳到下一位，不重试同一张卡', async () => {
  const cards = [
    { profileUrl: 'https://www.linkedin.com/in/stuck/', fullName: '打不开' },
    { profileUrl: 'https://www.linkedin.com/in/two/', fullName: '二号' },
  ];
  const steps = listPageSteps(cards);
  const openProfile = steps.steps.OPEN_PROFILE;
  steps.steps.OPEN_PROFILE = (call, input) => (input.profileUrl.includes('stuck') ? ok({}) : openProfile(call, input));
  const stub = createChromeStub(steps);
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 2 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 250));

  const state = await scheduler.projectState();
  assert.equal(state.counts.failed, 1);
  assert.equal(state.counts.completed, 1);
  assert.equal(stub.sent.filter((item) => item.step === 'OPEN_PROFILE' && item.input.profileUrl.includes('stuck')).length, 1);
});

test('导航后 content script 不在位时重新注入再确认落点', async () => {
  const cards = [{ profileUrl: 'https://www.linkedin.com/in/one/', fullName: '一号' }];
  const steps = listPageSteps(cards);
  let injected = false;
  const detect = steps.steps.DETECT_PAGE;
  steps.steps.DETECT_PAGE = (call, input) => {
    // 导航刚结束、脚本还没回来：第二次 DETECT_PAGE 之前必须先注入。
    if (call === 1 && !injected) throw new Error('Receiving end does not exist.');
    return detect(call, input);
  };
  const stub = createChromeStub(steps);
  stub.chrome.scripting.executeScript = async ({ files }) => { injected = true; stub.injections.push(files); };
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 1_500));

  assert.equal((await scheduler.projectState()).counts.completed, 1);
  assert.ok(stub.injections.length > 0, '导航后必须重新注入内容脚本');
  assert.ok(stub.injections[0].includes('collector-content.js'), '重新注入要带上页面执行层');
});

test('BLOCKED 立即停止，不重试也不绕过，原因透出到看板', async () => {
  const stub = createChromeStub({
    steps: { DETECT_PAGE: { ok: false, status: 'BLOCKED', blockedReason: 'SECURITY_CHECK', data: {} } },
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 50));

  const state = await scheduler.projectState();
  assert.equal(state.status, 'BLOCKED');
  assert.equal(state.blockedReason, 'SECURITY_CHECK');
  assert.match(state.blockedLabel, /安全验证/u);
  assert.equal(stub.sent.length, 1, 'BLOCKED 后不得再发任何 step');
});

test('未登录立即阻断，不尝试任何采集动作', async () => {
  const stub = createChromeStub({ steps: { DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: false }) } });
  const scheduler = await loadScheduler(stub);
  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const state = await scheduler.projectState();
  assert.equal(state.status, 'BLOCKED');
  assert.equal(state.blockedReason, 'LOGIN_REQUIRED');
});

test('同一 profileUrl 重复采集时更新而不是追加重复条目', async () => {
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }),
      READ_PROFILE: (call) => ok({ profileUrl: 'https://www.linkedin.com/in/same/', fullName: call === 0 ? '旧名字' : '新名字' }),
    },
  });
  const scheduler = await loadScheduler(stub);

  for (let round = 0; round < 2; round += 1) {
    await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  const records = await scheduler.readRecords();
  assert.equal(records.length, 1);
  assert.equal(records[0].fullName, '新名字');
  // 去重后不重复计入当日配额。
  assert.equal((await scheduler.readQuota()).used, 1);
});

test('页面执行层没实现 NEXT_RESULTS_PAGE / GO_BACK 时优雅收尾，不崩', async () => {
  const steps = listPageSteps([{ profileUrl: 'https://www.linkedin.com/in/only/', fullName: '唯一' }]);
  delete steps.steps.NEXT_RESULTS_PAGE;
  delete steps.steps.GO_BACK;
  const stub = createChromeStub(steps);
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 200));

  const state = await scheduler.projectState();
  assert.equal(state.status, 'COMPLETED');
  assert.equal(state.counts.completed, 1);
});

test('暂停在 step 边界生效，继续后从断点接着跑', async () => {
  const cards = [
    { profileUrl: 'https://www.linkedin.com/in/one/', fullName: '联系人0' },
    { profileUrl: 'https://www.linkedin.com/in/two/', fullName: '联系人1' },
  ];
  let scheduler;
  const steps = listPageSteps(cards);
  const readProfile = steps.steps.READ_PROFILE;
  steps.steps.READ_PROFILE = async (call, input) => {
    // 第一位读取「期间」用户按下暂停：本 step 仍然完成，之后才停。
    if (call === 0) await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_PAUSE' }, {});
    return readProfile(call, input);
  };
  const stub = createChromeStub(steps);
  scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 2 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 200));

  const paused = await scheduler.projectState();
  assert.equal(paused.status, 'PAUSED');
  assert.equal(paused.counts.completed, 1, '暂停不丢弃已完成的那一步');
  assert.equal(stub.sent.filter((item) => item.step === 'OPEN_PROFILE').length, 1);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_RESUME' }, {});
  await new Promise((resolve) => setTimeout(resolve, 250));

  const resumed = await scheduler.projectState();
  assert.equal(resumed.status, 'COMPLETED');
  assert.equal(resumed.counts.completed, 2);
});

test('停止后不再执行任何 step', async () => {
  let scheduler;
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: ok({ pageType: 'SEARCH_RESULTS', loggedIn: true }),
      READ_RESULT_CARDS: async () => {
        await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_STOP' }, {});
        return ok({ cards: [{ profileUrl: 'https://www.linkedin.com/in/one/' }] });
      },
      OPEN_PROFILE: ok({}),
      READ_PROFILE: ok({ profileUrl: 'https://www.linkedin.com/in/one/', fullName: '一号' }),
    },
  });
  scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 80));

  const state = await scheduler.projectState();
  assert.equal(state.status, 'STOPPED');
  assert.equal(stub.sent.filter((item) => item.step === 'OPEN_PROFILE').length, 0);
});

test('单次任务目标被截断到上限，并在看板说明被截断', async () => {
  const stub = createChromeStub({ steps: { DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }), READ_PROFILE: ok({ profileUrl: 'https://www.linkedin.com/in/a/', fullName: 'A' }) } });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 40 } }, { tab: { id: 7 } });
  const state = await scheduler.projectState();

  assert.equal(scheduler.MAX_TASK_TARGET, 10);
  assert.equal(state.counts.target, 10);
  assert.match(state.notice, /截断到 10 位/u);
});

test('当日配额用完后拒绝启动新任务', async () => {
  const stub = createChromeStub({ steps: { DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }) } });
  const scheduler = await loadScheduler(stub);
  await stub.chrome.storage.local.set({ aivoyaDailyQuota: { date: scheduler.localDateKey(), used: scheduler.DAILY_PROFILE_QUOTA } });

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 30));

  const state = await scheduler.projectState();
  assert.equal(scheduler.DAILY_PROFILE_QUOTA, 50);
  assert.equal(state.status, 'BLOCKED');
  assert.equal(state.blockedReason, 'DAILY_QUOTA_EXHAUSTED');
  assert.match(state.blockedLabel, /今日配额已用完/u);
  assert.equal(stub.sent.length, 0, '配额用完时一个 step 都不该发出去');
});

test('连续两个软节流信号判定疑似限流并暂停，不自动恢复', async () => {
  const timeout = { ok: false, status: 'BLOCKED', blockedReason: 'NAVIGATION_TIMEOUT', data: {} };
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: (call) => (call === 0 ? ok({ pageType: 'SEARCH_RESULTS', loggedIn: true }) : timeout),
      READ_RESULT_CARDS: ok({ cards: [{ profileUrl: 'https://www.linkedin.com/in/one/' }, { profileUrl: 'https://www.linkedin.com/in/two/' }] }),
      OPEN_PROFILE: ok({}),
    },
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 2 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 200));

  const first = await scheduler.projectState();
  assert.equal(first.status, 'BLOCKED');
  assert.equal(first.blockedReason, 'NAVIGATION_TIMEOUT');

  // 用户手动继续后再撞一次同类信号 → 升级为疑似限流并暂停。
  await scheduler.writeTask({ ...(await scheduler.readTask()), status: 'RUNNING' });
  await scheduler.runLoop();

  const second = await scheduler.projectState();
  assert.equal(scheduler.SOFT_THROTTLE_STREAK, 2);
  assert.equal(second.status, 'PAUSED');
  assert.equal(second.blockedReason, 'RATE_LIMIT_SUSPECTED');
  assert.match(second.blockedLabel, /可能已被限流/u);
  assert.match(second.blockedLabel, /48–72 小时/u);
});

test('存储里只有公开资料字段，没有凭据、Cookie 或 token', async () => {
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }),
      READ_PROFILE: ok({
        profileUrl: 'https://www.linkedin.com/in/a/', fullName: 'A',
        sessionToken: 'never-store', cookie: 'li_at=never-store', password: 'never-store',
      }),
    },
  });
  const scheduler = await loadScheduler(stub);
  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 50));

  const dump = JSON.stringify([...stub.local.entries()]);
  assert.doesNotMatch(dump, /never-store|li_at|sessionToken|password/u);
  // 白名单守卫：扩展层新增可存字段时必须同步这里，防止未知键静默进库。
  assert.deepEqual(
    Object.keys((await scheduler.readRecords())[0]).sort(),
    [
      'aboutText', 'activity', 'avatar', 'collectedAt', 'connections',
      'currentCompany', 'currentTitle', 'education', 'email', 'evidence',
      'experience', 'followers', 'fullName', 'headline', 'location',
      'openToWorkVisible', 'phone', 'presentConfirmed', 'profileUrl',
      'sections', 'skills', 'topSkills', 'verifiedBadge', 'website',
    ],
  );
});

test('富字段有界入库：avatar 只收 licdn，列表被截断，长文本被裁剪', async () => {
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }),
      READ_PROFILE: ok({
        profileUrl: 'https://www.linkedin.com/in/a/', fullName: 'A',
        avatar: 'https://evil.example/x.jpg',
        followers: 1842, connections: '500+',
        aboutText: 'x'.repeat(2000),
        skills: Array.from({ length: 60 }, (_, i) => `skill-${i}`),
        sections: [{ heading: 'Licenses & certifications', lines: ['PMP', 'CIPS'], truncated: false }],
        website: 'https://example.com', email: null, phone: null,
      }),
    },
  });
  const scheduler = await loadScheduler(stub);
  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 50));

  const record = (await scheduler.readRecords())[0];
  assert.equal(record.avatar, null, '非 licdn 域名的头像地址必须被丢弃');
  assert.equal(record.followers, 1842);
  assert.equal(record.aboutText.length, 600, '长文本按上限裁剪');
  assert.equal(record.skills.length, 20, '列表按上限截断');
  assert.equal(record.sections[0].heading, 'Licenses & certifications');
  assert.deepEqual(record.sections[0].lines, ['PMP', 'CIPS']);
  assert.equal(record.email, null, '页面未展示的联系方式保持 null，不臆造');
});

test('调度器只编排契约内的六个 step，不发明新动作', async () => {
  const source = await readFile(SOURCE_URL, 'utf8');
  const steps = new Set([
    ...[...source.matchAll(/(?:execStep|navigateStep)\(\s*tabId\s*,\s*'([A-Z_]+)'/gu)].map((match) => match[1]),
    ...[...source.matchAll(/step:\s*'([A-Z_]+)'/gu)].map((match) => match[1]),
  ]);
  assert.deepEqual([...steps].sort(), ['DETECT_PAGE', 'GO_BACK', 'NEXT_RESULTS_PAGE', 'OPEN_PROFILE', 'READ_PROFILE', 'READ_RESULT_CARDS']);
  // 任务状态不得写进 storage.session：扩展重载即清空。
  assert.doesNotMatch(source, /storage\.session\.set\(\{\s*\[?(?:TASK_KEY|RECORDS_KEY|QUOTA_KEY)/u);
  // 调度器里不做节奏停顿；setTimeout 只允许用作导航守卫与重注入间隔。
  assert.doesNotMatch(source, /\bsetInterval\s*\(/u);
  const timers = [...source.matchAll(/setTimeout\(resolve, ([A-Z_]+)\)/gu)].map((match) => match[1]);
  assert.deepEqual([...new Set(timers)].sort(), ['NAVIGATION_TIMEOUT_MS', 'SETTLE_RETRY_MS']);
  // 导航型 step 的落点必须由 DETECT_PAGE 判定，不能信 OPEN_PROFILE 的返回值。
  assert.match(source, /navigateStep\(tabId, 'OPEN_PROFILE'/u);
  assert.match(source, /navigateStep\(tabId, 'GO_BACK'/u);
});
