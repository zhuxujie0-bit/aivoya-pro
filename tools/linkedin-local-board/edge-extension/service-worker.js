const PROTOCOL_VERSION = 1;

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === 'AIVOYA_PAIR_PAGE') {
    void pair(message, sender);
  } else if (message?.type === 'AIVOYA_LINKEDIN_PAGE_READY' && sender.tab?.id) {
    void observeTab(sender.tab.id);
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && isLinkedInUrl(tab.url)) void observeTab(tabId);
});
chrome.tabs.onActivated.addListener(({ tabId }) => { void observeTab(tabId); });

async function pair(message, sender) {
  if (!isLoopbackOrigin(message.origin) || !sender.url?.startsWith(`${message.origin}/pair/`)) return;
  const response = await fetch(`${message.origin}/v1/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, pairId: message.pairId, code: message.code })
  });
  if (!response.ok) return;
  const session = await response.json();
  await chrome.storage.session.set({ aivoyaBridge: { origin: message.origin, sessionId: session.sessionId, sessionToken: session.sessionToken, sequence: 0 } });
  const tabs = await chrome.tabs.query({ url: 'https://www.linkedin.com/*' });
  const tab = tabs.find((item) => item.active) ?? tabs[0] ?? await chrome.tabs.create({ url: 'https://www.linkedin.com/' });
  if (tab?.id) { await chrome.tabs.update(tab.id, { active: true }); await observeTab(tab.id); }
}

async function observeTab(tabId) {
  const stored = await chrome.storage.session.get('aivoyaBridge');
  const bridge = stored.aivoyaBridge;
  if (!bridge || !isLoopbackOrigin(bridge.origin)) return;
  let observed;
  try { observed = await chrome.tabs.sendMessage(tabId, { type: 'AIVOYA_AUTH_STATE_READ' }); } catch { return; }
  if (!observed || !['LOGIN_REQUIRED', 'SECURITY_CHECK', 'AUTHENTICATED', 'UNKNOWN'].includes(observed.status)) return;
  const sequence = Number(bridge.sequence) + 1;
  const response = await fetch(`${bridge.origin}/v1/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.sessionToken}` },
    body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, sequence, status: observed.status, profileUrl: observed.profileUrl ?? null, observedAt: observed.observedAt })
  }).catch(() => null);
  if (response?.ok) await chrome.storage.session.set({ aivoyaBridge: { ...bridge, sequence } });
}

function isLinkedInUrl(value) { try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'www.linkedin.com'; } catch { return false; } }
function isLoopbackOrigin(value) { try { const url = new URL(value); return url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/'; } catch { return false; } }
