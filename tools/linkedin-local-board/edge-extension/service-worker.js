const PROTOCOL_VERSION = 1;

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === 'AIVOYA_PAIR_PAGE') {
    void pair(message, sender);
  } else if (message?.type === 'AIVOYA_LINKEDIN_PAGE_READY' && sender.tab?.id) {
    void observeTab(sender.tab.id);
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && isLinkedInUrl(tab.url)) void ensureContentBridge(tabId);
});
chrome.tabs.onActivated.addListener(({ tabId }) => { void ensureContentBridge(tabId); });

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

async function trace(stage, details = {}) {
  const allowed = {};
  for (const key of ['tabId', 'statusCode', 'authStatus', 'accountPresent', 'errorCode']) if (Object.hasOwn(details, key)) allowed[key] = details[key];
  const entry = { stage, observedAt: new Date().toISOString(), ...allowed };
  const stored = await chrome.storage.session.get('aivoyaDiagnostics').catch(() => ({}));
  const diagnostics = [...(Array.isArray(stored.aivoyaDiagnostics) ? stored.aivoyaDiagnostics : []), entry].slice(-40);
  await chrome.storage.session.set({ aivoyaDiagnostics: diagnostics }).catch(() => undefined);
  console.info('[Aivoya bridge]', entry);
}

function isLinkedInUrl(value) { try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'www.linkedin.com'; } catch { return false; } }
function canonicalProfile(value) { try { const url = new URL(value); const match = /^\/in\/([^/]+)\/?$/u.exec(url.pathname); return url.protocol === 'https:' && url.hostname === 'www.linkedin.com' && match ? `https://www.linkedin.com/in/${match[1]}/` : null; } catch { return null; } }
function isLoopbackOrigin(value) { try { const url = new URL(value); return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/'; } catch { return false; } }
