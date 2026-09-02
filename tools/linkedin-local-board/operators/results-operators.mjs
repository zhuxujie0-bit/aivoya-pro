import { canonicalizeLinkedInProfileUrl } from '../collection-contract.mjs';
import { boundedText, canonicalPageUrl, isExcludedResultCard, operatorResult, pageFor, readPageData, readPageRaw, waitForNavigation, withOperatorEvents, PAGE_NEXT_SCRIPT } from './page-operators.mjs';

export async function readResults(ctx = {}) {
  return withOperatorEvents(ctx, 'results.read@1', () => readResultsRaw(ctx));
}
export async function readResultsRaw(ctx = {}) {
  let page;
  try { page = await readPageData(ctx); } catch (error) { return operatorResult({ status: 'BLOCKED', page: null, observations: [], evidenceRefs: [], blockedReason: error.code ?? 'PAGE_UNAVAILABLE' }); }
  const list = primaryResultsList(ctx.document);
  if (page.cardsOverflow || page.resultKeysOverflow) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: ['PAGE_DATA_OVERFLOW'], evidenceRefs: [], blockedReason: 'PAGE_DATA_OVERFLOW', candidates: [] });
  if (page.pageType !== 'SEARCH_RESULTS') return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: ['SEARCH_RESULTS_PAGE_REQUIRED'], evidenceRefs: [], blockedReason: 'INVALID_PAGE_STATE', candidates: [] });
  if (page.resultsListCount !== 1 || (ctx.document && !list)) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: ['RESULTS_LIST_NOT_UNIQUE'], evidenceRefs: [], blockedReason: 'RESULTS_LIST_NOT_UNIQUE', candidates: [] });
  const cards = ctx.document
    ? [...list.querySelectorAll('[data-result-card], article')].filter((card) => !isExcludedResultCard(card))
    : (page.cards ?? []).filter((card) => !card.excluded && !isExcludedResultCard(card));
  const sourceUrl = canonicalPageUrl(page.url);
  const candidates = [];
  if (cards.length === 0) {
    const explicitEmpty = Boolean(ctx.document?.querySelector?.('[data-no-results], [aria-label*="no results" i]')) || /no results|没有结果|无结果/iu.test(page.text);
    if (!explicitEmpty) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: ['RESULTS_NOT_LOADED'], evidenceRefs: [], blockedReason: 'NO_PROGRESS' });
    return operatorResult({ status: 'OK', page: pageFor(page), candidates: [], observations: ['NO_RESULTS'], evidenceRefs: [], blockedReason: null });
  }
  for (let index = 0; index < cards.length; index += 1) {
    const card = cards[index];
    const links = canonicalProfileLinks(card, page.url);
    if (links.length === 0) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: [`RESULT_${index + 1}_PROFILE_URL_MISSING`], evidenceRefs: [], blockedReason: 'PROFILE_URL_MISSING' });
    if (links.length !== 1) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: [`RESULT_${index + 1}_IDENTITY_AMBIGUOUS`], evidenceRefs: [], blockedReason: 'IDENTITY_MISMATCH' });
    let profileUrl;
    try { profileUrl = canonicalizeLinkedInProfileUrl(links[0]); } catch { return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: [`RESULT_${index + 1}_PROFILE_URL_INVALID`], evidenceRefs: [], blockedReason: 'PROFILE_URL_MISSING' }); }
    const fullName = boundedText(card.fullName ?? card.querySelector?.('[data-field="name"], h3, h2')?.textContent ?? '', 200);
    if (!fullName) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: [`RESULT_${index + 1}_IDENTITY_AMBIGUOUS`], evidenceRefs: [], blockedReason: 'IDENTITY_MISMATCH' });
    const headline = boundedText(card.headline ?? card.querySelector?.('[data-field="headline"], [data-field="title"]')?.textContent, 500);
    const location = boundedText(card.location ?? card.querySelector?.('[data-field="location"]')?.textContent, 300);
    candidates.push({ profileUrl, fullName, ...(headline ? { headline } : {}), ...(location ? { location } : {}), rank: index + 1, page: currentPage(ctx), sourceUrl, evidenceRefs: [`candidate-${hashRef(`${sourceUrl}|${profileUrl}|${index + 1}`)}`] });
  }
  return operatorResult({ status: 'OK', page: pageFor(page), candidates, observations: ['CANDIDATES_DISCOVERED', `RESULT_COUNT:${candidates.length}`], evidenceRefs: candidates.flatMap((item) => item.evidenceRefs ?? []).slice(0, 20), blockedReason: null });
}

export async function nextResultsPage(ctx = {}) {
  return withOperatorEvents(ctx, 'results.next-page@1', () => nextResultsPageImpl(ctx));
}
async function nextResultsPageImpl(ctx = {}) {
  const current = ctx.task?.checkpoint?.page ?? 1;
  if (ctx.input?.page !== undefined && ctx.input.page !== current) return operatorResult({ status: 'BLOCKED', page: null, observations: ['PAGE_CHECKPOINT_MISMATCH'], evidenceRefs: [], blockedReason: 'TASK_MISMATCH', pageNumber: current, candidates: [] });
  const beforeSnapshot = await readPageRaw(ctx);
  const before = beforeSnapshot.page;
  if (beforeSnapshot.status !== 'OK') return beforeSnapshot;
  const beforeGate = resultsPageGate(ctx, before);
  if (beforeGate) return operatorResult({ status: 'BLOCKED', page: before, observations: [beforeGate], evidenceRefs: [], blockedReason: beforeGate, pageNumber: current, candidates: [] });
  const beforeResults = await readResultsRaw(ctx);
  if (beforeResults.status !== 'OK') return operatorResult({ status: beforeResults.status, page: beforeResults.page ?? before, observations: beforeResults.observations, evidenceRefs: beforeResults.evidenceRefs, blockedReason: beforeResults.blockedReason, pageNumber: current, candidates: beforeResults.candidates ?? [] });
  const requested = current + 1;
  if (requested > 10 || requested > (ctx.task?.plan?.maxPages ?? 10)) return operatorResult({ status: 'BLOCKED', page: null, observations: ['PAGE_LIMIT_REACHED'], evidenceRefs: [], blockedReason: 'NO_PROGRESS', pageNumber: current, candidates: [] });
  const beforeRawUrl = ctx.url ?? ctx.webContents?.getURL?.() ?? before.currentUrl;
  const root = ctx.document;
  const nextNodes = root ? [...(root.querySelectorAll?.('[data-next-page], [aria-label*="next page" i], nav[aria-label*="pagination" i] button') ?? [])] : Array.from({ length: before.nextPage?.count ?? 0 }, (_item, index) => ({ disabled: index >= (before.nextPage?.enabled ?? 0), getAttribute: () => index >= (before.nextPage?.enabled ?? 0) ? 'true' : 'false', click: () => undefined }));
  const enabled = nextNodes.filter((node) => !node.disabled && node.getAttribute('aria-disabled') !== 'true');
  if (nextNodes.length === 0 && (before.noResults === true || before.nextPage?.noMore === true || root?.querySelector?.('[data-no-more], [aria-label*="no more" i], [data-no-results]'))) return operatorResult({ status: 'OK', page: before, observations: ['NO_MORE_RESULTS'], evidenceRefs: [], blockedReason: null, pageNumber: requested - 1, candidates: [] });
  if (enabled.length !== 1 || nextNodes.length !== 1) return operatorResult({ status: 'BLOCKED', page: before, observations: ['NEXT_PAGE_NOT_UNIQUE'], evidenceRefs: [], blockedReason: 'PAGINATION_NOT_UNIQUE', pageNumber: requested - 1, candidates: [] });
  await waitForNavigation(ctx.webContents, ctx.signal, ctx.timeoutMs ?? 1_000, async () => {
    if (root) enabled[0].click?.();
    else if (ctx.webContents?.executeJavaScript) {
      const navigated = await ctx.webContents.executeJavaScript(PAGE_NEXT_SCRIPT);
      if (!navigated?.ok) throw Object.assign(new Error('翻页触发失败'), { code: navigated?.reason ?? 'PAGINATION_NOT_UNIQUE' });
    }
  }, { postcondition: async () => {
    try {
      const after = (await readPageRaw(ctx)).page;
      const afterRawUrl = ctx.url ?? ctx.webContents?.getURL?.() ?? after.currentUrl;
      return before.currentUrl !== after.currentUrl
        || before.contentHash !== after.contentHash
        || beforeRawUrl !== afterRawUrl
        || JSON.stringify(before.resultKeys ?? []) !== JSON.stringify(after.resultKeys ?? []);
    } catch { return false; }
  } });
  const afterSnapshot = await readPageRaw(ctx);
  const after = afterSnapshot.page;
  const afterRawUrl = ctx.url ?? ctx.webContents?.getURL?.() ?? after.currentUrl;
  if (before.currentUrl === after.currentUrl && before.contentHash === after.contentHash && beforeRawUrl === afterRawUrl) return operatorResult({ status: 'BLOCKED', page: after, observations: ['NO_PROGRESS'], evidenceRefs: [], blockedReason: 'NO_PROGRESS', pageNumber: requested - 1, candidates: [] });
  // Advancing the browser page is a read-only operator boundary. The
  // authoritative checkpoint and candidate queue are persisted by Node 5.
  const nextTask = ctx.task?.checkpoint
    ? { ...ctx.task, checkpoint: { ...ctx.task.checkpoint, page: requested } }
    : ctx.task;
  const read = await readResultsRaw({ ...ctx, task: nextTask, url: after.currentUrl, pageNumber: requested });
  return operatorResult({ status: read.status, page: read.page, candidates: read.candidates ?? [], pageNumber: requested, observations: ['NEXT_RESULTS_PAGE', ...(read.observations ?? [])], evidenceRefs: read.evidenceRefs, blockedReason: read.blockedReason });
}

export async function selectNextResult(ctx = {}) {
  return withOperatorEvents(ctx, 'results.select-next@1', () => selectNextResultImpl(ctx));
}
async function selectNextResultImpl(ctx = {}) {
  const task = ctx.taskStore?.readTask && ctx.task?.taskId ? await ctx.taskStore.readTask(ctx.task.taskId) : ctx.task;
  const cursor = ctx.input?.candidateCursor ?? task?.checkpoint?.candidateCursor;
  if (ctx.input?.candidateCursor !== undefined && ctx.input.candidateCursor !== task?.checkpoint?.candidateCursor) return operatorResult({ status: 'BLOCKED', page: null, observations: ['CANDIDATE_CURSOR_MISMATCH'], evidenceRefs: [], blockedReason: 'TASK_MISMATCH' });
  const candidate = task?.candidateQueue?.[cursor];
  if (!candidate?.profileUrl) return operatorResult({ status: 'BLOCKED', page: null, observations: ['CANDIDATE_QUEUE_EXHAUSTED'], evidenceRefs: [], blockedReason: 'TASK_INPUT_UNAVAILABLE' });
  const profileUrl = canonicalizeLinkedInProfileUrl(candidate.profileUrl);
  const nextTask = { ...task, currentContact: { profileUrl }, currentOperator: 'results.select-next@1', phase: 'PROFILE_ENTRY', safeNextStep: 'PROFILE' };
  if (ctx.taskStore?.writeCheckpoint) await ctx.taskStore.writeCheckpoint(nextTask);
  let page = null; try { page = pageFor(await readPageData(ctx)); } catch {}
  return operatorResult({ status: 'OK', page, selected: profileUrl, observations: ['CURRENT_CONTACT_SELECTED'], evidenceRefs: candidate.evidenceRefs ?? [], blockedReason: null });
}

function primaryResultsList(document) {
  const lists = [...(document?.querySelectorAll?.('main [data-result-list], main [aria-label*="search results" i]') ?? [])];
  return lists.length === 1 ? lists[0] : null;
}
function canonicalProfileLinks(card, pageUrl) {
  const values = Array.isArray(card?.profileLinks)
    ? card.profileLinks
    : card?.profileUrl
      ? [card.profileUrl]
      : [...(card?.querySelectorAll?.('a[href]') ?? [])]
        .filter((link) => /\/in\//iu.test(link.getAttribute('href') ?? ''))
        .map((link) => link.getAttribute('href'));
  return [...new Set(values.map((value) => {
    try { return canonicalizeLinkedInProfileUrl(new URL(value, pageUrl).toString()); } catch { return null; }
  }).filter(Boolean))];
}
function resultsPageGate(ctx, page) {
  if (page?.pageType !== 'SEARCH_RESULTS') return 'INVALID_PAGE_STATE';
  if (page.resultsListCount !== 1 || (ctx.document && !primaryResultsList(ctx.document))) return 'RESULTS_LIST_NOT_UNIQUE';
  return null;
}
function currentPage(ctx) {
  if (ctx.task?.checkpoint?.page !== undefined) return ctx.task.checkpoint.page;
  return Number.isSafeInteger(ctx.pageNumber) ? ctx.pageNumber : 1;
}
function hashRef(value) { return [...new TextEncoder().encode(value)].reduce((hash, byte) => ((hash * 33 + byte) >>> 0), 5381).toString(16).padStart(8, '0'); }
