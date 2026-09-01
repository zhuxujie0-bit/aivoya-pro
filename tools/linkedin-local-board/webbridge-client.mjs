import { canonicalizeLinkedInProfileUrl } from './collection-contract.mjs';

const WEBBRIDGE_COMMAND_URL = 'http://127.0.0.1:10086/command';

export class WebBridgeLiveDisabledError extends Error {
  constructor() {
    super('真实 WebBridge 采集未显式启用');
    this.name = 'WebBridgeLiveDisabledError';
  }
}

export function createWebBridgeClient({
  session,
  groupTitle = 'LinkedIn 只读采集',
  liveEnabled = false,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10_000,
}) {
  const sessionName = normalizeSession(session);
  const visibleGroupTitle = normalizeGroupTitle(groupTitle);
  if (typeof fetchImpl !== 'function') throw new TypeError('WebBridge fetch 实现无效');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new TypeError('WebBridge 超时时间无效');
  }
  let hasOpenedTab = false;
  let queue = Promise.resolve();

  const enqueue = (operation) => {
    const current = queue.catch(() => undefined).then(operation);
    queue = current;
    return current;
  };

  const post = async (action, args) => {
    if (liveEnabled !== true) throw new WebBridgeLiveDisabledError();
    const response = await fetchImpl(WEBBRIDGE_COMMAND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, args, session: sessionName }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response?.ok) {
      throw new Error(`WebBridge 命令失败：HTTP ${response?.status ?? 'UNKNOWN'}`);
    }
    const envelope = await response.json();
    if (
      envelope === null
      || typeof envelope !== 'object'
      || Array.isArray(envelope)
      || envelope.ok !== true
      || envelope.data === null
      || typeof envelope.data !== 'object'
      || Array.isArray(envelope.data)
    ) {
      throw new TypeError('WebBridge 返回了无效响应');
    }
    return envelope.data;
  };

  return Object.freeze({
    navigateProfile(value) {
      return enqueue(async () => {
        const url = canonicalizeLinkedInProfileUrl(value);
        const firstNavigation = !hasOpenedTab;
        const args = firstNavigation
          ? { url, newTab: true, group_title: visibleGroupTitle }
          : { url, newTab: false };
        const result = await post('navigate', args);
        if (result.success !== false) hasOpenedTab = true;
        return result;
      });
    },
    findProfileTab(value) {
      return enqueue(() => {
        const url = canonicalizeLinkedInProfileUrl(value);
        return post('find_tab', { url, active: false });
      });
    },
    snapshot() {
      return enqueue(() => post('snapshot', {}));
    },
  });
}

function normalizeSession(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/u.test(value)) {
    throw new TypeError('WebBridge session 名称无效');
  }
  return value;
}

function normalizeGroupTitle(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 64) {
    throw new TypeError('WebBridge 标签组名称无效');
  }
  return value.trim();
}
