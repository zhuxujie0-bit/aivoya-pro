(function installLinkedInBridge() {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== 'AIVOYA_AUTH_STATE_READ') return false;
    const observed = globalThis.AivoyaAuthState.observe(document, location.href, message.expectedProfileUrl ?? null);
    sendResponse({ ...observed, observedAt: new Date().toISOString() });
    return false;
  });
  chrome.runtime.sendMessage({ type: 'AIVOYA_LINKEDIN_PAGE_READY' }).catch(() => undefined);
})();
