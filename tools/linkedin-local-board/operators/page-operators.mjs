import { createHash } from 'node:crypto';
import { canonicalizeLinkedInProfileUrl } from '../collection-contract.mjs';

const MAX_TEXT = 12_000;
const MAX_OBSERVATION = 500;
export const MAX_CARDS = 50;
export const MAX_RESULT_KEYS = 100;
const MAX_PROFILE_LINKS = 3;
const RESULTS_LIST_SELECTOR = '[data-result-list], [aria-label*="search results" i]';
const SCOPED_RESULTS_LIST_SELECTOR = 'main [data-result-list], main [aria-label*="search results" i]';
const RESULT_CARD_SELECTOR = '[data-result-card], article';
const EXCLUDED_RESULT_SELECTOR = 'aside, [role="dialog"], [data-overlay], [data-sponsored], [data-promoted], [data-recommended], [aria-label*="promoted" i], [aria-label*="recommended" i]';
export const PAGE_SCRIPT_VERSION = 'linkedin-local-board.page@1';
export const PAGE_READ_SCRIPT = `(() => {
  const mains = [...document.querySelectorAll('main')];
  const main = mains.length === 1 ? mains[0] : null;
  const lists = main ? [...main.querySelectorAll('${RESULTS_LIST_SELECTOR}')] : [];
  const resultsListCount = mains.length === 1 ? lists.length : document.querySelectorAll('${SCOPED_RESULTS_LIST_SELECTOR}').length;
  const list = mains.length === 1 && lists.length === 1 ? lists[0] : null;
  const text = (main?.innerText || main?.textContent || '').slice(0, 12000);
  const visible = (node) => { for (let current = node; current; current = current.parentElement) { if (current.hidden || current.getAttribute('aria-hidden') === 'true' || current.style?.display === 'none' || current.style?.visibility === 'hidden') return false; } return Boolean(node); };
  const contactDialogs = main ? [...main.querySelectorAll('[role="dialog"][data-contact-info-dialog], [data-contact-info-dialog]')].filter((node) => visible(node) && !node.matches('aside,[data-overlay],[data-recommended],[data-promoted],[data-sponsored]') && !node.parentElement?.closest('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]')) : [];
  const activityLists = main ? [...main.querySelectorAll('[data-activity-list]')].filter((node) => visible(node) && !node.matches('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]') && !node.parentElement?.closest('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]')) : [];
  const cardNodes = [...(list?.querySelectorAll('${RESULT_CARD_SELECTOR}') || [])];
  const cardsOverflow = cardNodes.length > ${MAX_CARDS};
  const canonicalProfile = (href) => { try { const parsed = new URL(href, location.href); if (parsed.protocol !== 'https:' || parsed.hostname !== 'www.linkedin.com' || !/^\\/in\\/[^/]+\\/?$/u.test(parsed.pathname)) return null; return 'https://www.linkedin.com' + parsed.pathname.replace(/\\/?$/u, '/'); } catch { return null; } };
  const cards = cardNodes.slice(0, ${MAX_CARDS + 1}).map((card) => {
    const excluded = Boolean(card.closest('${EXCLUDED_RESULT_SELECTOR}'));
    const allProfileLinks = [...new Set([...card.querySelectorAll('a[href*="/in/"]')].map((link) => canonicalProfile(link.href)).filter(Boolean))];
    const profileLinks = allProfileLinks.slice(0, ${MAX_PROFILE_LINKS + 1});
    return { profileUrl: profileLinks.length === 1 ? profileLinks[0] : null, profileLinks, profileLinkCount: allProfileLinks.length, profileLinksOverflow: allProfileLinks.length > ${MAX_PROFILE_LINKS}, fullName: (card.querySelector('[data-field="name"],h3,h2')?.textContent || '').trim().slice(0,200), headline: (card.querySelector('[data-field="headline"],[data-field="title"]')?.textContent || '').trim().slice(0,500), location: (card.querySelector('[data-field="location"]')?.textContent || '').trim().slice(0,300), excluded };
  });
  const form = main?.querySelector('[data-search-form],form[role="search"]') || null;
  const nextNodes = [...(main?.querySelectorAll('[data-next-page],nav[aria-label*="pagination" i] button') || [])];
  const resultKeys = [...new Set(cards.filter((card) => !card.excluded && card.profileUrl).map((card) => card.profileUrl))];
  const pageType = contactDialogs.length === 1 ? 'CONTACT_INFO' : activityLists.length === 1 ? 'ACTIVITY' : /^\\/search\\/results\\/people\\/?$/u.test(location.pathname) ? 'SEARCH_RESULTS' : /^\\/in\\/[^/]+\\/?$/u.test(location.pathname) ? 'PROFILE' : /^\\/company\\/[^/]+\\/?$/u.test(location.pathname) ? 'COMPANY' : 'AUTHENTICATED';
  return { url: location.href, title: document.title, text, pageType, contactInfoDialogCount: contactDialogs.length, activityListCount: activityLists.length, resultsListCount, resultKeys: resultKeys.slice(0, ${MAX_RESULT_KEYS + 1}), resultKeysOverflow: resultKeys.length > ${MAX_RESULT_KEYS}, cardsOverflow, cards, searchForm: form ? { keyword: form.querySelector('[name="keywords"],[name="keyword"]')?.value || '', title: form.querySelector('[name="title"]')?.value || '', location: form.querySelector('[name="location"]')?.value || '', scope: (form.getAttribute('data-scope') || '').split(',').map((value) => value.trim()).filter(Boolean), peopleSelected: form.querySelector('[data-people-filter],[aria-label="People" i]')?.getAttribute('aria-pressed') === 'true' } : null, nextPage: { count: nextNodes.length, enabled: nextNodes.filter((button) => !button.disabled && button.getAttribute('aria-disabled') !== 'true').length }, noResults: Boolean(main?.querySelector('[data-no-results],[aria-label*="no results" i]')) };
})()`;
export const PAGE_SCROLL_SCRIPT = `(() => { const mains = [...document.querySelectorAll('main')]; const main = mains.length === 1 ? mains[0] : null; const lists = main ? [...main.querySelectorAll('${RESULTS_LIST_SELECTOR}')] : []; const list = lists.length === 1 ? lists[0] : null; const before = [...(list?.querySelectorAll('${RESULT_CARD_SELECTOR}') || [])].length; (main || document.scrollingElement || document.documentElement).scrollBy?.(0, window.innerHeight || 1); return { before }; })()`;
export const PAGE_SUBMIT_SEARCH_SCRIPT = `(input) => { const forms = [...document.querySelectorAll('[data-search-form],form[role="search"]')]; if (forms.length !== 1) return { ok: false, reason: 'SEARCH_FORM_NOT_UNIQUE' }; const form = forms[0]; const set = (selector, value) => { const nodes = [...form.querySelectorAll(selector)]; if (nodes.length !== 1) return false; nodes[0].value = value; nodes[0].dispatchEvent(new Event('input', { bubbles: true })); nodes[0].dispatchEvent(new Event('change', { bubbles: true })); return true; }; if (!set('[name="keywords"],[name="keyword"]', input.search.keyword) || !set('[name="title"]', input.search.title) || !set('[name="location"]', input.search.location)) return { ok: false, reason: 'SEARCH_FIELD_NOT_UNIQUE' }; const people = [...form.querySelectorAll('[data-people-filter],[aria-label="People" i]')]; if (people.length !== 1) return { ok: false, reason: 'PEOPLE_FILTER_NOT_UNIQUE' }; const submit = [...form.querySelectorAll('[data-search-submit],button[type="submit"],[aria-label="Search" i]')]; if (submit.length !== 1) return { ok: false, reason: 'SEARCH_SUBMIT_NOT_UNIQUE' }; people[0].setAttribute('aria-pressed', 'true'); form.setAttribute('data-scope', Array.isArray(input.scope) ? input.scope.join(',') : ''); if (typeof form.requestSubmit === 'function') form.requestSubmit(submit[0]); else submit[0].click(); return { ok: true, url: location.href }; }`;
export const PAGE_NEXT_SCRIPT = `(() => { const nodes = [...document.querySelectorAll('[data-next-page],nav[aria-label*="pagination" i] button')]; const enabled = nodes.filter((button) => !button.disabled && button.getAttribute('aria-disabled') !== 'true'); if (nodes.length !== 1 || enabled.length !== 1) return { ok: false, reason: 'PAGINATION_NOT_UNIQUE' }; enabled[0].click(); return { ok: true }; })()`;

export async function readPageData(ctx = {}) {
  if (typeof ctx.readPage === 'function') {
    const raw = await ctx.readPage();
    if (raw?.page?.currentUrl) return normalizePageData({ ...raw, url: raw.page.currentUrl }, ctx);
    return normalizePageData(raw, ctx);
  }
  if (!ctx.document && ctx.webContents?.executeJavaScript) {
    const value = await ctx.webContents.executeJavaScript(PAGE_READ_SCRIPT);
    return normalizePageData(value, ctx);
  }
  const document = ctx.document ?? null;
  let url = ctx.url;
  if (!url && ctx.webContents?.getURL) url = ctx.webContents.getURL();
  if (!url) throw codeError('PAGE_URL_NOT_ALLOWED', '无法读取当前页面 URL');
  let title = ctx.title ?? document?.title ?? '';
  let text = ctx.text;
  if (text === undefined && document) text = (document.querySelector('main')?.textContent ?? document.body?.textContent ?? '');
  return normalizePageData({ url, title, text, document }, ctx);
}

export function normalizePageData(raw, ctx = {}) {
  if (!raw || typeof raw !== 'object') throw codeError('PAGE_DATA_INVALID', '页面快照必须是对象');
  const url = canonicalPageUrl(raw.url);
  const title = boundedText(raw.title ?? '', 300);
  const text = boundedText(raw.text ?? raw.accessibilitySnapshot ?? '', MAX_TEXT);
  const document = raw.document ?? ctx.document ?? null;
  const pageType = raw.pageType ?? identifyPageType(url, document, text);
  const contentHash = raw.contentHash ?? sha256(`${url}\n${title}\n${text}`);
  const mains = [...(document?.querySelectorAll?.('main') ?? [])];
  const main = mains.length === 1 ? mains[0] : null;
  const lists = [...(main?.querySelectorAll?.(RESULTS_LIST_SELECTOR) ?? [])];
  const domResultsListCount = mains.length === 1 ? lists.length : [...(document?.querySelectorAll?.(SCOPED_RESULTS_LIST_SELECTOR) ?? [])].length;
  const resultsListCount = Number.isSafeInteger(raw.resultsListCount) ? raw.resultsListCount : document ? domResultsListCount : (raw.pageType === 'SEARCH_RESULTS' && (raw.cards !== undefined || raw.noResults !== undefined) ? 1 : 0);
  const list = mains.length === 1 && lists.length === 1 ? lists[0] : null;
  const domCards = list ? [...list.querySelectorAll(RESULT_CARD_SELECTOR)].map((card) => {
    const profileLinks = [...new Set([...card.querySelectorAll('a[href*="/in/"]')].map((link) => canonicalProfileKey(link.href)).filter(Boolean))];
    return { profileUrl: profileLinks.length === 1 ? profileLinks[0] : null, profileLinks: profileLinks.slice(0, MAX_PROFILE_LINKS + 1), profileLinkCount: profileLinks.length, profileLinksOverflow: profileLinks.length > MAX_PROFILE_LINKS, fullName: boundedText(card.querySelector('[data-field="name"],h3,h2')?.textContent ?? '', 200), headline: boundedText(card.querySelector('[data-field="headline"],[data-field="title"]')?.textContent ?? '', 500), location: boundedText(card.querySelector('[data-field="location"]')?.textContent ?? '', 300), excluded: isExcludedResultCard(card) };
  }) : [];
  const rawResultKeys = raw.resultKeys ?? domCards.map((card) => card.profileUrl ?? '');
  const resultKeysOverflow = raw.resultKeysOverflow === true || !isDenseArray(rawResultKeys) || rawResultKeys.length > MAX_RESULT_KEYS;
  const resultKeys = [...new Set(rawResultKeys.slice(0, MAX_RESULT_KEYS + 1).map(canonicalProfileKey).filter(Boolean))];
  const rawCards = raw.cards ?? domCards;
  const cardsOverflow = raw.cardsOverflow === true || !isDenseArray(rawCards) || rawCards.length > MAX_CARDS;
  const cards = rawCards.slice(0, MAX_CARDS + 1).map(normalizeCard);
  const form = document?.querySelector?.('[data-search-form],form[role="search"]');
  const searchForm = raw.searchForm ?? (form ? { keyword: form.querySelector('[name="keywords"],[name="keyword"]')?.value ?? '', title: form.querySelector('[name="title"]')?.value ?? '', location: form.querySelector('[name="location"]')?.value ?? '', scope: (form.getAttribute('data-scope') ?? '').split(',').map((value) => value.trim()).filter(Boolean), peopleSelected: form.querySelector('[data-people-filter],[aria-label="People" i]')?.getAttribute('aria-pressed') === 'true' } : null);
  return { url, title, text, document, pageType, contentHash, resultsListCount, resultKeys, resultKeysOverflow, cards, cardsOverflow, searchForm, nextPage: raw.nextPage ?? null, noResults: raw.noResults === true };
}

export function identifyPageType(url, document, text = '') {
  const path = new URL(url).pathname.toLocaleLowerCase('en-US');
  const visible = text.toLocaleLowerCase('en-US');
  const main = document?.querySelectorAll?.('main');
  if (main?.length === 1) {
    const root = main[0];
    const visibleNode = (node) => { for (let current = node; current; current = current.parentElement) { if (current.hidden || current.getAttribute('aria-hidden') === 'true' || current.style?.display === 'none' || current.style?.visibility === 'hidden') return false; } return Boolean(node); };
    const dialogs = [...root.querySelectorAll('[role="dialog"][data-contact-info-dialog], [data-contact-info-dialog]')].filter((node) => visibleNode(node) && !node.matches('aside,[data-overlay],[data-recommended],[data-promoted],[data-sponsored]') && !node.parentElement?.closest('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]'));
    if (dialogs.length === 1) return 'CONTACT_INFO';
    const lists = [...root.querySelectorAll('[data-activity-list]')].filter((node) => visibleNode(node) && !node.matches('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]') && !node.parentElement?.closest('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]'));
    if (lists.length === 1) return 'ACTIVITY';
  }
  if (/^\/search\/results\/people\/?$/u.test(path)) return 'SEARCH_RESULTS';
  if (path.startsWith('/search/results/')) return 'UNKNOWN';
  if (/^\/in\/[^/]+\/?$/u.test(path)) return 'PROFILE';
  if (/^\/company\/[^/]+\/?$/u.test(path)) return 'COMPANY';
  if (/^\/(?:feed|jobs|mynetwork|messaging|notifications)\/?$/u.test(path)) return 'AUTHENTICATED';
  if (path.includes('/checkpoint/') || path.includes('/challenge/') || path.startsWith('/login') || path.startsWith('/authwall') || visible.includes('sign in to linkedin')) return 'AUTHENTICATED';
  return 'UNKNOWN';
}

export async function snapshotPage(ctx = {}) { return withOperatorEvents(ctx, 'page.snapshot@1', () => readPageRaw(ctx)); }
export async function readPageRaw(ctx = {}) {
  const data = await readPageData(ctx);
  const page = pageFor(data);
  if (data.cardsOverflow || data.resultKeysOverflow) return operatorResult({ status: 'BLOCKED', page, observations: ['PAGE_DATA_OVERFLOW'], evidenceRefs: [`page-${data.contentHash.slice(0, 16)}`], blockedReason: 'PAGE_DATA_OVERFLOW' });
  if (data.pageType === 'UNKNOWN') return operatorResult({ status: 'BLOCKED', page, observations: ['UNKNOWN_PAGE'], evidenceRefs: [`page-${data.contentHash.slice(0, 16)}`], blockedReason: 'UNKNOWN_PAGE' });
  return operatorResult({
    status: 'OK', page,
    observations: boundedObservations([`PAGE_${data.pageType}`, data.title, data.text.slice(0, MAX_OBSERVATION)]),
    evidenceRefs: [`page-${data.contentHash.slice(0, 16)}`],
    blockedReason: null,
  });
}

export async function waitForStablePage(ctx = {}) { return withOperatorEvents(ctx, 'page.wait-stable@1', () => waitForStablePageImpl(ctx)); }
async function waitForStablePageImpl(ctx = {}) {
  const maxChecks = Number.isSafeInteger(ctx.maxChecks) ? Math.max(2, Math.min(4, ctx.maxChecks)) : 3;
  let previous = null;
  let latest = null;
  for (let attempt = 0; attempt < maxChecks; attempt += 1) {
    latest = await readPageRaw(ctx);
    if (previous && previous.page.contentHash === latest.page.contentHash) {
      return { ...latest, observations: [...latest.observations, 'PAGE_STABLE'] };
    }
    previous = latest;
    if (attempt < maxChecks - 1 && typeof ctx.sleep === 'function') await ctx.sleep(0);
  }
  return operatorResult({
    status: 'BLOCKED', page: latest?.page ?? null,
    observations: [...(latest?.observations ?? []), 'PAGE_DID_NOT_STABILIZE'],
    evidenceRefs: latest?.evidenceRefs ?? [], blockedReason: 'NO_PROGRESS',
  });
}

export async function scrollNextViewport(ctx = {}) { return withOperatorEvents(ctx, 'page.scroll-next@1', () => scrollNextViewportImpl(ctx)); }
async function scrollNextViewportImpl(ctx = {}) {
  const maxScrolls = Number.isSafeInteger(ctx.maxScrolls) ? Math.max(1, Math.min(3, ctx.maxScrolls)) : 1;
  let before = await readPageRaw(ctx);
  if (before.status !== 'OK') return before;
  for (let attempt = 0; attempt < maxScrolls; attempt += 1) {
    if (typeof ctx.scrollNextViewport === 'function') await ctx.scrollNextViewport({ viewport: 1, attempt });
    else if (ctx.document?.defaultView?.scrollBy) ctx.document.defaultView.scrollBy(0, ctx.document.defaultView.innerHeight || 1);
    else if (ctx.webContents?.executeJavaScript) await ctx.webContents.executeJavaScript(PAGE_SCROLL_SCRIPT);
    const after = await readPageRaw(ctx);
    if (after.status !== 'OK') return after;
    const beforeKeys = new Set((before.page.resultKeys ?? []).filter(Boolean));
    const hasNewContent = (after.page.resultKeys ?? []).some((key) => key && !beforeKeys.has(key));
    if (hasNewContent) return { ...after, observations: [...after.observations, 'NEW_CONTENT_VISIBLE'] };
    before = after;
  }
  return operatorResult({ status: 'BLOCKED', page: before.page, observations: [...before.observations, 'NO_PROGRESS'], evidenceRefs: before.evidenceRefs, blockedReason: 'NO_PROGRESS' });
}

export async function restoreSearchResults(ctx = {}) { return withOperatorEvents(ctx, 'navigation.restore-results@1', () => restoreSearchResultsImpl(ctx)); }
async function restoreSearchResultsImpl(ctx = {}) {
  let current = await readPageRaw(ctx);
  if (current.status !== 'OK') return current;
  if (current.page.pageType === 'SEARCH_RESULTS' && searchMatches(ctx, current.page)) return { ...current, observations: [...current.observations, 'SEARCH_CONTEXT_VERIFIED'] };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (typeof ctx.webContents?.goBack !== 'function') {
      return operatorResult({ status: 'BLOCKED', page: current.page, observations: current.observations, evidenceRefs: current.evidenceRefs, blockedReason: 'RESULTS_CONTEXT_UNAVAILABLE' });
    }
    if (ctx.webContents.canGoBack && !ctx.webContents.canGoBack()) return operatorResult({ status: 'BLOCKED', page: current.page, observations: ['RESULTS_HISTORY_EXHAUSTED'], evidenceRefs: current.evidenceRefs, blockedReason: 'RESULTS_CONTEXT_UNAVAILABLE' });
    await waitForNavigation(ctx.webContents, ctx.signal, ctx.timeoutMs ?? 1_000, () => ctx.webContents.goBack(), {
      postcondition: async () => {
        try {
          const snapshot = await readPageRaw(ctx);
          return snapshot.page.pageType === 'SEARCH_RESULTS' && searchMatches(ctx, snapshot.page);
        } catch { return false; }
      },
    });
    current = await readPageRaw(ctx);
    if (current.status !== 'OK') return current;
    if (current.page.pageType === 'SEARCH_RESULTS' && searchMatches(ctx, current.page)) return { ...current, observations: [...current.observations, 'SEARCH_CONTEXT_RESTORED'] };
  }
  return operatorResult({ status: 'BLOCKED', page: current.page, observations: [...current.observations, 'SEARCH_CONTEXT_NOT_VERIFIED'], evidenceRefs: current.evidenceRefs, blockedReason: 'SEARCH_CONTEXT_MISMATCH' });
}

export function pageFor(data) {
  return { pageType: data.pageType, anchorKey: data.anchorKey ?? 'PAGE_DOCUMENT', currentUrl: data.url, contentHash: data.contentHash, resultsListCount: data.resultsListCount ?? 0, resultKeys: data.resultKeys ?? [], cards: data.cards ?? [], cardsOverflow: data.cardsOverflow === true, resultKeysOverflow: data.resultKeysOverflow === true, searchForm: data.searchForm ?? null, nextPage: data.nextPage ?? null, noResults: data.noResults === true };
}

export function operatorResult({ status, page, observations = [], evidenceRefs = [], blockedReason = null, ...extra }) {
  return Object.freeze({ status, page, observations: boundedObservations(observations), evidenceRefs: [...new Set(evidenceRefs)].slice(0, 20), blockedReason, ...extra });
}

export function boundedText(value, max) {
  return String(value ?? '').replaceAll(/\s+/gu, ' ').trim().slice(0, max);
}

export function canonicalPageUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw codeError('PAGE_URL_NOT_ALLOWED', '页面 URL 无效'); }
  if (url.protocol !== 'https:' || !(url.hostname === 'www.linkedin.com' || url.hostname === 'linkedin.com' || url.hostname.endsWith('.linkedin.com'))) throw codeError('PAGE_URL_NOT_ALLOWED', '页面 URL 不在 LinkedIn 白名单');
  if (/\/{2,}/u.test(url.pathname) || /%2f|%5c/iu.test(url.pathname)) throw codeError('PAGE_URL_NOT_ALLOWED', '页面 URL 路径无效');
  const path = `${url.pathname || '/'}`.replace(/\/?$/u, '/') || '/';
  return `https://www.linkedin.com${path}`;
}

export function codeError(code, message) { const error = new TypeError(message); error.code = code; return error; }

export async function recordOperatorEvent(ctx, operatorId, status, evidenceRefs = [], details = {}) {
  const store = ctx.eventStore;
  if (status === 'STARTED' && ctx.eventState?.started === true) return [];
  if (status === 'STARTED' && ctx.eventState) ctx.eventState.started = true;
  if (status !== 'STARTED' && ctx.eventState?.finished === true) return [];
  if (status !== 'STARTED' && ctx.eventState) ctx.eventState.finished = true;
  if (!store?.append || !ctx.task?.taskId) return [`operator-${operatorId.replaceAll(/[^A-Za-z0-9.-]/gu, '-')}`];
  const occurredAt = typeof ctx.now === 'function' ? new Date(ctx.now()).toISOString() : new Date().toISOString();
  const refs = [];
  try {
    const event = await store.append(ctx.task.taskId, { type: status === 'STARTED' ? 'OPERATOR_STARTED' : 'OPERATOR_FINISHED', payload: { operatorId, status, evidenceRefs, ...details }, occurredAt });
    if (event?.eventId) refs.push(event.eventId);
  } catch (error) {
    if (error?.code === 'STORAGE_BLOCKED') throw error;
    throw codeError('STORAGE_BLOCKED', '算子事件无法持久化');
  }
  return refs;
}

function searchMatches(ctx, page) {
  if (!ctx.task?.search) return true;
  const form = ctx.document?.querySelector?.('[data-search-form], form[role="search"]');
  const values = form ? [...form.querySelectorAll('input')].map((input) => input.value ?? '').join(' ') : '';
  const nativeForm = page.searchForm ?? {};
  const scope = Array.isArray(nativeForm.scope) ? nativeForm.scope : [];
  const text = `${form?.textContent ?? ''} ${values} ${nativeForm.keyword ?? ''} ${nativeForm.title ?? ''} ${nativeForm.location ?? ''} ${page.currentUrl}`.toLocaleLowerCase('en-US');
  return [ctx.task.search.keyword, ctx.task.search.title, ctx.task.search.location].filter(Boolean).every((part) => text.includes(String(part).toLocaleLowerCase('en-US')) || page.currentUrl.includes(encodeURIComponent(part)))
    && (nativeForm.peopleSelected === undefined || nativeForm.peopleSelected === true)
    && (scope.length === 0 || JSON.stringify(scope) === JSON.stringify(ctx.task.scope));
}

function hasNewResultAfter(document, beforeHash, afterHash) {
  return Boolean(document?.querySelector?.('[data-result-list]')) && beforeHash !== afterHash;
}
export async function waitForNavigation(webContents, signal, timeoutMs, navigate, { postcondition } = {}) {
  const limit = Math.max(1, Math.min(10_000, Number.isFinite(timeoutMs) ? timeoutMs : 1_000));
  if (signal?.aborted) throw codeError('ABORT_ERR', '导航已取消');
  if (typeof webContents?.once !== 'function') {
    return waitForNavigationAction(signal, limit, navigate, postcondition);
  }

  let timer = null;
  let onAbort = null;
  let finish = null;
  let rejectWait = null;
  let resolveEvent = null;
  let settled = false;
  let checking = false;
  let polling = false;
  let eventObserved = false;
  const cleanup = () => {
    if (timer) clearTimeout(timer);
    webContents.removeListener?.('did-navigate', finish);
    webContents.removeListener?.('did-navigate-in-page', finish);
    signal?.removeEventListener?.('abort', onAbort);
  };
  const event = new Promise((resolve, reject) => {
    resolveEvent = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    rejectWait = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    finish = () => {
      resolveEvent();
    };
    onAbort = () => rejectWait(codeError('ABORT_ERR', '导航已取消'));
    const onNavigation = () => {
      if (typeof postcondition !== 'function') {
        finish();
        return;
      }
      if (eventObserved) return;
      eventObserved = true;
      void checkPostcondition();
    };
    finish = onNavigation;
    webContents.once('did-navigate', onNavigation);
    webContents.once('did-navigate-in-page', onNavigation);
    signal?.addEventListener?.('abort', onAbort, { once: true });
    timer = setTimeout(() => rejectWait(codeError('NO_PROGRESS', '导航未在时限内完成')), limit);
  });

  const checkPostcondition = async () => {
    if (settled || checking || typeof postcondition !== 'function') return;
    checking = true;
    let passed = false;
    try { passed = await postcondition(); } catch { passed = false; }
    checking = false;
    if (passed) {
      resolveEvent();
      return;
    }
    if (!polling) {
      polling = true;
      void pollPostcondition();
    }
  };
  const pollPostcondition = async () => {
    while (!settled) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await checkPostcondition();
    }
  };
  // Start the action only after listeners and deadline are installed. The
  // rejection is consumed even when an event wins before the action settles.
  void Promise.resolve()
    .then(navigate)
    .then(async () => {
      if (typeof postcondition !== 'function') return;
      await checkPostcondition();
    })
    .catch((error) => rejectWait(error));
  return event;
}

async function waitForNavigationAction(signal, limit, navigate, postcondition) {
  let timer = null;
  let onAbort = null;
  let settled = false;
  const cleanup = () => {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
  };
  const wait = new Promise((resolve, reject) => {
    const complete = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error); else resolve();
    };
    onAbort = () => complete(codeError('ABORT_ERR', '导航已取消'));
    signal?.addEventListener?.('abort', onAbort, { once: true });
    timer = setTimeout(() => complete(codeError('NO_PROGRESS', '导航未在时限内完成')), limit);
    void Promise.resolve()
      .then(navigate)
      .then(async () => {
        if (typeof postcondition !== 'function') {
          complete();
          return;
        }
        const deadline = Date.now() + limit;
        while (!settled && Date.now() <= deadline) {
          if (await postcondition()) {
            complete();
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      })
      .catch((error) => complete(error));
  });
  return wait;
}
function canonicalProfileKey(value) { try { return canonicalizeLinkedInProfileUrl(value); } catch { return null; } }
function isDenseArray(value) { return Array.isArray(value) && Object.keys(value).length === value.length; }
function normalizeCard(card) {
  const providedLinks = Array.isArray(card?.profileLinks) ? card.profileLinks : (card?.profileUrl ? [card.profileUrl] : []);
  const profileLinks = [...new Set(providedLinks.map(canonicalProfileKey).filter(Boolean))].slice(0, MAX_PROFILE_LINKS + 1);
  const profileLinksOverflow = card?.profileLinksOverflow === true || providedLinks.length > MAX_PROFILE_LINKS;
  return {
    ...card,
    profileUrl: profileLinks.length === 1 && !profileLinksOverflow ? profileLinks[0] : null,
    profileLinks,
    profileLinkCount: Number.isSafeInteger(card?.profileLinkCount) ? card.profileLinkCount : providedLinks.length,
    profileLinksOverflow,
  };
}
function boundedObservations(items) { return items.map((item) => boundedText(item, MAX_OBSERVATION)).filter(Boolean).slice(0, 20); }
function sha256(value) { return createHash('sha256').update(value, 'utf8').digest('hex'); }

export async function withOperatorEvents(ctx, operatorId, operation) {
  const eventState = ctx.eventState ?? { started: false, finished: false };
  const eventCtx = { ...ctx, eventState };
  const startRefs = await recordOperatorEvent(eventCtx, operatorId, 'STARTED');
  try {
    if (ctx.signal?.aborted) {
      await recordOperatorEvent(eventCtx, operatorId, 'BLOCKED', []);
      return operatorResult({ status: 'BLOCKED', page: null, observations: ['ABORT_ERR'], evidenceRefs: startRefs, blockedReason: 'ABORT_ERR' });
    }
    const result = await operation();
    if (ctx.signal?.aborted) {
      await recordOperatorEvent(eventCtx, operatorId, 'BLOCKED', []);
      return operatorResult({ ...result, status: 'BLOCKED', observations: [...(result?.observations ?? []), 'ABORT_ERR'], blockedReason: 'ABORT_ERR', evidenceRefs: result?.evidenceRefs ?? [] });
    }
    const details = result?.candidates ? { discoveredCandidates: result.candidates } : {};
    const finishRefs = await recordOperatorEvent(eventCtx, operatorId, result?.status ?? 'OK', result?.evidenceRefs ?? [], details);
    return operatorResult({ ...result, evidenceRefs: [...(result?.evidenceRefs ?? []), ...startRefs, ...finishRefs] });
  } catch (error) {
    await recordOperatorEvent(eventCtx, operatorId, 'BLOCKED', []);
    return operatorResult({ status: 'BLOCKED', page: null, observations: [error.code ?? 'OPERATOR_FAILED'], evidenceRefs: [], blockedReason: error.code ?? 'OPERATOR_FAILED' });
  }
}

export function isExcludedResultCard(card) { return Boolean(card?.closest?.(EXCLUDED_RESULT_SELECTOR)); }
