import { operatorResult, pageFor, readPageData, boundedText, withOperatorEvents, PAGE_SUBMIT_SEARCH_SCRIPT } from './page-operators.mjs';

export async function applySearch(ctx = {}) { return withOperatorEvents(ctx, 'search.apply@1', () => applySearchImpl(ctx)); }
async function applySearchImpl(ctx = {}) {
  const input = ctx.input ?? { search: ctx.task?.plan?.search ?? ctx.task?.search, scope: ctx.task?.plan?.scope ?? ctx.task?.scope };
  const search = input?.search;
  if (!search || !ctx.task?.search || !sameSearch(search, ctx.task.search) || !sameScope(input.scope, ctx.task.scope)) return blocked(ctx, 'TASK_INPUT_MISMATCH');
  const document = ctx.document;
  const before = await readPageData(ctx);
  if (!document && ctx.webContents?.executeJavaScript) {
    const submitted = await ctx.webContents.executeJavaScript(`(${PAGE_SUBMIT_SEARCH_SCRIPT})(${JSON.stringify({ search, scope: input.scope })})`);
    if (!submitted?.ok) throw Object.assign(new Error('搜索提交失败'), { code: submitted?.reason ?? 'SEARCH_SUBMIT_FAILED' });
    const page = await readPageData(ctx);
    if (before.url === page.url && before.contentHash === page.contentHash && !page.searchForm?.applied) throw Object.assign(new Error('搜索提交后置条件未满足'), { code: 'SEARCH_SUBMIT_FAILED' });
    return operatorResult({ status: 'OK', page: pageFor(page), observations: ['SEARCH_CONTEXT_APPLIED'], evidenceRefs: [`search-${page.contentHash.slice(0, 16)}`], blockedReason: null });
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
  const submit = unique(form, '[data-search-submit], button[type="submit"], [aria-label="Search" i]');
  if (!submit) return blocked(ctx, 'SEARCH_SUBMIT_NOT_UNIQUE');
  let submitted = false;
  form.addEventListener?.('submit', () => { submitted = true; }, { once: true });
  if (document && typeof form.requestSubmit === 'function') form.requestSubmit(submit);
  else submit.click?.();
  if (!document && ctx.webContents?.executeJavaScript) await ctx.webContents.executeJavaScript(`${PAGE_SUBMIT_SEARCH_SCRIPT}(${JSON.stringify({ search, scope: input.scope })})`);
  const page = await readPageData(ctx);
  if (!submitted && before.url === page.url && before.contentHash === page.contentHash && form.getAttribute?.('data-search-applied') !== 'true' && !page.searchForm?.applied) throw Object.assign(new Error('搜索提交后置条件未满足'), { code: 'SEARCH_SUBMIT_FAILED' });
  return operatorResult({ status: 'OK', page: pageFor(page), observations: ['SEARCH_CONTEXT_APPLIED', `KEYWORD:${boundedText(search.keyword, 120)}`], evidenceRefs: [`search-${page.contentHash.slice(0, 16)}`], blockedReason: null });
}

function unique(root, selector) { const nodes = [...(root?.querySelectorAll?.(selector) ?? [])]; return nodes.length === 1 ? nodes[0] : null; }
async function blocked(ctx, reason) { let page = null; try { page = pageFor(await readPageData(ctx)); } catch {} return operatorResult({ status: 'BLOCKED', page, observations: [reason], evidenceRefs: [], blockedReason: reason }); }
function sameSearch(left, right) { return ['keyword', 'title', 'location'].every((key) => left[key] === right[key]); }
function sameScope(left, right) { return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => value === right[index]); }
