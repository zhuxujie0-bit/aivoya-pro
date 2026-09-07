import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const SOURCE_URL = new URL('../edge-extension/service-worker.js', import.meta.url);

/** 内存版 chrome.storage.local；storage.session 单独存，用来证明任务状态没写进去。 */
function createChromeStub({ steps = {}, portBehaviors = {}, tabId = 7, windows = [], lastFocusedWindow = { left: 100, top: 50, width: 1400, height: 900 }, initialLocal = {}, initialSession = {}, alarmsEnabled = false, storageFailures = {}, fetchImpl = null } = {}) {
  const local = new Map();
  const session = new Map();
  const sent = [];
  const portRequests = [];
  const portEvents = [];
  const injections = [];
  const listeners = [];
  const connectListeners = [];
  const storageChangeListeners = [];
  const actionListeners = [];
  const windowListeners = { onRemoved: [], onBoundsChanged: [] };
  const windowsMap = new Map();
  const windowGetCalls = [];
  const lastFocusedCalls = [];
  const windowCreateCalls = [];
  const windowUpdateCalls = [];
  const alarmCalls = { create: [], clear: [] };
  const alarmListeners = [];
  let nextWindowId = 100;
  for (const win of windows) windowsMap.set(win.id, structuredClone(win));
  for (const [key, value] of Object.entries(initialLocal)) local.set(key, structuredClone(value));
  for (const [key, value] of Object.entries(initialSession)) session.set(key, structuredClone(value));
  const area = (map, areaName) => ({
    get: async (key) => {
      if (storageFailures[areaName]?.get) throw new Error(`${areaName}.get failed`);
      return map.has(key) ? { [key]: structuredClone(map.get(key)) } : {};
    },
    set: async (entries) => {
      if (storageFailures[areaName]?.set) throw new Error(`${areaName}.set failed`);
      for (const [key, value] of Object.entries(entries)) map.set(key, structuredClone(value));
    },
    remove: async (key) => {
      if (storageFailures[areaName]?.remove) throw new Error(`${areaName}.remove failed`);
      for (const item of (Array.isArray(key) ? key : [key])) map.delete(item);
    },
  });
  let navigatedUrl = null;
  let updateHook = null;
  const chrome = {
    runtime: {
      onMessage: { addListener: (fn) => listeners.push(fn) },
      onConnect: { addListener: (fn) => connectListeners.push(fn) },
      getURL: (path) => `chrome-extension://ext-id/${path}`,
    },
    storage: {
      local: area(local, 'local'),
      session: area(session, 'session'),
      onChanged: { addListener: (fn) => storageChangeListeners.push(fn) },
    },
    tabs: {
      onUpdated: { addListener() {} },
      onActivated: { addListener() {} },
      // 真实 chrome.tabs.query 会按 lastFocusedWindow 过滤：true 只留最后聚焦窗口里的，
      // false 只留不在最后聚焦窗口里的。stub 以前忽略这个参数，于是把标签页误排除的
      // 缺陷在仿真里完全不可见（真机上它让每次启动都报「找不到 LinkedIn 标签页」）。
      query: async (criteria = {}) => {
        const all = [{ id: tabId, active: true, url: 'https://www.linkedin.com/in/a/', inLastFocusedWindow: true }];
        return all
          .filter((tab) => criteria.lastFocusedWindow === undefined || tab.inLastFocusedWindow === criteria.lastFocusedWindow)
          .map(({ inLastFocusedWindow, ...tab }) => tab);
      },
      get: async () => ({ id: tabId, url: 'https://www.linkedin.com/in/a/' }),
      // 记住导航目标：真页面上内容脚本报的是自己的 URL，就绪门要靠它辨认
      // 答话的是不是导航之后的那个页面。测试要改导航行为请设 stub.updateHook。
      update: async (id, patch) => {
        if (patch?.url) navigatedUrl = patch.url;
        return updateHook ? updateHook(id, patch) : undefined;
      },
      create: async () => ({ id: tabId }),
      sendMessage: async (id, message) => {
        sent.push({ tabId: id, step: message.step, input: message.input });
        // 一次性消息通道故意不应答就绪探针。search-content 里 onMessage 与 onConnect 是两次
        // 独立注册，探一个不代表另一个通；真机上用 sendMessage 探针 662ms 就「探通」了，
        // 紧接着第一步仍然报连接断开。探针必须走 runSearchSteps 实际使用的 Port。
        if (message.step === 'SEARCH_PING') {
          throw new Error('SEARCH_PING 不走一次性消息通道');
        }
        const handler = steps[message.step];
        if (!handler) throw new Error(`unknown step ${message.step}`);
        const call = sent.filter((item) => item.step === message.step).length - 1;
        return typeof handler === 'function' ? handler(call, message.input) : handler;
      },
      connect: (id, { name }) => {
        const messageListeners = [];
        const disconnectListeners = [];
        let disconnected = false;
        const port = {
          name,
          onMessage: { addListener: (fn) => messageListeners.push(fn) },
          onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
          postMessage: (message) => {
            if (disconnected) throw new Error('port is disconnected');
            portRequests.push({ tabId: id, name, message: structuredClone(message) });
            if (!message?.step) return;
            sent.push({ tabId: id, step: message.step, input: message.input, via: 'port' });
            // 搜索链就绪探针：Port 通道默认应答 OK，并像真页面一样带上自己的 URL
            // （就绪门要靠它辨认答话的是不是导航之后的那个页面）。
            // 夹具传 SEARCH_PING 可覆盖成「还没注册」或「旧页面在答」。
            if (message.step === 'SEARCH_PING' && !steps.SEARCH_PING) {
              const ready = { ok: true, step: 'SEARCH_PING', status: 'OK', blockedReason: null, currentUrl: navigatedUrl ?? 'https://www.linkedin.com/search/results/people/?keywords=x', data: { ready: true } };
              portEvents.push({ stepId: message.stepId, response: structuredClone(ready) });
              messageListeners.forEach((fn) => fn({ stepId: message.stepId, response: ready }));
              return;
            }
            const handler = steps[message.step];
            const behavior = typeof portBehaviors[message.step] === 'string'
              ? { type: portBehaviors[message.step] }
              : (portBehaviors[message.step] ?? {});
            if (behavior.heartbeat) {
              portEvents.push({ stepId: message.stepId, heartbeat: true });
              messageListeners.forEach((fn) => fn({ stepId: message.stepId, heartbeat: true }));
            }
            if (behavior.type === 'timeout') return;
            if (behavior.type === 'disconnect') { port.disconnect(); return; }
            let response;
            try {
              const call = sent.filter((item) => item.step === message.step).length - 1;
              response = !handler
                ? { ok: false, status: 'NO_MORE', blockedReason: null, data: {}, note: `unknown step ${message.step}` }
                : (typeof handler === 'function' ? handler(call, message.input) : handler);
            } catch {
              port.disconnect();
              return;
            }
            Promise.resolve(response).then((value) => {
              if (disconnected) return;
              const deliver = () => {
                if (disconnected) return;
                portEvents.push({ stepId: message.stepId, response: structuredClone(value) });
                messageListeners.forEach((fn) => fn({ stepId: message.stepId, response: value }));
              };
              if (behavior.delayMs) setTimeout(deliver, behavior.delayMs);
              else deliver();
            }, () => port.disconnect());
          },
          disconnect: () => {
            if (disconnected) return;
            disconnected = true;
            disconnectListeners.forEach((fn) => fn(port));
          },
        };
        connectListeners.forEach((fn) => fn(port));
        return port;
      },
    },
    scripting: { executeScript: async ({ files }) => { injections.push(files); } },
    action: { onClicked: { addListener: (fn) => actionListeners.push(fn) } },
    ...(alarmsEnabled ? {
      alarms: {
        create: async (name, info) => { alarmCalls.create.push({ name, info: structuredClone(info) }); },
        clear: async (name) => { alarmCalls.clear.push(name); return true; },
        onAlarm: { addListener: (fn) => alarmListeners.push(fn) },
      },
    } : {}),
    windows: {
      get: async (id) => {
        windowGetCalls.push(id);
        return windowsMap.has(id) ? windowsMap.get(id) : Promise.reject(new Error('no such window'));
      },
      getLastFocused: async (options) => {
        lastFocusedCalls.push(structuredClone(options));
        if (!lastFocusedWindow) throw new Error('no focused window');
        return structuredClone(lastFocusedWindow);
      },
      // 模拟真机 Edge：windows.create 忽略传入的 bounds，创建后由 windows.update 应用。
      create: async ({ url, type, width: _width, height: _height, left: _left, top: _top }) => {
        const win = { id: nextWindowId, url, type, width: 1874, height: 1000, left: 0, top: 80, focused: true };
        windowCreateCalls.push({ url, type, width: _width, height: _height, left: _left, top: _top });
        nextWindowId += 1;
        windowsMap.set(win.id, win);
        return win;
      },
      update: async (id, patch) => {
        windowUpdateCalls.push({ id, patch: structuredClone(patch) });
        const win = windowsMap.get(id);
        if (win) Object.assign(win, patch);
        return win;
      },
      // 真实 Chrome 里 chrome.windows.remove() 会触发 onRemoved；这里手动模拟同样的因果关系，
      // 好让「收回到页面」按钮走的 windows.remove() 路径和用户直接点窗口 × 关闭共用同一套断言。
      remove: async (id) => {
        windowsMap.delete(id);
        windowListeners.onRemoved.forEach((fn) => fn(id));
      },
      onRemoved: { addListener: (fn) => windowListeners.onRemoved.push(fn) },
      onBoundsChanged: { addListener: (fn) => windowListeners.onBoundsChanged.push(fn) },
    },
  };
  const api = { setUpdateHook(fn) { updateHook = fn; } };
  return { ...api, chrome, local, session, sent, portRequests, portEvents, listeners, connectListeners, injections, storageChangeListeners, actionListeners, windowListeners, windowsMap, windowGetCalls, lastFocusedCalls, windowCreateCalls, windowUpdateCalls, alarmCalls, alarmListeners, fetchImpl };
}

// 检索词现在由导航 URL 决定（页面已经是该词的结果页，就不再去搜索框重打一遍），
// 所以夹具要从 URL 的 keywords 读「本轮在搜什么」，而不是从 SEARCH_TYPE_QUERY 读。
function keywordOf(url) {
  try { return new URL(url).searchParams.get('keywords'); } catch { return null; }
}

async function loadScheduler(stub) {
  const source = await readFile(SOURCE_URL, 'utf8');
  const context = vm.createContext({ chrome: stub.chrome, console: { info() {} }, URL, fetch: stub.fetchImpl ?? (async () => ({ ok: false, status: 0 })), structuredClone, clearTimeout, setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer; } });
  context.globalThis = context;
  vm.runInContext(source, context);
  return context.globalThis.AivoyaScheduler;
}

const ok = (data, extra = {}) => ({ ok: true, status: 'OK', blockedReason: null, data, ...extra });

const SEARCH_STEPS = Object.freeze([
  'SEARCH_FOCUS_GLOBAL',
  'SEARCH_TYPE_QUERY',
  'SEARCH_SUBMIT',
  'SEARCH_OPEN_LOCATIONS',
  'SEARCH_TYPE_LOCATION',
  'SEARCH_SELECT_LOCATION',
  'SEARCH_OPEN_ALL_FILTERS',
  'SEARCH_SET_INDUSTRY',
  'SEARCH_SET_CURRENT_COMPANY',
  'SEARCH_APPLY_FILTERS',
]);

test('服务工作者启动时世代计数器自增并生成实例 id，探针读取不改写结果', async () => {
  const stub = createChromeStub();
  const scheduler = await loadScheduler(stub);

  const first = await scheduler.getServiceWorkerGeneration();
  assert.equal(first.generation, 1);
  assert.equal(typeof first.instanceId, 'string');
  assert.ok(first.instanceId.length > 0);
  assert.equal(typeof first.startedAt, 'number');
  assert.deepEqual(stub.session.get('swGeneration'), JSON.parse(JSON.stringify(first)));
});

test('模拟服务工作者重启时世代号加一且实例 id 改变', async () => {
  const stub = createChromeStub();
  const firstScheduler = await loadScheduler(stub);
  const first = await firstScheduler.getServiceWorkerGeneration();

  const secondScheduler = await loadScheduler(stub);
  const second = await secondScheduler.getServiceWorkerGeneration();

  assert.equal(second.generation, first.generation + 1);
  assert.notEqual(second.instanceId, first.instanceId);
});

test('同一实例内连续读取世代状态时 generation 与 instanceId 都不变', async () => {
  const scheduler = await loadScheduler(createChromeStub());
  const reads = await Promise.all([
    scheduler.getServiceWorkerGeneration(),
    scheduler.getServiceWorkerGeneration(),
    scheduler.getServiceWorkerGeneration(),
  ]);

  assert.deepEqual(reads[1], reads[0]);
  assert.deepEqual(reads[2], reads[0]);
});

test('世代存储读写都失败时静默降级为可识别状态，调度器仍可执行步骤', async () => {
  const scheduler = await loadScheduler(createChromeStub({
    steps: { DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }) },
    storageFailures: { session: { get: true, set: true }, local: { get: true, set: true } },
  }));
  const generation = await scheduler.getServiceWorkerGeneration();

  assert.equal(generation.generation, null);
  assert.equal(typeof generation.instanceId, 'string');
  assert.equal(typeof generation.startedAt, 'number');
  await assert.doesNotReject(() => scheduler.execStep(7, 'DETECT_PAGE'));
});

test('世代读取接口连续调用三次没有任何存储副作用', async () => {
  const stub = createChromeStub();
  const scheduler = await loadScheduler(stub);
  await scheduler.getServiceWorkerGeneration();
  const before = { local: [...stub.local.entries()], session: [...stub.session.entries()] };

  await scheduler.getServiceWorkerGeneration();
  await scheduler.getServiceWorkerGeneration();
  await scheduler.getServiceWorkerGeneration();

  assert.deepEqual({ local: [...stub.local.entries()], session: [...stub.session.entries()] }, before);
});

test('sanitizeRecord 对顶部和经历 present 保留 true/false/null 三态，并保留已存在的徽标语义', async () => {
  const scheduler = await loadScheduler(createChromeStub());
  const make = (presentConfirmed, experience) => scheduler.sanitizeRecord({
    profileUrl: 'https://www.linkedin.com/in/tri-state/',
    presentConfirmed,
    verifiedBadge: true,
    openToWorkVisible: true,
    experience,
  });

  assert.equal(make(true, [{ title: 'Current', present: true }]).presentConfirmed, true);
  assert.equal(make(false, [{ title: 'Ended', present: false }]).presentConfirmed, false);
  assert.equal(make(undefined, [{ title: 'Unknown' }]).presentConfirmed, null);
  assert.equal(make(0, []).presentConfirmed, null);
  assert.equal(make('', []).presentConfirmed, null);
  assert.deepEqual(make(true, [
    { title: 'Current', present: true },
    { title: 'Ended', present: false },
    { title: 'Unknown' },
  ]).experience.map((item) => item.present), [true, false, null]);
  assert.equal(make(undefined, []).verifiedBadge, true);
  assert.equal(make(undefined, []).openToWorkVisible, true);
  assert.equal(scheduler.sanitizeRecord({ profileUrl: 'https://www.linkedin.com/in/tri-state/', verifiedBadge: false }).verifiedBadge, null);
  assert.equal(scheduler.sanitizeRecord({ profileUrl: 'https://www.linkedin.com/in/tri-state/', openToWorkVisible: false }).openToWorkVisible, null);
  assert.equal(scheduler.sanitizeRecord({ profileUrl: 'https://www.linkedin.com/in/tri-state/', connections: { lowerBound: 1 } }).connections.isCapped, null);
  assert.equal(scheduler.sanitizeRecord({ profileUrl: 'https://www.linkedin.com/in/tri-state/', sections: [{ heading: 'Other' }] }).sections[0].truncated, null);
  assert.equal(scheduler.sanitizeRecord({ profileUrl: 'https://www.linkedin.com/in/tri-state/' }).verifiedBadge, null);
  assert.equal(scheduler.sanitizeRecord({ profileUrl: 'https://www.linkedin.com/in/tri-state/' }).openToWorkVisible, null);
});

test('saveRecord 按来源合并：空联系方式和空经历不覆盖已有值，非空经历替换，observedAt 更新', async () => {
  const stub = createChromeStub();
  const scheduler = await loadScheduler(stub);
  const profileUrl = 'https://www.linkedin.com/in/merge-target/';
  const old = await scheduler.saveRecord({
    profileUrl,
    observedAt: '2026-09-05T12:00:00.000Z',
    fullName: 'Merge Target',
    contact: { emails: [{ value: 'old@example.test', source: 'TEXT' }] },
    experience: Array.from({ length: 5 }, (_, index) => ({ title: `Old ${index}`, present: false })),
    presentConfirmed: true,
  });
  assert.equal((await scheduler.readRecords()).length, 1);
  assert.equal((await scheduler.readQuota()).used, 1);
  const next = await scheduler.saveRecord({ profileUrl, observedAt: '2026-09-05T12:01:00.000Z', contact: {}, experience: [] });
  assert.equal(next.contact.emails[0].value, 'old@example.test');
  assert.equal(next.experience.length, 5);
  assert.notEqual(next.observedAt, old.observedAt);
  assert.equal(next.fieldProvenance['contact.emails'].source, 'inherited');
  assert.equal(next.fieldProvenance['contact.emails'].observedAt, old.observedAt);

  const replaced = await scheduler.saveRecord({
    profileUrl,
    observedAt: '2026-09-05T12:02:00.000Z',
    experience: [{ title: 'New 1' }, { title: 'New 2' }, { title: 'New 3' }],
  });
  assert.deepEqual(replaced.experience.map((item) => item.title), ['New 1', 'New 2', 'New 3']);
  assert.equal(replaced.fieldProvenance.experience.source, 'current');
});

test('saveRecord 的三态 present 区分未观察与明确结束', async () => {
  const stub = createChromeStub();
  const scheduler = await loadScheduler(stub);
  const profileUrl = 'https://www.linkedin.com/in/present-merge/';
  await scheduler.saveRecord({ profileUrl, experience: [{ title: 'Role', present: true }] });
  const unknown = await scheduler.saveRecord({ profileUrl, experience: [{ title: 'Role' }] });
  assert.equal(unknown.experience[0].present, true);
  const ended = await scheduler.saveRecord({ profileUrl, experience: [{ title: 'Role', present: false }] });
  assert.equal(ended.experience[0].present, false);
});

test('步骤超时状态可在服务工作者重启后过期回收，并清理持久化状态', async () => {
  const stub = createChromeStub({
    alarmsEnabled: true,
    initialLocal: { aivoyaTask: { status: 'RUNNING', currentStep: 'READ_PROFILE' } },
    initialSession: { aivoyaStepTimeout: { stepId: 'READ_PROFILE-restore-expired', step: 'READ_PROFILE', tabId: 7, deadlineAt: Date.now() - 1, alarmName: 'aivoya-step-timeout-restore-expired' } },
  });
  const scheduler = await loadScheduler(stub);
  const result = await scheduler.recoverPendingStepTimeout();
  assert.equal(result.expired, true);
  assert.equal(stub.session.has('aivoyaStepTimeout'), false);
  assert.equal((await scheduler.readTask()).status, 'BLOCKED');
});

test('步骤超时状态重启后未过期时重新挂闹钟，不误判', async () => {
  const stub = createChromeStub({
    alarmsEnabled: true,
    initialSession: { aivoyaStepTimeout: { stepId: 'READ_PROFILE-restore-live', step: 'READ_PROFILE', tabId: 7, deadlineAt: Date.now() + 60_000, alarmName: 'aivoya-step-timeout-restore-live' } },
  });
  const scheduler = await loadScheduler(stub);
  const result = await scheduler.recoverPendingStepTimeout();
  assert.equal(result.expired, false);
  assert.equal(stub.session.has('aivoyaStepTimeout'), true);
  assert.equal(stub.alarmCalls.create.length, 1);
  assert.equal(stub.alarmCalls.create[0].info.delayInMinutes, 1);
});

test('步骤正常结束清掉持久化超时状态和闹钟', async () => {
  const stub = createChromeStub({ alarmsEnabled: true, steps: { READ_PROFILE: ok({ fullName: 'Done' }) } });
  const scheduler = await loadScheduler(stub);
  const result = await scheduler.execStepViaPort(7, 'READ_PROFILE', {}, { timeoutMs: 100 });
  assert.equal(result.status, 'OK');
  assert.equal(stub.alarmCalls.create.length, 1);
  assert.equal(stub.session.has('aivoyaStepTimeout'), false);
  assert.equal(stub.alarmCalls.clear.length, 1);
});

test('内存定时器和闹钟同时触发时，步骤超时结果只产生一次', async () => {
  const stub = createChromeStub({ alarmsEnabled: true, portBehaviors: { READ_PROFILE: 'timeout' } });
  const scheduler = await loadScheduler(stub);
  const pending = scheduler.execStepViaPort(7, 'READ_PROFILE', {}, { timeoutMs: 25 });
  await new Promise((resolve) => setTimeout(resolve, 15));
  const alarm = stub.alarmCalls.create[0];
  await stub.alarmListeners[0]({ name: alarm.name });
  const result = await pending;
  assert.equal(result.blockedReason, 'CONTENT_BRIDGE_UNAVAILABLE');
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(stub.alarmCalls.clear.length, 1);
});

test('没有 alarms 权限时，启动过期检查仍回收超时状态', async () => {
  const stub = createChromeStub({
    initialLocal: { aivoyaStepTimeout: { stepId: 'READ_PROFILE-no-alarms', step: 'READ_PROFILE', tabId: 7, deadlineAt: Date.now() - 1, alarmName: 'aivoya-step-timeout-no-alarms' } },
  });
  const scheduler = await loadScheduler(stub);
  const result = await scheduler.recoverPendingStepTimeout();
  assert.equal(result.expired, true);
  assert.equal(stub.local.has('aivoyaStepTimeout'), false);
});

test('长步骤通过 aivoya-step Port，收到 response 后正常收尾', async () => {
  const stub = createChromeStub({ steps: { READ_PROFILE: ok({ fullName: 'Port User' }) } });
  const scheduler = await loadScheduler(stub);

  const result = await scheduler.execStepViaPort(7, 'READ_PROFILE', { profileUrl: 'https://www.linkedin.com/in/port-user/' }, { timeoutMs: 100 });

  assert.equal(result.status, 'OK');
  assert.equal(result.data.fullName, 'Port User');
  assert.equal(stub.portRequests.length, 1);
  assert.equal(stub.portRequests[0].name, 'aivoya-step');
  assert.equal(stub.sent[0].via, 'port');
});

test('Port heartbeat 不会被误当成步骤 response', async () => {
  const stub = createChromeStub({
    steps: { READ_PROFILE: ok({ fullName: 'Heartbeat User' }) },
    portBehaviors: { READ_PROFILE: { heartbeat: true, delayMs: 5 } },
  });
  const scheduler = await loadScheduler(stub);

  const result = await scheduler.execStepViaPort(7, 'READ_PROFILE', {}, { timeoutMs: 100 });

  assert.equal(result.status, 'OK');
  assert.ok(stub.portEvents.some((event) => event.heartbeat === true));
  assert.ok(stub.portEvents.some((event) => event.response));
});

test('Port 未收到 response 就断开时返回 CONTENT_BRIDGE_UNAVAILABLE', async () => {
  const stub = createChromeStub({
    steps: { READ_PROFILE: ok({ fullName: 'Never Returned' }) },
    portBehaviors: { READ_PROFILE: 'disconnect' },
  });
  const scheduler = await loadScheduler(stub);

  const result = await scheduler.execStepViaPort(7, 'READ_PROFILE', {}, { timeoutMs: 100 });

  assert.equal(result.ok, false);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'CONTENT_BRIDGE_UNAVAILABLE');
});

test('Port 超时返回统一的 CONTENT_BRIDGE_UNAVAILABLE envelope', async () => {
  const stub = createChromeStub({ portBehaviors: { READ_PROFILE: 'timeout' } });
  const scheduler = await loadScheduler(stub);

  const result = await scheduler.execStepViaPort(7, 'READ_PROFILE', {}, { timeoutMs: 10 });

  assert.equal(result.ok, false);
  assert.equal(result.status, 'BLOCKED');
  assert.equal(result.blockedReason, 'CONTENT_BRIDGE_UNAVAILABLE');
  assert.deepEqual(Object.keys(result.data), []);
});

test('短步骤仍走 sendMessage，不建立 Port', async () => {
  const stub = createChromeStub({ steps: { DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }) } });
  const scheduler = await loadScheduler(stub);

  const result = await scheduler.execStep(7, 'DETECT_PAGE');

  assert.equal(result.status, 'OK');
  assert.equal(stub.sent[0].via, undefined);
  assert.equal(stub.portRequests.length, 0);
});

test('长步骤只在窗口内切到采集标签页，不抢操作系统焦点', async () => {
  // 真机对照（2026-09-07）：窗口没最小化时，normal、maximized、被别的窗口完全盖住
  // 三种状态页面都是 visible。所以这条路径上不该出现任何 windows.update——
  // 它是操作系统级窗口抬升，会切 Space 抢走用户的鼠标键盘。
  const stub = createChromeStub({
    steps: { READ_PROFILE: ok({ fullName: 'Visible User' }) },
    windows: [{ id: 88, state: 'maximized', focused: false }],
  });
  const activationCalls = [];
  stub.chrome.tabs.get = async (id) => ({ id, windowId: 88, url: 'https://www.linkedin.com/in/visible-user/' });
  stub.setUpdateHook(async (id, patch) => { activationCalls.push({ api: 'tabs.update', id, patch }); });
  const scheduler = await loadScheduler(stub);

  const result = await scheduler.execStep(7, 'READ_PROFILE');

  assert.equal(result.status, 'OK');
  assert.deepEqual(JSON.parse(JSON.stringify(activationCalls)), [
    { api: 'tabs.update', id: 7, patch: { active: true } },
  ]);
  assert.deepEqual(stub.windowUpdateCalls, []);
  assert.ok(stub.session.get('aivoyaDiagnostics')?.some((entry) => entry.stage === 'COLLECT_TAB_ACTIVATED'));
});

test('窗口被最小化时恢复窗口，但不聚焦', async () => {
  // 最小化是唯一会让页面变 hidden 的状态，必须兜底恢复，否则页面侧守卫会一直
  // 报 TAB_NOT_VISIBLE。恢复要带 focused:false：真机验证过这样窗口能回来而
  // 焦点仍留在用户手里。
  const stub = createChromeStub({
    steps: { READ_PROFILE: ok({ fullName: 'Restored User' }) },
    windows: [{ id: 88, state: 'minimized', focused: false }],
  });
  stub.chrome.tabs.get = async (id) => ({ id, windowId: 88, url: 'https://www.linkedin.com/in/restored-user/' });
  const scheduler = await loadScheduler(stub);

  const result = await scheduler.execStep(7, 'READ_PROFILE');

  assert.equal(result.status, 'OK');
  assert.deepEqual(stub.windowUpdateCalls, [{ id: 88, patch: { state: 'normal', focused: false } }]);
  const entry = stub.session.get('aivoyaDiagnostics')?.find((item) => item.stage === 'COLLECT_TAB_ACTIVATED');
  assert.equal(entry?.restoredFromMinimized, true);
});

test('标签页激活或窗口恢复失败时，长步骤仍继续执行', async () => {
  // 窗口设成最小化，恢复分支才真的会被走到；否则这条断言测不到 windows.update 的失败。
  const stub = createChromeStub({
    steps: { READ_PROFILE: ok({ fullName: 'Still Runs' }) },
    windows: [{ id: 88, state: 'minimized', focused: false }],
  });
  stub.chrome.tabs.get = async (id) => ({ id, windowId: 88, url: 'https://www.linkedin.com/in/still-runs/' });
  stub.setUpdateHook(async () => { throw new Error('tab activation denied'); });
  stub.chrome.windows.update = async () => { throw new Error('window focus denied'); };
  const scheduler = await loadScheduler(stub);

  const result = await scheduler.execStep(7, 'READ_PROFILE');

  assert.equal(result.status, 'OK');
  assert.equal(result.data.fullName, 'Still Runs');
});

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
  // 点不到卡片时会再按地址导航一次并核对落点，比原来慢；等状态而不是等固定时长。
  const state = await waitForTaskState(scheduler, (current) => (current.counts?.failed ?? 0) >= 1 && (current.counts?.completed ?? 0) >= 1, 12_000);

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

test('资料页 TAB_NOT_VISIBLE 会等待可见后重跑同一步，队列和预算不丢', async () => {
  const cards = [
    { profileUrl: 'https://www.linkedin.com/in/hidden-one/', fullName: '不可见后恢复一' },
    { profileUrl: 'https://www.linkedin.com/in/visible-two/', fullName: '不可见后恢复二' },
  ];
  const steps = listPageSteps(cards);
  const originalDetect = steps.steps.DETECT_PAGE;
  const originalRead = steps.steps.READ_PROFILE;
  let hidden = false;
  let visibilityProbes = 0;
  steps.steps.DETECT_PAGE = (call, input) => {
    if (hidden) {
      visibilityProbes += 1;
      if (visibilityProbes < 3) return { ok: false, status: 'BLOCKED', blockedReason: 'TAB_NOT_VISIBLE', data: { visibilityState: 'hidden' } };
      hidden = false;
    }
    return originalDetect(call, input);
  };
  steps.steps.READ_PROFILE = (call, input) => {
    if (call === 0) {
      hidden = true;
      return { ok: false, status: 'BLOCKED', blockedReason: 'TAB_NOT_VISIBLE', data: { visibilityState: 'hidden' } };
    }
    return originalRead(call, input);
  };
  const stub = createChromeStub({ ...steps, windows: [{ id: 88, state: 'minimized', focused: false }] });
  stub.chrome.tabs.get = async (id) => ({ id, windowId: 88, url: 'https://www.linkedin.com/search/results/people/' });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 2 } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED', 5_000);

  assert.equal(state.counts.completed, 2);
  assert.equal(state.visitedProfiles, 2, '等待重跑不能重复消耗资料页访问预算');
  assert.deepEqual((await scheduler.readTask()).queue, [], '等待重跑不能丢掉队列');
  assert.equal(stub.sent.filter((item) => item.step === 'READ_PROFILE').length, 3, '同一资料页必须在可见后重跑一次');
  assert.ok(state.log.some((entry) => entry.note?.includes('等待采集窗口重新可见')));
  assert.ok(stub.windowUpdateCalls.every(({ patch }) => patch.focused !== true), '等待期间不能调用 focused:true');
});

test('搜索链 TAB_NOT_VISIBLE 会等待可见后重跑原搜索步骤，并正常完成', async () => {
  const cards = [{ profileUrl: 'https://www.linkedin.com/in/search-hidden/', fullName: '搜索恢复后完成' }];
  const steps = listPageSteps(cards);
  let hidden = false;
  let visibilityProbes = 0;
  const originalDetect = steps.steps.DETECT_PAGE;
  steps.steps.DETECT_PAGE = (call, input) => {
    if (hidden) {
      visibilityProbes += 1;
      if (visibilityProbes < 3) return { ok: false, status: 'BLOCKED', blockedReason: 'TAB_NOT_VISIBLE', data: { visibilityState: 'hidden' } };
      hidden = false;
    }
    return originalDetect(call, input);
  };
  steps.steps.SEARCH_FOCUS_GLOBAL = ok({});
  steps.steps.SEARCH_TYPE_QUERY = ok({});
  steps.steps.SEARCH_SUBMIT = ok({});
  steps.steps.SEARCH_OPEN_ALL_FILTERS = (call) => {
    if (call === 0) {
      hidden = true;
      return { ok: false, status: 'BLOCKED', blockedReason: 'TAB_NOT_VISIBLE', data: { visibilityState: 'hidden' } };
    }
    return ok({});
  };
  steps.steps.SEARCH_SET_INDUSTRY = ok({});
  steps.steps.SEARCH_APPLY_FILTERS = ok({});
  const stub = createChromeStub({ ...steps, windows: [{ id: 88, state: 'normal', focused: false }] });
  stub.chrome.tabs.get = async (id) => ({ id, windowId: 88, url: 'https://www.linkedin.com/feed/' });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1, keyword: 'buyer', industry: 'Automation' } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED', 5_000);

  assert.equal(state.counts.completed, 1);
  assert.equal(stub.sent.filter((item) => item.step === 'SEARCH_OPEN_ALL_FILTERS').length, 2, '搜索步骤必须在可见后重跑，而不是跳过');
  assert.ok(state.log.some((entry) => entry.note?.includes('等待采集窗口重新可见')));
  assert.ok(stub.windowUpdateCalls.every(({ patch }) => patch.focused !== true), '等待期间不能调用 focused:true');
});

test('TAB_NOT_VISIBLE 等待期间用户停止任务会立即让路，不升级成 BLOCKED', async () => {
  let scheduler;
  const steps = listPageSteps([{ profileUrl: 'https://www.linkedin.com/in/stop-hidden/', fullName: '停止等待' }]);
  const originalDetect = steps.steps.DETECT_PAGE;
  let hidden = false;
  steps.steps.DETECT_PAGE = (call, input) => hidden
    ? { ok: false, status: 'BLOCKED', blockedReason: 'TAB_NOT_VISIBLE', data: { visibilityState: 'hidden' } }
    : originalDetect(call, input);
  steps.steps.READ_PROFILE = () => {
    hidden = true;
    return { ok: false, status: 'BLOCKED', blockedReason: 'TAB_NOT_VISIBLE', data: { visibilityState: 'hidden' } };
  };
  const stub = createChromeStub({ ...steps, windows: [{ id: 88, state: 'normal', focused: false }] });
  stub.chrome.tabs.get = async (id) => ({ id, windowId: 88, url: 'https://www.linkedin.com/search/results/people/' });
  scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  await waitForTaskState(scheduler, (current) => current.currentStepLabel?.includes('等待采集窗口重新可见'), 1_000);
  const probesBeforeStop = stub.sent.filter((item) => item.step === 'DETECT_PAGE').length;
  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_STOP' }, {});
  const state = await waitForTaskState(scheduler, (current) => current.status === 'STOPPED');
  await new Promise((resolve) => setTimeout(resolve, 300));

  assert.equal(state.status, 'STOPPED');
  assert.equal(state.blockedReason, null);
  assert.equal(state.counts.blocked, 0);
  assert.equal(stub.sent.filter((item) => item.step === 'READ_PROFILE').length, 1, '停止后不能重跑资料页');
  assert.equal(stub.sent.filter((item) => item.step === 'DETECT_PAGE').length, probesBeforeStop, '停止后等待循环必须立即结束');
  assert.ok(stub.windowUpdateCalls.every(({ patch }) => patch.focused !== true), '等待期间不能调用 focused:true');
});

test('资料页其他 BLOCKED 原因仍然走 blockTask，不进入可见性等待', async () => {
  const steps = listPageSteps([{ profileUrl: 'https://www.linkedin.com/in/bridge-down/', fullName: '连接断开' }]);
  steps.steps.READ_PROFILE = () => ({ ok: false, status: 'BLOCKED', blockedReason: 'CONTENT_BRIDGE_UNAVAILABLE', data: {} });
  const stub = createChromeStub(steps);
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'BLOCKED');

  assert.equal(state.blockedReason, 'CONTENT_BRIDGE_UNAVAILABLE');
  assert.equal(state.counts.blocked, 1);
  assert.equal(stub.sent.filter((item) => item.step === 'DETECT_PAGE').length, 2, '其他阻断原因不应启动可见性轮询');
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

  // 铭哥指令：单次上限从 10 放宽到 20（任务五），截断测试改用超过 20 的值验证。
  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 40 } }, { tab: { id: 7 } });
  const state = await scheduler.projectState();

  assert.equal(scheduler.MAX_TASK_TARGET, 20);
  assert.equal(state.counts.target, 20);
  assert.match(state.notice, /截断到 20 位/u);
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
      'contact',
      'currentCompany', 'currentTitle', 'education', 'email', 'evidence',
      'experience', 'fieldProvenance', 'followers', 'fullName', 'headline', 'location',
      'observedAt',
      'openToWork', 'openToWorkVisible', 'phone', 'presentConfirmed', 'profileUrl',
      'sections', 'skills', 'topSkills', 'verifiedBadge', 'website', 'wechat',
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

test('新增 Contact/WeChat/顶部卡字段按白名单放行并有界清洗', async () => {
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }),
      READ_PROFILE: ok({
        profileUrl: 'https://www.linkedin.com/in/a/', fullName: 'A',
        connections: { rawValue: '500+ connections', lowerBound: 500, isCapped: true },
        verifiedBadge: true, openToWorkVisible: true,
        wechat: { id: 'w'.repeat(500), sourceKind: 'ABOUT_TEXT', excerpt: 'e'.repeat(500) },
        openToWork: {
          titles: Array.from({ length: 30 }, (_, i) => `title-${i}-${'x'.repeat(350)}`),
          locationTypes: ['Remote'], locations: ['Berlin'], startDate: 'Immediately', employmentTypes: ['Full-time'],
        },
        contact: {
          profileUrl: 'https://www.linkedin.com/in/a/',
          websites: Array.from({ length: 30 }, () => ({ url: 'javascript:alert(1)', label: 'Company', rawLabel: 'x'.repeat(500), rawText: 'y'.repeat(500) })),
          emails: [{ value: 'a@example.com', source: 'TEXT' }],
          phones: [{ value: '+1 555 0100', type: 'Mobile', source: 'TEL' }],
          connectedOn: 'Aug 12, 2024', instantMessengers: [{ type: 'WeChat', id: 'wx_a_123' }],
          socialLinks: [{ platform: 'X', url: 'https://x.com/a', handle: '@a', rawLabel: 'Twitter' }],
          rawLines: Array.from({ length: 30 }, () => ({ label: 'x'.repeat(500), values: ['v'.repeat(500)] })),
        },
        leaked: 'never-store',
      }),
    },
  });
  const scheduler = await loadScheduler(stub);
  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const record = (await scheduler.readRecords())[0];
  assert.deepEqual(record.connections, { rawValue: '500+ connections', lowerBound: 500, isCapped: true });
  assert.equal(record.verifiedBadge, true);
  assert.equal(record.openToWorkVisible, true);
  assert.equal(record.contact.websites.length, 0, '非 http/https URL 必须丢弃');
  assert.equal(record.contact.rawLines.length, 20);
  assert.equal(record.openToWork.titles.length, 20);
  assert.equal(record.wechat.id.length, 300);
  assert.equal(record.wechat.excerpt.length, 300);
  assert.doesNotMatch(JSON.stringify(record), /never-store/u);
});

test('调度器只编排契约内的 step，不发明新动作', async () => {
  const source = await readFile(SOURCE_URL, 'utf8');
  const steps = new Set([
    // execStep\w* 覆盖 execStep 与 execStepViaPort：两条通道都要进契约，
    // 否则「只在 Port 上下发的 step」会绕过这条检查。
    ...[...source.matchAll(/(?:execStep\w*|navigateStep)\(\s*tabId\s*,\s*'([A-Z_]+)'/gu)].map((match) => match[1]),
    ...[...source.matchAll(/step:\s*'([A-Z_]+)'/gu)].map((match) => match[1]),
  ]);
  // SEARCH_PING 是只读就绪探针，不碰页面，只回一句「search-content 的接收端注册好了」。
  // 它必须存在：settle() 探的是 collector-content，两者是独立注册，
  // 导航后前者已通、后者未注册的窗口真实存在（真机实测约 700ms 内第一步就报连接断开）。
  assert.deepEqual([...steps].sort(), ['DETECT_PAGE', 'GO_BACK', 'NEXT_RESULTS_PAGE', 'OPEN_PROFILE', 'READ_PROFILE', 'READ_RESULT_CARDS', 'SEARCH_PING']);
  // 任务状态不得写进 storage.session：扩展重载即清空。
  assert.doesNotMatch(source, /storage\.session\.set\(\{\s*\[?(?:TASK_KEY|RECORDS_KEY|QUOTA_KEY)/u);
  // 调度器里不做节奏停顿；setTimeout 只允许用作导航守卫、重注入间隔和
  // TAB_NOT_VISIBLE 的可见性轮询（一次 await 内等待，不靠主循环消耗 guard）。
  assert.doesNotMatch(source, /\bsetInterval\s*\(/u);
  const timers = [...source.matchAll(/setTimeout\(resolve, ([A-Z_]+)\)/gu)].map((match) => match[1]);
  assert.deepEqual([...new Set(timers)].sort(), ['NAVIGATION_TIMEOUT_MS', 'SETTLE_RETRY_MS', 'TAB_VISIBILITY_POLL_MS']);
  // 导航型 step 的落点必须由 DETECT_PAGE 判定，不能信 OPEN_PROFILE 的返回值。
  assert.match(source, /navigateStep\(tabId, 'OPEN_PROFILE'/u);
  assert.match(source, /navigateStep\(tabId, 'GO_BACK'/u);
});

/* ------------------------------------------------------------------ *
 * 任务一：独立弹窗窗口的 tabId 接线（弹窗没有 sender.tab）
 * ------------------------------------------------------------------ */

test('从弹窗发起 AIVOYA_TASK_START 时没有 sender.tab，按多个 LinkedIn 标签页里最近活跃的那个下发任务', async () => {
  const stub = createChromeStub({
    steps: { DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }), READ_PROFILE: ok({ profileUrl: 'https://www.linkedin.com/in/a/', fullName: 'A' }) },
  });
  stub.chrome.tabs.query = async () => [
    { id: 11, active: false, url: 'https://www.linkedin.com/in/x/', lastAccessed: 1000 },
    { id: 22, active: false, url: 'https://www.linkedin.com/in/y/', lastAccessed: 5000 },
    { id: 33, active: false, url: 'https://www.linkedin.com/in/z/', lastAccessed: 2000 },
  ];
  const scheduler = await loadScheduler(stub);

  // 弹窗页面不是内容脚本，sender 里没有 tab——第二个参数用 {} 模拟这个场景。
  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, {});

  const task = await scheduler.readTask();
  assert.equal(task.tabId, 22, '都不是当前激活标签时，取 lastAccessed 最大的那个');
});

test('弹窗发起时若某个 LinkedIn 标签页正处于激活状态，优先用它而不是比较 lastAccessed', async () => {
  const stub = createChromeStub({
    steps: { DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }), READ_PROFILE: ok({ profileUrl: 'https://www.linkedin.com/in/a/', fullName: 'A' }) },
  });
  stub.chrome.tabs.query = async () => [
    { id: 11, active: false, url: 'https://www.linkedin.com/in/x/', lastAccessed: 9000 },
    { id: 22, active: true, url: 'https://www.linkedin.com/in/y/', lastAccessed: 100 },
  ];
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, {});

  const task = await scheduler.readTask();
  assert.equal(task.tabId, 22);
});

test('弹窗发起时一个 LinkedIn 标签页都找不到，任务如实标记为 STOPPED', async () => {
  const stub = createChromeStub({ steps: {} });
  stub.chrome.tabs.query = async () => [];
  const scheduler = await loadScheduler(stub);

  const state = await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, {});
  assert.equal(state.status, 'STOPPED');
  assert.equal(stub.sent.length, 0);
});

/* ------------------------------------------------------------------ *
 * 任务二：自动搜索
 * ------------------------------------------------------------------ */

test('sanitizeKeyword 去控制字符、掐长度上限，空白视为未填写', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  assert.equal(scheduler.sanitizeKeyword('  质量经理  '), '质量经理');
  assert.equal(scheduler.sanitizeKeyword('   '), null);
  assert.equal(scheduler.sanitizeKeyword(''), null);
  assert.equal(scheduler.sanitizeKeyword(null), null);
  assert.equal(scheduler.sanitizeKeyword(42), null);
  assert.equal(scheduler.sanitizeKeyword(`a${String.fromCharCode(0)}b${String.fromCharCode(31)}c${String.fromCharCode(127)}d`), 'abcd');
  assert.equal(scheduler.sanitizeKeyword('x'.repeat(200)).length, scheduler.MAX_KEYWORD_LENGTH);
});

test('buildSearchUrl 只拼人物搜索结果页前缀，关键词按 URL 编码进 keywords 参数', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  const url = scheduler.buildSearchUrl('工业自动化');
  assert.equal(url, `${scheduler.SEARCH_URL_PREFIX}?keywords=${encodeURIComponent('工业自动化')}`);
  assert.ok(url.startsWith('https://www.linkedin.com/search/results/people/'));
  assert.equal(scheduler.buildSearchUrl(''), null);
  assert.equal(scheduler.buildSearchUrl(null), null);
  // 即便传入形似 URL 或资料页地址的字符串，也只会被当作关键词编码进查询参数，
  // 不会被当成导航目标——真正决定去哪的只有写死的 SEARCH_URL_PREFIX。
  const withUrlLikeKeyword = scheduler.buildSearchUrl('https://www.linkedin.com/in/someone/');
  assert.equal(withUrlLikeKeyword, `${scheduler.SEARCH_URL_PREFIX}?keywords=${encodeURIComponent('https://www.linkedin.com/in/someone/')}`);
});

test('搜索 Port 驱动按 STEPS 顺序下发，遇到 BLOCKED 立即停止并透出原始原因与 URL', async () => {
  const steps = Object.fromEntries(SEARCH_STEPS.map((step) => [step, ok({}, { currentUrl: `https://www.linkedin.com/search/results/people/?step=${step}` })]));
  steps.SEARCH_OPEN_LOCATIONS = {
    ok: false,
    status: 'BLOCKED',
    blockedReason: 'LOCATIONS_FILTER_NOT_FOUND',
    currentUrl: 'https://www.linkedin.com/search/results/people/?keywords=buyer',
    data: {},
  };
  const stub = createChromeStub({ steps });
  const scheduler = await loadScheduler(stub);

  const outcome = await scheduler.runSearchSteps(7, { query: 'buyer', location: 'Hamburg' });

  assert.equal(outcome.status, 'BLOCKED');
  assert.equal(outcome.failedStep, 'SEARCH_OPEN_LOCATIONS');
  assert.equal(outcome.blockedReason, 'LOCATIONS_FILTER_NOT_FOUND');
  assert.equal(outcome.currentUrl, 'https://www.linkedin.com/search/results/people/?keywords=buyer');
  assert.deepEqual(stub.portRequests.map((request) => request.message.step), SEARCH_STEPS.slice(0, 4));
});

test('搜索 Port 驱动全部 OK 时完整下发 STEPS 且保持顺序', async () => {
  const stub = createChromeStub({ steps: Object.fromEntries(SEARCH_STEPS.map((step) => [step, ok({ step })])) });
  const scheduler = await loadScheduler(stub);

  const outcome = await scheduler.runSearchSteps(7, {
    query: 'buyer', location: 'Hamburg', industry: 'Automotive', company: 'Nordwerk',
  });

  assert.deepEqual(Array.from(scheduler.SEARCH_STEPS), SEARCH_STEPS);
  assert.equal(outcome.status, 'OK');
  assert.equal(outcome.blockedReason, null);
  assert.equal(stub.portRequests.length, SEARCH_STEPS.length);
  assert.deepEqual(stub.portRequests.map((request) => request.message.step), SEARCH_STEPS);
});

test('搜索链开始前不在 /people/ 时先导航，已在 /people/ 时不重复导航', async () => {
  const handlers = Object.fromEntries(SEARCH_STEPS.map((step) => [step, ok({ step })]));
  handlers.DETECT_PAGE = ok({ pageType: 'SEARCH_RESULTS', loggedIn: true });

  const firstStub = createChromeStub({ steps: handlers });
  let firstUrl = 'https://www.linkedin.com/feed/';
  const firstUpdates = [];
  firstStub.chrome.tabs.get = async (id) => ({ id, url: firstUrl });
  firstStub.setUpdateHook(async (id, patch) => {
    firstUpdates.push({ id, patch });
    if (patch.url) firstUrl = patch.url;
  });
  const firstScheduler = await loadScheduler(firstStub);
  await firstScheduler.navigateToSearchThenRun(7, 'buyer', { location: 'Hamburg' });
  assert.equal(firstUpdates.filter(({ patch }) => typeof patch.url === 'string').length, 1);

  const secondStub = createChromeStub({ steps: handlers });
  let secondUrl = 'https://www.linkedin.com/search/results/people/?keywords=buyer';
  const secondUpdates = [];
  secondStub.chrome.tabs.get = async (id) => ({ id, url: secondUrl });
  secondStub.setUpdateHook(async (id, patch) => {
    secondUpdates.push({ id, patch });
    if (patch.url) secondUrl = patch.url;
  });
  const secondScheduler = await loadScheduler(secondStub);
  await secondScheduler.navigateToSearchThenRun(7, 'buyer', { location: 'Hamburg' });
  assert.equal(secondUpdates.filter(({ patch }) => typeof patch.url === 'string').length, 0);
});

test('AIVOYA_TASK_START 带关键词时，先把目标标签页导航到搜索结果页再进入既有采集循环', async () => {
  const cards = [{ profileUrl: 'https://www.linkedin.com/in/one/', fullName: '一号' }];
  const steps = listPageSteps(cards);
  const stub = createChromeStub(steps);
  const updateCalls = [];
  stub.setUpdateHook(async (id, patch) => { updateCalls.push({ id, patch }); });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1, keyword: '  质量经理  ' } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 300));

  const navigationCalls = updateCalls.filter((call) => typeof call.patch.url === 'string');
  assert.equal(navigationCalls.length, 1);
  assert.equal(navigationCalls[0].id, 7);
  assert.equal(navigationCalls[0].patch.url, `${scheduler.SEARCH_URL_PREFIX}?keywords=${encodeURIComponent('质量经理')}`);

  const state = await scheduler.projectState();
  assert.equal(state.status, 'COMPLETED');
  assert.equal(state.counts.completed, 1);
  assert.ok(state.log.some((entry) => entry.note?.includes('先自动搜索「质量经理」')));
});

test('AIVOYA_TASK_START 不带关键词时维持原行为：不导航，直接采集当前页面', async () => {
  const stub = createChromeStub({
    steps: { DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }), READ_PROFILE: ok({ profileUrl: 'https://www.linkedin.com/in/a/', fullName: 'A' }) },
  });
  const updateCalls = [];
  stub.setUpdateHook(async (id, patch) => { updateCalls.push({ id, patch }); });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.equal(updateCalls.filter((call) => typeof call.patch.url === 'string').length, 0, '没填关键词不应该发生任何标签页导航');
  const state = await scheduler.projectState();
  assert.equal(state.status, 'COMPLETED');
});

test('搜索意图变体按顺序执行，跨变体复用 seen 去重并回显每轮卡片与采集数', async () => {
  const one = { profileUrl: 'https://www.linkedin.com/in/one/', fullName: '一号' };
  const two = { profileUrl: 'https://www.linkedin.com/in/two/', fullName: '二号' };
  let activeQuery = null;
  let pageType = 'SEARCH_RESULTS';
  let currentProfile = null;
  let currentUrl = 'https://www.linkedin.com/feed/';
  const searchQueries = [];
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({
    variants: [
      { query: '原词', lang: 'zh', kind: 'ORIGINAL' },
      { query: 'expanded query', lang: 'en', kind: 'TRANSLATION' },
    ], degraded: false,
  }) });
  const stub = createChromeStub({
    fetchImpl,
    initialSession: { aivoyaBridge: { origin: 'http://127.0.0.1:3377/', sessionToken: 'bridge-session-token', sequence: 0 } },
    steps: {
      DETECT_PAGE: () => ok({ pageType, loggedIn: true }, { currentUrl }),
      SEARCH_TYPE_QUERY: (call, input) => ok({ query: input.query }),
      SEARCH_SUBMIT: () => ok({}),
      READ_RESULT_CARDS: () => ok({ cards: activeQuery === '原词' ? [one] : [one, two] }),
      OPEN_PROFILE: (call, input) => { pageType = 'PROFILE'; currentProfile = input.profileUrl; return ok({}); },
      READ_PROFILE: () => { const record = currentProfile === two.profileUrl ? two : one; return ok(record); },
      GO_BACK: () => { pageType = 'SEARCH_RESULTS'; return ok({}); },
      NEXT_RESULTS_PAGE: () => ok({ hasNext: false }),
    },
  });
  stub.chrome.tabs.get = async (id) => ({ id, url: currentUrl });
  stub.setUpdateHook(async (id, patch) => {
    if (!patch.url) return;
    currentUrl = patch.url;
    pageType = 'SEARCH_RESULTS';
    activeQuery = keywordOf(patch.url);
    searchQueries.push(activeQuery);
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 2, keyword: '原词' } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED');

  assert.deepEqual(searchQueries, ['原词', 'expanded query']);
  assert.equal(state.counts.completed, 2);
  assert.equal(state.visitedProfiles, 2);
  assert.deepEqual(state.searchRounds, [
    { query: '原词', lang: 'zh', kind: 'ORIGINAL', cardsRead: 1, collected: 1 },
    { query: 'expanded query', lang: 'en', kind: 'TRANSLATION', cardsRead: 2, collected: 1 },
  ]);
});

test('达到目标数量后不再切换下一个检索词', async () => {
  const searchNavigations = [];
  let pageType = 'SEARCH_RESULTS';
  const stub = createChromeStub({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ variants: [
      { query: '原词', lang: 'zh', kind: 'ORIGINAL' },
      { query: 'second query', lang: 'en', kind: 'RELATED' },
    ], degraded: false }) }),
    initialSession: { aivoyaBridge: { origin: 'http://127.0.0.1:3377/', sessionToken: 'bridge-session-token', sequence: 0 } },
    steps: {
      DETECT_PAGE: () => ok({ pageType, loggedIn: true }),
      SEARCH_TYPE_QUERY: () => ok({}),
      SEARCH_SUBMIT: ok({}),
      READ_RESULT_CARDS: ok({ cards: [{ profileUrl: 'https://www.linkedin.com/in/only/', fullName: '唯一' }] }),
      OPEN_PROFILE: () => { pageType = 'PROFILE'; return ok({}); },
      READ_PROFILE: ok({ profileUrl: 'https://www.linkedin.com/in/only/', fullName: '唯一' }),
    },
  });
  // 检索词由导航 URL 决定，所以「换没换词」看的是有没有第二次跳搜索结果页。
  stub.setUpdateHook(async (id, patch) => { if (patch.url) searchNavigations.push(keywordOf(patch.url)); });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1, keyword: '原词' } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED');

  assert.deepEqual(searchNavigations, ['原词'], '达到目标后不得再跳到第二个检索词');
  assert.equal(state.counts.completed, 1);
  assert.equal(state.searchRounds.length, 1);
  assert.equal(state.searchRounds[0].query, '原词');
});

test('模型不可用时仍由原词和真实结果反馈继续扩展，并回显两路来源', async () => {
  const one = { profileUrl: 'https://www.linkedin.com/in/one/', fullName: '一号', currentTitle: '采购经理', currentCompany: '真实公司' };
  const two = { profileUrl: 'https://www.linkedin.com/in/two/', fullName: '二号', currentTitle: null, currentCompany: null };
  let activeQuery = null;
  let pageType = 'SEARCH_RESULTS';
  let currentUrl = 'https://www.linkedin.com/feed/';
  const searchQueries = [];
  const stub = createChromeStub({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({
      variants: [{ query: '原词', lang: 'zh', kind: 'ORIGINAL' }], degraded: true, reason: 'LLM_TIMEOUT', activeSources: ['A'], activeSourceCount: 1,
    }) }),
    initialSession: { aivoyaBridge: { origin: 'http://127.0.0.1:3377/', sessionToken: 'bridge-session-token', sequence: 0 } },
    steps: {
      DETECT_PAGE: () => ok({ pageType, loggedIn: true }, { currentUrl }),
      SEARCH_TYPE_QUERY: (call, input) => ok({ query: input.query }),
      SEARCH_SUBMIT: ok({}),
      READ_RESULT_CARDS: () => ok({ cards: activeQuery === '原词' ? [one] : [two] }),
      OPEN_PROFILE: (call, input) => { pageType = 'PROFILE'; return ok({ profileUrl: input.profileUrl }); },
      READ_PROFILE: (call) => ok(call === 0 ? one : two),
      GO_BACK: () => { pageType = 'SEARCH_RESULTS'; return ok({}); },
      NEXT_RESULTS_PAGE: () => ok({ hasNext: false }),
    },
  });
  stub.chrome.tabs.get = async (id) => ({ id, url: currentUrl });
  stub.setUpdateHook(async (id, patch) => {
    if (!patch.url) return;
    currentUrl = patch.url;
    pageType = 'SEARCH_RESULTS';
    activeQuery = keywordOf(patch.url);
    searchQueries.push(activeQuery);
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 2, keyword: '原词' } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED');

  assert.deepEqual(searchQueries, ['原词', '采购经理']);
  assert.equal(state.searchIntent.degraded, true);
  assert.deepEqual(state.searchIntent.activeSources, ['A', 'C']);
  assert.equal(state.searchIntent.activeSourceCount, 2);
  assert.deepEqual(state.searchVariants.map((variant) => variant.kind), ['ORIGINAL', 'FEEDBACK', 'FEEDBACK']);
  assert.deepEqual(state.searchRounds.map((round) => ({ query: round.query, kind: round.kind })), [
    { query: '原词', kind: 'ORIGINAL' },
    { query: '采购经理', kind: 'FEEDBACK' },
  ]);
});

test('检索词总数超过八个时按上限截断', async () => {
  let activeQuery = null;
  let pageType = 'SEARCH_RESULTS';
  const modelVariants = Array.from({ length: 12 }, (_, index) => ({ query: `模型词${index + 1}`, lang: 'zh', kind: 'RELATED' }));
  const cards = [1, 2, 3].map((index) => ({ profileUrl: `https://www.linkedin.com/in/${index}/`, fullName: `候选${index}`, currentTitle: `职位${index}`, currentCompany: `公司${index}` }));
  const stub = createChromeStub({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ variants: modelVariants, degraded: false }) }),
    initialSession: { aivoyaBridge: { origin: 'http://127.0.0.1:3377/', sessionToken: 'bridge-session-token', sequence: 0 } },
    steps: {
      DETECT_PAGE: () => ok({ pageType, loggedIn: true }),
      SEARCH_TYPE_QUERY: (call, input) => ok({ query: input.query }),
      SEARCH_SUBMIT: ok({}),
      READ_RESULT_CARDS: () => ok({ cards: activeQuery === '原词' ? cards : [] }),
      NEXT_RESULTS_PAGE: () => ok({ hasNext: false }),
    },
  });
  stub.setUpdateHook(async (id, patch) => {
    if (!patch.url) return;
    pageType = 'SEARCH_RESULTS';
    activeQuery = keywordOf(patch.url);
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 4, keyword: '原词' } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED');

  assert.equal(state.searchVariants.length, 8);
  assert.equal(new Set(state.searchVariants.map((variant) => variant.query.trim().toLocaleLowerCase('zh-CN'))).size, 8);
  assert.equal(state.searchVariants.filter((variant) => variant.kind === 'FEEDBACK').length, 3);
});

test('多个检索词命中的候选优先开资料页，同次数保持首次结果顺序', async () => {
  const high = { profileUrl: 'https://www.linkedin.com/in/high/', fullName: '高命中' };
  const low = { profileUrl: 'https://www.linkedin.com/in/low/', fullName: '低命中' };
  const third = { profileUrl: 'https://www.linkedin.com/in/third/', fullName: '第三位' };
  let activeQuery = null;
  let pageType = 'SEARCH_RESULTS';
  let currentProfile = null;
  const opened = [];
  const stub = createChromeStub({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ variants: [
      { query: '原词', lang: 'zh', kind: 'ORIGINAL' },
      { query: '第二词', lang: 'zh', kind: 'RELATED' },
    ], degraded: false }) }),
    initialSession: { aivoyaBridge: { origin: 'http://127.0.0.1:3377/', sessionToken: 'bridge-session-token', sequence: 0 } },
    steps: {
      DETECT_PAGE: () => ok({ pageType, loggedIn: true }),
      SEARCH_TYPE_QUERY: (call, input) => ok({ query: input.query }),
      SEARCH_SUBMIT: ok({}),
      // 第一轮故意把「低命中」排在「高命中」前面：插入顺序与命中次数顺序必须不一致，
      // 否则排序是不是被摘掉都看不出来（原夹具两者恰好一致，把排序整个删掉也不转红）。
      READ_RESULT_CARDS: () => ok({ cards: activeQuery === '原词' ? [low, high] : [high, third] }),
      OPEN_PROFILE: (call, input) => { pageType = 'PROFILE'; currentProfile = input.profileUrl; opened.push(input.profileUrl); return ok({}); },
      READ_PROFILE: () => ok(currentProfile === high.profileUrl ? high : currentProfile === low.profileUrl ? low : third),
      GO_BACK: () => { pageType = 'SEARCH_RESULTS'; return ok({}); },
      NEXT_RESULTS_PAGE: () => ok({ hasNext: false }),
    },
  });
  stub.setUpdateHook(async (id, patch) => {
    if (!patch.url) return;
    pageType = 'SEARCH_RESULTS';
    activeQuery = keywordOf(patch.url);
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 3, keyword: '原词' } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED');

  assert.deepEqual(opened, [high.profileUrl, low.profileUrl, third.profileUrl]);
  assert.deepEqual(state.searchHitCounts, { [high.profileUrl]: 2, [low.profileUrl]: 1, [third.profileUrl]: 1 });
});

/* ------------------------------------------------------------------ *
 * 任务一：独立弹窗窗口的开关与生命周期
 * ------------------------------------------------------------------ */

test('打开/聚焦弹窗：已经开着的就聚焦，不叠出第二个', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  const first = await scheduler.openOrFocusPopupWindow();
  assert.equal(typeof first, 'number');
  assert.equal(stub.windowsMap.get(first).url, 'chrome-extension://ext-id/sidepanel.html');
  assert.equal(stub.windowsMap.get(first).type, 'popup');
  assert.equal(stub.windowsMap.get(first).width, scheduler.DEFAULT_POPUP_WIDTH);
  assert.equal(stub.windowsMap.get(first).height, scheduler.DEFAULT_POPUP_HEIGHT);
  assert.equal(stub.windowsMap.get(first).left, 100 + 1400 - scheduler.DEFAULT_POPUP_WIDTH - scheduler.POPUP_DOCK_RIGHT_MARGIN_PX);
  assert.equal(stub.windowsMap.get(first).top, 50 + scheduler.POPUP_DOCK_TOP_OFFSET_PX);
  assert.deepEqual(stub.windowUpdateCalls, [{
    id: first,
    patch: {
      width: scheduler.DEFAULT_POPUP_WIDTH,
      height: scheduler.DEFAULT_POPUP_HEIGHT,
      left: 100 + 1400 - scheduler.DEFAULT_POPUP_WIDTH - scheduler.POPUP_DOCK_RIGHT_MARGIN_PX,
      top: 50 + scheduler.POPUP_DOCK_TOP_OFFSET_PX,
    },
  }], 'Edge 忽略 create bounds，必须由 create 后的 update 应用最终 bounds');

  const second = await scheduler.openOrFocusPopupWindow();
  assert.equal(second, first, '已经开着的弹窗要被聚焦，不能叠出第二个');
  assert.equal(stub.windowsMap.size, 1);
});

test('弹窗尺寸被记住后，下次打开沿用同样的尺寸', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  await scheduler.rememberPopupWindowSize({ id: 999, width: 600, height: 1000 });
  assert.deepEqual(structuredClone(await scheduler.readPopupWindowSize()), { width: 600, height: 1000 });

  const opened = await scheduler.openOrFocusPopupWindow();
  assert.equal(stub.windowsMap.get(opened).width, 600);
  assert.equal(stub.windowsMap.get(opened).height, 1000);
});

test('弹窗被关闭后清掉记的窗口 id，下次打开会新建而不是聚焦一个不存在的窗口', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  const first = await scheduler.openOrFocusPopupWindow();
  assert.equal(stub.windowListeners.onRemoved.length, 1);
  stub.windowsMap.delete(first);
  stub.windowListeners.onRemoved[0](first);
  await new Promise((resolve) => setTimeout(resolve, 10));

  const second = await scheduler.openOrFocusPopupWindow();
  assert.notEqual(second, first);
});

test('拖拽调整弹窗尺寸和位置后 onBoundsChanged 记住同一个 storage 键里的新 bounds', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  const id = await scheduler.openOrFocusPopupWindow();
  assert.equal(stub.windowListeners.onBoundsChanged.length, 1);
  stub.windowListeners.onBoundsChanged[0]({ id, width: 500, height: 800, left: 777, top: 222 });
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.deepEqual(structuredClone(stub.local.get(scheduler.POPUP_WINDOW_SIZE_KEY)), { width: 500, height: 800, left: 777, top: 222 });
});

test('有记忆的位置时重新打开沿用用户拖拽位置；没有记忆时才按当前浏览器窗口右侧计算', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  await scheduler.rememberPopupWindowSize({ width: 500, height: 800, left: 777, top: 222 });
  const opened = await scheduler.openOrFocusPopupWindow();

  assert.deepEqual(
    { width: stub.windowsMap.get(opened).width, height: stub.windowsMap.get(opened).height, left: stub.windowsMap.get(opened).left, top: stub.windowsMap.get(opened).top },
    { width: 500, height: 800, left: 777, top: 222 },
  );
  assert.deepEqual(stub.windowGetCalls, []);
  assert.deepEqual(stub.lastFocusedCalls, []);
});

test('没有 sender 窗口时用 getLastFocused 的 normal 窗口计算，并由 update 应用 bounds', async () => {
  const stub = createChromeStub({ steps: {}, lastFocusedWindow: { left: -1920, top: 30, width: 1920, height: 1050 } });
  await loadScheduler(stub);

  stub.listeners.at(-1)({ type: 'AIVOYA_PANEL_POPOUT' }, { tab: { id: 7 } });
  await new Promise((resolve) => setTimeout(resolve, 30));
  const opened = [...stub.windowsMap.keys()][0];

  assert.deepEqual(stub.lastFocusedCalls, [{ windowTypes: ['normal'] }]);
  assert.deepEqual(stub.windowUpdateCalls.at(-1), {
    id: opened,
    patch: { width: 440, height: 900, left: -464, top: 110 },
  });
  assert.deepEqual(
    { left: stub.windowsMap.get(opened).left, top: stub.windowsMap.get(opened).top, width: stub.windowsMap.get(opened).width, height: stub.windowsMap.get(opened).height },
    { left: -464, top: 110, width: 440, height: 900 },
  );
});

test('锚定窗口和 getLastFocused 都拿不到时不传 left/top，但仍由 update 应用尺寸', async () => {
  const stub = createChromeStub({ steps: {}, lastFocusedWindow: null });
  const scheduler = await loadScheduler(stub);

  const opened = await scheduler.openOrFocusPopupWindow(404);
  const update = stub.windowUpdateCalls.at(-1);

  assert.deepEqual(stub.windowGetCalls, [404]);
  assert.deepEqual(stub.lastFocusedCalls, [{ windowTypes: ['normal'] }]);
  assert.equal(update.id, opened);
  assert.deepEqual(update.patch, { width: 440, height: 900 });
  assert.equal(Object.hasOwn(update.patch, 'left'), false);
  assert.equal(Object.hasOwn(update.patch, 'top'), false);
  assert.equal(stub.windowsMap.get(opened).width, 440);
  assert.equal(stub.windowsMap.get(opened).height, 900);
});

/* ------------------------------------------------------------------ *
 * 图标点击行为矩阵（三行）：
 *   1. aivoyaPanelHost === popup → 聚焦/重开独立弹窗
 *   2. 当前标签页是 LinkedIn → 向页面发 AIVOYA_PANEL_TOGGLE
 *   3. 当前标签页不是 LinkedIn → 打开一个新的 LinkedIn 标签页
 * ------------------------------------------------------------------ */

test('handleActionClick：面板挂在 popup 时点图标，聚焦/重开独立弹窗，不切换页面面板', async () => {
  const stub = createChromeStub({
    steps: {},
    windows: [{ id: 42, left: -1920, top: 30, width: 1920, height: 1050 }],
  });
  const scheduler = await loadScheduler(stub);
  await stub.chrome.storage.local.set({ [scheduler.PANEL_HOST_KEY]: 'popup' });
  const sentMessages = [];
  stub.chrome.tabs.sendMessage = async (id, message) => { sentMessages.push({ id, message }); };

  await scheduler.handleActionClick({ id: 7, windowId: 42, url: 'https://www.linkedin.com/feed/' });

  assert.equal(stub.windowsMap.size, 2);
  const popupId = [...stub.windowsMap.keys()].find((id) => id !== 42);
  assert.deepEqual(stub.windowGetCalls, [42], 'popup 分支要把当前标签页的 windowId 作为锚点');
  assert.deepEqual(stub.windowsMap.get(popupId), {
    id: popupId,
    url: 'chrome-extension://ext-id/sidepanel.html',
    type: 'popup',
    width: 440,
    height: 900,
    left: -464,
    top: 110,
    focused: true,
  });
  assert.deepEqual(structuredClone(sentMessages), []);
});

test('handleActionClick：LinkedIn 标签页上点图标，向页面发送面板开关消息，不开弹窗', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);
  const sentMessages = [];
  stub.chrome.tabs.sendMessage = async (id, message) => { sentMessages.push({ id, message }); };

  await scheduler.handleActionClick({ id: 7, url: 'https://www.linkedin.com/in/someone/' });

  assert.deepEqual(structuredClone(sentMessages), [{ id: 7, message: { type: 'AIVOYA_PANEL_TOGGLE' } }]);
  assert.equal(stub.windowsMap.size, 0, '图标点击不该开弹窗——弹窗只能从面板头部的「弹出到独立窗口」按钮触达');
});

test('handleActionClick：当前标签页不是 LinkedIn 时打开一个新的 LinkedIn 标签页，不发消息、不开弹窗', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);
  const createCalls = [];
  stub.chrome.tabs.create = async (opts) => { createCalls.push(opts); return { id: 999 }; };
  const sentMessages = [];
  stub.chrome.tabs.sendMessage = async (id, message) => { sentMessages.push({ id, message }); };

  await scheduler.handleActionClick({ id: 3, url: 'https://example.com/' });

  assert.deepEqual(structuredClone(createCalls), [{ url: 'https://www.linkedin.com/feed/' }]);
  assert.equal(sentMessages.length, 0, '不是 LinkedIn 标签页时不该发消息');
  assert.equal(stub.windowsMap.size, 0);
});

test('点击扩展工具栏图标时把当前标签页交给 handleActionClick 路由', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);
  assert.equal(stub.actionListeners.length, 1);
  const sentMessages = [];
  stub.chrome.tabs.sendMessage = async (id, message) => { sentMessages.push({ id, message }); };

  await stub.actionListeners[0]({ id: 7, url: 'https://www.linkedin.com/feed/' });
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.deepEqual(structuredClone(sentMessages), [{ id: 7, message: { type: 'AIVOYA_PANEL_TOGGLE' } }]);
});

test('旧版残留的 aivoyaLayoutMode 存储值被完全忽略：不影响图标点击行为，也不会自动开弹窗', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);
  // 模拟升级前装过旧版扩展、storage 里还留着当时选的「方向四 · 独立弹窗」。
  await stub.chrome.storage.local.set({ aivoyaLayoutMode: 'POPUP' });
  const sentMessages = [];
  stub.chrome.tabs.sendMessage = async (id, message) => { sentMessages.push({ id, message }); };

  await scheduler.handleActionClick({ id: 7, url: 'https://www.linkedin.com/feed/' });

  assert.deepEqual(structuredClone(sentMessages), [{ id: 7, message: { type: 'AIVOYA_PANEL_TOGGLE' } }]);
  assert.equal(stub.windowsMap.size, 0, '旧值是 POPUP 也不该被读取或触发弹窗');
});

/* ------------------------------------------------------------------ *
 * 弹出到独立窗口 / 收回到页面：页面内面板与独立弹窗互相可达
 * ------------------------------------------------------------------ */

test('handlePanelPopout：开/聚焦弹窗，并把面板状态写成挂在 popup、页面内隐藏', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  await scheduler.handlePanelPopout();

  assert.equal(stub.windowsMap.size, 1);
  assert.equal(stub.local.get(scheduler.PANEL_HOST_KEY), 'popup');
  assert.equal(stub.local.get(scheduler.PANEL_VISIBLE_KEY), false);
});

test('runtime 消息路由：AIVOYA_PANEL_POPOUT 进入专用分支，并完整留下弹出与 storage trace', async () => {
  const stub = createChromeStub({
    steps: {},
    windows: [{ id: 42, left: -1920, top: 30, width: 1920, height: 1050 }],
  });
  const scheduler = await loadScheduler(stub);
  const listener = stub.listeners.at(-1);

  listener({ type: 'AIVOYA_PANEL_POPOUT' }, { tab: { id: 7, windowId: 42 } });
  await new Promise((resolve) => setTimeout(resolve, 30));

  const stages = (stub.session.get('aivoyaDiagnostics') ?? []).map((entry) => entry.stage);
  assert.ok(stages.includes('PANEL_POPOUT_MESSAGE_RECEIVED'));
  assert.ok(stages.includes('POPUP_WINDOW_OPEN_STARTED'));
  assert.ok(stages.includes('POPUP_WINDOW_OPEN_FINISHED'));
  const boundsTrace = (stub.session.get('aivoyaDiagnostics') ?? []).find((entry) => entry.stage === 'POPUP_WINDOW_BOUNDS_APPLIED');
  assert.deepEqual(boundsTrace.bounds, { width: 440, height: 900, left: -464, top: 110 });
  assert.deepEqual(stub.windowGetCalls, [42]);
  assert.ok(stages.includes('PANEL_STATE_WRITE_STARTED'));
  assert.ok(stages.includes('PANEL_STATE_WRITE_FINISHED'));
  assert.equal(stub.local.get(scheduler.PANEL_HOST_KEY), 'popup');
  assert.equal(stub.local.get(scheduler.PANEL_VISIBLE_KEY), false);
});

test('handlePanelRetract：关掉弹窗，面板状态收回页面、页面内面板重新可见', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);
  await scheduler.handlePanelPopout();
  assert.equal(stub.windowsMap.size, 1);

  await scheduler.handlePanelRetract();

  assert.equal(stub.windowsMap.size, 0, '收回要关掉弹窗窗口');
  assert.equal(stub.local.get(scheduler.PANEL_HOST_KEY), 'page');
  assert.equal(stub.local.get(scheduler.PANEL_VISIBLE_KEY), true);
});

test('用户直接点弹窗的 × 关闭：与「收回到页面」按钮效果完全等价', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);
  await scheduler.handlePanelPopout();
  const windowId = [...stub.windowsMap.keys()][0];

  // 不经过 handlePanelRetract，直接模拟用户点窗口 ×：onRemoved 触发，不调用 windows.remove。
  stub.windowsMap.delete(windowId);
  stub.windowListeners.onRemoved.forEach((fn) => fn(windowId));
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(stub.local.get(scheduler.PANEL_HOST_KEY), 'page');
  assert.equal(stub.local.get(scheduler.PANEL_VISIBLE_KEY), true);
});

test('handlePanelRetract：没有记到窗口 id（弹窗已经不存在）时直接兜底收尾，不报错', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  await scheduler.handlePanelRetract();

  assert.equal(stub.local.get(scheduler.PANEL_HOST_KEY), 'page');
  assert.equal(stub.local.get(scheduler.PANEL_VISIBLE_KEY), true);
});

test('弹出/收回可以来回多次，状态不会卡死在中间态', async () => {
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  await scheduler.handlePanelPopout();
  assert.equal(stub.windowsMap.size, 1);
  await scheduler.handlePanelRetract();
  assert.equal(stub.windowsMap.size, 0);

  await scheduler.handlePanelPopout();
  assert.equal(stub.windowsMap.size, 1);
  assert.equal(stub.local.get(scheduler.PANEL_VISIBLE_KEY), false);
  await scheduler.handlePanelRetract();
  assert.equal(stub.windowsMap.size, 0);
  assert.equal(stub.local.get(scheduler.PANEL_VISIBLE_KEY), true);
});

async function waitForTaskState(scheduler, predicate, timeoutMs = 1_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await scheduler.projectState();
    if (predicate(state)) return state;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return scheduler.projectState();
}

function failingListSteps(cards, { failure = 'read', successAt = -1 } = {}) {
  const steps = listPageSteps(cards);
  if (failure === 'open') {
    const openProfile = steps.steps.OPEN_PROFILE;
    steps.steps.OPEN_PROFILE = (call, input) => (call === successAt ? openProfile(call, input) : ok({}));
  }
  if (failure === 'read') {
    steps.steps.READ_PROFILE = (call, input) => call === successAt
      ? ok({ profileUrl: input?.profileUrl ?? cards[call]?.profileUrl, fullName: '成功资料' })
      : { ok: false, status: 'NO_MORE', blockedReason: null, data: {}, note: '读取失败' };
  }
  if (failure === 'save') {
    steps.steps.READ_PROFILE = () => ok({ profileUrl: 'not-a-profile-url', fullName: '保存被拒绝' });
  }
  return steps;
}

test('访问预算：达到 ceil(target×1.5) 后停止，且未达到时不会误报访问预算', async () => {
  const cards = Array.from({ length: 4 }, (_, index) => ({ profileUrl: `https://www.linkedin.com/in/visit-${index}/` }));
  const stub = createChromeStub(failingListSteps(cards));
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 2 } }, { tab: { id: 7 } });
  const exhausted = await waitForTaskState(scheduler, (state) => state.status === 'STOPPED');

  assert.equal(scheduler.PROFILE_VISIT_MULTIPLIER, 1.5);
  assert.equal(exhausted.visitedProfiles, 3);
  assert.equal(exhausted.stopReason, 'VISIT_BUDGET_EXHAUSTED');
  assert.equal(stub.sent.filter((item) => item.step === 'OPEN_PROFILE').length, 3);

  const notYetStub = createChromeStub(failingListSteps([
      { profileUrl: 'https://www.linkedin.com/in/visit-a/' },
      { profileUrl: 'https://www.linkedin.com/in/visit-b/' },
    ]));
  const notYetScheduler = await loadScheduler(notYetStub);
  await notYetScheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  const notYet = await waitForTaskState(notYetScheduler, (state) => state.status === 'COMPLETED');

  assert.equal(notYet.visitedProfiles, 2);
  assert.notEqual(notYet.stopReason, 'VISIT_BUDGET_EXHAUSTED');
  assert.equal(notYet.stopReason, 'NO_MORE_PAGES');
});

test('访问计数口径：打开成功但读取失败也计入 visitedProfiles', async () => {
  const cards = [{ profileUrl: 'https://www.linkedin.com/in/read-fail/' }, { profileUrl: 'https://www.linkedin.com/in/read-fail-2/' }];
  const stub = createChromeStub(failingListSteps(cards, { failure: 'read' }));
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED');

  assert.equal(state.visitedProfiles, 2);
  assert.equal(state.counts.failed, 2);
});

test('访问计数口径：打开后落点不是资料页也计入 visitedProfiles', async () => {
  const cards = [{ profileUrl: 'https://www.linkedin.com/in/not-profile/' }];
  const stub = createChromeStub(failingListSteps(cards, { failure: 'open' }));
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  // 落点不是资料页时会再按地址试一次并核对答话页面，比原来慢，等待窗口要放宽。
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED', 12_000);

  assert.equal(state.visitedProfiles, 1);
  assert.equal(state.counts.failed, 1);
});

test('访问计数口径：保存被拒绝也计入 visitedProfiles', async () => {
  const cards = [{ profileUrl: 'https://www.linkedin.com/in/save-rejected/' }];
  const stub = createChromeStub(failingListSteps(cards, { failure: 'save' }));
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED');

  assert.equal(state.visitedProfiles, 1);
  assert.equal(state.counts.failed, 1);
});

test('连续失败：第 5 次 ITEM 失败停止', async () => {
  const cards = Array.from({ length: 6 }, (_, index) => ({ profileUrl: `https://www.linkedin.com/in/failure-${index}/` }));
  const stub = createChromeStub(failingListSteps(cards));
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 10 } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'STOPPED');

  assert.equal(scheduler.CONSECUTIVE_FAILURE_LIMIT, 5);
  assert.equal(state.stopReason, 'CONSECUTIVE_FAILURES');
  assert.equal(state.consecutiveFailures, 5);
  assert.equal(state.visitedProfiles, 5);
});

test('连续失败：落点不是资料页这条路径也会累计并停止', async () => {
  // 与上一条的区别在失败路径：这里是 OPEN_PROFILE 落点不对（真机上被拦截、跳登录墙、
  // 跳 checkpoint 都是这个形态），不是 READ_PROFILE 读取失败。两条路径各有一处阈值判定，
  // 只测读取那条时，落点这条的停止判定删掉也不会转红。
  const cards = Array.from({ length: 6 }, (_, index) => ({ profileUrl: `https://www.linkedin.com/in/unlanded-${index}/` }));
  const stub = createChromeStub(failingListSteps(cards, { failure: 'open' }));
  const scheduler = await loadScheduler(stub);

  // targetCount 10 → 访问预算 15，远未触顶；卡片非空，空页计数不前进。
  // 五次连续失败是此处唯一可能生效的停止条件。
  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 10 } }, { tab: { id: 7 } });
  // 五位候选每一位都会多走一次「按地址导航并核对落点」，等待窗口要够装下全部五次。
  const state = await waitForTaskState(scheduler, (current) => current.status === 'STOPPED', 25_000);

  assert.equal(state.stopReason, 'CONSECUTIVE_FAILURES');
  assert.equal(state.consecutiveFailures, 5);
  assert.equal(state.visitedProfiles, 5);
  assert.equal(state.counts.failed, 5);
  assert.equal(state.counts.completed, 0);
  assert.equal(state.stopContext.lastFailureReason, '这一位没能打开，跳到下一位');
});

test('连续失败：中间成功入库会归零，不会被旧失败累计误停', async () => {
  const cards = Array.from({ length: 9 }, (_, index) => ({ profileUrl: `https://www.linkedin.com/in/reset-${index}/` }));
  const stub = createChromeStub(failingListSteps(cards, { failure: 'read', successAt: 4 }));
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 20 } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED');

  assert.equal(state.stopReason, 'NO_MORE_PAGES');
  assert.equal(state.counts.completed, 1);
  assert.equal(state.consecutiveFailures, 4);
  assert.equal(state.visitedProfiles, 9);
});

test('连续不可访问结果：连续 2 页停止并报告 NO_ACCESSIBLE_PROFILES', async () => {
  let nextPageCalls = 0;
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: ok({ pageType: 'SEARCH_RESULTS', loggedIn: true }),
      READ_RESULT_CARDS: ok({ cards: [], resultState: 'NO_ACCESSIBLE_PROFILES', resultDiagnostics: {
        anchorCount: 0, parsedCardCount: 0, mainTextLength: 2688, currentUrl: 'https://www.linkedin.com/search/results/people/?keywords=anonymous'
      } }),
      NEXT_RESULTS_PAGE: () => ok({ hasNext: ++nextPageCalls <= 2 }),
    },
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'STOPPED');

  assert.equal(scheduler.EMPTY_PAGE_LIMIT, 2);
  assert.equal(state.stopReason, 'NO_ACCESSIBLE_PROFILES');
  assert.equal(state.blockedReason, 'NO_ACCESSIBLE_PROFILES');
  assert.match(state.blockedLabel, /账号不可访问/u);
  assert.equal(state.consecutiveEmptyPages, 2);
  assert.equal(state.stopContext.diagnostics.anchorCount, 0);
  assert.equal(state.stopContext.diagnostics.parsedCardCount, 0);
  assert.equal(state.stopContext.diagnostics.mainTextLength, 2688);
  assert.equal(state.stopContext.diagnostics.currentUrl, 'https://www.linkedin.com/search/results/people/?keywords=anonymous');
  assert.equal(nextPageCalls, 1, '第一次不可访问页继续翻页，第二次达到 EMPTY_PAGE_LIMIT 后停止');
});

test('结果卡三态异常：PARSE_FAILED 与 NOT_READY 各自停止并保留完整诊断上下文', async () => {
  const diagnostic = {
    anchorCount: 1,
    parsedCardCount: 0,
    mainTextLength: 2048,
    currentUrl: 'https://www.linkedin.com/search/results/people/?keywords=diagnostic',
  };
  for (const reason of ['PARSE_FAILED', 'NOT_READY']) {
    const stub = createChromeStub({
      steps: {
        DETECT_PAGE: ok({ pageType: 'SEARCH_RESULTS', loggedIn: true }),
        READ_RESULT_CARDS: { ok: false, status: 'BLOCKED', blockedReason: reason, data: { resultDiagnostics: diagnostic } },
      },
    });
    const scheduler = await loadScheduler(stub);

    await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
    const state = await waitForTaskState(scheduler, (current) => current.status === 'BLOCKED');

    assert.equal(state.stopReason, reason);
    assert.equal(state.blockedReason, reason);
    assert.equal(state.stopContext.diagnostics.anchorCount, diagnostic.anchorCount);
    assert.equal(state.stopContext.diagnostics.parsedCardCount, diagnostic.parsedCardCount);
    assert.equal(state.stopContext.diagnostics.mainTextLength, diagnostic.mainTextLength);
    assert.equal(state.stopContext.diagnostics.currentUrl, diagnostic.currentUrl);
    assert.equal(stub.sent.filter((item) => item.step === 'NEXT_RESULTS_PAGE').length, 0);
    assert.ok(scheduler.STOP_REASONS.includes(reason));
    assert.notEqual(reason, 'BLOCKED');
  }
  const scheduler = await loadScheduler(createChromeStub());
  assert.ok(scheduler.STOP_REASONS.includes('NO_ACCESSIBLE_PROFILES'));
  assert.equal(new Set(scheduler.STOP_REASONS).size, 10, '三个结果页原因必须与既有七种停止原因并列且互不重名');
});

test('连续零卡片：单页为空后下一页有卡片则继续', async () => {
  let cardReads = 0;
  let nextPageCalls = 0;
  let pageType = 'SEARCH_RESULTS';
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: () => ok({ pageType, loggedIn: true }),
      READ_RESULT_CARDS: () => cardReads++ === 0
        ? ok({ cards: [] })
        : ok({ cards: [{ profileUrl: 'https://www.linkedin.com/in/after-empty/' }] }),
      NEXT_RESULTS_PAGE: () => ok({ hasNext: ++nextPageCalls === 1 }),
      OPEN_PROFILE: () => { pageType = 'PROFILE'; return ok({}); },
      READ_PROFILE: ok({ profileUrl: 'https://www.linkedin.com/in/after-empty/', fullName: '空页后成功' }),
      GO_BACK: () => { pageType = 'SEARCH_RESULTS'; return ok({}); },
    },
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED');

  assert.equal(state.stopReason, 'TARGET_REACHED');
  assert.equal(state.consecutiveEmptyPages, 0);
  assert.equal(state.counts.completed, 1);
});

test('翻到底时先把已聚齐的候选开完，不能带着队列直接停', async () => {
  // 真机上聚齐了 8 位候选，随后两页不可访问就整批丢掉、一个没打开。
  // 停止必须是最后手段：撞上空页上限时先换词，没词了先排空队列，最后才停。
  // 夹具必须带搜索变体：有变体时读完卡片是留在 NEXT_PAGE 攒候选，
  // 没变体则直接转 ITEM 边搜边采，队列在遇到空页前就空了，测不到这个缺陷。
  let cardReads = 0;
  let opened = 0;
  let pageType = 'SEARCH_RESULTS';
  const stub = createChromeStub({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ variants: [
      { query: '原词', lang: 'zh', kind: 'ORIGINAL' },
      { query: '第二个词', lang: 'zh', kind: 'RELATED' },
    ], degraded: false }) }),
    initialSession: { aivoyaBridge: { origin: 'http://127.0.0.1:3377/', sessionToken: 'bridge-session-token', sequence: 0 } },
    steps: {
      DETECT_PAGE: () => ok({ pageType, loggedIn: true }),
      READ_RESULT_CARDS: () => (cardReads++ === 0
        ? ok({ cards: [
          { profileUrl: 'https://www.linkedin.com/in/queued-one/' },
          { profileUrl: 'https://www.linkedin.com/in/queued-two/' },
        ] })
        : ok({ cards: [], resultState: 'NO_ACCESSIBLE_PROFILES' })),
      NEXT_RESULTS_PAGE: ok({ hasNext: true }),
      OPEN_PROFILE: () => { pageType = 'PROFILE'; return ok({}); },
      READ_PROFILE: () => { opened += 1; return ok({ profileUrl: `https://www.linkedin.com/in/queued-${opened}/`, fullName: `队列候选 ${opened}` }); },
      GO_BACK: () => { pageType = 'SEARCH_RESULTS'; return ok({}); },
    },
  });
  const scheduler = await loadScheduler(stub);

  // 目标定成 5，让「已发现候选够不够完成目标」那道提前分流不生效，
  // 必须真的走到空页上限这条路径上来。
  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5, keyword: '原词' } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'STOPPED' || current.status === 'COMPLETED');

  assert.equal(state.counts.completed, 2, '两位已进队列的候选必须被打开并入库，不能随停止一起丢掉');
  assert.deepEqual(state.queue ?? [], [], '停止时队列应该已经排空');
  assert.equal(state.stopReason, 'NO_ACCESSIBLE_PROFILES');
});

test('结果卡不在当前页面时改为按地址直接打开资料页，不算失败', async () => {
  // 真机：队列里的候选来自更早那个检索词的结果页，点击在当前 DOM 里找不到锚点，
  // 5 位候选全在 4 毫秒内失败，连续失败上限直接把任务停掉，入库 0 条。
  let pageType = 'SEARCH_RESULTS';
  let currentUrl = 'https://www.linkedin.com/search/results/people/?keywords=x';
  let pendingUrl = null;
  let cardReads = 0;
  const navigations = [];
  const stub = createChromeStub({
    steps: {
      // 真机现实：chrome.tabs.update 不等导航提交，旧页面还会先正常应答一次。
      // 夹具必须复现这一次「旧页面的应答」，否则测不出就绪门有没有核对答话页面。
      DETECT_PAGE: () => {
        const answer = ok({ pageType, loggedIn: true }, { currentUrl });
        if (pendingUrl) { currentUrl = pendingUrl; pageType = 'PROFILE'; pendingUrl = null; }
        return answer;
      },
      READ_RESULT_CARDS: () => (cardReads++ === 0
        ? ok({ cards: [{ profileUrl: 'https://www.linkedin.com/in/stale-card/' }] })
        : ok({ cards: [] })),
      NEXT_RESULTS_PAGE: ok({ hasNext: false }),
      // 卡片已经不在页面上：点击找不到锚点，页面仍停在列表页。
      OPEN_PROFILE: () => ({ ok: false, step: 'OPEN_PROFILE', status: 'BLOCKED', blockedReason: 'ANCHOR_NOT_FOUND', data: {} }),
      READ_PROFILE: ok({ profileUrl: 'https://www.linkedin.com/in/stale-card/', fullName: '按地址打开的候选' }),
      GO_BACK: () => { pageType = 'SEARCH_RESULTS'; currentUrl = 'https://www.linkedin.com/search/results/people/?keywords=x'; return ok({}); },
    },
  });
  // 直接导航到资料页地址时，落点才变成资料页——只有走了兜底这条路才读得到人。
  // 导航排队到 pendingUrl：下一次 DETECT_PAGE 仍然由旧页面应答，再下一次才是新页面。
  stub.setUpdateHook(async (_id, patch) => {
    if (typeof patch?.url === 'string') {
      navigations.push(patch.url);
      if (patch.url.includes('/in/')) pendingUrl = patch.url;
    }
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  const state = await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED' || current.status === 'STOPPED');

  assert.ok(navigations.includes('https://www.linkedin.com/in/stale-card/'), `点不到卡片时必须按地址导航过去，实际导航 ${JSON.stringify(navigations)}`);
  assert.equal(state.counts.completed, 1, '按地址打开后应当正常读取入库，不得记为失败');
  assert.equal(state.counts.failed, 0);
});

test('停止原因枚举：正常完成、无更多页、每日配额、阻断与三种预算异常分别透出', async () => {
  const targetStub = createChromeStub({
    steps: { DETECT_PAGE: ok({ pageType: 'PROFILE', loggedIn: true }), READ_PROFILE: ok({ profileUrl: 'https://www.linkedin.com/in/target/', fullName: '目标达成' }) },
  });
  const targetScheduler = await loadScheduler(targetStub);
  await targetScheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  assert.equal((await waitForTaskState(targetScheduler, (state) => state.status === 'COMPLETED')).stopReason, 'TARGET_REACHED');

  const noMoreStub = createChromeStub(failingListSteps([{ profileUrl: 'https://www.linkedin.com/in/no-more/' }], { failure: 'read' }));
  const noMoreScheduler = await loadScheduler(noMoreStub);
  await noMoreScheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 5 } }, { tab: { id: 7 } });
  assert.equal((await waitForTaskState(noMoreScheduler, (state) => state.status === 'COMPLETED')).stopReason, 'NO_MORE_PAGES');

  const quotaStub = createChromeStub({ steps: { DETECT_PAGE: ok({ pageType: 'SEARCH_RESULTS', loggedIn: true }) } });
  const quotaScheduler = await loadScheduler(quotaStub);
  await quotaStub.chrome.storage.local.set({ aivoyaDailyQuota: { date: quotaScheduler.localDateKey(), used: quotaScheduler.DAILY_PROFILE_QUOTA } });
  await quotaScheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  assert.equal((await quotaScheduler.projectState()).stopReason, 'DAILY_QUOTA');

  const blockedStub = createChromeStub({ steps: { DETECT_PAGE: { ok: false, status: 'BLOCKED', blockedReason: 'SECURITY_CHECK', data: {} } } });
  const blockedScheduler = await loadScheduler(blockedStub);
  await blockedScheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 1 } }, { tab: { id: 7 } });
  assert.equal((await waitForTaskState(blockedScheduler, (state) => state.status === 'BLOCKED')).stopReason, 'BLOCKED');
});

test('预算计数存储失败时保守降级、不抛异常，并保留诊断标记', async () => {
  const stub = createChromeStub({ storageFailures: { local: { get: true, set: true } } });
  const scheduler = await loadScheduler(stub);

  await assert.doesNotReject(() => scheduler.projectState());
  const task = await scheduler.readTask();
  assert.equal(task.budgetDegraded, true);
  assert.equal(task.budgetDegradedReason, 'TASK_STORAGE_READ_FAILED');
  assert.equal(scheduler.sanitizeKeyword('仍可执行其它调度功能'), '仍可执行其它调度功能');
});

test('找 LinkedIn 标签页时不得按 lastFocusedWindow 过滤（真机上它会排除掉当前窗口）', async () => {
  // 真机复现：chrome.tabs.query({ lastFocusedWindow: false }) 的语义是「只要不在
  // 最后聚焦窗口里的标签」，不是「不限定窗口」。用户正在看的那个 LinkedIn 页面
  // 恰恰就在聚焦窗口里，于是被整个排除，任务启动时直接报「找不到 LinkedIn 标签页」。
  const stub = createChromeStub({ steps: {} });
  const scheduler = await loadScheduler(stub);

  const resolved = await scheduler.resolveLinkedInTabId();
  assert.equal(resolved, 7, '聚焦窗口里的 LinkedIn 标签必须能被找到');

  // 同时锁住调用形状：查询条件里不允许出现 lastFocusedWindow。
  const seen = [];
  const originalQuery = stub.chrome.tabs.query;
  stub.chrome.tabs.query = async (criteria = {}) => { seen.push(criteria); return originalQuery(criteria); };
  await scheduler.resolveLinkedInTabId();
  stub.chrome.tabs.query = originalQuery;
  assert.ok(seen.length > 0, '应当查询过标签页');
  for (const criteria of seen) {
    assert.ok(!('lastFocusedWindow' in criteria), `查询条件不应包含 lastFocusedWindow，实际 ${JSON.stringify(criteria)}`);
  }
});

test('导航后搜索链接收端没就绪时必须阻断，不能带着断开的桥往下跑第一步', async () => {
  // 真机复现：settle() 探的是 collector-content 的 AIVOYA_EXEC_STEP，它第一次就通了；
  // 但搜索链的接收端在 search-content，是另一次独立注册。导航后两者之间有真实时间差，
  // 结果第一步 SEARCH_FOCUS_GLOBAL 在 719ms 处直接报 CONTENT_BRIDGE_UNAVAILABLE。
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: () => ({ ok: true, step: 'DETECT_PAGE', status: 'OK', pageType: 'SEARCH_RESULTS', data: {} }),
      SEARCH_PING: () => { throw new Error('search-content 尚未注册'); },
    },
  });
  const scheduler = await loadScheduler(stub);

  const ready = await scheduler.settleSearchBridge(7);
  assert.equal(ready, false, '接收端没注册时不得报告就绪');

  // 探针失败后不允许再下发任何搜索步骤。
  const searchStepsSent = stub.sent.filter((item) => String(item.step).startsWith('SEARCH_') && item.step !== 'SEARCH_PING');
  assert.deepEqual(searchStepsSent, [], `探针失败后不应下发搜索步骤，实际 ${JSON.stringify(searchStepsSent)}`);
});

test('搜索链接收端没就绪时，带关键词启动必须停在阻断，不下发第一步', async () => {
  // 上一条只验了探针函数本身；这条走完整启动路径，锁住「调用方真的会因为探针失败而停」。
  // 少了这条，把就绪门整个摘掉也不会有任何测试转红。
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: () => ({ ok: true, step: 'DETECT_PAGE', status: 'OK', pageType: 'SEARCH_RESULTS', data: {} }),
      SEARCH_PING: () => { throw new Error('search-content 尚未注册'); },
    },
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage(
    { type: 'AIVOYA_TASK_START', input: { keyword: '灭蚊器', targetCount: 3 } },
    {}
  );
  // 就绪探针要跑满 SETTLE_ATTEMPTS × SETTLE_RETRY_MS（约 2.8 秒），默认 1 秒等待器不够。
  const state = await waitForTaskState(scheduler, (current) => current.status === 'BLOCKED' && Boolean(current.blockedReason), 8_000);

  assert.equal(state.blockedReason, 'CONTENT_BRIDGE_UNAVAILABLE');
  const sentSearchSteps = stub.sent.filter((item) => String(item.step).startsWith('SEARCH_') && item.step !== 'SEARCH_PING');
  assert.deepEqual(sentSearchSteps, [], `探针失败后不得下发任何搜索步骤，实际 ${JSON.stringify(sentSearchSteps)}`);
});

test('没要求的筛选不下发：只给关键词时不去碰地点与所有筛选条件', async () => {
  // 真机实测：面板只有关键词和数量，搜索链却无条件跑完十步，在结果页上找不到
  // 「Locations」按钮，于是整个任务停在 LOCATIONS_FILTER_NOT_FOUND。
  // 没要求的筛选不该动它的 UI，它的缺失更不该变成阻断。
  const stub = createChromeStub({});
  const scheduler = await loadScheduler(stub);

  assert.deepEqual(
    [...scheduler.searchStepsFor({ query: '灭蚊器' })],
    ['SEARCH_FOCUS_GLOBAL', 'SEARCH_TYPE_QUERY', 'SEARCH_SUBMIT']
  );
  assert.deepEqual(
    [...scheduler.searchStepsFor({ query: '灭蚊器', location: '  ' })],
    ['SEARCH_FOCUS_GLOBAL', 'SEARCH_TYPE_QUERY', 'SEARCH_SUBMIT'],
    '空白字符串不算填了地点'
  );
  assert.deepEqual(
    [...scheduler.searchStepsFor({ query: '灭蚊器', location: '墨西哥' })],
    ['SEARCH_FOCUS_GLOBAL', 'SEARCH_TYPE_QUERY', 'SEARCH_SUBMIT', 'SEARCH_OPEN_LOCATIONS', 'SEARCH_TYPE_LOCATION', 'SEARCH_SELECT_LOCATION']
  );
  // 行业与公司共用「所有筛选条件」弹层：只填其中一个也要开弹层并点显示结果，
  // 但不该顺手去设另一个。
  assert.deepEqual(
    [...scheduler.searchStepsFor({ query: '灭蚊器', industry: '制造业' })],
    ['SEARCH_FOCUS_GLOBAL', 'SEARCH_TYPE_QUERY', 'SEARCH_SUBMIT', 'SEARCH_OPEN_ALL_FILTERS', 'SEARCH_SET_INDUSTRY', 'SEARCH_APPLY_FILTERS']
  );
  // 裁剪出来的每一步都必须在契约清单里，不能凭空造动作。
  for (const step of scheduler.searchStepsFor({ query: 'x', location: 'a', industry: 'b', company: 'c' })) {
    assert.ok([...scheduler.SEARCH_STEPS].includes(step), `${step} 不在 SEARCH_STEPS 契约里`);
  }

  // 页面已经是该检索词的结果页时，不再去搜索框重打一遍：拿到的是同一页，
  // 却多出一整类失败面（真机上就栽在 SEARCH_TYPE_QUERY 的 VALUE_NOT_REFLECTED）。
  assert.deepEqual(
    [...scheduler.searchStepsFor({ query: '灭蚊器', queryAlreadyApplied: true })],
    [],
    '检索词已经生效时不该再有任何输入动作'
  );
  assert.deepEqual(
    [...scheduler.searchStepsFor({ query: '灭蚊器', queryAlreadyApplied: true, location: '墨西哥' })],
    ['SEARCH_OPEN_LOCATIONS', 'SEARCH_TYPE_LOCATION', 'SEARCH_SELECT_LOCATION'],
    '跳过打字不影响筛选步骤'
  );
});

test('检索词已由导航生效时，整轮不再下发搜索框输入动作', async () => {
  // 上一条只测了规划函数；这条走完整路径，锁住调用方真的把「已生效」传下去了。
  const stub = createChromeStub({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ variants: [
      { query: '原词', lang: 'zh', kind: 'ORIGINAL' },
    ], degraded: false }) }),
    initialSession: { aivoyaBridge: { origin: 'http://127.0.0.1:3377/', sessionToken: 'bridge-session-token', sequence: 0 } },
    steps: {
      DETECT_PAGE: () => ok({ pageType: 'SEARCH_RESULTS', loggedIn: true }),
      SEARCH_FOCUS_GLOBAL: ok({}),
      SEARCH_TYPE_QUERY: ok({}),
      SEARCH_SUBMIT: ok({}),
      READ_RESULT_CARDS: ok({ cards: [] }),
      NEXT_RESULTS_PAGE: () => ok({ hasNext: false }),
    },
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage({ type: 'AIVOYA_TASK_START', input: { targetCount: 2, keyword: '原词' } }, { tab: { id: 7 } });
  await waitForTaskState(scheduler, (current) => current.status === 'COMPLETED', 12_000);

  const typed = stub.sent.filter((item) => ['SEARCH_FOCUS_GLOBAL', 'SEARCH_TYPE_QUERY', 'SEARCH_SUBMIT'].includes(item.step));
  assert.deepEqual(typed, [], `导航已经带上检索词时不得再下发输入动作，实际 ${JSON.stringify(typed)}`);
});

test('搜索链就绪探针必须核对答话页面，旧页面的应答不算就绪', async () => {
  // 真机复现：chrome.tabs.update 不等导航提交，旧的 /feed/ 页还在正常应答。
  // 探针 5ms 就报「就绪」，569ms 后第一步撞上被销毁的旧脚本，报连接断开。
  // 只看「答不答」的探针探的是即将消失的那个页面。
  const stub = createChromeStub({
    steps: {
      SEARCH_PING: () => ({
        ok: true, step: 'SEARCH_PING', status: 'OK', blockedReason: null,
        currentUrl: 'https://www.linkedin.com/feed/', data: { ready: true },
      }),
    },
  });
  const scheduler = await loadScheduler(stub);

  const ready = await scheduler.settleSearchBridge(7, (href) => String(href).includes('/search/results/people/'));
  assert.equal(ready, false, '答话的还是导航前的旧页面，不得报告就绪');
});

test('就绪探针答的是上一个检索词的结果页时必须阻断，不能当成已就绪', async () => {
  // 真机 trace：换检索词时旧页和新页都是人物搜索结果页，只判「是不是搜索结果页」
  // 会被旧页骗过去——探针 14ms 就报就绪，800ms 后第一步撞上被导航销毁的旧脚本。
  // 判据必须精确到这一轮的检索词本身。
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: () => ({ ok: true, step: 'DETECT_PAGE', status: 'OK', pageType: 'SEARCH_RESULTS', data: {} }),
      // 答话的始终是上一个检索词的结果页：它同样是人物搜索结果页。
      SEARCH_PING: () => ({
        ok: true, step: 'SEARCH_PING', status: 'OK', blockedReason: null,
        currentUrl: 'https://www.linkedin.com/search/results/people/?keywords=%E4%B8%8A%E4%B8%80%E4%B8%AA%E8%AF%8D',
        data: { ready: true },
      }),
    },
  });
  const scheduler = await loadScheduler(stub);

  await scheduler.handleTaskMessage(
    { type: 'AIVOYA_TASK_START', input: { keyword: '这一个词', targetCount: 3 } },
    {}
  );
  const state = await waitForTaskState(scheduler, (current) => current.status === 'BLOCKED' && Boolean(current.blockedReason), 12_000);

  assert.equal(state.blockedReason, 'CONTENT_BRIDGE_UNAVAILABLE');
  const sentSearchSteps = stub.sent.filter((item) => String(item.step).startsWith('SEARCH_') && item.step !== 'SEARCH_PING');
  assert.deepEqual(sentSearchSteps, [], `答话页面不是本轮目标时不得下发搜索步骤，实际 ${JSON.stringify(sentSearchSteps)}`);
});

test('搜索链就绪探针必须走 Port，不能走一次性消息通道', async () => {
  // 同一个错误犯过两次：原代码的 settle() 探 collector-content，我的第一版探针探
  // search-content 的 onMessage——而 runSearchSteps 从头到尾用的是 execStepViaPort。
  // 探针只要退回 sendMessage，这条就转红。
  const stub = createChromeStub({
    steps: {
      DETECT_PAGE: () => ({ ok: true, step: 'DETECT_PAGE', status: 'OK', pageType: 'SEARCH_RESULTS', data: {} }),
    },
  });
  const scheduler = await loadScheduler(stub);

  const ready = await scheduler.settleSearchBridge(7);
  assert.equal(ready, true, 'Port 通道应答 OK 时应当报告就绪');

  const pings = stub.sent.filter((item) => item.step === 'SEARCH_PING');
  assert.ok(pings.length > 0, '应当发出过就绪探针');
  for (const ping of pings) {
    assert.equal(ping.via, 'port', `探针必须走 Port 通道，实际 ${JSON.stringify(ping)}`);
  }
});
