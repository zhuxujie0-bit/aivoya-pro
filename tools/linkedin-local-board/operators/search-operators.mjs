import { operatorResult, readPageRaw, boundedText, withOperatorEvents, waitForNavigation, PAGE_SUBMIT_SEARCH_SCRIPT } from './page-operators.mjs';

export async function applySearch(ctx = {}) { return withOperatorEvents(ctx, 'search.apply@1', () => applySearchImpl(ctx)); }
async function applySearchImpl(ctx = {}) {
  const input = ctx.input ?? { search: ctx.task?.plan?.search ?? ctx.task?.search, scope: ctx.task?.plan?.scope ?? ctx.task?.scope };
  const search = input?.search;
  if (!search || !ctx.task?.search || !sameSearch(search, ctx.task.search) || !sameScope(input.scope, ctx.task.scope)) return blocked(ctx, 'TASK_INPUT_MISMATCH');
  const document = ctx.document;
  const before = await readPageRaw(ctx);
  if (before.status !== 'OK') return before;
  const beforeRawUrl = currentRawUrl(ctx, before.page.currentUrl);
  if (!document && ctx.webContents?.executeJavaScript) {
    try {
      await waitForNavigation(ctx.webContents, ctx.signal, ctx.timeoutMs ?? 1_000, async () => {
      const submitted = await ctx.webContents.executeJavaScript(`(${PAGE_SUBMIT_SEARCH_SCRIPT})(${JSON.stringify({ search, scope: input.scope })})`);
      if (!submitted?.ok) throw Object.assign(new Error('搜索提交失败'), { code: submitted?.reason ?? 'SEARCH_SUBMIT_FAILED' });
      }, { postcondition: async () => searchPostcondition(ctx, before.page, beforeRawUrl, search, input.scope) });
    } catch (error) {
      throw error;
    }
    const after = await readPageRaw(ctx);
    if (!searchPostconditionFromPage(ctx, before.page, after.page, beforeRawUrl, search, input.scope)) throw Object.assign(new Error('搜索提交后置条件未满足'), { code: 'SEARCH_SUBMIT_FAILED' });
    return operatorResult({ status: 'OK', page: after.page, observations: ['SEARCH_CONTEXT_APPLIED'], evidenceRefs: [`search-${after.page.contentHash.slice(0, 16)}`], blockedReason: null });
  }
  const forms = [...(document?.querySelectorAll?.('[data-search-form], form[role="search"]') ?? [])];
  if (forms.length !== 1) return blocked(ctx, 'SEARCH_FORM_NOT_UNIQUE');
  const form = forms[0];
  const fields = { keyword: unique(form, '[name="keywords"], [name="keyword"], [aria-label="Keywords" i]'), title: unique(form, '[name="title"], [aria-label="Title" i]'), location: unique(form, '[name="location"], [aria-label="Location" i]') };
  if (!fields.keyword || !fields.title || !fields.location) return blocked(ctx, 'SEARCH_FIELD_NOT_UNIQUE');
  for (const [key, element] of Object.entries(fields)) {
    element.value = search[key];
    const EventCtor = document.defaultView?.Event ?? globalThis.Event;
    element.dispatchEvent?.(new EventCtor('input', { bubbles: true }));
    element.dispatchEvent?.(new EventCtor('change', { bubbles: true }));
  }
  const people = unique(form, '[data-people-filter], [aria-label="People" i]');
  if (!people) return blocked(ctx, 'PEOPLE_FILTER_NOT_UNIQUE');
  people.setAttribute('aria-pressed', 'true');
  form.setAttribute?.('data-scope', input.scope.join(','));
  const submit = unique(form, '[data-search-submit], button[type="submit"], [aria-label="Search" i]');
  if (!submit) return blocked(ctx, 'SEARCH_SUBMIT_NOT_UNIQUE');
  try {
    await waitForNavigation(ctx.webContents, ctx.signal, ctx.timeoutMs ?? 1_000, async () => {
      if (typeof form.requestSubmit === 'function') form.requestSubmit(submit);
      else submit.click?.();
    }, { postcondition: async () => searchPostcondition(ctx, before.page, beforeRawUrl, search, input.scope) });
  } catch (error) {
    if (!ctx.webContents && error?.code === 'NO_PROGRESS') throw Object.assign(new Error('搜索提交后置条件未满足'), { code: 'SEARCH_SUBMIT_FAILED' });
    throw error;
  }
  const after = await readPageRaw(ctx);
  if (!searchPostconditionFromPage(ctx, before.page, after.page, beforeRawUrl, search, input.scope)) throw Object.assign(new Error('搜索提交后置条件未满足'), { code: 'SEARCH_SUBMIT_FAILED' });
  return operatorResult({ status: 'OK', page: after.page, observations: ['SEARCH_CONTEXT_APPLIED', `KEYWORD:${boundedText(search.keyword, 120)}`], evidenceRefs: [`search-${after.page.contentHash.slice(0, 16)}`], blockedReason: null });
}

function unique(root, selector) { const nodes = [...(root?.querySelectorAll?.(selector) ?? [])]; return nodes.length === 1 ? nodes[0] : null; }
async function blocked(ctx, reason) { let page = null; try { page = (await readPageRaw(ctx)).page; } catch {} return operatorResult({ status: 'BLOCKED', page, observations: [reason], evidenceRefs: [], blockedReason: reason }); }
function sameSearch(left, right) { return ['keyword', 'title', 'location'].every((key) => left[key] === right[key]); }
function sameScope(left, right) { return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => value === right[index]); }

async function searchPostcondition(ctx, before, beforeRawUrl, search, scope) {
  let after;
  try { after = (await readPageRaw(ctx)).page; } catch { return false; }
  return searchPostconditionFromPage(ctx, before, after, beforeRawUrl, search, scope);
}

function searchPostconditionFromPage(ctx, before, after, beforeRawUrl, search, scope) {
  if (after.pageType !== 'SEARCH_RESULTS' || after.resultsListCount !== 1) return false;
  if (ctx.document && primaryResultsListCount(ctx.document) !== 1) return false;
  const rawUrl = currentRawUrl(ctx, after.currentUrl);
  const changed = rawUrl !== beforeRawUrl || after.contentHash !== before.contentHash || JSON.stringify(after.resultKeys ?? []) !== JSON.stringify(before.resultKeys ?? []);
  const form = after.searchForm;
  if (!form || !sameSearch(form, search) || !sameScope(form.scope, scope) || form.peopleSelected !== true) return false;
  return changed;
}

function primaryResultsListCount(document) { return [...(document?.querySelectorAll?.('main [data-result-list], main [aria-label*="search results" i]') ?? [])].length; }
function currentRawUrl(ctx, fallback) { return ctx.url ?? ctx.webContents?.getURL?.() ?? fallback; }
