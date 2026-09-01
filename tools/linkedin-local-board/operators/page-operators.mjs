import { createHash } from 'node:crypto';

const MAX_TEXT = 12_000;
const MAX_OBSERVATION = 500;

export async function readPageData(ctx = {}) {
  if (!ctx._skipReadPage && typeof ctx.readPage === 'function') {
    const value = await ctx.readPage();
    if (value?.page && value?.pageType) return value;
    if (value && value.url) return normalizePageData(value, ctx);
  }
  if (typeof ctx.getPage === 'function') {
    const value = await ctx.getPage();
    if (value?.url) return normalizePageData(value, ctx);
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
  const url = canonicalPageUrl(raw.url);
  const title = boundedText(raw.title ?? '', 300);
  const text = boundedText(raw.text ?? raw.accessibilitySnapshot ?? '', MAX_TEXT);
  const document = raw.document ?? ctx.document ?? null;
  const pageType = identifyPageType(url, document, text);
  const contentHash = raw.contentHash ?? sha256(`${url}\n${title}\n${text}`);
  return { url, title, text, document, pageType, contentHash };
}

export function identifyPageType(url, document, text = '') {
  const path = new URL(url).pathname.toLocaleLowerCase('en-US');
  const visible = text.toLocaleLowerCase('en-US');
  if (path.startsWith('/search/results/people') || document?.querySelector?.('[data-result-list], [aria-label*="search results" i]')) return 'SEARCH_RESULTS';
  if (/^\/in\/[^/]+\/$/u.test(path)) return 'PROFILE';
  if (/^\/company\/[^/]+\/$/u.test(path)) return 'COMPANY';
  if (path.includes('/checkpoint/') || path.includes('/challenge/') || path.startsWith('/login') || path.startsWith('/authwall') || visible.includes('sign in to linkedin')) return 'AUTHENTICATED';
  return 'AUTHENTICATED';
}

export async function snapshotPage(ctx = {}) { return withOperatorEvents(ctx, 'page.snapshot@1', () => snapshotPageImpl(ctx)); }
async function snapshotPageImpl(ctx = {}) {
  const data = await readPageData(ctx);
  const page = pageFor(data);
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
    if (typeof ctx.readPage === 'function') {
      const sampled = await ctx.readPage();
      latest = sampled?.page?.contentHash
        ? sampled
        : operatorResult({ status: 'OK', page: pageFor(normalizePageData(sampled, ctx)), observations: [], evidenceRefs: [], blockedReason: null });
    } else latest = await snapshotPage(ctx);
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
  let before = await snapshotPage(ctx);
  for (let attempt = 0; attempt < maxScrolls; attempt += 1) {
    if (typeof ctx.scrollNextViewport === 'function') await ctx.scrollNextViewport({ viewport: 1, attempt });
    else if (typeof ctx.scroll === 'function') await ctx.scroll({ viewport: 1, attempt });
    else if (ctx.document?.defaultView?.scrollBy) ctx.document.defaultView.scrollBy(0, ctx.document.defaultView.innerHeight || 1);
    const after = await snapshotPage(ctx);
    const hasNewContent = after.page.contentHash !== before.page.contentHash || hasNewResultAfter(ctx.document, before.page.contentHash, after.page.contentHash);
    if (hasNewContent) return { ...after, observations: [...after.observations, 'NEW_CONTENT_VISIBLE'] };
    before = after;
  }
  return operatorResult({ status: 'BLOCKED', page: before.page, observations: [...before.observations, 'NO_PROGRESS'], evidenceRefs: before.evidenceRefs, blockedReason: 'NO_PROGRESS' });
}

export async function restoreSearchResults(ctx = {}) { return withOperatorEvents(ctx, 'navigation.restore-results@1', () => restoreSearchResultsImpl(ctx)); }
async function restoreSearchResultsImpl(ctx = {}) {
  let current = await snapshotPage(ctx);
  if (current.page.pageType === 'SEARCH_RESULTS' && searchMatches(ctx, current.page)) return { ...current, observations: [...current.observations, 'SEARCH_CONTEXT_VERIFIED'] };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (typeof ctx.goBack !== 'function' && typeof ctx.webContents?.goBack !== 'function') {
      return operatorResult({ status: 'BLOCKED', page: current.page, observations: current.observations, evidenceRefs: current.evidenceRefs, blockedReason: 'RESULTS_CONTEXT_UNAVAILABLE' });
    }
    if (typeof ctx.goBack === 'function') await ctx.goBack(); else await ctx.webContents.goBack();
    current = await snapshotPage(ctx);
    if (current.page.pageType === 'SEARCH_RESULTS' && searchMatches(ctx, current.page)) return { ...current, observations: [...current.observations, 'SEARCH_CONTEXT_RESTORED'] };
  }
  return operatorResult({ status: 'BLOCKED', page: current.page, observations: [...current.observations, 'SEARCH_CONTEXT_NOT_VERIFIED'], evidenceRefs: current.evidenceRefs, blockedReason: 'SEARCH_CONTEXT_MISMATCH' });
}

export function pageFor(data) {
  return { pageType: data.pageType, anchorKey: 'PAGE_DOCUMENT', currentUrl: data.url, contentHash: data.contentHash };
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
  const path = `${url.pathname || '/'}`.replace(/\/{2,}/gu, '/').replace(/\/?$/u, '/') || '/';
  return `https://www.linkedin.com${path}`;
}

export function codeError(code, message) { const error = new TypeError(message); error.code = code; return error; }

export async function recordOperatorEvent(ctx, operatorId, status, evidenceRefs = []) {
  const store = ctx.eventStore;
  if (!store?.append || !ctx.task?.taskId) return [`operator-${operatorId.replaceAll(/[^A-Za-z0-9.-]/gu, '-')}`];
  const occurredAt = typeof ctx.now === 'function' ? new Date(ctx.now()).toISOString() : new Date().toISOString();
  const refs = [];
  try {
    const event = await store.append(ctx.task.taskId, { type: status === 'STARTED' ? 'OPERATOR_STARTED' : 'OPERATOR_FINISHED', payload: { operatorId, status, evidenceRefs }, occurredAt });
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
  const text = `${form?.textContent ?? ''} ${values} ${page.currentUrl}`.toLocaleLowerCase('en-US');
  return [ctx.task.search.keyword, ctx.task.search.title, ctx.task.search.location].filter(Boolean).every((part) => text.includes(String(part).toLocaleLowerCase('en-US')) || page.currentUrl.includes(encodeURIComponent(part)));
}

function hasNewResultAfter(document, beforeHash, afterHash) {
  return Boolean(document?.querySelector?.('[data-result-list]')) && beforeHash !== afterHash;
}
function boundedObservations(items) { return items.map((item) => boundedText(item, MAX_OBSERVATION)).filter(Boolean).slice(0, 20); }
function sha256(value) { return createHash('sha256').update(value, 'utf8').digest('hex'); }

async function withOperatorEvents(ctx, operatorId, operation) {
  const startRefs = await recordOperatorEvent(ctx, operatorId, 'STARTED');
  try {
    const result = await operation();
    const finishRefs = await recordOperatorEvent(ctx, operatorId, result?.status ?? 'OK', result?.evidenceRefs ?? []);
    return operatorResult({ ...result, evidenceRefs: [...(result?.evidenceRefs ?? []), ...startRefs, ...finishRefs] });
  } catch (error) {
    await recordOperatorEvent(ctx, operatorId, 'BLOCKED', []);
    throw error;
  }
}
