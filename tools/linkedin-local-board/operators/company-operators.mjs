import { operatorResult, withOperatorEvents, waitForNavigation, canonicalPageUrl } from './page-operators.mjs';
import {
  COMPANY_READ_SCRIPT,
  canonicalCompanyUrl,
  parseCompanyOverview,
  parseCompanyOverviewSnapshot,
} from '../company-page-parser-v3.mjs';

function pageFor(companyUrl) {
  return { pageType: 'COMPANY', anchorKey: 'COMPANY_OVERVIEW', currentUrl: companyUrl, resultsListCount: 0, resultKeys: [], cards: [], searchForm: null };
}
function fail(reason, companyUrl = null) {
  return operatorResult({ status: 'BLOCKED', page: companyUrl ? pageFor(companyUrl) : null, observations: [reason], evidenceRefs: [], blockedReason: reason });
}
function targetFromTask(ctx) {
  const value = ctx.task?.currentContact?.companyUrl;
  try { return canonicalCompanyUrl(value); } catch { return null; }
}
function authorized(ctx, target) {
  if (!target) return false;
  const allowed = ctx.task?.allowedTargets ?? ctx.allowedTargets ?? [];
  return Array.isArray(allowed) && allowed.length > 0 && allowed.some((item) => canonicalCompanyUrl(item) === target);
}
function requestedTarget(ctx) {
  const taskTarget = targetFromTask(ctx);
  if (!taskTarget) return { target: null, reason: 'TASK_INPUT_UNAVAILABLE' };
  if (!Array.isArray(ctx.task?.plan?.scope) || !ctx.task.plan.scope.includes('COMPANY_OVERVIEW')) return { target: null, reason: 'SCOPE_NOT_ALLOWED' };
  if (ctx.expectedCompanyUrl !== undefined) {
    let expected;
    try { expected = canonicalCompanyUrl(ctx.expectedCompanyUrl); } catch { expected = null; }
    if (!expected || expected !== taskTarget) return { target: null, reason: 'TARGET_NOT_ALLOWED' };
  }
  if (ctx.input?.companyUrl !== undefined) {
    let inputTarget;
    try { inputTarget = canonicalCompanyUrl(ctx.input.companyUrl); } catch { inputTarget = null; }
    if (!inputTarget || inputTarget !== taskTarget) return { target: null, reason: 'TARGET_NOT_ALLOWED' };
  }
  if (!authorized(ctx, taskTarget)) return { target: null, reason: 'TARGET_NOT_ALLOWED' };
  return { target: taskTarget, reason: null };
}
async function readStable(ctx, target) {
  const first = parseRaw(await boundedRead(ctx), target, ctx);
  if (first.status !== 'OK') return first;
  const second = parseRaw(await boundedRead(ctx), target, ctx);
  if (second.status !== 'OK') return second;
  const comparable = (fields) => JSON.stringify(Object.fromEntries(Object.entries(fields ?? {}).filter(([key]) => key !== 'observedAt')));
  if (comparable(first.fields) !== comparable(second.fields)) return fail('NO_PROGRESS', target);
  return first;
}
function currentMatches(ctx, target) {
  try { return canonicalPageUrl(ctx.url ?? ctx.webContents?.getURL?.() ?? target) === target; } catch { return false; }
}
async function raw(ctx) {
  if (ctx.document) return { document: ctx.document, url: ctx.url ?? ctx.webContents?.getURL?.() };
  if (typeof ctx.readCompany === 'function') return ctx.readCompany();
  if (ctx.webContents?.executeJavaScript) return ctx.webContents.executeJavaScript(COMPANY_READ_SCRIPT);
  throw Object.assign(new Error('公司页面不可读'), { code: 'PAGE_UNAVAILABLE' });
}
async function boundedRead(ctx) {
  const timeout = Math.max(1, Math.min(15_000, Number.isFinite(ctx.timeoutMs) ? ctx.timeoutMs : 1_000));
  if (ctx.signal?.aborted) throw Object.assign(new Error('操作已取消'), { code: 'ABORT_ERR' });
  let timer;
  let onAbort;
  const pending = Promise.resolve().then(() => raw(ctx));
  const abort = new Promise((_, reject) => {
    onAbort = () => reject(Object.assign(new Error('操作已取消'), { code: 'ABORT_ERR' }));
    ctx.signal?.addEventListener?.('abort', onAbort, { once: true });
  });
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('公司页面读取未完成'), { code: 'NO_PROGRESS' })), timeout); });
  try { return await Promise.race([pending, abort, deadline]); } finally { clearTimeout(timer); ctx.signal?.removeEventListener?.('abort', onAbort); }
}
function parseRaw(value, target, ctx) {
  const observedAt = typeof ctx.now === 'function' ? ctx.now() : typeof ctx.clock === 'function' ? ctx.clock() : undefined;
  return value?.document
    ? parseCompanyOverview(value.document, target, { observedAt })
    : parseCompanyOverviewSnapshot(value, target, { observedAt });
}

export async function enterCompany(ctx = {}) {
  return withOperatorEvents(ctx, 'company.enter@1', async () => {
    const { target, reason } = requestedTarget(ctx);
    if (!target) return fail(reason);
    let current;
    try { current = canonicalPageUrl(ctx.webContents?.getURL?.() ?? ctx.url ?? target); } catch { current = target; }
    if (current !== target) {
      if (typeof ctx.webContents?.loadURL !== 'function') return fail('NAVIGATION_UNAVAILABLE', target);
      try {
        await waitForNavigation(ctx.webContents, ctx.signal, ctx.timeoutMs ?? 15_000, () => ctx.webContents.loadURL(target), { postcondition: () => { try { return canonicalPageUrl(ctx.webContents.getURL()) === target; } catch { return false; } } });
      } catch (error) { return fail(error.code ?? 'NO_PROGRESS', target); }
    }
    let parsed;
    try { parsed = await readStable(ctx, target); } catch (error) { return fail(error.code ?? 'NO_PROGRESS', target); }
    if (parsed.status !== 'OK') return operatorResult({ ...parsed, page: pageFor(target) });
    return operatorResult({ status: 'OK', page: pageFor(target), company: parsed.company, observations: [...parsed.observations, 'COMPANY_OPENED'], evidenceRefs: [], blockedReason: null });
  });
}

export async function readCompanyOverview(ctx = {}) {
  return withOperatorEvents(ctx, 'company.read-overview@1', async () => {
    const { target, reason } = requestedTarget(ctx);
    if (!target) return fail(reason);
    if (!currentMatches(ctx, target)) return fail('IDENTITY_MISMATCH', target);
    let parsed;
    try { parsed = parseRaw(await boundedRead(ctx), target, ctx); } catch (error) { return fail(error.code ?? 'NO_PROGRESS', target); }
    return operatorResult({ ...parsed, page: pageFor(target), observations: parsed.observations, blockedReason: parsed.blockedReason ?? null });
  });
}

export { COMPANY_READ_SCRIPT };
export const enterCompanyPage = enterCompany;
export const readCompany = readCompanyOverview;
