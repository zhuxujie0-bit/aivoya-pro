import {
  canonicalizeLinkedInProfileUrl,
  createCollectionRecord,
  normalizeAccessibilitySnapshot,
} from './collection-contract.mjs';

const DEFAULT_BUDGET = Object.freeze({
  maxProfiles: 5,
  maxCommands: 10,
  maxSnapshotChars: 12_000,
});

export async function collectKnownProfiles({
  profileUrls,
  liveEnabled = false,
  client,
  interpreter,
  store,
  now = () => new Date(),
  budget = DEFAULT_BUDGET,
}) {
  if (liveEnabled !== true) {
    return {
      status: 'LIVE_DISABLED',
      reason: 'EXPLICIT_LIVE_FLAG_REQUIRED',
      commandsUsed: 0,
      items: [],
    };
  }

  const limits = normalizeBudget(budget);
  const urls = normalizeProfileList(profileUrls);
  if (urls.length > limits.maxProfiles) {
    return {
      status: 'BLOCKED',
      reason: 'PROFILE_BUDGET_EXCEEDED',
      commandsUsed: 0,
      items: [],
    };
  }
  assertDependencies(client, interpreter, store);

  let commandsUsed = 0;
  const items = [];
  for (const profileUrl of urls) {
    const cacheCheckedOn = normalizeClockValue(now());
    let cached;
    try {
      cached = await store.findFresh(profileUrl, cacheCheckedOn);
    } catch {
      return { status: 'BLOCKED', reason: 'STORAGE_UNAVAILABLE', commandsUsed, items };
    }
    if (cached) {
      items.push({ status: 'CACHED', record: cached });
      continue;
    }
    if (commandsUsed + 2 > limits.maxCommands) {
      return { status: 'BLOCKED', reason: 'TASK_BUDGET_EXCEEDED', commandsUsed, items };
    }

    let snapshot;
    try {
      commandsUsed += 1;
      const navigation = await client.navigateProfile(profileUrl);
      if (navigation?.success === false) {
        return { status: 'BLOCKED', reason: 'WEBBRIDGE_COMMAND_FAILED', commandsUsed, items };
      }
      commandsUsed += 1;
      snapshot = await client.snapshot();
    } catch {
      return { status: 'BLOCKED', reason: 'WEBBRIDGE_UNAVAILABLE', commandsUsed, items };
    }

    let page;
    try {
      page = normalizeAccessibilitySnapshot(snapshot, {
        maxSnapshotChars: limits.maxSnapshotChars,
      });
    } catch {
      return { status: 'BLOCKED', reason: 'INVALID_SNAPSHOT', commandsUsed, items };
    }
    const gate = detectAccessGate(page);
    if (gate) return { ...gate, commandsUsed, items };
    if (!isExpectedProfilePage(page.url, profileUrl)) {
      return { status: 'BLOCKED', reason: 'PROFILE_URL_MISMATCH', commandsUsed, items };
    }
    const observedOn = normalizeClockValue(now());

    let record;
    try {
      const interpreted = await interpreter.interpret(Object.freeze({
        profileUrl,
        pageTitle: page.title,
        accessibilitySnapshot: page.accessibilitySnapshot,
        snapshotTruncated: page.truncated,
      }));
      record = createCollectionRecord(interpreted, {
        profileUrl,
        observedAt: observedOn.toISOString(),
        pageTitle: page.title,
        accessibilitySnapshot: page.accessibilitySnapshot,
      });
    } catch {
      return { status: 'BLOCKED', reason: 'INTERPRETER_INVALID', commandsUsed, items };
    }

    try {
      await store.save(record);
    } catch {
      return { status: 'BLOCKED', reason: 'STORAGE_UNAVAILABLE', commandsUsed, items };
    }
    items.push({ status: 'COLLECTED', record });
  }

  return { status: 'COMPLETED', reason: null, commandsUsed, items };
}

function detectAccessGate(page) {
  const url = page.url.toLocaleLowerCase('en-US');
  const visible = `${page.title}\n${page.accessibilitySnapshot}`.toLocaleLowerCase('en-US');
  if (url.includes('/checkpoint/') || url.includes('/challenge/')) {
    return { status: 'NEEDS_USER', reason: 'CHECKPOINT' };
  }
  if (
    url.includes('/login')
    || url.includes('/authwall')
    || visible.includes('sign in to linkedin')
    || visible.includes('登录 linkedin')
  ) {
    return { status: 'NEEDS_USER', reason: 'LOGIN_REQUIRED' };
  }
  if (
    visible.includes('captcha')
    || visible.includes('security verification')
    || visible.includes('验证码')
    || visible.includes('安全验证')
  ) {
    return { status: 'NEEDS_USER', reason: 'CAPTCHA' };
  }
  if (
    visible.includes('too many requests')
    || visible.includes('rate limit')
    || visible.includes('weekly invitation limit')
    || visible.includes('访问频率')
    || visible.includes('请求过多')
  ) {
    return { status: 'BLOCKED', reason: 'RATE_LIMIT' };
  }
  return null;
}

function isExpectedProfilePage(pageUrl, profileUrl) {
  try {
    return canonicalizeLinkedInProfileUrl(pageUrl) === profileUrl;
  } catch {
    return false;
  }
}

function normalizeProfileList(value) {
  if (!Array.isArray(value)) throw new TypeError('必须提供已知 LinkedIn 主页列表');
  return [...new Set(value.map(canonicalizeLinkedInProfileUrl))];
}

function normalizeBudget(value) {
  const merged = { ...DEFAULT_BUDGET, ...value };
  for (const key of ['maxProfiles', 'maxCommands', 'maxSnapshotChars']) {
    if (!Number.isSafeInteger(merged[key]) || merged[key] < 1) {
      throw new TypeError(`任务预算 ${key} 无效`);
    }
  }
  if (merged.maxProfiles > 50 || merged.maxCommands > 100 || merged.maxSnapshotChars > 50_000) {
    throw new TypeError('任务预算超过保守上限');
  }
  return merged;
}

function assertDependencies(client, interpreter, store) {
  if (typeof client?.navigateProfile !== 'function' || typeof client?.snapshot !== 'function') {
    throw new TypeError('WebBridge client 无效');
  }
  if (typeof interpreter?.interpret !== 'function') throw new TypeError('页面理解器无效');
  if (typeof store?.findFresh !== 'function' || typeof store?.save !== 'function') {
    throw new TypeError('采集存储无效');
  }
}

function normalizeClockValue(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError('采集时钟无效');
  return date;
}
