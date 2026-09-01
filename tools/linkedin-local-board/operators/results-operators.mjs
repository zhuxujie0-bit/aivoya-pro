import { canonicalizeLinkedInProfileUrl } from '../collection-contract.mjs';
import { boundedText, canonicalPageUrl, operatorResult, pageFor, readPageData, recordOperatorEvent } from './page-operators.mjs';

export async function readResults(ctx = {}) {
  const startRefs = await recordOperatorEvent(ctx, 'results.read@1', 'STARTED');
  const result = await readResultsImpl(ctx);
  const finishRefs = await recordOperatorEvent(ctx, 'results.read@1', result.status, result.evidenceRefs);
  return operatorResult({ ...result, evidenceRefs: [...result.evidenceRefs, ...startRefs, ...finishRefs] });
}
async function readResultsImpl(ctx = {}) {
  let page;
  try { page = await readPageData(ctx); } catch (error) { return operatorResult({ status: 'BLOCKED', page: null, observations: [], evidenceRefs: [], blockedReason: error.code ?? 'PAGE_UNAVAILABLE' }); }
  const list = primaryResultsList(ctx.document);
  if (!list) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: ['RESULTS_LIST_NOT_UNIQUE'], evidenceRefs: [], blockedReason: 'RESULTS_LIST_NOT_UNIQUE' });
  const cards = [...list.querySelectorAll('[data-result-card], article')];
  const sourceUrl = canonicalPageUrl(page.url);
  const candidates = [];
  if (cards.length === 0) {
    const explicitEmpty = Boolean(ctx.document?.querySelector?.('[data-no-results], [aria-label*="no results" i]')) || /no results|没有结果|无结果/iu.test(page.text);
    if (!explicitEmpty) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: ['RESULTS_NOT_LOADED'], evidenceRefs: [], blockedReason: 'NO_PROGRESS' });
    return operatorResult({ status: 'OK', page: pageFor(page), candidates: [], observations: ['NO_RESULTS'], evidenceRefs: [], blockedReason: null });
  }
  for (let index = 0; index < cards.length; index += 1) {
    const card = cards[index];
    const links = [...card.querySelectorAll('a[href]')].filter((link) => /\/in\//iu.test(link.getAttribute('href') ?? ''));
    if (links.length === 0) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: [`RESULT_${index + 1}_PROFILE_URL_MISSING`], evidenceRefs: [], blockedReason: 'PROFILE_URL_MISSING' });
    if (links.length !== 1) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: [`RESULT_${index + 1}_IDENTITY_AMBIGUOUS`], evidenceRefs: [], blockedReason: 'IDENTITY_MISMATCH' });
    let profileUrl;
    try { profileUrl = canonicalizeLinkedInProfileUrl(new URL(links[0].getAttribute('href'), page.url).toString()); } catch { return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: [`RESULT_${index + 1}_PROFILE_URL_INVALID`], evidenceRefs: [], blockedReason: 'PROFILE_URL_MISSING' }); }
    const fullName = boundedText(card.querySelector('[data-field="name"], h3, h2')?.textContent ?? links[0].textContent, 200);
    if (!fullName) return operatorResult({ status: 'BLOCKED', page: pageFor(page), observations: [`RESULT_${index + 1}_IDENTITY_AMBIGUOUS`], evidenceRefs: [], blockedReason: 'IDENTITY_MISMATCH' });
    candidates.push({ profileUrl, fullName, headline: boundedText(card.querySelector('[data-field="headline"], [data-field="title"]')?.textContent, 300), location: boundedText(card.querySelector('[data-field="location"]')?.textContent, 200), rank: index + 1, page: currentPage(ctx), sourceUrl, evidenceRefs: [`result-${profileUrl.split('/').at(-2)}-${index + 1}`] });
  }
  const persisted = await persistCandidates(ctx, candidates);
  return operatorResult({ status: 'OK', page: pageFor(page), candidates: persisted, observations: ['CANDIDATES_PERSISTED', `RESULT_COUNT:${persisted.length}`], evidenceRefs: persisted.flatMap((item) => item.evidenceRefs ?? []).slice(0, 20), blockedReason: null });
}

export async function nextResultsPage(ctx = {}) {
  const startRefs = await recordOperatorEvent(ctx, 'results.next-page@1', 'STARTED');
  const result = await nextResultsPageImpl(ctx);
  const finishRefs = await recordOperatorEvent(ctx, 'results.next-page@1', result.status, result.evidenceRefs);
  return operatorResult({ ...result, evidenceRefs: [...result.evidenceRefs, ...startRefs, ...finishRefs] });
}
async function nextResultsPageImpl(ctx = {}) {
  const current = ctx.task?.checkpoint?.page ?? 1;
  const requested = ctx.input?.page !== undefined ? ctx.input.page + 1 : current + 1;
  if (!Number.isSafeInteger(requested) || requested < 1 || requested > 10 || requested > (ctx.task?.plan?.maxPages ?? 10)) throw new TypeError('结果页码超过上限');
  const before = await readPageData(ctx);
  const beforeRawUrl = ctx.url ?? ctx.webContents?.getURL?.() ?? before.url;
  const root = ctx.document;
  const nextNodes = [...(root?.querySelectorAll?.('[data-next-page], [aria-label*="next page" i], nav[aria-label*="pagination" i] button') ?? [])];
  const enabled = nextNodes.filter((node) => !node.disabled && node.getAttribute('aria-disabled') !== 'true');
  if (nextNodes.length === 0 && (root?.querySelector?.('[data-no-more], [aria-label*="no more" i], [data-no-results]'))) return operatorResult({ status: 'OK', page: pageFor(before), observations: ['NO_MORE_RESULTS'], evidenceRefs: [], blockedReason: null, pageNumber: requested - 1, candidates: [] });
  if (enabled.length !== 1 || nextNodes.length !== 1) return operatorResult({ status: 'BLOCKED', page: pageFor(before), observations: ['NEXT_PAGE_NOT_UNIQUE'], evidenceRefs: [], blockedReason: 'PAGINATION_NOT_UNIQUE', pageNumber: requested - 1, candidates: [] });
  enabled[0].click?.();
  if (typeof ctx.navigateNextPage === 'function') await ctx.navigateNextPage({ page: requested });
  const after = await readPageData(ctx);
  const afterRawUrl = ctx.url ?? ctx.webContents?.getURL?.() ?? after.url;
  if (before.url === after.url && before.contentHash === after.contentHash && beforeRawUrl === afterRawUrl) return operatorResult({ status: 'BLOCKED', page: pageFor(after), observations: ['NO_PROGRESS'], evidenceRefs: [], blockedReason: 'NO_PROGRESS', pageNumber: requested - 1, candidates: [] });
  let nextTask = ctx.task;
  if (ctx.taskStore?.writeCheckpoint && ctx.task?.checkpoint) {
    nextTask = { ...ctx.task, checkpoint: { ...ctx.task.checkpoint, page: requested } };
    await ctx.taskStore.writeCheckpoint(nextTask);
  }
  const read = await readResults({ ...ctx, task: nextTask, url: after.url, pageNumber: requested });
  return operatorResult({ status: read.status, page: read.page, candidates: read.candidates ?? [], pageNumber: requested, observations: ['NEXT_RESULTS_PAGE', ...(read.observations ?? [])], evidenceRefs: read.evidenceRefs, blockedReason: read.blockedReason });
}

export async function selectNextResult(ctx = {}) {
  const startRefs = await recordOperatorEvent(ctx, 'results.select-next@1', 'STARTED');
  const result = await selectNextResultImpl(ctx);
  const finishRefs = await recordOperatorEvent(ctx, 'results.select-next@1', result.status, result.evidenceRefs);
  return operatorResult({ ...result, evidenceRefs: [...result.evidenceRefs, ...startRefs, ...finishRefs] });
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
function currentPage(ctx) {
  if (ctx.task?.checkpoint?.page !== undefined) return ctx.task.checkpoint.page;
  return Number.isSafeInteger(ctx.pageNumber) ? ctx.pageNumber : 1;
}
async function persistCandidates(ctx, candidates) {
  const task = ctx.taskStore?.readTask && ctx.task?.taskId ? await ctx.taskStore.readTask(ctx.task.taskId) : ctx.task;
  if (!task || !ctx.taskStore?.writeCheckpoint) return candidates;
  const queue = [...task.candidateQueue];
  const added = [];
  for (const candidate of candidates) {
    if (queue.some((item) => item.profileUrl === candidate.profileUrl)) continue;
    if (queue.length >= task.plan.candidateQueueLimit) break;
    queue.push({ profileUrl: candidate.profileUrl, fullName: candidate.fullName, rank: candidate.rank, page: candidate.page, observedAt: typeof ctx.now === 'function' ? new Date(ctx.now()).toISOString() : new Date().toISOString() });
    added.push(candidate);
  }
  const nextTask = { ...task, candidateQueue: queue, counts: { ...task.counts, discovered: queue.length }, phase: 'RESULTS', currentOperator: 'results.read@1', safeNextStep: 'SELECT_NEXT' };
  await ctx.taskStore.writeCheckpoint(nextTask);
  return added;
}
