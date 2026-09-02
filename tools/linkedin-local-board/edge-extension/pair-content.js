(function pairFromLocalPage() {
  const match = /^\/pair\/([0-9a-f-]{36})$/u.exec(location.pathname);
  const code = location.hash.slice(1);
  if (!match || code.length < 40) return;
  history.replaceState(null, '', location.pathname);
  chrome.runtime.sendMessage({ type: 'AIVOYA_PAIR_PAGE', origin: location.origin, pairId: match[1], code }).catch(() => undefined);
})();

