const PROTOCOL_VERSION = 1;

/* ------------------------------------------------------------------ *
 * 采集调度器
 *
 * MV3 的 service worker 约 30 秒无事件就会被休眠，内存里的一切都会丢。
 * 因此任务游标（phase / queue / counts）每一步都写 chrome.storage.local，
 * 不用 storage.session（扩展重载即清空），节奏停顿归页面执行层；只有窗口不可见时
 * 才在调度器里等待可见，且等待在一次步骤迭代内完成。
 * 被休眠后由面板的 1 秒轮询唤醒，唤醒时若任务仍是 RUNNING 会自动续跑；长步骤的
 * 超时同时由内存 timer 和可跨回收的 alarms 兜底，避免单靠内存定时器挂死。
 * ------------------------------------------------------------------ */

const TASK_KEY = 'aivoyaTask';
const RECORDS_KEY = 'aivoyaRecords';
const QUOTA_KEY = 'aivoyaDailyQuota';
const STEP_TIMEOUT_KEY = 'aivoyaStepTimeout';
const SW_GENERATION_KEY = 'swGeneration';
const STEP_TIMEOUT_ALARM_PREFIX = 'aivoya-step-timeout-';
const STEP_TIMEOUT_ALARM_DELAY_MINUTES = 1;

/* ---- 服务工作者世代：仅用于诊断生命周期，不参与调度 ---- */
function createServiceWorkerInstanceId() {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  } catch { /* 测试环境或旧运行时没有 crypto 时走下面的降级值 */ }
  return `sw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

const serviceWorkerInstanceId = createServiceWorkerInstanceId();
let serviceWorkerGeneration = {
  generation: null,
  instanceId: serviceWorkerInstanceId,
  startedAt: Date.now(),
};

function generationStorageAreas() {
  return [chrome.storage?.session, chrome.storage?.local]
    .filter((area, index, areas) => area && areas.indexOf(area) === index);
}

function isServiceWorkerGeneration(value) {
  return value && typeof value === 'object'
    && Number.isSafeInteger(value.generation)
    && value.generation >= 0;
}

async function initializeServiceWorkerGeneration() {
  const fallback = { ...serviceWorkerGeneration };
  try {
    for (const area of generationStorageAreas()) {
      let stored;
      try {
        stored = await area.get(SW_GENERATION_KEY);
      } catch {
        continue;
      }
      const previous = stored?.[SW_GENERATION_KEY];
      const next = {
        generation: isServiceWorkerGeneration(previous) ? previous.generation + 1 : 1,
        instanceId: serviceWorkerInstanceId,
        startedAt: fallback.startedAt,
      };
      try {
        await area.set({ [SW_GENERATION_KEY]: next });
        serviceWorkerGeneration = next;
        return next;
      } catch {
        // session 写失败时继续尝试 local；两者都失败则返回 generation: null。
      }
    }
  } catch {
    // 诊断状态初始化绝不能阻断正常的 service worker 启动。
  }
  return fallback;
}

const serviceWorkerGenerationReady = initializeServiceWorkerGeneration();

async function getServiceWorkerGeneration() {
  await serviceWorkerGenerationReady;
  return { ...serviceWorkerGeneration };
}

/* ---- 页面内面板「弹出到独立窗口」/「收回到页面」：独立弹窗窗口的开关与生命周期 ---- */
const POPUP_WINDOW_ID_KEY = 'aivoyaPopupWindowId';
const POPUP_WINDOW_SIZE_KEY = 'aivoyaPopupWindowSize';
const DEFAULT_POPUP_WIDTH = 440;
const DEFAULT_POPUP_HEIGHT = 900;
/** 与 src/panel/panel-visibility.ts 的 PANEL_VISIBLE_STORAGE_KEY 同一个键；这里是纯 JS，独立声明一份。 */
const PANEL_VISIBLE_KEY = 'aivoyaPanelVisible';
/** 面板当前挂在哪个宿主：'page'（注入 LinkedIn 页面）或 'popup'（独立弹窗窗口）。
 *  只用于展示/排查，实际的显隐单以 PANEL_VISIBLE_KEY 为准。 */
const PANEL_HOST_KEY = 'aivoyaPanelHost';

/* ---- 任务二：自动搜索。只允许跳到人物搜索结果页，不允许直接跳资料页。 ---- */
const SEARCH_URL_PREFIX = 'https://www.linkedin.com/search/results/people/';
const MAX_KEYWORD_LENGTH = 120;
const SEARCH_VARIANT_LIMIT = 8;
/** 给真实结果反馈预留槽位，避免模型一次填满上限后 C 路永远没有机会运行。 */
const SEARCH_MODEL_VARIANT_LIMIT = 4;
const SEARCH_FEEDBACK_VARIANT_LIMIT = 3;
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

/* ---- 账号安全配额（改这三个常量即可，逻辑里不再出现裸数字） ---- */
/** 单次任务上限。表单选更大也强制截断。 */
const MAX_TASK_TARGET = 20;
/** 当日累计上限，按本地日期分桶。业界对个人账号的保守共识是 50–100 /天。 */
const DAILY_PROFILE_QUOTA = 50;
/** 连续多少个软节流信号就立即暂停。软节流是静默的，这是唯一的早期警告。 */
const SOFT_THROTTLE_STREAK = 2;
/** 单次任务最多发起多少次资料页导航；按最坏情况保护不可撤销的访问成本。 */
const PROFILE_VISIT_MULTIPLIER = 1.5;
/** 连续多少次 ITEM 失败后停止当前任务。 */
const CONSECUTIVE_FAILURE_LIMIT = 5;
/** 连续多少页没有可用候选卡片后停止，避免空转翻页。 */
const EMPTY_PAGE_LIMIT = 2;
const STOP_REASONS = Object.freeze([
  'TARGET_REACHED', 'NO_MORE_PAGES', 'DAILY_QUOTA', 'VISIT_BUDGET_EXHAUSTED',
  'CONSECUTIVE_FAILURES', 'EMPTY_PAGES', 'BLOCKED',
  'PARSE_FAILED', 'NO_ACCESSIBLE_PROFILES', 'NOT_READY',
]);

const MAX_LOG = 30;
const MAX_RECENT = 20;

/* ---- 导航容错：真实文档导航会销毁 content script ---- */
/** 等 OPEN_PROFILE / GO_BACK 响应的上限；超时不算失败，靠 DETECT_PAGE 判落点。 */
const NAVIGATION_TIMEOUT_MS = 9_000;
const STEP_PORT_TIMEOUT_MS = 90_000;
const SETTLE_ATTEMPTS = 4;
const SETTLE_RETRY_MS = 700;
/** 不可见窗口的轮询间隔；等待期间不推进游标，也不抬升浏览器窗口。 */
const TAB_VISIBILITY_POLL_MS = 250;
// 搜索链的就绪门要等一次真实导航落地，比 settle 的重注入预算长：4×700ms 不够，
// 真机上导航提交本身就要 569ms，之后新页面还要注册接收端。
const SEARCH_BRIDGE_ATTEMPTS = 10;
/** 按地址打开资料页后，最多核对多少次答话页面确实是目标那一位。
 * 真正的等待由 settle() 的重注入循环承担，这里只是给导航提交留出确认窗口。 */
const PROFILE_NAV_ATTEMPTS = 3;
/** 导航后重新注入的内容脚本清单，顺序与 manifest 一致。 */
const COLLECTOR_FILES = ['content-auth.js', 'collector-content.js', 'search-content.js', 'linkedin-content.js', 'panel.bundle.js'];
const PORT_STEPS = new Set(['READ_PROFILE', 'READ_RESULT_CARDS', 'OPEN_PROFILE', 'NEXT_RESULTS_PAGE']);

/** 软节流信号：页面变慢、锚点读不到，账号可能已被标记但还没被限制。 */
const SOFT_THROTTLE_REASONS = new Set(['NAVIGATION_TIMEOUT', 'ANCHOR_NOT_FOUND']);
const THROTTLE_NOTICE = '页面响应异常，可能已被限流。建议停止 48–72 小时后再用一半的量试。';
const QUOTA_NOTICE = `今日配额已用完（${DAILY_PROFILE_QUOTA} 位），明天再来`;

const STEP_LABELS = {
  DETECT_PAGE: '正在识别当前页面',
  READ_RESULT_CARDS: '正在读取候选列表',
  OPEN_PROFILE: '正在打开下一位',
  READ_PROFILE: '正在读取资料页',
  NEXT_RESULTS_PAGE: '正在翻到下一页',
  GO_BACK: '正在返回候选列表',
};

const BLOCKED_LABELS = {
  LOGIN_REQUIRED: '需要你先登录 LinkedIn',
  SECURITY_CHECK: '需要你完成安全验证',
  ANCHOR_NOT_FOUND: '页面结构没找到锚点，需要你确认页面',
  ANCHOR_NOT_UNIQUE: '页面锚点不唯一，需要你确认页面',
  NAVIGATION_TIMEOUT: '页面跳转超时，需要你确认页面',
  CONTENT_BRIDGE_UNAVAILABLE: '页面执行层连接已断开，请确认页面',
  PAGE_TYPE_MISMATCH: '当前页面不是可采集的页面，请打开搜索结果页或某个人的资料页',
  RATE_LIMITED: 'LinkedIn 提示访问过于频繁，请稍后再试',
  RATE_LIMIT_SUSPECTED: THROTTLE_NOTICE,
  DAILY_QUOTA_EXHAUSTED: QUOTA_NOTICE,
  PARSE_FAILED: '结果页有可访问的人，但没有成功解析，疑似 LinkedIn 页面结构变化',
  NO_ACCESSIBLE_PROFILES: '这些结果对当前账号不可访问，建议换搜索范围或扩展人脉',
  NOT_READY: '结果页没有加载出实质内容，请确认页面已完成加载后重试',
  TAB_NOT_VISIBLE: '采集窗口当前不可见（被最小化，或在另一个桌面、未显示的显示器上），页面不会渲染。请把它放到看得见的桌面上再继续',
};

const TASK_MESSAGES = new Set([
  'AIVOYA_TASK_START', 'AIVOYA_TASK_PAUSE', 'AIVOYA_TASK_RESUME',
  'AIVOYA_TASK_STOP', 'AIVOYA_GET_STATE', 'AIVOYA_EXPORT_RECORDS',
]);

/** 只有一个循环在跑；同一时刻只有一个 step 在执行，不并发。 */
let loopRunning = false;
/** 关键词搜索链在进入采集循环前占用同一条任务执行槽，避免轮询抢跑。 */
let searchRunning = false;

function emptyTask() {
  return {
    status: 'IDLE',
    phase: 'DETECT',
    mode: null,
    queue: [],
    seen: [],
    tabId: null,
    currentStep: null,
    currentStepLabel: null,
    currentProfileUrl: null,
    counts: { target: 0, completed: 0, failed: 0, blocked: 0 },
    profileVisitBudget: 0,
    visitedProfiles: 0,
    consecutiveFailures: 0,
    consecutiveEmptyPages: 0,
    stopReason: null,
    stopContext: null,
    lastResultDiagnostics: null,
    lastFailureReason: null,
    budgetDegraded: false,
    budgetDegradedReason: null,
    searchIntent: null,
    searchVariants: [],
    searchVariantIndex: 0,
    searchRounds: [],
    searchMatches: {},
    searchDiscoveryRounds: {},
    searchHitCounts: {},
    searchInput: null,
    blockedReason: null,
    notice: null,
    softStreak: 0,
    log: [],
    updatedAt: null,
  };
}

let lastKnownTask = emptyTask();

function profileVisitBudgetForTarget(target) {
  const normalizedTarget = Number.isFinite(Number(target)) ? Math.max(0, Number(target)) : 0;
  return Math.ceil(normalizedTarget * PROFILE_VISIT_MULTIPLIER);
}

function budgetSnapshot(task) {
  const target = Number(task?.counts?.target);
  const calculatedBudget = profileVisitBudgetForTarget(target);
  const storedBudget = Number(task?.profileVisitBudget);
  const profileVisitBudget = Number.isSafeInteger(storedBudget) && storedBudget >= 0 ? storedBudget : calculatedBudget;
  const storedVisited = Number(task?.visitedProfiles);
  const visitedProfiles = Number.isSafeInteger(storedVisited) && storedVisited >= 0 ? storedVisited : 0;
  // 存储读失败时绝不按零计数继续访问；以已到预算上限的保守值收口。
  return {
    profileVisitBudget,
    visitedProfiles: task?.budgetDegraded === true ? profileVisitBudget : visitedProfiles,
  };
}

function stopContext(task, reason, diagnostics = null) {
  const budget = budgetSnapshot(task);
  return {
    stopReason: reason,
    visitedProfiles: budget.visitedProfiles,
    profileVisitBudget: budget.profileVisitBudget,
    failed: Number(task?.counts?.failed) || 0,
    currentProfileUrl: task?.currentProfileUrl ?? null,
    lastFailureReason: task?.lastFailureReason ?? null,
    consecutiveFailures: Number(task?.consecutiveFailures) || 0,
    consecutiveEmptyPages: Number(task?.consecutiveEmptyPages) || 0,
    diagnostics: diagnostics ?? task?.lastResultDiagnostics ?? null,
    budgetDegraded: task?.budgetDegraded === true,
    budgetDegradedReason: task?.budgetDegradedReason ?? null,
  };
}

/* ---- 当日配额：按本地日期分桶，跨天自动归零 ---- */
function localDateKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

async function readQuota() {
  const stored = await chrome.storage.local.get(QUOTA_KEY).catch(() => ({}));
  const quota = stored?.[QUOTA_KEY];
  const today = localDateKey();
  return quota && quota.date === today ? { date: today, used: Number(quota.used) || 0 } : { date: today, used: 0 };
}

async function bumpQuota() {
  const quota = await readQuota();
  const next = { date: quota.date, used: quota.used + 1 };
  await chrome.storage.local.set({ [QUOTA_KEY]: next }).catch(() => undefined);
  return next;
}

async function readTask() {
  try {
    const stored = await chrome.storage.local.get(TASK_KEY);
    const task = stored?.[TASK_KEY];
    const next = task && typeof task === 'object' ? { ...emptyTask(), ...task } : emptyTask();
    lastKnownTask = next;
    return next;
  } catch {
    return {
      ...lastKnownTask,
      budgetDegraded: true,
      budgetDegradedReason: 'TASK_STORAGE_READ_FAILED',
    };
  }
}

async function writeTask(task) {
  const next = { ...task, updatedAt: new Date().toISOString() };
  lastKnownTask = next;
  try {
    await chrome.storage.local.set({ [TASK_KEY]: next });
    return next;
  } catch {
    const degraded = {
      ...next,
      budgetDegraded: true,
      budgetDegradedReason: 'TASK_STORAGE_WRITE_FAILED',
    };
    lastKnownTask = degraded;
    return degraded;
  }
}

function withLog(task, step, status, note) {
  const entry = { at: new Date().toISOString(), step: step ?? null, status: status ?? null, note: note ?? null };
  return { ...task, log: [...(Array.isArray(task.log) ? task.log : []), entry].slice(-MAX_LOG) };
}

async function readRecords() {
  const stored = await chrome.storage.local.get(RECORDS_KEY).catch(() => ({}));
  return Array.isArray(stored?.[RECORDS_KEY]) ? stored[RECORDS_KEY] : [];
}

/** 只保留公开资料字段。凭据、Cookie、token 一律不进存储。 */
/* ---- 富字段的有界清洗：铭哥要求「能获取的全部获取」，白名单随执行层扩展 ---- */
const MAX_EVIDENCE = 24;
const MAX_LIST_ENTRIES = 20;
const MAX_SECTIONS = 24;
const MAX_SECTION_LINES = 30;
const MAX_LINE_CHARS = 400;

function boundedLine(value, max = MAX_LINE_CHARS) { const t = text(value); return t ? t.slice(0, max) : null; }
function boundedList(value, map) { return (Array.isArray(value) ? value : []).slice(0, MAX_LIST_ENTRIES).map(map).filter(Boolean); }
function boundedHttpUrl(value) {
  const raw = boundedLine(value, 300);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}
function boundedEnum(value, allowed) { const item = boundedLine(value, 80); return item && allowed.includes(item) ? item : null; }
function sanitizeContact(value) {
  const input = value && typeof value === 'object' ? value : {};
  const websiteLabels = ['Company', 'Personal', 'Blog', 'Portfolio', 'Other'];
  const socialPlatforms = ['X', 'FACEBOOK', 'INSTAGRAM', 'GITHUB', 'YOUTUBE', 'TIKTOK', 'OTHER_SOCIAL', 'WEBSITE_OTHER'];
  return {
    profileUrl: canonicalProfile(input.profileUrl),
    websites: boundedList(input.websites, (item) => item && typeof item === 'object' ? {
      url: boundedHttpUrl(item.url), label: boundedEnum(item.label, websiteLabels),
      rawLabel: boundedLine(item.rawLabel, 300), rawText: boundedLine(item.rawText, 300),
    } : null).filter((item) => item.url),
    emails: boundedList(input.emails, (item) => item && typeof item === 'object' && (item.source === 'MAILTO' || item.source === 'TEXT') ? {
      value: boundedLine(item.value, 300), source: item.source,
    } : null).filter((item) => item.value),
    phones: boundedList(input.phones, (item) => item && typeof item === 'object' && (item.source === 'TEL' || item.source === 'TEXT') ? {
      value: boundedLine(item.value, 300), type: boundedEnum(item.type, ['Mobile', 'Work', 'Home']), source: item.source,
    } : null).filter((item) => item.value),
    connectedOn: boundedLine(input.connectedOn, 300),
    instantMessengers: boundedList(input.instantMessengers, (item) => item && typeof item === 'object' ? {
      type: boundedLine(item.type, 300), id: boundedLine(item.id, 300),
    } : null).filter((item) => item.type || item.id),
    socialLinks: boundedList(input.socialLinks, (item) => item && typeof item === 'object' && socialPlatforms.includes(item.platform) ? {
      platform: item.platform, url: boundedHttpUrl(item.url), handle: boundedLine(item.handle, 300), rawLabel: boundedLine(item.rawLabel, 300),
    } : null).filter((item) => item.url || item.handle || item.rawLabel),
    rawLines: (Array.isArray(input.rawLines) ? input.rawLines : []).slice(0, MAX_LIST_ENTRIES).map((item) => item && typeof item === 'object' ? {
      label: boundedLine(item.label, 300), values: boundedList(item.values, (line) => boundedLine(line, 300)),
    } : null).filter((item) => item && item.label),
  };
}
function sanitizeOpenToWork(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    titles: boundedList(value.titles, (item) => boundedLine(item, 300)),
    locationTypes: boundedList(value.locationTypes, (item) => boundedLine(item, 300)),
    locations: boundedList(value.locations, (item) => boundedLine(item, 300)),
    startDate: boundedLine(value.startDate, 300),
    employmentTypes: boundedList(value.employmentTypes, (item) => boundedLine(item, 300)),
  };
}

function licdnUrl(value) {
  const raw = text(value);
  if (!raw) return null;
  try { const u = new URL(raw); return u.protocol === 'https:' && /(^|\.)licdn\.(com|cn)$/u.test(u.hostname) ? u.href : null; } catch { return null; }
}

/** 只有明确的布尔值才有结论；缺失、null 和其他类型都代表未观察到。 */
function triState(value) { return value === true ? true : value === false ? false : null; }

function sanitizeRecord(data) {
  // 只收规范主页 URL。宽容回退曾让 /overlay/contact-info/ 尾巴混进主键，
  // 去重失效、同一个人被追加成两条（实机踩过）。
  const profileUrl = canonicalProfile(data?.profileUrl);
  if (!profileUrl) return null;
  const evidence = (Array.isArray(data?.evidence) ? data.evidence : [])
    .slice(0, MAX_EVIDENCE)
    .map((item) => ({ field: text(item?.field), excerpt: boundedLine(item?.excerpt, 200) }))
    .filter((item) => item.field);
  const observedAt = boundedLine(data?.observedAt, 80) ?? new Date().toISOString();
  return {
    profileUrl,
    fullName: text(data?.fullName),
    headline: text(data?.headline),
    currentTitle: text(data?.currentTitle),
    currentCompany: text(data?.currentCompany),
    location: text(data?.location),
    presentConfirmed: triState(data?.presentConfirmed),
    evidence,
    /* 顶部卡与徽标 */
    avatar: licdnUrl(data?.avatar),
    followers: typeof data?.followers === 'number' && Number.isFinite(data.followers) ? data.followers : null,
    connections: data?.connections && typeof data.connections === 'object' && Number.isFinite(data.connections.lowerBound) && data.connections.lowerBound >= 0 ? {
      rawValue: boundedLine(data.connections.rawValue, 300), lowerBound: data.connections.lowerBound, isCapped: triState(data.connections.isCapped),
    } : null,
    verifiedBadge: data?.verifiedBadge === true ? true : null,
    openToWorkVisible: data?.openToWorkVisible === true ? true : null,
    contact: sanitizeContact(data?.contact),
    wechat: data?.wechat && typeof data.wechat === 'object' ? {
      id: boundedLine(data.wechat.id, 300),
      sourceKind: boundedEnum(data.wechat.sourceKind, ['STRUCTURED_CONTACT', 'ABOUT_TEXT', 'HEADLINE_TEXT']),
      excerpt: boundedLine(data.wechat.excerpt, 300),
    } : { id: null, sourceKind: null, excerpt: null },
    openToWork: sanitizeOpenToWork(data?.openToWork),
    /* About */
    aboutText: boundedLine(data?.aboutText, 600),
    topSkills: boundedList(data?.topSkills, (item) => boundedLine(item, 120)),
    /* 结构化区块 */
    experience: boundedList(data?.experience, (item) => item && typeof item === 'object' ? {
      title: boundedLine(item.title, 200), company: boundedLine(item.company, 200),
      dateLine: boundedLine(item.dateLine, 120), present: triState(item.present),
    } : null),
    education: boundedList(data?.education, (item) => item && typeof item === 'object' ? {
      school: boundedLine(item.school, 200), degree: boundedLine(item.degree, 200), dateLine: boundedLine(item.dateLine, 120),
    } : null),
    // 执行层给的是 {name, category} 对象（实机排查：按字符串清洗会把整个列表清空），兼容两种形状。
    skills: boundedList(data?.skills, (item) => boundedLine(item && typeof item === 'object' ? item.name : item, 120)),
    activity: boundedList(data?.activity, (item) => item && typeof item === 'object' ? {
      body: boundedLine(item.body, 300), time: boundedLine(item.time, 40),
      interactionCounts: boundedList(item.interactionCounts, (line) => boundedLine(line, 60)),
    } : null),
    /* 联系方式：页面明确展示才有值；null 表示未显示，不代表没有 */
    website: boundedLine(data?.website, 300),
    email: boundedLine(data?.email, 200),
    phone: boundedLine(data?.phone, 60),
    /* 全模块兜底：页面上出现什么模块就收什么，不预设清单 */
    sections: (Array.isArray(data?.sections) ? data.sections : []).slice(0, MAX_SECTIONS).map((item) => item && typeof item === 'object' ? {
      heading: boundedLine(item.heading, 120),
      lines: (Array.isArray(item.lines) ? item.lines : []).slice(0, MAX_SECTION_LINES).map((line) => boundedLine(line)).filter(Boolean),
      truncated: triState(item.truncated),
    } : null).filter((item) => item && item.heading),
    collectedAt: observedAt,
    observedAt,
  };
}

const RECORD_METADATA_FIELDS = new Set(['profileUrl', 'collectedAt', 'observedAt']);

function hasRecordValue(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function provenanceEntry(source, observedAt) { return { source, observedAt: observedAt ?? null }; }

function addInitialProvenance(value, path, observedAt, output) {
  const entry = provenanceEntry(hasRecordValue(value) ? 'current' : 'unobserved', observedAt);
  if (path) output[path] = entry;
  if (Array.isArray(value)) return;
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) addInitialProvenance(child, path ? `${path}.${key}` : key, observedAt, output);
}

function oldProvenanceEntry(path, oldValue, oldRecord, oldProvenance) {
  const previous = oldProvenance[path] ?? provenanceEntry('inherited', oldRecord?.observedAt ?? oldRecord?.collectedAt ?? null);
  return { ...previous, source: 'inherited' };
}

function mergeRecordValue(oldValue, newValue, path, incomingObservedAt, oldRecord, oldProvenance, output) {
  if (Array.isArray(newValue)) {
    if (newValue.length > 0) {
      // 数组整体以本次非空采集为准；经历条目若能按 title/company 对上，
      // 仍逐字段继承未观察到的 present，避免同一职位从资料页回到搜索页时丢三态结论。
      const mergedItems = path === 'experience' && Array.isArray(oldValue)
        ? newValue.map((item, index) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
          const oldItem = oldValue.find((candidate) => candidate && typeof candidate === 'object'
            && candidate.title === item.title
            && (!item.company || candidate.company === item.company)) ?? null;
          return oldItem ? mergeRecordValue(oldItem, item, `${path}[${index}]`, incomingObservedAt, oldRecord, oldProvenance, output) : item;
        })
        : newValue;
      output[path] = provenanceEntry('current', incomingObservedAt);
      return mergedItems;
    }
    if (hasRecordValue(oldValue)) {
      output[path] = oldProvenanceEntry(path, oldValue, oldRecord, oldProvenance);
      return oldValue;
    }
    output[path] = provenanceEntry('unobserved', incomingObservedAt);
    return newValue;
  }

  if (newValue && typeof newValue === 'object') {
    if (Object.keys(newValue).length === 0) {
      if (hasRecordValue(oldValue)) {
        output[path] = oldProvenanceEntry(path, oldValue, oldRecord, oldProvenance);
        return oldValue;
      }
      output[path] = provenanceEntry('unobserved', incomingObservedAt);
      return newValue;
    }
    const oldObject = oldValue && typeof oldValue === 'object' && !Array.isArray(oldValue) ? oldValue : {};
    const merged = {};
    const childEntries = [];
    for (const [key, child] of Object.entries(newValue)) {
      const childPath = path ? `${path}.${key}` : key;
      merged[key] = mergeRecordValue(oldObject[key], child, childPath, incomingObservedAt, oldRecord, oldProvenance, output);
      childEntries.push(output[childPath]);
    }
    const hasCurrent = childEntries.some((entry) => entry?.source === 'current');
    const hasInherited = childEntries.some((entry) => entry?.source === 'inherited');
    output[path] = provenanceEntry(hasCurrent ? 'current' : hasInherited ? 'inherited' : 'unobserved', hasCurrent ? incomingObservedAt : childEntries.find((entry) => entry?.observedAt)?.observedAt ?? incomingObservedAt);
    return merged;
  }

  if (hasRecordValue(newValue)) {
    output[path] = provenanceEntry('current', incomingObservedAt);
    return newValue;
  }
  if (hasRecordValue(oldValue)) {
    output[path] = oldProvenanceEntry(path, oldValue, oldRecord, oldProvenance);
    return oldValue;
  }
  output[path] = provenanceEntry('unobserved', incomingObservedAt);
  return newValue;
}

function mergeRecord(oldRecord, newRecord) {
  const oldProvenance = oldRecord?.fieldProvenance && typeof oldRecord.fieldProvenance === 'object' ? oldRecord.fieldProvenance : {};
  const fieldProvenance = {};
  const merged = {};
  for (const [key, value] of Object.entries(newRecord)) {
    if (key === 'fieldProvenance') continue;
    if (RECORD_METADATA_FIELDS.has(key)) {
      merged[key] = value;
      fieldProvenance[key] = provenanceEntry('current', newRecord.observedAt);
      continue;
    }
    merged[key] = mergeRecordValue(oldRecord?.[key], value, key, newRecord.observedAt, oldRecord, oldProvenance, fieldProvenance);
  }
  // 新记录的 schema 是白名单 schema；旧记录的额外键不带入，避免历史未知字段逃逸进库。
  merged.fieldProvenance = fieldProvenance;
  return merged;
}

function withInitialProvenance(record) {
  const fieldProvenance = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === 'fieldProvenance') continue;
    addInitialProvenance(value, key, record.observedAt, fieldProvenance);
  }
  return { ...record, fieldProvenance };
}

/** 每采到一位立即写库，不攒批；同一 profileUrl 更新而不是追加。 */
async function saveRecord(data) {
  const record = sanitizeRecord(data);
  if (!record) return null;
  const records = await readRecords();
  const index = records.findIndex((item) => item?.profileUrl === record.profileUrl);
  const saved = index >= 0 ? mergeRecord(records[index], record) : withInitialProvenance(record);
  const next = index >= 0
    ? records.map((item, position) => (position === index ? saved : item))
    : [...records, saved];
  await chrome.storage.local.set({ [RECORDS_KEY]: next }).catch(() => undefined);
  // 只有新主页才计入当日配额；重复主页是更新，不是新增一次资料查看。
  if (index < 0) await bumpQuota();
  return saved;
}

function normalizeResponse(response, step) {
  if (!response || typeof response !== 'object') {
    return { ok: false, step, status: 'NO_MORE', blockedReason: null, pageType: null, currentUrl: null, data: {}, note: '页面执行层无响应' };
  }
  const status = ['OK', 'BLOCKED', 'NO_MORE'].includes(response.status) ? response.status : 'NO_MORE';
  return {
    ok: response.ok === true && status === 'OK',
    step,
    status,
    blockedReason: typeof response.blockedReason === 'string' ? response.blockedReason : null,
    pageType: typeof response.pageType === 'string' ? response.pageType : null,
    currentUrl: typeof response.currentUrl === 'string' ? response.currentUrl : null,
    data: response.data && typeof response.data === 'object' ? response.data : {},
    note: typeof response.note === 'string' ? response.note : null,
  };
}

let stepPortSequence = 0;

function isSearchStep(step) {
  return typeof step === 'string' && step.startsWith('SEARCH_');
}

function isSearchPortResponse(response) {
  // collector-content.js 也监听同一个 aivoya-step Port。它会把不认识的搜索
  // step 变成 PAGE_TYPE_MISMATCH；等待 search-content.js 的真实响应，避免误结算。
  return response && typeof response === 'object'
    && !(response.status === 'BLOCKED'
      && response.blockedReason === 'PAGE_TYPE_MISMATCH'
      && !response.data?.authGate);
}

async function activateCollectionTab(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const activated = await chrome.tabs.update(tabId, { active: true }).catch(() => null);
  const windowId = tab?.windowId ?? activated?.windowId;
  let restoredFromMinimized = false;
  if (typeof windowId === 'number') {
    // 只有最小化会把页面变成 hidden。真机对照（2026-09-07，副屏 Edge）：normal、
    // maximized、被另一个窗口完全盖住，三种都是 visible 且 hasFocus 为 false，
    // 只有 minimized 才 hidden。所以这里只在最小化时恢复窗口，且必须带 focused:false。
    // 原来那句无条件的 focused:true 是操作系统级窗口抬升，会切 Space、抢走用户的
    // 鼠标键盘，而每下发一步就会调一次——它换来的可见性在上述三种状态下本来就有。
    const win = await chrome.windows?.get?.(windowId).catch(() => null);
    if (win?.state === 'minimized') {
      try {
        await chrome.windows.update(windowId, { state: 'normal', focused: false });
        restoredFromMinimized = true;
      } catch { /* 恢复失败不阻断采集，页面侧的可见性守卫会报 TAB_NOT_VISIBLE */ }
    }
  }
  await trace('COLLECT_TAB_ACTIVATED', {
    tabId,
    ...(typeof windowId === 'number' ? { windowId } : {}),
    ...(restoredFromMinimized ? { restoredFromMinimized: true } : {}),
  });
}

function contentBridgeUnavailable(step, note = '页面执行层连接已断开') {
  return {
    ok: false,
    step,
    status: 'BLOCKED',
    blockedReason: 'CONTENT_BRIDGE_UNAVAILABLE',
    pageType: null,
    currentUrl: null,
    data: {},
    note,
  };
}

function isStepTimeoutState(value) {
  return value && typeof value === 'object'
    && typeof value.stepId === 'string'
    && typeof value.step === 'string'
    && typeof value.tabId === 'number'
    && Number.isFinite(value.deadlineAt)
    && typeof value.alarmName === 'string';
}

function stepTimeoutStorageAreas() {
  return [chrome.storage?.session, chrome.storage?.local].filter((area, index, areas) => area && areas.indexOf(area) === index);
}

async function readStepTimeoutState() {
  for (const area of stepTimeoutStorageAreas()) {
    const stored = await area.get(STEP_TIMEOUT_KEY).catch(() => ({}));
    if (isStepTimeoutState(stored?.[STEP_TIMEOUT_KEY])) return stored[STEP_TIMEOUT_KEY];
  }
  return null;
}

async function persistStepTimeoutState(state) {
  for (const area of stepTimeoutStorageAreas()) {
    try {
      await area.set({ [STEP_TIMEOUT_KEY]: state });
      return true;
    } catch { /* storage.session 不可用时回退 storage.local */ }
  }
  return false;
}

async function clearPersistedStepTimeout(state) {
  for (const area of stepTimeoutStorageAreas()) {
    const stored = await area.get(STEP_TIMEOUT_KEY).catch(() => ({}));
    if (state?.stepId && stored?.[STEP_TIMEOUT_KEY]?.stepId !== state.stepId) continue;
    try {
      if (typeof area.remove === 'function') await area.remove(STEP_TIMEOUT_KEY);
      else await area.set({ [STEP_TIMEOUT_KEY]: null });
    } catch { /* 清理失败不应阻断步骤已经产生的结果 */ }
  }
  if (state?.alarmName) {
    try { await chrome.alarms?.clear?.(state.alarmName); } catch { /* 无 alarms 权限时自然降级 */ }
  }
}

async function scheduleStepTimeoutAlarm(state) {
  if (typeof chrome.alarms?.create !== 'function') return false;
  try {
    await chrome.alarms.create(state.alarmName, { delayInMinutes: STEP_TIMEOUT_ALARM_DELAY_MINUTES });
    return true;
  } catch { return false; }
}

let activeStepTimeouts = new Map();
let stepTimeoutFinalizations = new Map();
let timeoutRecoveryPromise = null;

async function expireStepTimeout(stepId) {
  const pending = stepTimeoutFinalizations.get(stepId);
  if (pending) return pending;
  const current = (async () => {
    const state = await readStepTimeoutState();
    if (!state || state.stepId !== stepId) return { handled: false, expired: false };
    if (Date.now() < state.deadlineAt) {
      await scheduleStepTimeoutAlarm(state);
      return { handled: true, expired: false };
    }
    const active = activeStepTimeouts.get(stepId);
    if (active) {
      // finish() 先同步设置 settled，再异步清理，内存 timer/alarms 两条路径只能结算一次。
      active.finish(contentBridgeUnavailable(state.step, '页面执行层步骤超时'));
    } else {
      await clearPersistedStepTimeout(state);
      const task = await readTask();
      if (task.status === 'RUNNING' && task.currentStep === state.step) await blockTask(state.step, 'CONTENT_BRIDGE_UNAVAILABLE');
    }
    return { handled: true, expired: true };
  })();
  stepTimeoutFinalizations.set(stepId, current);
  try {
    return await current;
  } finally {
    if (stepTimeoutFinalizations.get(stepId) === current) stepTimeoutFinalizations.delete(stepId);
  }
}

async function recoverPendingStepTimeout() {
  if (timeoutRecoveryPromise) return timeoutRecoveryPromise;
  timeoutRecoveryPromise = (async () => {
    const state = await readStepTimeoutState();
    if (!state) return { handled: false, expired: false };
    return expireStepTimeout(state.stepId);
  })();
  try { return await timeoutRecoveryPromise; } finally { timeoutRecoveryPromise = null; }
}

/** 长步骤用 Port 保持消息通道存活；心跳只作保活/进度信号，不是步骤响应。 */
async function execStepViaPort(tabId, step, input = {}, { timeoutMs = STEP_PORT_TIMEOUT_MS } = {}) {
  const stepId = `${step}-${++stepPortSequence}`;
  const timeoutState = {
    stepId,
    step,
    tabId,
    deadlineAt: Date.now() + timeoutMs,
    alarmName: `${STEP_TIMEOUT_ALARM_PREFIX}${stepId}`,
  };
  await persistStepTimeoutState(timeoutState);
  await scheduleStepTimeoutAlarm(timeoutState);
  await activateCollectionTab(tabId);
  let port;
  try {
    port = chrome.tabs.connect(tabId, { name: 'aivoya-step' });
  } catch {
    await clearPersistedStepTimeout(timeoutState);
    return contentBridgeUnavailable(step, '无法建立页面执行层端口');
  }
  if (!port?.onMessage?.addListener || !port?.onDisconnect?.addListener || typeof port.postMessage !== 'function') {
    await clearPersistedStepTimeout(timeoutState);
    return contentBridgeUnavailable(step, '页面执行层端口接口不可用');
  }
  await trace('STEP_PORT_OPENED', { tabId, step });
  return new Promise((resolve) => {
    let settled = false;
    let responseReceived = false;
    let timer;
    const finish = async (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeStepTimeouts.delete(stepId);
      try { port.disconnect?.(); } catch { /* 端口已经断开 */ }
      await clearPersistedStepTimeout(timeoutState);
      resolve(result);
    };
    activeStepTimeouts.set(stepId, { finish });
    timer = setTimeout(() => {
      void expireStepTimeout(stepId).then((result) => {
        if (!result.handled) activeStepTimeouts.get(stepId)?.finish(contentBridgeUnavailable(step, '页面执行层步骤超时'));
      });
    }, timeoutMs);
    port.onMessage.addListener((message) => {
      if (!message || message.stepId !== stepId || message.heartbeat === true || !Object.hasOwn(message, 'response')) return;
      if (isSearchStep(step) && !isSearchPortResponse(message.response)) return;
      responseReceived = true;
      finish(normalizeResponse(message.response, step));
    });
    port.onDisconnect.addListener(() => {
      void trace('STEP_PORT_DISCONNECTED', { tabId, step, reason: responseReceived ? 'COMPLETED' : 'UNAVAILABLE' });
      if (!responseReceived) finish(contentBridgeUnavailable(step));
    });
    try {
      port.postMessage({ stepId, step, input });
    } catch {
      finish(contentBridgeUnavailable(step, '页面执行层端口发送失败'));
    }
  });
}

/**
 * 调用页面执行层。页面层尚未实现某个 step（例如 NEXT_RESULTS_PAGE / GO_BACK）时，
 * 会返回未知形状或直接抛错，这里统一降级成 NO_MORE，绝不让调度崩掉。
 */
async function execStep(tabId, step, input = {}) {
  if (PORT_STEPS.has(step)) return execStepViaPort(tabId, step, input);
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'AIVOYA_EXEC_STEP', step, input });
    return normalizeResponse(response, step);
  } catch {
    return { ok: false, step, status: 'NO_MORE', blockedReason: null, pageType: null, currentUrl: null, data: {}, note: '页面执行层不可用' };
  }
}

/**
 * 页面执行层已经报出 TAB_NOT_VISIBLE 时，复用 DETECT_PAGE 探针等待窗口回来。
 * 每轮先读任务状态，确保用户暂停/停止后不会被下一次页面探测拖住；探针只发消息，
 * 不调用任何会改变窗口焦点的浏览器接口。
 */
async function waitForTabVisible(tabId, step) {
  for (;;) {
    const task = await readTask();
    if (task.status !== 'RUNNING') return false;
    const probe = await execStep(tabId, 'DETECT_PAGE', { visibilityProbe: true });
    if (!(probe.status === 'BLOCKED' && probe.blockedReason === 'TAB_NOT_VISIBLE')) {
      await trace('TAB_VISIBILITY_RESTORED', { tabId, step });
      return true;
    }
    await new Promise((resolve) => { setTimeout(resolve, TAB_VISIBILITY_POLL_MS); });
  }
}

/** 把阻断文案改成等待态，但保留 RUNNING，不让看板误显示为已停止。 */
async function waitAfterTabNotVisible(tabId, step) {
  const task = await readTask();
  const label = `等待采集窗口重新可见：${BLOCKED_LABELS.TAB_NOT_VISIBLE}`;
  await writeTask(withLog({
    ...task,
    currentStep: step,
    currentStepLabel: label,
    blockedReason: null,
  }, step, 'WAITING', label));
  await trace('TAB_VISIBILITY_WAITING', { tabId, step });
  return waitForTabVisible(tabId, step);
}

/**
 * 导航型 step（OPEN_PROFILE / GO_BACK）的专用路径。
 *
 * LinkedIn 走真实文档导航时 content script 会被销毁，sendResponse 永远不会到达。
 * 所以这里不看它的返回值——无论收到响应、超时还是连接断开，都不判定失败，
 * 统一由随后的 DETECT_PAGE 确认真实落点。这是唯一可靠的判断方式。
 */
async function navigateStep(tabId, step, input = {}) {
  if (PORT_STEPS.has(step)) {
    await execStepViaPort(tabId, step, input);
  } else {
    await Promise.race([
      chrome.tabs.sendMessage(tabId, { type: 'AIVOYA_EXEC_STEP', step, input }).catch(() => undefined),
      // 唯一允许的等待：导航结果的上限守卫，不是节奏停顿。
      new Promise((resolve) => { setTimeout(resolve, NAVIGATION_TIMEOUT_MS); }),
    ]);
  }
  // 沿用原有导航型语义：无论页面执行层响应、超时还是断开，都交给 settle()
  // 确认真实落点，避免把导航过程中的通道变化误当成业务失败。
  return settle(tabId);
}

/**
 * 按已经存下来的资料页地址直接导航。只在结果卡不在当前页面、点不到锚点时使用；
 * 它和点击卡片是同一个访问动作的两种到达方式，不是额外一次访问。
 */
async function openProfileByUrl(tabId, profileUrl) {
  await chrome.tabs.update(tabId, { url: profileUrl }).catch(() => undefined);
  await trace('OPEN_PROFILE_BY_URL', { tabId, step: 'OPEN_PROFILE' });
  const wanted = profileSlug(profileUrl);
  let landed = await settle(tabId);
  // chrome.tabs.update 不等导航提交：旧的搜索结果页还会正常应答几百毫秒，
  // settle() 问「你是什么页」，它照答「搜索结果页」，兜底于是看起来 20 毫秒就失败。
  // 和搜索链的就绪门是同一个道理——必须核对答话的是不是导航目标那一页。
  // 页面没报出地址时（只有测试桩会这样）退回按页型判断。
  for (let attempt = 0; attempt < PROFILE_NAV_ATTEMPTS; attempt += 1) {
    // 页面压根没报出地址就无从核对，按原样接受——真机上 DETECT_PAGE 一定带地址，
    // 这一条只兜住不提供地址的测试夹具，不会放松真机上的判定。
    if (landed.currentUrl === null) return landed;
    if (wanted === null || profileSlug(landed.currentUrl) === wanted) return landed;
    await new Promise((resolve) => { setTimeout(resolve, SETTLE_RETRY_MS); });
    landed = await settle(tabId);
  }
  return landed;
}

/** 从资料页地址里取出 /in/<slug>，用来核对导航是否真的到位；取不到返回 null。 */
function profileSlug(url) {
  try {
    const matched = new URL(String(url)).pathname.match(/\/in\/([^/]+)/u);
    return matched ? decodeURIComponent(matched[1]).toLocaleLowerCase('en') : null;
  } catch { return null; }
}

/** 导航后 content script 需要重新注入才能继续通信，注入后再问一次落点。 */
async function settle(tabId) {
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS; attempt += 1) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, { type: 'AIVOYA_EXEC_STEP', step: 'DETECT_PAGE', input: {} });
      if (response) return normalizeResponse(response, 'DETECT_PAGE');
    } catch { /* content script 尚未回来，下面重新注入再试 */ }
    await chrome.scripting.executeScript({ target: { tabId }, files: COLLECTOR_FILES }).catch(() => undefined);
    await new Promise((resolve) => { setTimeout(resolve, SETTLE_RETRY_MS); });
  }
  return { ok: false, step: 'DETECT_PAGE', status: 'NO_MORE', blockedReason: null, pageType: null, currentUrl: null, data: {}, note: '导航后页面执行层未恢复' };
}

/**
 * 搜索链专用的就绪门。settle() 探的是 collector-content 的 AIVOYA_EXEC_STEP，
 * 而搜索步骤住在 search-content，是另一次独立注册——前者通了不代表后者通。
 * 探针必须走 Port，因为 runSearchSteps 从头到尾用的就是 execStepViaPort；
 * 真机上用一次性消息探针 662ms 就「探通」了，紧接着第一步仍然报连接断开。
 */
async function settleSearchBridge(tabId, expectUrl = null) {
  let lastUrl = null;
  for (let attempt = 0; attempt < SEARCH_BRIDGE_ATTEMPTS; attempt += 1) {
    try {
      const response = await execStepViaPort(tabId, 'SEARCH_PING', {});
      lastUrl = response?.currentUrl ?? null;
      // 光「答了」不算就绪，还要核对答话的是谁。chrome.tabs.update 不等导航提交，
      // 旧页面会继续正常应答几百毫秒：真机上探针 5ms 就报就绪，569ms 后第一步
      // 撞上被销毁的旧脚本。所以必须比对回话人的 URL 是不是导航目标。
      if (response?.status === 'OK' && (!expectUrl || expectUrl(response.currentUrl))) {
        await trace('SEARCH_BRIDGE_READY', { tabId, attempt, currentUrl: response.currentUrl });
        return true;
      }
    } catch { /* 还没注册，下面重注入再试 */ }
    await chrome.scripting.executeScript({ target: { tabId }, files: COLLECTOR_FILES }).catch(() => undefined);
    await new Promise((resolve) => { setTimeout(resolve, SETTLE_RETRY_MS); });
  }
  await trace('SEARCH_BRIDGE_UNAVAILABLE', { tabId, attempts: SEARCH_BRIDGE_ATTEMPTS, lastUrl });
  return false;
}

/**
 * 自动搜索（任务二）的输入清洗：去控制字符、掐长度上限，空字符串按「未填写」处理。
 * 逐字符过滤（含 NUL~US 与 DEL），不用正则字面量里嵌控制字节，避免源码里混进不可见字节。
 */
function sanitizeKeyword(value) {
  if (typeof value !== 'string') return null;
  let stripped = '';
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code === undefined || code <= 0x1f || code === 0x7f) continue;
    stripped += ch;
  }
  stripped = stripped.trim();
  return stripped ? stripped.slice(0, MAX_KEYWORD_LENGTH) : null;
}

/** 只允许拼到人物搜索结果页；资料页导航仍然只走点击，这里不提供任何越权入口。 */
function buildSearchUrl(keyword) {
  const clean = sanitizeKeyword(keyword);
  return clean ? `${SEARCH_URL_PREFIX}?keywords=${encodeURIComponent(clean)}` : null;
}

function isPeopleSearchResultsUrl(href) {
  try { return new URL(href).pathname.toLowerCase().startsWith('/search/results/people/'); } catch { return false; }
}

function searchStepInput(step, input = {}) {
  const query = sanitizeKeyword(input.query ?? input.keyword);
  if (step === 'SEARCH_FOCUS_GLOBAL' || step === 'SEARCH_OPEN_LOCATIONS' || step === 'SEARCH_OPEN_ALL_FILTERS') return {};
  if (step === 'SEARCH_TYPE_QUERY' || step === 'SEARCH_SUBMIT') return { query };
  if (step === 'SEARCH_TYPE_LOCATION' || step === 'SEARCH_SELECT_LOCATION') return { location: input.location ?? null };
  if (step === 'SEARCH_SET_INDUSTRY') return { industry: input.industry ?? null };
  if (step === 'SEARCH_SET_CURRENT_COMPANY') return { company: input.company ?? null };
  if (step === 'SEARCH_APPLY_FILTERS') return { expect: input.expect ?? {} };
  return {};
}

/** 搜索页面自己的 Port 链；严格按声明顺序执行，BLOCKED 不重试、不跳过。 */
/**
 * 按输入裁剪搜索步骤。以前 SEARCH_STEPS 是无条件全跑的：面板只有关键词和数量，
 * 没人要求地点筛选，却因为结果页上找不到「Locations」按钮把整个任务停掉
 * （真机实测停在 SEARCH_OPEN_LOCATIONS / LOCATIONS_FILTER_NOT_FOUND）。
 * 没要求的筛选就不该去动它的 UI，更不该让它的缺失变成阻断。
 */
function searchStepsFor(input = {}) {
  const has = (value) => typeof value === 'string' && value.trim().length > 0;
  const wantsLocation = has(input.location);
  const wantsIndustry = has(input.industry);
  const wantsCompany = has(input.company);
  // 我们是直接导航到带 keywords= 的结果页的，就绪门刚刚才核对过「这个页面就是
  // 这个检索词的结果页」。此时再去搜索框重打一遍同样的词、再提交一次，拿到的
  // 还是同一页——纯冗余，却白白多出一整类失败面（真机上第三轮就栽在
  // SEARCH_TYPE_QUERY 的 VALUE_NOT_REFLECTED，前两轮同样的动作却成功，是偶发）。
  const needsTyping = input.queryAlreadyApplied !== true;
  return [
    ...(needsTyping ? ['SEARCH_FOCUS_GLOBAL', 'SEARCH_TYPE_QUERY', 'SEARCH_SUBMIT'] : []),
    ...(wantsLocation ? ['SEARCH_OPEN_LOCATIONS', 'SEARCH_TYPE_LOCATION', 'SEARCH_SELECT_LOCATION'] : []),
    // 行业与公司都住在「所有筛选条件」弹层里：开弹层和点「显示结果」只在真要设时才做。
    ...(wantsIndustry || wantsCompany ? ['SEARCH_OPEN_ALL_FILTERS'] : []),
    ...(wantsIndustry ? ['SEARCH_SET_INDUSTRY'] : []),
    ...(wantsCompany ? ['SEARCH_SET_CURRENT_COMPANY'] : []),
    ...(wantsIndustry || wantsCompany ? ['SEARCH_APPLY_FILTERS'] : []),
  ];
}

async function runSearchSteps(tabId, input = {}) {
  const results = [];
  const plan = searchStepsFor(input);
  await trace('SEARCH_PLAN', { tabId, steps: plan });
  for (let index = 0; index < plan.length;) {
    const step = plan[index];
    const result = await execStepViaPort(tabId, step, searchStepInput(step, input));
    results.push(result);
    if (result.status === 'BLOCKED') {
      if (result.blockedReason === 'TAB_NOT_VISIBLE') {
        if (await waitAfterTabNotVisible(tabId, step)) continue;
      }
      return {
        ok: false,
        status: 'BLOCKED',
        blockedReason: result.blockedReason,
        currentUrl: result.currentUrl,
        failedStep: step,
        results,
      };
    }
    index += 1;
  }
  return {
    ok: true,
    status: 'OK',
    blockedReason: null,
    currentUrl: results.at(-1)?.currentUrl ?? null,
    failedStep: null,
    results,
  };
}

/**
 * 把目标标签页导航到搜索结果页，再进入既有的采集循环。
 * 复用 settle()：等 content script 在新页面上重新就位、确认落点一次，
 * 之后交还给 runLoop 的 DETECT 阶段——它会再问一次页面类型，
 * 顺带处理登录失效/安全验证这些阻断（不在这里重复判断）。
 * 用户在等待期间按了暂停/停止，runLoop 会在读到最新状态后自己收住，这里不用管。
 */
async function navigateToSearchThenRun(tabId, keyword, searchInput = {}) {
  if (searchRunning) return null;
  searchRunning = true;
  try {
    return await navigateToSearchThenRunExclusive(tabId, keyword, searchInput);
  } finally {
    searchRunning = false;
  }
}

async function navigateToSearchThenRunExclusive(tabId, keyword, searchInput = {}) {
  const clean = sanitizeKeyword(keyword);
  if (!clean) { void runLoop(); return; }
  const intent = await resolveSearchIntent(clean);
  const task = await readTask();
  const variants = intent.variants.length > 0 ? intent.variants : [{ query: clean, lang: 'zh', kind: 'ORIGINAL' }];
  await writeTask({
    ...task,
    searchIntent: {
      original: clean,
      degraded: intent.degraded,
      reason: intent.reason ?? null,
      activeSources: [...intent.activeSources],
      activeSourceCount: intent.activeSources.length,
    },
    searchVariants: variants,
    searchVariantIndex: 0,
    searchRounds: [{ query: variants[0].query, lang: variants[0].lang, kind: variants[0].kind, cardsRead: 0, collected: 0 }],
    searchMatches: {},
    searchDiscoveryRounds: {},
    searchHitCounts: {},
    searchInput: { ...searchInput },
  });
  const search = await runSearchVariant(tabId, variants[0], { ...searchInput });
  if (search.status === 'BLOCKED') {
    if ((await readTask()).status === 'RUNNING') await blockTask(search.failedStep, search.blockedReason);
    return search;
  }
  void runLoop();
  return search;
}

async function runSearchVariant(tabId, variant, searchInput = {}) {
  const clean = sanitizeKeyword(variant?.query);
  const url = buildSearchUrl(clean);
  if (!clean || !url) return { status: 'BLOCKED', failedStep: 'SEARCH_FOCUS_GLOBAL', blockedReason: 'CONTENT_BRIDGE_UNAVAILABLE' };
  const currentTab = await chrome.tabs.get(tabId).catch(() => null);
  let sameQuery = false;
  try {
    const currentUrl = new URL(currentTab?.url ?? '');
    sameQuery = isPeopleSearchResultsUrl(currentUrl.href) && sanitizeKeyword(currentUrl.searchParams.get('keywords')) === clean;
  } catch { /* 当前标签页没有可比较的 URL，按需导航 */ }
  const task = await readTask();
  await writeTask(withLog({
    ...task,
    currentStep: null,
    currentStepLabel: `正在搜索「${clean}」并打开结果页`,
  }, null, 'SEARCHING', `正在跳转到搜索结果页：${clean}`));
  if (!sameQuery) {
    await chrome.tabs.update(tabId, { url }).catch(() => undefined);
    const settled = await settle(tabId);
    // settle 的失败以前被整个丢弃，代码照跑不误。它明确说了「页面执行层未恢复」就该停。
    if (settled?.ok === false && settled?.note) {
      await trace('SETTLE_FAILED', { tabId, note: settled.note });
      await blockTask('DETECT_PAGE', 'CONTENT_BRIDGE_UNAVAILABLE');
      return { status: 'BLOCKED', failedStep: 'DETECT_PAGE', blockedReason: 'CONTENT_BRIDGE_UNAVAILABLE' };
    }
  }
  // 判据必须精确到「这一轮的检索词」，不能只判「是不是人物搜索结果页」。
  // 换检索词时旧页和新页都是人物搜索结果页，宽判据会被旧页面骗过去：真机 trace 里
  // 探针 14ms 就报就绪，800ms 后第一步撞上被导航销毁的旧脚本。
  const searchReady = await settleSearchBridge(tabId, (href) => {
    try {
      const parsed = new URL(href);
      return isPeopleSearchResultsUrl(parsed.href) && sanitizeKeyword(parsed.searchParams.get('keywords')) === clean;
    } catch { return false; }
  });
  if (!searchReady) {
    await blockTask('SEARCH_FOCUS_GLOBAL', 'CONTENT_BRIDGE_UNAVAILABLE');
    return { status: 'BLOCKED', failedStep: 'SEARCH_FOCUS_GLOBAL', blockedReason: 'CONTENT_BRIDGE_UNAVAILABLE' };
  }
  // 走到这里，就绪门已经核对过页面 URL 的 keywords 就是 clean，检索词已经生效。
  const search = await runSearchSteps(tabId, { ...searchInput, query: clean, queryAlreadyApplied: true });
  return search;
}

async function resolveSearchIntent(textValue) {
  const original = { query: textValue, lang: /[\u3400-\u9fff]/u.test(textValue) ? 'zh' : 'en', kind: 'ORIGINAL' };
  const stored = await chrome.storage.session.get('aivoyaBridge').catch(() => ({}));
  const bridge = stored?.aivoyaBridge;
  if (!bridge || !isLoopbackOrigin(bridge.origin) || typeof bridge.sessionToken !== 'string' || !bridge.sessionToken) {
    await trace('SEARCH_INTENT_FALLBACK', { reason: 'UNPAIRED' });
    return { variants: [original], degraded: true, reason: 'UNPAIRED', activeSources: ['A'] };
  }
  let response;
  try {
    response = await fetch(`${bridge.origin}/v1/search-intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.sessionToken}` },
      body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, text: textValue }),
    });
  } catch {
    await trace('SEARCH_INTENT_FALLBACK', { reason: 'REQUEST_FAILED' });
    return { variants: [original], degraded: true, reason: 'REQUEST_FAILED', activeSources: ['A'] };
  }
  if (!response?.ok) {
    await trace('SEARCH_INTENT_FALLBACK', { reason: 'HTTP_ERROR', statusCode: response?.status ?? 0 });
    return { variants: [original], degraded: true, reason: 'HTTP_ERROR', activeSources: ['A'] };
  }
  let payload;
  try { payload = await response.json(); } catch {
    await trace('SEARCH_INTENT_FALLBACK', { reason: 'INVALID_RESPONSE' });
    return { variants: [original], degraded: true, reason: 'INVALID_RESPONSE', activeSources: ['A'] };
  }
  if (payload?.degraded === true) {
    await trace('SEARCH_INTENT_FALLBACK', { reason: typeof payload.reason === 'string' ? payload.reason.slice(0, 32) : 'DEGRADED' });
    const variants = normalizeSearchVariants(textValue, payload?.variants) ?? [original];
    return { variants: [original, ...variants.slice(1)], degraded: true, reason: typeof payload.reason === 'string' ? payload.reason : 'DEGRADED', activeSources: ['A'] };
  }
  const variants = normalizeSearchVariants(textValue, payload?.variants);
  if (!variants || variants.length < 2) {
    await trace('SEARCH_INTENT_FALLBACK', { reason: 'INVALID_RESPONSE' });
    return { variants: [original], degraded: true, reason: 'INVALID_RESPONSE', activeSources: ['A'] };
  }
  await trace('SEARCH_INTENT_ACCEPTED', { reason: `VARIANTS_${variants.length}` });
  return { variants, degraded: false, reason: null, activeSources: ['A', 'B'] };
}

function normalizeSearchVariants(originalText, value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const original = { query: originalText, lang: /[\u3400-\u9fff]/u.test(originalText) ? 'zh' : 'en', kind: 'ORIGINAL' };
  const seen = new Set([normalizeSearchQuery(originalText)]);
  const variants = [original];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const query = sanitizeKeyword(item.query);
    if (!query || !['TRANSLATION', 'RELATED', 'ORIGINAL'].includes(item.kind) || typeof item.lang !== 'string') continue;
    const normalized = normalizeSearchQuery(query);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    variants.push({ query, lang: item.lang.trim().slice(0, 12), kind: item.kind });
    if (variants.length >= SEARCH_MODEL_VARIANT_LIMIT + 1) break;
  }
  return variants;
}

function normalizeSearchQuery(value) {
  return typeof value === 'string' ? value.trim().toLocaleLowerCase('zh-CN') : '';
}

function hasNextSearchVariant(task) {
  return Array.isArray(task?.searchVariants) && Number(task.searchVariantIndex) + 1 < task.searchVariants.length;
}

function updateSearchRound(task, mutate) {
  const rounds = Array.isArray(task.searchRounds) ? [...task.searchRounds] : [];
  const index = Number.isSafeInteger(task.searchVariantIndex) ? task.searchVariantIndex : 0;
  if (!rounds[index]) {
    const variant = task.searchVariants?.[index];
    if (!variant) return rounds;
    rounds[index] = { query: variant.query, lang: variant.lang, kind: variant.kind, cardsRead: 0, collected: 0 };
  }
  rounds[index] = mutate({ ...rounds[index] });
  return rounds;
}

function activeSearchSources(task, includeFeedback = false) {
  const sources = Array.isArray(task?.searchIntent?.activeSources)
    ? task.searchIntent.activeSources.filter((source) => ['A', 'B', 'C'].includes(source))
    : ['A'];
  if (includeFeedback && !sources.includes('C')) sources.push('C');
  return [...new Set(sources)];
}

function feedbackTerms(cards) {
  const counts = new Map();
  for (const card of Array.isArray(cards) ? cards : []) {
    const seenInCard = new Set();
    for (const value of [card?.currentTitle, card?.currentCompany]) {
      const query = sanitizeKeyword(value);
      const normalized = normalizeSearchQuery(query);
      if (!query || !normalized || seenInCard.has(normalized)) continue;
      seenInCard.add(normalized);
      const entry = counts.get(normalized) ?? { query, count: 0, firstSeen: counts.size };
      entry.count += 1;
      counts.set(normalized, entry);
    }
  }
  return [...counts.values()]
    .sort((left, right) => right.count - left.count || left.firstSeen - right.firstSeen)
    .map((entry) => entry.query);
}

function appendFeedbackVariants(task, cards) {
  const existing = Array.isArray(task.searchVariants) ? task.searchVariants : [];
  const seen = new Set(existing.map((variant) => normalizeSearchQuery(variant?.query)).filter(Boolean));
  const available = Math.min(SEARCH_FEEDBACK_VARIANT_LIMIT, SEARCH_VARIANT_LIMIT - existing.length);
  if (available <= 0) return task;
  const feedback = [];
  for (const query of feedbackTerms(cards)) {
    const normalized = normalizeSearchQuery(query);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    feedback.push({ query, lang: /[\u3400-\u9fff]/u.test(query) ? 'zh' : 'en', kind: 'FEEDBACK' });
    if (feedback.length >= available) break;
  }
  if (feedback.length === 0) return task;
  const activeSources = activeSearchSources(task, true);
  return {
    ...task,
    searchVariants: [...existing, ...feedback],
    searchIntent: {
      ...(task.searchIntent ?? { original: existing[0]?.query ?? '', degraded: true, reason: 'UNKNOWN' }),
      activeSources,
      activeSourceCount: activeSources.length,
    },
  };
}

function uniqueCardProfiles(cards) {
  const urls = [];
  const seen = new Set();
  for (const card of Array.isArray(cards) ? cards : []) {
    const url = canonicalProfile(card?.profileUrl) ?? text(card?.profileUrl);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function sortQueueByHits(queue, hitCounts) {
  return [...queue].sort((left, right) => (hitCounts[right] ?? 0) - (hitCounts[left] ?? 0));
}

function recordSearchMatches(task, urls) {
  const index = Number.isSafeInteger(task.searchVariantIndex) ? task.searchVariantIndex : 0;
  const searchMatches = { ...(task.searchMatches ?? {}) };
  const searchDiscoveryRounds = { ...(task.searchDiscoveryRounds ?? {}) };
  const searchHitCounts = { ...(task.searchHitCounts ?? {}) };
  for (const url of urls) {
    const rounds = Array.isArray(searchMatches[url]) ? [...searchMatches[url]] : [];
    if (!rounds.includes(index)) rounds.push(index);
    searchMatches[url] = rounds;
    searchHitCounts[url] = rounds.length;
    if (!Number.isSafeInteger(searchDiscoveryRounds[url])) searchDiscoveryRounds[url] = index;
  }
  return { searchMatches, searchDiscoveryRounds, searchHitCounts };
}

function collectRoundForProfile(task, profileUrl) {
  const discoveryIndex = task.searchDiscoveryRounds?.[profileUrl];
  if (Number.isSafeInteger(discoveryIndex) && task.searchRounds?.[discoveryIndex]) {
    const rounds = [...task.searchRounds];
    rounds[discoveryIndex] = { ...rounds[discoveryIndex], collected: rounds[discoveryIndex].collected + 1 };
    return rounds;
  }
  return updateSearchRound(task, (round) => ({ ...round, collected: round.collected + 1 }));
}

async function advanceSearchVariant(tabId, reason, note) {
  const fresh = await readTask();
  if ((fresh.counts?.completed ?? 0) >= (fresh.counts?.target ?? 0)) {
    await finish('已达到目标数量', 'TARGET_REACHED');
    return 'STOPPED';
  }
  const budget = budgetSnapshot(fresh);
  if (fresh.budgetDegraded === true || budget.visitedProfiles >= budget.profileVisitBudget) {
    await stopWithReason('VISIT_BUDGET_EXHAUSTED', '资料页访问预算已用尽');
    return 'STOPPED';
  }
  const quota = await readQuota();
  if (quota.used >= DAILY_PROFILE_QUOTA) {
    await blockTask(null, 'DAILY_QUOTA_EXHAUSTED');
    return 'STOPPED';
  }
  if (!hasNextSearchVariant(fresh)) return 'NO_NEXT';
  const nextIndex = fresh.searchVariantIndex + 1;
  const variant = fresh.searchVariants[nextIndex];
  await writeTask(withLog({
    ...fresh,
    phase: 'DETECT',
    currentStep: null,
    currentStepLabel: null,
    currentProfileUrl: null,
    searchVariantIndex: nextIndex,
    consecutiveEmptyPages: 0,
    stopReason: null,
    blockedReason: null,
    searchRounds: updateSearchRound({ ...fresh, searchVariantIndex: nextIndex }, (round) => round),
  }, null, 'SEARCHING', `${note}，继续检索「${variant.query}」`));
  const search = await runSearchVariant(tabId, variant, fresh.searchInput ?? {});
  if (search.status === 'BLOCKED') {
    if ((await readTask()).status === 'RUNNING') await blockTask(search.failedStep, search.blockedReason);
    return 'STOPPED';
  }
  return 'ADVANCED';
}

/** 把落点页型翻译成阻断原因；不是阻断就返回 null。 */
function landingBlock(landed) {
  if (landed.status === 'BLOCKED') return landed.blockedReason;
  const pageType = landed.data?.pageType ?? landed.pageType;
  if (pageType === 'CHECKPOINT' || pageType === 'SECURITY_CHECK') return 'SECURITY_CHECK';
  if (pageType === 'LOGIN' || landed.data?.loggedIn === false) return 'LOGIN_REQUIRED';
  return null;
}

function landingPageType(landed) {
  return landed.data?.pageType ?? landed.pageType ?? null;
}

/** 写入「正在做什么」，让看板立刻能看到当前动作。 */
async function markStep(step, profileUrl = undefined) {
  const task = await readTask();
  return writeTask({
    ...task,
    currentStep: step,
    currentStepLabel: STEP_LABELS[step] ?? step,
    ...(profileUrl === undefined ? {} : { currentProfileUrl: profileUrl }),
  });
}

/**
 * step 执行完后重新读一次任务再合并结果：
 * 用户在 step 执行期间按下的暂停/停止不会被覆盖（暂停在 step 边界生效）。
 */
async function commit(mutate) {
  const fresh = await readTask();
  const next = mutate(fresh);
  const halted = fresh.status === 'PAUSED' || fresh.status === 'STOPPED';
  return writeTask(halted ? { ...next, status: fresh.status } : next);
}

/**
 * 阻断处置。一律立即停止，不自动重试、不自动绕过。
 *
 * 软节流信号（NAVIGATION_TIMEOUT / ANCHOR_NOT_FOUND）连续出现
 * SOFT_THROTTLE_STREAK 次时，判定为疑似限流并暂停，不自动恢复——
 * 是否继续由用户判断。
 */
async function blockTask(step, reason, diagnostics = null) {
  const fresh = await readTask();
  const soft = SOFT_THROTTLE_REASONS.has(reason);
  const streak = soft ? (fresh.softStreak ?? 0) + 1 : 0;
  const throttled = soft && streak >= SOFT_THROTTLE_STREAK;
  const finalReason = throttled ? 'RATE_LIMIT_SUSPECTED' : (reason ?? 'UNKNOWN');
  const label = BLOCKED_LABELS[finalReason] ?? '需要你人工处理后再继续';
  const stopReason = finalReason === 'DAILY_QUOTA_EXHAUSTED'
    ? 'DAILY_QUOTA'
    : (STOP_REASONS.includes(finalReason) ? finalReason : 'BLOCKED');
  const next = {
    ...fresh,
    status: throttled ? 'PAUSED' : 'BLOCKED',
    softStreak: streak,
    blockedReason: finalReason,
    notice: throttled ? THROTTLE_NOTICE : fresh.notice,
    currentStep: step,
    currentStepLabel: label,
    counts: { ...fresh.counts, blocked: (fresh.counts?.blocked ?? 0) + 1 },
    stopReason,
  };
  next.stopContext = stopContext(next, stopReason, diagnostics);
  await writeTask(withLog(next, step, throttled ? 'THROTTLE_SUSPECTED' : 'BLOCKED', label));
}

async function runLoop() {
  if (loopRunning) return;
  loopRunning = true;
  try {
    // 每轮循环都从 storage 重新读游标：被休眠后重新唤醒也能从断点续跑。
    for (let guard = 0; guard < 400; guard += 1) {
      const task = await readTask();
      if (task.status !== 'RUNNING') return;
      if (typeof task.tabId !== 'number') {
        await writeTask(withLog({ ...task, status: 'STOPPED' }, null, 'STOPPED', '采集标签页已丢失'));
        return;
      }
      const finished = await runPhase(task);
      if (finished) return;
    }
  } finally {
    loopRunning = false;
  }
}

async function runPhase(task) {
  const tabId = task.tabId;

  if (task.phase === 'DETECT') {
    await markStep('DETECT_PAGE', null);
    const result = await execStep(tabId, 'DETECT_PAGE');
    if (result.status === 'BLOCKED') { await blockTask('DETECT_PAGE', result.blockedReason); return true; }
    const pageType = result.data?.pageType ?? result.pageType;
    if (result.data?.loggedIn === false) { await blockTask('DETECT_PAGE', 'LOGIN_REQUIRED'); return true; }
    if (pageType === 'SEARCH_RESULTS') {
      await commit((fresh) => withLog({ ...fresh, phase: 'CARDS', mode: 'LIST', softStreak: 0 }, 'DETECT_PAGE', 'OK', '当前在搜索结果页'));
      return false;
    }
    if (pageType === 'PROFILE') {
      await commit((fresh) => withLog({ ...fresh, phase: 'READ_CURRENT', mode: 'SINGLE', currentProfileUrl: result.currentUrl, softStreak: 0 }, 'DETECT_PAGE', 'OK', '当前在资料页'));
      return false;
    }
    await blockTask('DETECT_PAGE', 'PAGE_TYPE_MISMATCH');
    return true;
  }

  if (task.phase === 'READ_CURRENT') {
    await markStep('READ_PROFILE');
    const result = await execStep(tabId, 'READ_PROFILE');
    if (result.status === 'BLOCKED') {
      if (result.blockedReason === 'TAB_NOT_VISIBLE') return !(await waitAfterTabNotVisible(tabId, 'READ_PROFILE'));
      await blockTask('READ_PROFILE', result.blockedReason);
      return true;
    }
    if (result.ok) {
      const saved = await saveRecord({ profileUrl: result.data?.profileUrl ?? result.currentUrl, ...result.data });
      await commit((fresh) => {
        const completed = (fresh.counts?.completed ?? 0) + (saved ? 1 : 0);
        const reason = saved && completed >= (fresh.counts?.target ?? 0) ? 'TARGET_REACHED' : 'NO_MORE_PAGES';
        const next = {
        ...fresh,
        phase: 'DONE',
        status: 'COMPLETED',
        currentStep: null,
        currentStepLabel: null,
        softStreak: 0,
        consecutiveFailures: saved ? 0 : (fresh.consecutiveFailures ?? 0) + 1,
        lastFailureReason: saved ? null : '资料页缺少可用主页地址',
        stopReason: reason,
        counts: { ...fresh.counts, completed, failed: (fresh.counts?.failed ?? 0) + (saved ? 0 : 1) },
        };
        next.stopContext = stopContext(next, reason);
        return withLog(next, 'READ_PROFILE', saved ? 'OK' : 'FAILED', saved ? `已保存：${saved.fullName ?? saved.profileUrl}` : '资料页缺少可用主页地址');
      });
      return true;
    }
    await commit((fresh) => {
      const next = {
        ...fresh,
        phase: 'DONE',
        status: 'COMPLETED',
        currentStep: null,
        currentStepLabel: null,
        consecutiveFailures: (fresh.consecutiveFailures ?? 0) + 1,
        lastFailureReason: result.note ?? '资料页读取失败',
        counts: { ...fresh.counts, failed: (fresh.counts?.failed ?? 0) + 1 },
        stopReason: 'NO_MORE_PAGES',
      };
      next.stopContext = stopContext(next, 'NO_MORE_PAGES');
      return withLog(next, 'READ_PROFILE', 'FAILED', result.note ?? '资料页读取失败');
    });
    return true;
  }

  if (task.phase === 'CARDS') {
    await markStep('READ_RESULT_CARDS', null);
    const result = await execStep(tabId, 'READ_RESULT_CARDS');
    const resultDiagnostics = result.data?.resultDiagnostics ?? result.data?.collectionDiagnostics ?? null;
    if (result.status === 'BLOCKED') { await blockTask('READ_RESULT_CARDS', result.blockedReason, resultDiagnostics); return true; }
    const cards = Array.isArray(result.data?.cards) ? result.data.cards : [];
    const resultState = result.data?.resultState ?? (cards.length > 0 ? 'CARDS_FOUND' : 'NO_ACCESSIBLE_PROFILES');
    if (resultState === 'PARSE_FAILED' || resultState === 'NOT_READY') {
      await blockTask('READ_RESULT_CARDS', resultState, resultDiagnostics);
      return true;
    }
    const urls = uniqueCardProfiles(cards);
    const cardsState = await commit((fresh) => {
      const seen = new Set([...(fresh.seen ?? []), ...(fresh.queue ?? [])]);
      const matchState = recordSearchMatches(fresh, urls);
      const added = urls.filter((url) => !seen.has(url));
      const nextQueue = sortQueueByHits([...(fresh.queue ?? []), ...added], matchState.searchHitCounts);
      const noAccessibleProfiles = resultState === 'NO_ACCESSIBLE_PROFILES';
      const consecutiveEmptyPages = noAccessibleProfiles ? (fresh.consecutiveEmptyPages ?? 0) + 1 : 0;
      const next = {
        ...fresh,
        // 有搜索变体时先把每个检索词的结果聚齐，再按命中次数开资料页；
        // 没有变体的既有任务继续沿用原来的边搜边采节奏。
        phase: fresh.searchVariants?.length > 0 ? 'NEXT_PAGE' : (nextQueue.length > 0 ? 'ITEM' : 'NEXT_PAGE'),
        queue: nextQueue,
        consecutiveEmptyPages,
        lastResultDiagnostics: resultDiagnostics,
        softStreak: 0,
        ...matchState,
        searchRounds: updateSearchRound(fresh, (round) => ({ ...round, cardsRead: round.cardsRead + cards.length })),
      };
      return withLog(appendFeedbackVariants(next, cards), 'READ_RESULT_CARDS', result.status, `读到 ${cards.length} 张卡片，新增 ${added.length} 位候选`);
    });
    if (cardsState.consecutiveEmptyPages >= EMPTY_PAGE_LIMIT) {
      // 空页计数由 advanceSearchVariant 清零，所以它是「按检索词」算的：撞上限只说明
      // 最后一个词也翻到底了（单页为空时下面那段就已经换过词），不等于任务没东西可做。
      // 队列里攒着的候选必须先开完，和 NO_MORE_PAGES 那条健康路径一样，停止是最后手段。
      // 原来这里直接 stopWithReason，真机上把已聚齐的 8 位候选整批丢掉、一个没打开。
      if ((await readTask()).queue?.length > 0) {
        await commit((fresh) => ({ ...fresh, phase: 'ITEM' }));
        return false;
      }
      const reason = resultState === 'NO_ACCESSIBLE_PROFILES' ? 'NO_ACCESSIBLE_PROFILES' : 'EMPTY_PAGES';
      await stopWithReason(reason, resultState === 'NO_ACCESSIBLE_PROFILES'
        ? `连续 ${cardsState.consecutiveEmptyPages} 页结果对当前账号不可访问`
        : `连续 ${cardsState.consecutiveEmptyPages} 页没有可用卡片`, resultDiagnostics);
      return true;
    }
    // 当前已发现的候选足够完成目标时，先开资料页；目标达成后不得再换词。
    if ((cardsState.counts?.completed ?? 0) + (cardsState.queue?.length ?? 0) >= (cardsState.counts?.target ?? 0)) {
      await commit((fresh) => ({ ...fresh, phase: 'ITEM' }));
      return false;
    }
    if ((cards.length === 0 || resultState === 'NO_ACCESSIBLE_PROFILES') && hasNextSearchVariant(cardsState)) {
      const outcome = await advanceSearchVariant(tabId, resultState, '本轮没有可用结果');
      if (outcome === 'ADVANCED') return false;
      if (outcome === 'STOPPED') return true;
    }
    return false;
  }

  if (task.phase === 'ITEM') {
    const counts = task.counts ?? {};
    if ((counts.completed ?? 0) >= (counts.target ?? 0)) { await finish('已达到目标数量', 'TARGET_REACHED'); return true; }
    const queue = Array.isArray(task.queue) ? task.queue : [];
    if (queue.length === 0) {
      await commit((fresh) => ({ ...fresh, phase: 'NEXT_PAGE' }));
      return false;
    }
    const profileUrl = queue[0];
    const resumeProfileRead = task.currentStep === 'READ_PROFILE' && task.currentProfileUrl === profileUrl;
    if (!resumeProfileRead) {
      const budget = budgetSnapshot(task);
      if (task.budgetDegraded === true || budget.visitedProfiles >= budget.profileVisitBudget) {
        await stopWithReason('VISIT_BUDGET_EXHAUSTED', '资料页访问预算已用尽');
        return true;
      }
      const quota = await readQuota();
      if (quota.used >= DAILY_PROFILE_QUOTA) { await blockTask(null, 'DAILY_QUOTA_EXHAUSTED'); return true; }
    }

    if (!resumeProfileRead) {
      await markStep('OPEN_PROFILE', profileUrl);
      // 计数点必须在唯一的 OPEN_PROFILE 导航调用之前；无论落点、读取或保存结果如何，访问都已发生。
      const visitState = await commit((fresh) => {
        const currentBudget = budgetSnapshot(fresh);
        return {
          ...fresh,
          profileVisitBudget: currentBudget.profileVisitBudget,
          visitedProfiles: currentBudget.visitedProfiles + 1,
        };
      });
      if (visitState.budgetDegraded === true) {
        await stopWithReason('VISIT_BUDGET_EXHAUSTED', '访问预算状态无法持久化，已保守停止');
        return true;
      }
      let landed = await navigateStep(tabId, 'OPEN_PROFILE', { profileUrl });
      const landedBlock = landingBlock(landed);
      if (landedBlock) { await blockTask('OPEN_PROFILE', landedBlock); return true; }
      if (landingPageType(landed) !== 'PROFILE') {
        // 点击是在当前页面的 DOM 里找卡片。队列里的候选可能来自更早那个检索词的
        // 结果页，卡片早就不在页面上了，点击必然找不到锚点——真机上 5 位候选
        // 全在 4 毫秒内失败就是这个原因。这时按已经存下来的地址直接导航过去：
        // 同一次访问，只是到达方式从点击换成打开地址，不额外消耗访问预算
        // （预算在上面那次导航之前就已经计过了）。
        const direct = await openProfileByUrl(tabId, profileUrl);
        const directBlock = landingBlock(direct);
        if (directBlock) { await blockTask('OPEN_PROFILE', directBlock); return true; }
        if (landingPageType(direct) === 'PROFILE') landed = direct;
      }
      if (landingPageType(landed) !== 'PROFILE') {
        // 点击和直接打开地址都没到资料页，记一次失败跳下一位；不重试同一位。
        const failedState = await commit((fresh) => withLog({
          ...fresh,
          queue: (fresh.queue ?? []).filter((item) => item !== profileUrl),
          seen: [...(fresh.seen ?? []), profileUrl],
          consecutiveFailures: (fresh.consecutiveFailures ?? 0) + 1,
          lastFailureReason: '这一位没能打开，跳到下一位',
          counts: { ...fresh.counts, failed: (fresh.counts?.failed ?? 0) + 1 },
        }, 'OPEN_PROFILE', 'FAILED', '这一位没能打开，跳到下一位'));
        if ((failedState.consecutiveFailures ?? 0) >= CONSECUTIVE_FAILURE_LIMIT) {
          await stopWithReason('CONSECUTIVE_FAILURES', '连续资料页访问失败已达到上限');
          return true;
        }
        return false;
      }
    }

    await markStep('READ_PROFILE', profileUrl);
    const read = await execStep(tabId, 'READ_PROFILE');
    if (read.status === 'BLOCKED') {
      if (read.blockedReason === 'TAB_NOT_VISIBLE') return !(await waitAfterTabNotVisible(tabId, 'READ_PROFILE'));
      await blockTask('READ_PROFILE', read.blockedReason);
      return true;
    }
    const saved = read.ok ? await saveRecord({ profileUrl, ...read.data }) : null;
    const resultNote = saved ? `已保存：${saved.fullName ?? saved.profileUrl}` : (read.note ?? '资料页读取失败');
    const savedState = await commit((fresh) => withLog({
      ...fresh,
      queue: (fresh.queue ?? []).filter((item) => item !== profileUrl),
      seen: [...(fresh.seen ?? []), profileUrl],
      softStreak: saved ? 0 : (fresh.softStreak ?? 0),
      consecutiveFailures: saved ? 0 : (fresh.consecutiveFailures ?? 0) + 1,
      lastFailureReason: saved ? null : resultNote,
      counts: {
        ...fresh.counts,
        completed: (fresh.counts?.completed ?? 0) + (saved ? 1 : 0),
        failed: (fresh.counts?.failed ?? 0) + (saved ? 0 : 1),
      },
      searchRounds: saved ? collectRoundForProfile(fresh, profileUrl) : fresh.searchRounds,
    }, 'READ_PROFILE', saved ? 'OK' : 'FAILED', resultNote));
    if (!saved && (savedState.consecutiveFailures ?? 0) >= CONSECUTIVE_FAILURE_LIMIT) {
      await stopWithReason('CONSECUTIVE_FAILURES', '连续资料页读取失败已达到上限');
      return true;
    }

    // history.back() 同样可能销毁 content script，因此也走导航路径确认落点。
    const remaining = (await readTask()).queue ?? [];
    if (remaining.length === 0) return false;
    await markStep('GO_BACK');
    const back = await navigateStep(tabId, 'GO_BACK');
    const backBlock = landingBlock(back);
    if (backBlock) { await blockTask('GO_BACK', backBlock); return true; }
    if (landingPageType(back) !== 'SEARCH_RESULTS') {
      // OPEN_PROFILE 靠点击结果卡，离开列表页就没法继续；如实收尾，不乱跳 URL。
      const outcome = await advanceSearchVariant(tabId, 'NO_MORE_PAGES', '未能回到候选列表，已停止');
      if (outcome === 'ADVANCED') return false;
      if (outcome === 'STOPPED') return true;
      await finish('未能回到候选列表，已停止', 'NO_MORE_PAGES');
      return true;
    }
    return false;
  }

  if (task.phase === 'NEXT_PAGE') {
    await markStep('NEXT_RESULTS_PAGE', null);
    const result = await execStep(tabId, 'NEXT_RESULTS_PAGE');
    if (result.status === 'BLOCKED') { await blockTask('NEXT_RESULTS_PAGE', result.blockedReason); return true; }
    if (result.ok && result.data?.hasNext === true) {
      await commit((fresh) => withLog({ ...fresh, phase: 'CARDS', softStreak: 0 }, 'NEXT_RESULTS_PAGE', 'OK', '已翻到下一页'));
      return false;
    }
    const current = await readTask();
    if ((current.counts?.completed ?? 0) + (current.queue?.length ?? 0) >= (current.counts?.target ?? 0)) {
      await commit((fresh) => ({ ...fresh, phase: 'ITEM' }));
      return false;
    }
    const outcome = await advanceSearchVariant(tabId, 'NO_MORE_PAGES', '没有更多候选');
    if (outcome === 'ADVANCED') return false;
    if (outcome === 'STOPPED') return true;
    if ((await readTask()).queue?.length > 0) {
      await commit((fresh) => ({ ...fresh, phase: 'ITEM' }));
      return false;
    }
    await finish('没有更多候选', 'NO_MORE_PAGES');
    return true;
  }

  await finish('任务结束', 'NO_MORE_PAGES');
  return true;
}

async function stopWithReason(reason, note, diagnostics = null) {
  const fresh = await readTask();
  const next = {
    ...fresh,
    phase: 'DONE',
    status: 'STOPPED',
    currentStep: null,
    currentStepLabel: null,
    currentProfileUrl: fresh.currentProfileUrl ?? null,
    stopReason: reason,
    blockedReason: reason === 'NO_ACCESSIBLE_PROFILES' ? reason : (fresh.blockedReason ?? null),
  };
  next.stopContext = stopContext(next, reason, diagnostics);
  await writeTask(withLog(next, null, 'STOPPED', note));
}

async function finish(note, reason = 'NO_MORE_PAGES') {
  const fresh = await readTask();
  const next = {
    ...fresh,
    phase: 'DONE',
    status: 'COMPLETED',
    currentStep: null,
    currentStepLabel: null,
    currentProfileUrl: null,
    stopReason: reason,
  };
  next.stopContext = stopContext(next, reason);
  await writeTask(withLog(next, null, 'COMPLETED', note));
}

async function projectState() {
  const task = await readTask();
  const records = await readRecords();
  const budget = budgetSnapshot(task);
  return {
    status: task.status,
    currentStep: task.currentStep ?? null,
    currentStepLabel: task.currentStepLabel ?? null,
    currentProfileUrl: task.currentProfileUrl ?? null,
    counts: {
      target: task.counts?.target ?? 0,
      completed: task.counts?.completed ?? 0,
      failed: task.counts?.failed ?? 0,
      blocked: task.counts?.blocked ?? 0,
    },
    profileVisitBudget: budget.profileVisitBudget,
    visitedProfiles: budget.visitedProfiles,
    searchIntent: task.searchIntent ?? null,
    searchVariants: Array.isArray(task.searchVariants) ? task.searchVariants : [],
    searchRounds: Array.isArray(task.searchRounds) ? task.searchRounds : [],
    searchHitCounts: task.searchHitCounts ?? {},
    consecutiveFailures: task.consecutiveFailures ?? 0,
    consecutiveEmptyPages: task.consecutiveEmptyPages ?? 0,
    stopReason: task.stopReason ?? null,
    stopContext: task.stopContext ?? null,
    budgetDegraded: task.budgetDegraded === true,
    budgetDegradedReason: task.budgetDegradedReason ?? null,
    blockedReason: task.blockedReason ?? null,
    blockedLabel: task.blockedReason ? (BLOCKED_LABELS[task.blockedReason] ?? '需要你人工处理后再继续') : null,
    notice: task.notice ?? null,
    quota: { used: (await readQuota()).used, limit: DAILY_PROFILE_QUOTA },
    records: [...records].reverse().slice(0, MAX_RECENT),
    log: [...(Array.isArray(task.log) ? task.log : [])].slice(-MAX_LOG).reverse(),
  };
}

/**
 * 找目标 LinkedIn 标签页。内容脚本发来的消息自带 sender.tab，直接用；
 * 独立弹窗没有宿主标签页，sender.tab 是 undefined，
 * 这时要主动跨窗口找一个 LinkedIn 标签页，多个时取最近活跃的那个。
 */
async function resolveTabId(sender) {
  if (typeof sender?.tab?.id === 'number') return sender.tab.id;
  return resolveLinkedInTabId();
}

async function resolveLinkedInTabId() {
  // 不要加 lastFocusedWindow：它的语义是「筛选出（不）在最后聚焦窗口里的标签」，
  // 不是「不限定窗口」。写 false 会把当前聚焦窗口里的 LinkedIn 标签全部排除掉，
  // 于是正常使用场景 100% 报「找不到 LinkedIn 标签页」。真机实测过。
  const tabs = await chrome.tabs.query({ url: 'https://www.linkedin.com/*' }).catch(() => []);
  if (!Array.isArray(tabs) || tabs.length === 0) return null;
  // 优先当前窗口里正激活的那个 LinkedIn 标签；这本身就是「最近活跃」。
  const active = tabs.find((tab) => tab.active === true && typeof tab.id === 'number');
  if (active) return active.id;
  // 多个候选都不是当前激活标签（例如都在后台窗口里）时，按 lastAccessed 挑最近用过的那个。
  const sorted = [...tabs].sort((a, b) => numberOrZero(b.lastAccessed) - numberOrZero(a.lastAccessed));
  const top = sorted[0];
  return typeof top?.id === 'number' ? top.id : null;
}

function numberOrZero(value) { return typeof value === 'number' && Number.isFinite(value) ? value : 0; }

async function handleTaskMessage(message, sender) {
  if (message.type === 'AIVOYA_GET_STATE') {
    await recoverPendingStepTimeout();
    const task = await readTask();
    // 面板 1 秒一次的轮询同时兼作保活：被休眠后重新唤醒时把未完成的任务接回去。
    if (task.status === 'RUNNING' && !loopRunning && !searchRunning) void runLoop();
    return projectState();
  }

  if (message.type === 'AIVOYA_EXPORT_RECORDS') {
    return { records: await readRecords() };
  }

  if (message.type === 'AIVOYA_TASK_START') {
    // 当日配额优先于一切：用完就拒绝启动，不给「就再试一次」的口子。
    const quota = await readQuota();
    if (quota.used >= DAILY_PROFILE_QUOTA) {
      const previous = await readTask();
      const next = {
        ...previous, status: 'BLOCKED', blockedReason: 'DAILY_QUOTA_EXHAUSTED', notice: QUOTA_NOTICE,
        currentStep: null, currentStepLabel: QUOTA_NOTICE,
        stopReason: 'DAILY_QUOTA',
      };
      next.stopContext = stopContext(next, 'DAILY_QUOTA');
      await writeTask(withLog(next, null, 'BLOCKED', QUOTA_NOTICE));
      return projectState();
    }

    const tabId = await resolveTabId(sender);
    const requested = Number(message?.input?.targetCount);
    const asked = Math.max(1, Number.isFinite(requested) ? Math.floor(requested) : 5);
    const remaining = DAILY_PROFILE_QUOTA - quota.used;
    const target = Math.min(asked, MAX_TASK_TARGET, remaining);
    const notice = asked > target
      ? `目标数量已从 ${asked} 位截断到 ${target} 位（单次上限 ${MAX_TASK_TARGET} 位，今日剩余 ${remaining} 位）`
      : null;
    // 填了关键词就先跳转搜索结果页再采集；留空维持原行为——采当前页面已经搜好的结果。
    const keyword = sanitizeKeyword(message?.input?.keyword);
    const startNote = tabId === null
      ? '找不到 LinkedIn 标签页'
      : keyword
        ? `开始采集，目标 ${target} 位，先自动搜索「${keyword}」（今日已采 ${quota.used}/${DAILY_PROFILE_QUOTA}）`
        : `开始采集，目标 ${target} 位（今日已采 ${quota.used}/${DAILY_PROFILE_QUOTA}）`;
    await writeTask(withLog(withLog({
      ...emptyTask(),
      status: tabId === null ? 'STOPPED' : 'RUNNING',
      phase: 'DETECT',
      tabId,
      notice,
      counts: { target, completed: 0, failed: 0, blocked: 0 },
      profileVisitBudget: profileVisitBudgetForTarget(target),
      visitedProfiles: 0,
      consecutiveFailures: 0,
      consecutiveEmptyPages: 0,
      stopReason: null,
      stopContext: null,
      lastFailureReason: null,
      budgetDegraded: false,
      budgetDegradedReason: null,
    }, null, tabId === null ? 'STOPPED' : 'RUNNING', startNote),
    null, notice ? 'TRUNCATED' : null, notice));
    if (tabId !== null) {
      if (keyword) void navigateToSearchThenRun(tabId, keyword, message.input ?? {});
      else void runLoop();
    }
    return projectState();
  }

  if (message.type === 'AIVOYA_TASK_PAUSE') {
    const task = await readTask();
    if (task.status === 'RUNNING') await writeTask(withLog({ ...task, status: 'PAUSED' }, task.currentStep, 'PAUSED', '已暂停，当前动作执行完即停'));
    return projectState();
  }

  if (message.type === 'AIVOYA_TASK_RESUME') {
    const task = await readTask();
    if (task.status === 'PAUSED') {
      await writeTask(withLog({ ...task, status: 'RUNNING' }, task.currentStep, 'RUNNING', '继续采集'));
      void runLoop();
    }
    return projectState();
  }

  if (message.type === 'AIVOYA_TASK_STOP') {
    const task = await readTask();
    await writeTask(withLog({ ...task, status: 'STOPPED', currentStep: null, currentStepLabel: null }, task.currentStep, 'STOPPED', '已停止'));
    return projectState();
  }

  return projectState();
}

function text(value) { return typeof value === 'string' && value.trim() !== '' ? value.trim() : null; }

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'AIVOYA_PAIR_PAGE') {
    void pair(message, sender);
  } else if (message?.type === 'AIVOYA_LINKEDIN_PAGE_READY' && sender.tab?.id) {
    void observeTab(sender.tab.id);
  } else if (message?.type === 'AIVOYA_PANEL_POPOUT') {
    void trace('PANEL_POPOUT_MESSAGE_RECEIVED', { tabId: sender?.tab?.id });
    void handlePanelPopout(sender?.tab?.windowId).catch((error) => trace('PANEL_POPOUT_FAILED', { errorCode: error?.name ?? 'Error' }));
  } else if (message?.type === 'AIVOYA_PANEL_RETRACT') {
    void trace('PANEL_RETRACT_MESSAGE_RECEIVED');
    void handlePanelRetract().catch((error) => trace('PANEL_RETRACT_FAILED', { errorCode: error?.name ?? 'Error' }));
  } else if (TASK_MESSAGES.has(message?.type)) {
    handleTaskMessage(message, sender).then(sendResponse, (error) => sendResponse({ ok: false, errorCode: error?.name ?? 'Error' }));
    return true;
  }
  return undefined;
});

/* ------------------------------------------------------------------ *
 * 独立弹窗窗口：页面内面板头部「弹出到独立窗口」/ 弹窗头部「收回到页面」
 *
 * 复用同一个 sidepanel.html/panel bundle，承载方式是 chrome.windows.create
 * 打开的独立弹窗——可拖动、可缩放，完全不注入 LinkedIn 页面，不会遮挡任何内容。
 * 窗口 id 存 storage.session（弹窗生命周期本来就跟浏览器会话绑定，不需要跨重启
 * 持久化）；尺寸存 storage.local，跨会话记住用户调整过的大小。
 * ------------------------------------------------------------------ */

async function readPopupWindowSize() {
  const stored = await chrome.storage.local.get(POPUP_WINDOW_SIZE_KEY).catch(() => ({}));
  const size = stored?.[POPUP_WINDOW_SIZE_KEY];
  const width = Number(size?.width);
  const height = Number(size?.height);
  return {
    width: Number.isFinite(width) && width > 0 ? Math.round(width) : DEFAULT_POPUP_WIDTH,
    height: Number.isFinite(height) && height > 0 ? Math.round(height) : DEFAULT_POPUP_HEIGHT,
  };
}

/** 上次记住的弹窗位置（拖拽后由 rememberPopupWindowSize 一并存）；没记过时两个字段都是 undefined。 */
async function readPopupWindowPosition() {
  const stored = await chrome.storage.local.get(POPUP_WINDOW_SIZE_KEY).catch(() => ({}));
  const size = stored?.[POPUP_WINDOW_SIZE_KEY];
  const left = Number(size?.left);
  const top = Number(size?.top);
  return {
    left: Number.isFinite(left) ? Math.round(left) : undefined,
    top: Number.isFinite(top) ? Math.round(top) : undefined,
  };
}

async function rememberPopupWindowSize(win) {
  if (!win || typeof win.width !== 'number' || typeof win.height !== 'number') return;
  if (win.width <= 0 || win.height <= 0) return;
  const stored = await chrome.storage.local.get(POPUP_WINDOW_SIZE_KEY).catch(() => ({}));
  const previous = stored?.[POPUP_WINDOW_SIZE_KEY];
  const next = { width: win.width, height: win.height };
  // 位置一并记（铭哥追加需求）：拖拽事件没带 left/top 时不覆盖已经记住的值。
  if (typeof win.left === 'number') next.left = win.left;
  else if (typeof previous?.left === 'number') next.left = previous.left;
  if (typeof win.top === 'number') next.top = win.top;
  else if (typeof previous?.top === 'number') next.top = previous.top;
  await chrome.storage.local.set({ [POPUP_WINDOW_SIZE_KEY]: next }).catch(() => undefined);
}

/** 弹窗贴当前浏览器窗口内右侧、往下偏移一点再打开，不弹到屏幕另一边（铭哥反馈+实测数据）。 */
const POPUP_DOCK_RIGHT_MARGIN_PX = 24;
const POPUP_DOCK_TOP_OFFSET_PX = 80;

/**
 * 算新建弹窗的位置：有用户拖拽记忆时优先沿用记忆；首次打开才取当前浏览器窗口的
 * 几何信息现算（left = 锚定窗口 left + width − 弹窗宽 − 24，top = 锚定窗口 top + 80）。
 * 锚定窗口来自发消息的标签页；拿不到且没有位置记忆时不传 left/top，交给浏览器自己决定——
 * 不能因为这个非核心的视觉细节让弹窗打不开。
 */
async function computePopupWindowBounds(anchorWindowId) {
  const { width, height } = await readPopupWindowSize();
  const remembered = await readPopupWindowPosition();
  if (typeof remembered.left === 'number' && typeof remembered.top === 'number') {
    return { width, height, left: remembered.left, top: remembered.top };
  }

  let anchor = null;
  if (typeof anchorWindowId === 'number') {
    anchor = await chrome.windows.get(anchorWindowId).catch(() => null);
  }
  if (!anchor) {
    anchor = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
  }
  if (anchor && typeof anchor.left === 'number' && typeof anchor.top === 'number' && typeof anchor.width === 'number') {
    return {
      width, height,
      left: Math.round(anchor.left + anchor.width - width - POPUP_DOCK_RIGHT_MARGIN_PX),
      top: Math.round(anchor.top + POPUP_DOCK_TOP_OFFSET_PX),
    };
  }
  return { width, height };
}

let popupOpenPromise = null;

/** 打开弹窗；已经开着的就聚焦它，不叠出第二个。用记住的尺寸，没记过就用默认值。 */
function openOrFocusPopupWindow(anchorWindowId) {
  if (popupOpenPromise) return popupOpenPromise;
  popupOpenPromise = (async () => {
    await trace('POPUP_WINDOW_OPEN_STARTED');
    const stored = await chrome.storage.session.get(POPUP_WINDOW_ID_KEY).catch(() => ({}));
    const existingId = stored?.[POPUP_WINDOW_ID_KEY];
    if (typeof existingId === 'number') {
      const existing = await chrome.windows.get(existingId).catch(() => null);
      if (existing) {
        await chrome.windows.update(existingId, { focused: true }).catch(() => undefined);
        await trace('POPUP_WINDOW_FOCUSED_EXISTING', { windowId: existingId });
        await trace('POPUP_WINDOW_OPEN_FINISHED', { windowId: existingId });
        return existingId;
      }
      await chrome.storage.session.set({ [POPUP_WINDOW_ID_KEY]: null }).catch(() => undefined);
    }

    const bounds = await computePopupWindowBounds(anchorWindowId);
    const created = await chrome.windows.create({
      url: chrome.runtime.getURL('sidepanel.html'),
      type: 'popup',
      ...bounds,
    }).catch(() => null);
    if (typeof created?.id === 'number') {
      await chrome.windows.update(created.id, bounds).catch(() => undefined);
      await trace('POPUP_WINDOW_BOUNDS_APPLIED', { windowId: created.id, bounds });
      await chrome.storage.session.set({ [POPUP_WINDOW_ID_KEY]: created.id }).catch(() => undefined);
      await trace('POPUP_WINDOW_CREATED', { windowId: created.id });
      await trace('POPUP_WINDOW_OPEN_FINISHED', { windowId: created.id });
      return created.id;
    }
    await trace('POPUP_WINDOW_CREATE_FAILED');
    return null;
  })();
  popupOpenPromise = popupOpenPromise.finally(() => { popupOpenPromise = null; });
  return popupOpenPromise;
}

async function writePanelHostState(host, visible, reason) {
  const details = { host, visible, ...(reason ? { reason } : {}) };
  await trace('PANEL_STATE_WRITE_STARTED', details);
  try {
    await chrome.storage.local.set({ [PANEL_HOST_KEY]: host, [PANEL_VISIBLE_KEY]: visible });
    await trace('PANEL_STATE_WRITE_FINISHED', details);
  } catch (error) {
    await trace('PANEL_STATE_WRITE_FAILED', { errorCode: error?.name ?? 'Error' });
    throw error;
  }
}

/**
 * 页面内面板头部点「弹出到独立窗口」：开/聚焦弹窗，同时把页面内面板标记为隐藏——
 * 面板从此只挂在弹窗里，不会两处同时显示同一份 UI。每一步都打 trace，真机排查
 * 「弹出了窗口但状态没写」这类问题时不用再猜是哪一段——铭哥反馈过这个真机 bug，
 * 有 trace 才能定位是消息没送达、openOrFocusPopupWindow 卡住，还是写 storage 那步出的问题。
 */
async function handlePanelPopout(anchorWindowId) {
  await trace('PANEL_POPOUT_REQUESTED');
  const windowId = await openOrFocusPopupWindow(anchorWindowId);
  await trace('PANEL_POPOUT_WINDOW_RESOLVED', { windowId: windowId ?? null });
  if (typeof windowId !== 'number') {
    await trace('PANEL_POPOUT_STATE_SKIPPED');
    return null;
  }
  await writePanelHostState('popup', false, 'popout');
  return windowId;
}

/**
 * 弹窗头部点「收回到页面」：关掉弹窗即可，收尾统一交给下面的 windows.onRemoved——
 * 用户直接点窗口 × 关闭时也会触发同一个监听器，两条路径完全等价，不重复写状态。
 * 没记到窗口 id（弹窗可能已经不存在）时直接兜底收尾，不留死状态。
 */
async function handlePanelRetract() {
  await trace('PANEL_RETRACT_REQUESTED');
  const stored = await chrome.storage.session.get(POPUP_WINDOW_ID_KEY).catch(() => ({}));
  const windowId = stored?.[POPUP_WINDOW_ID_KEY];
  if (typeof windowId === 'number') {
    await chrome.windows.remove(windowId).catch(() => undefined);
    await retractToPage();
    return;
  }
  await trace('PANEL_RETRACT_NO_WINDOW_ID_FALLBACK');
  await retractToPage();
}

/** 把面板状态收回页面宿主：LinkedIn 页面内面板据此（storage.onChanged）自动重新显示。 */
async function retractToPage() {
  await writePanelHostState('page', true, 'retract');
}

/**
 * 点击工具栏图标的统一入口，行为矩阵三行：
 * - 面板当前挂在弹窗里（aivoyaPanelHost === 'popup'）：聚焦/重开那个弹窗——铭哥追加
 *   需求：用户关掉弹窗后光靠页面内面板没法回去，图标要能接回来，不止页面面板一个入口。
 * - 其余情况下，当前标签页是 LinkedIn：向页面发 AIVOYA_PANEL_TOGGLE，切换页面内面板
 *   的显隐（显隐状态由内容脚本自己持久化到 storage.local，刷新页面/重开浏览器都保持）。
 * - 当前标签页不是 LinkedIn：直接打开一个新的 LinkedIn 标签页，而不是对着无关页面发消息。
 * 不再有任何路径打开原生侧边栏；独立弹窗的另一个入口是面板头部的「弹出到独立窗口」
 * 按钮（见 handlePanelPopout）。
 */
async function handleActionClick(tab) {
  const stored = await chrome.storage.local.get(PANEL_HOST_KEY).catch(() => ({}));
  if (stored?.[PANEL_HOST_KEY] === 'popup') {
    await openOrFocusPopupWindow(tab?.windowId);
    return;
  }
  if (isLinkedInUrl(tab?.url) && typeof tab?.id === 'number') {
    await chrome.tabs.sendMessage(tab.id, { type: 'AIVOYA_PANEL_TOGGLE' }).catch(() => undefined);
    return;
  }
  await chrome.tabs.create({ url: 'https://www.linkedin.com/feed/' }).catch(() => undefined);
}

globalThis.AivoyaScheduler = {
  runLoop, handleTaskMessage, projectState, readTask, writeTask, readRecords, saveRecord, sanitizeRecord, triState, mergeRecord, emptyTask, readQuota, localDateKey, settle, settleSearchBridge,
  execStep, execStepViaPort, navigateStep, activateCollectionTab,
  getServiceWorkerGeneration,
  recoverPendingStepTimeout, expireStepTimeout, readStepTimeoutState,
  MAX_TASK_TARGET, DAILY_PROFILE_QUOTA, SOFT_THROTTLE_STREAK,
  PROFILE_VISIT_MULTIPLIER, CONSECUTIVE_FAILURE_LIMIT, EMPTY_PAGE_LIMIT, STOP_REASONS,
  resolveLinkedInTabId, sanitizeKeyword, buildSearchUrl, navigateToSearchThenRun,
  SEARCH_STEPS, searchStepsFor, runSearchSteps,
  openOrFocusPopupWindow, handleActionClick, readPopupWindowSize, rememberPopupWindowSize,
  readPopupWindowPosition, computePopupWindowBounds,
  handlePanelPopout, handlePanelRetract, retractToPage,
  POPUP_WINDOW_ID_KEY, POPUP_WINDOW_SIZE_KEY, DEFAULT_POPUP_WIDTH, DEFAULT_POPUP_HEIGHT,
  POPUP_DOCK_RIGHT_MARGIN_PX, POPUP_DOCK_TOP_OFFSET_PX,
  PANEL_VISIBLE_KEY, PANEL_HOST_KEY, SEARCH_URL_PREFIX, MAX_KEYWORD_LENGTH, STEP_PORT_TIMEOUT_MS,
  STEP_TIMEOUT_KEY, STEP_TIMEOUT_ALARM_PREFIX, STEP_TIMEOUT_ALARM_DELAY_MINUTES,
};

const stepTimeoutStartupRecovery = recoverPendingStepTimeout();
globalThis.AivoyaScheduler.startupRecovery = stepTimeoutStartupRecovery;

chrome.alarms?.onAlarm?.addListener((alarm) => {
  if (typeof alarm?.name !== 'string' || !alarm.name.startsWith(STEP_TIMEOUT_ALARM_PREFIX)) return;
  void expireStepTimeout(alarm.name.slice(STEP_TIMEOUT_ALARM_PREFIX.length));
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && isLinkedInUrl(tab.url)) void ensureContentBridge(tabId);
});
chrome.tabs.onActivated.addListener(({ tabId }) => { void ensureContentBridge(tabId); });

/*
 * 点击扩展工具栏图标的唯一入口：sidePanel 权限与 openPanelOnActionClick 都已经删除，
 * 浏览器不会代为打开任何原生 UI，onClicked 每次点击都会触发，路由逻辑见 handleActionClick。
 */
chrome.action?.onClicked?.addListener?.((tab) => { void handleActionClick(tab); });

/*
 * 记住用户手动拖拽调整过的弹窗尺寸，下次打开用同样的尺寸。
 * onBoundsChanged 不是所有 Chromium 版本/测试环境都有，可选链保护，
 * 取不到就跳过记忆，不影响弹窗本身的开关。
 */
chrome.windows?.onBoundsChanged?.addListener?.((win) => {
  void chrome.storage.session.get(POPUP_WINDOW_ID_KEY).then((stored) => {
    if (stored?.[POPUP_WINDOW_ID_KEY] === win.id) void rememberPopupWindowSize(win);
  });
});
/**
 * 弹窗关闭后的统一收尾：清掉记的窗口 id（下次打开走新建而不是聚焦一个已经不存在的
 * 窗口），并把面板状态收回页面宿主。这个监听器覆盖两条路径——用户点「收回到页面」
 * 按钮触发的 chrome.windows.remove()，和用户直接点窗口 × 关闭——两者对 Chrome 来说
 * 是同一个事件，因此天然等价，不需要分别处理。
 */
chrome.windows?.onRemoved?.addListener?.((windowId) => {
  void (async () => {
    const stored = await chrome.storage.session.get(POPUP_WINDOW_ID_KEY).catch(() => ({}));
    if (stored?.[POPUP_WINDOW_ID_KEY] !== windowId) {
      // 关掉的不是我们跟踪的那个弹窗（比如用户别的普通浏览器窗口）：如实记一笔再跳过，
      // 排查「弹窗被误判成已关闭」时能看出这条分支有没有被错误命中。
      await trace('WINDOW_REMOVED_IGNORED', { windowId });
      return;
    }
    await chrome.storage.session.set({ [POPUP_WINDOW_ID_KEY]: null }).catch(() => undefined);
    await trace('POPUP_WINDOW_REMOVED', { windowId });
    await retractToPage();
  })().catch((error) => { void trace('POPUP_WINDOW_REMOVE_HANDLING_FAILED', { errorCode: error?.name ?? 'Error' }); });
});

async function pair(message, sender) {
  await trace('PAIR_MESSAGE_RECEIVED');
  try {
    if (!isLoopbackOrigin(message.origin) || !sender.url?.startsWith(`${message.origin}/pair/`)) return trace('PAIR_REJECTED');
    const response = await fetch(`${message.origin}/v1/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, pairId: message.pairId, code: message.code })
    });
    if (!response.ok) return trace('PAIR_HTTP_REJECTED', { statusCode: response.status });
    const session = await response.json();
    await chrome.storage.session.set({ aivoyaBridge: { origin: message.origin, sessionId: session.sessionId, sessionToken: session.sessionToken, sequence: 0 } });
    await trace('PAIR_ACCEPTED');
    const tabs = await chrome.tabs.query({ url: 'https://www.linkedin.com/*' });
    const tab = tabs.find((item) => item.active) ?? tabs[0] ?? await chrome.tabs.create({ url: 'https://www.linkedin.com/' });
    if (!tab?.id) return trace('LINKEDIN_TAB_MISSING');
    await chrome.tabs.update(tab.id, { active: true });
    await trace('LINKEDIN_TAB_SELECTED', { tabId: tab.id });
    await ensureContentBridge(tab.id);
  } catch (error) {
    await trace('PAIR_FAILED', { errorCode: error?.name ?? 'Error' });
  }
}

async function ensureContentBridge(tabId) {
  const stored = await chrome.storage.session.get('aivoyaBridge');
  if (!stored.aivoyaBridge) return false;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!isLinkedInUrl(tab?.url)) return false;
  if (await observeTab(tabId)) return true;
  await injectContentBridge(tabId);
  return true;
}

async function injectContentBridge(tabId) {
  await trace('CONTENT_INJECTION_STARTED', { tabId });
  // 面板 bundle 依赖 content-auth.js 暴露的 AivoyaAuthState，顺序不能调换。
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content-auth.js', 'linkedin-content.js', 'panel.bundle.js'] });
  await trace('CONTENT_INJECTION_FINISHED', { tabId });
}

async function observeTab(tabId) {
  const stored = await chrome.storage.session.get('aivoyaBridge');
  const bridge = stored.aivoyaBridge;
  if (!bridge || !isLoopbackOrigin(bridge.origin)) return false;
  let observed;
  try { observed = await chrome.tabs.sendMessage(tabId, { type: 'AIVOYA_AUTH_STATE_READ', expectedProfileUrl: bridge.profileUrl ?? null }); } catch { await trace('CONTENT_BRIDGE_UNAVAILABLE', { tabId }); return false; }
  if (!observed || !['LOGIN_REQUIRED', 'SECURITY_CHECK', 'AUTHENTICATED', 'UNKNOWN'].includes(observed.status)) return false;
  await trace('AUTH_STATE_READ', { tabId, authStatus: observed.status, accountPresent: Boolean(observed.account) });
  const sequence = Number(bridge.sequence) + 1;
  const response = await fetch(`${bridge.origin}/v1/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.sessionToken}` },
    body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, sequence, status: observed.status, profileUrl: observed.profileUrl ?? null, observedAt: observed.observedAt, ...(observed.account ? { account: observed.account } : {}) })
  }).catch(() => null);
  if (response?.ok) {
    const nextBridge = { ...bridge, sequence, ...(observed.profileUrl ? { profileUrl: observed.profileUrl } : {}) };
    await chrome.storage.session.set({ aivoyaBridge: nextBridge });
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (observed.status === 'AUTHENTICATED' && !observed.account && observed.profileUrl && canonicalProfile(tab?.url) !== observed.profileUrl) {
      await chrome.tabs.update(tabId, { url: observed.profileUrl, active: true });
    }
    await trace('STATUS_ACCEPTED', { tabId, authStatus: observed.status, accountPresent: Boolean(observed.account) });
    return true;
  }
  await trace('STATUS_REJECTED', { tabId, statusCode: response?.status ?? 0 });
  return false;
}

let traceChain = Promise.resolve();

function trace(stage, details = {}) {
  const allowed = {};
  for (const key of ['tabId', 'step', 'statusCode', 'authStatus', 'accountPresent', 'errorCode', 'windowId', 'bounds', 'host', 'visible', 'reason', 'restoredFromMinimized']) if (Object.hasOwn(details, key)) allowed[key] = details[key];
  const entry = { stage, observedAt: new Date().toISOString(), ...allowed };
  const run = traceChain.then(async () => {
    const stored = await chrome.storage.session.get('aivoyaDiagnostics').catch(() => ({}));
    const diagnostics = [...(Array.isArray(stored.aivoyaDiagnostics) ? stored.aivoyaDiagnostics : []), entry].slice(-40);
    await chrome.storage.session.set({ aivoyaDiagnostics: diagnostics }).catch(() => undefined);
    console.info('[Aivoya bridge]', entry);
  });
  traceChain = run.catch(() => undefined);
  return run;
}

function isLinkedInUrl(value) { try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'www.linkedin.com'; } catch { return false; } }
function canonicalProfile(value) { try { const url = new URL(value); const match = /^\/in\/([^/]+)\/?$/u.exec(url.pathname); return url.protocol === 'https:' && url.hostname === 'www.linkedin.com' && match ? `https://www.linkedin.com/in/${match[1]}/` : null; } catch { return null; } }
function isLoopbackOrigin(value) { try { const url = new URL(value); return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/'; } catch { return false; } }
