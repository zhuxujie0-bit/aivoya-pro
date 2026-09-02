import { canonicalizeLinkedInProfileUrl } from '../collection-contract.mjs';
import { operatorResult, withOperatorEvents, canonicalPageUrl } from './page-operators.mjs';
import {
  CONTACT_INFO_READ_SCRIPT,
  ACTIVITY_READ_SCRIPT,
  parseProfileContactInfo,
  parseProfileContactInfoSnapshot,
  parseProfileActivity,
  parseProfileActivitySnapshot,
} from '../profile-page-parser-v3.mjs';

const CONTACT_OPEN_SCRIPT = `(() => { const bodyText = String(document.body?.textContent ?? '').slice(0, 1000); if (document.querySelector('[data-security-challenge],[data-checkpoint],[data-captcha],[data-account-warning]') || /captcha|security challenge|checkpoint|验证|安全挑战/iu.test(bodyText)) return { ok: false, reason: 'CAPTCHA_REQUIRED' }; const visible = (node) => { for (let current = node; current; current = current.parentElement) { if (current.hidden || current.getAttribute('aria-hidden') === 'true' || current.style?.display === 'none' || current.style?.visibility === 'hidden') return false; } return Boolean(node); }; const mains = [...document.querySelectorAll('main')]; const nodes = mains.length === 1 ? [...mains[0].querySelectorAll('[data-contact-info-trigger]')].filter((node) => visible(node) && !node.closest('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]')) : []; if (nodes.length !== 1) return { ok: false, reason: nodes.length === 0 ? 'CONTACT_INFO_TRIGGER_NOT_LOADED' : 'CONTACT_INFO_TRIGGER_NOT_UNIQUE' }; nodes[0].click(); return { ok: true }; })()`;
const ACTIVITY_OPEN_SCRIPT = `(() => { const bodyText = String(document.body?.textContent ?? '').slice(0, 1000); if (document.querySelector('[data-security-challenge],[data-checkpoint],[data-captcha],[data-account-warning]') || /captcha|security challenge|checkpoint|验证|安全挑战/iu.test(bodyText)) return { ok: false, reason: 'CAPTCHA_REQUIRED' }; const visible = (node) => { for (let current = node; current; current = current.parentElement) { if (current.hidden || current.getAttribute('aria-hidden') === 'true' || current.style?.display === 'none' || current.style?.visibility === 'hidden') return false; } return Boolean(node); }; const mains = [...document.querySelectorAll('main')]; const nodes = mains.length === 1 ? [...mains[0].querySelectorAll('[data-activity-trigger]')].filter((node) => visible(node) && !node.closest('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]')) : []; if (nodes.length !== 1) return { ok: false, reason: nodes.length === 0 ? 'ACTIVITY_TRIGGER_NOT_LOADED' : 'ACTIVITY_TRIGGER_NOT_UNIQUE' }; nodes[0].click(); return { ok: true }; })()`;
const CONTACT_DIALOG_SELECTOR = '[role="dialog"][data-contact-info-dialog], [data-contact-info-dialog]';
const ACTIVITY_LIST_SELECTOR = '[data-activity-list]';
const EXCLUDED = 'aside, [data-overlay], [data-recommended], [data-promoted], [data-sponsored]';
const TRIGGER_EXCLUDED = 'aside, [role="dialog"], [data-overlay], [data-recommended], [data-promoted], [data-sponsored]';
const CHALLENGE_SELECTOR = '[data-security-challenge], [data-checkpoint], [data-captcha], [data-account-warning]';

function failResult(reason) { return operatorResult({ status: 'BLOCKED', page: null, observations: [reason], evidenceRefs: [], blockedReason: reason }); }
function profileTarget(ctx) {
  const candidate = ctx.input?.profileUrl ?? ctx.expectedProfileUrl ?? ctx.task?.currentContact?.profileUrl;
  try { return canonicalizeLinkedInProfileUrl(candidate); } catch { return null; }
}
function targetAllowed(ctx, target) {
  const values = [ctx.task?.currentContact?.profileUrl, ...(ctx.task?.candidateQueue ?? []).map((item) => item?.profileUrl)].filter(Boolean).map((value) => { try { return canonicalizeLinkedInProfileUrl(value); } catch { return null; } }).filter(Boolean);
  return values.length === 0 || values.includes(target);
}
function observedAt(ctx) { return typeof ctx.now === 'function' ? ctx.now() : new Date().toISOString(); }
function pageFor(target, type, anchor) { return { pageType: type, anchorKey: anchor, currentUrl: target, resultsListCount: 0, resultKeys: [], cards: [], searchForm: null, ...(type === 'CONTACT_INFO' ? { contactInfoDialogCount: 1 } : {}), ...(type === 'ACTIVITY' ? { activityListCount: 1 } : {}) }; }
function isVisible(node) {
  for (let current = node; current; current = current.parentElement) {
    if (current.hidden || current.getAttribute?.('aria-hidden') === 'true' || current.style?.display === 'none' || current.style?.visibility === 'hidden') return false;
  }
  return Boolean(node);
}
function profileMain(document) { const mains = [...(document?.querySelectorAll?.('main') ?? [])]; return mains.length === 1 ? mains[0] : null; }
function visibleContactDialog(document) { const main = profileMain(document); if (!main) return []; return [...main.querySelectorAll(CONTACT_DIALOG_SELECTOR)].filter((node) => !node.parentElement?.closest(TRIGGER_EXCLUDED) && isVisible(node)); }
function visibleActivityList(document) { const main = profileMain(document); if (!main) return []; return [...main.querySelectorAll(ACTIVITY_LIST_SELECTOR)].filter((node) => !node.matches('[role="dialog"]') && !node.parentElement?.closest(TRIGGER_EXCLUDED) && isVisible(node)); }
function hasExcludedContactView(main) { return [...main.querySelectorAll(CONTACT_DIALOG_SELECTOR)].some((node) => node.matches(EXCLUDED) || node.parentElement?.closest(TRIGGER_EXCLUDED)); }
function hasExcludedActivityView(main) { return [...main.querySelectorAll(ACTIVITY_LIST_SELECTOR)].some((node) => node.matches(TRIGGER_EXCLUDED) || node.parentElement?.closest(TRIGGER_EXCLUDED)); }
async function waitUntil(ctx, check, reason) {
  const timeout = Math.max(1, Math.min(15_000, Number.isFinite(ctx.timeoutMs) ? ctx.timeoutMs : 1_000));
  if (ctx.signal?.aborted) throw Object.assign(new Error('操作已取消'), { code: 'ABORT_ERR' });
  return new Promise((resolve, reject) => {
    let timer = null; let tick = null; let settled = false; let onAbort = null;
    const cleanup = () => { if (timer) clearTimeout(timer); if (tick) clearTimeout(tick); ctx.signal?.removeEventListener?.('abort', onAbort); };
    const finish = (error) => { if (settled) return; settled = true; cleanup(); error ? reject(error) : resolve(); };
    onAbort = () => finish(Object.assign(new Error('操作已取消'), { code: 'ABORT_ERR' }));
    ctx.signal?.addEventListener?.('abort', onAbort, { once: true });
    timer = setTimeout(() => finish(Object.assign(new Error(reason), { code: 'NO_PROGRESS' })), timeout);
    const poll = async () => {
      if (settled) return;
      try { if (await check()) { finish(); return; } } catch (error) { if (error?.code === 'IDENTITY_MISMATCH') { finish(error); return; } }
      tick = setTimeout(poll, 0);
    };
    void poll();
  });
}
async function readRaw(ctx, script) {
  if (ctx.document) return { document: ctx.document, url: ctx.url ?? ctx.webContents?.getURL?.() };
  if (typeof ctx.readProfile === 'function') return ctx.readProfile();
  if (ctx.webContents?.executeJavaScript) return ctx.webContents.executeJavaScript(script);
  throw Object.assign(new Error('页面资料不可读'), { code: 'PAGE_UNAVAILABLE' });
}
function currentMatches(ctx, target) {
  try { return canonicalPageUrl(ctx.url ?? ctx.webContents?.getURL?.() ?? target) === target; } catch { return false; }
}
function assertViewIdentity(node, target) {
  const value = node?.getAttribute?.('data-profile-url');
  if (!value) return;
  let actual;
  try { actual = canonicalizeLinkedInProfileUrl(value); } catch { actual = null; }
  if (actual !== target) throw Object.assign(new Error('视图身份与当前 profile 不一致'), { code: 'IDENTITY_MISMATCH' });
}
function assertMainIdentity(document, target) {
  const main = profileMain(document);
  assertViewIdentity(main, target);
}
function activityLimit(ctx) {
  const limit = ctx.input?.limit ?? ctx.task?.plan?.activityLimit ?? 3;
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 5) return null;
  const planned = ctx.task?.plan?.activityLimit;
  if (Number.isSafeInteger(planned) && limit !== planned) return null;
  return limit;
}
function hasChallenge(document) {
  if (document?.querySelector?.(CHALLENGE_SELECTOR)) return true;
  return /captcha|security challenge|checkpoint|验证|安全挑战/iu.test(String(document?.body?.textContent ?? '').slice(0, 1_000));
}

export async function openContactInfo(ctx = {}) {
  return withOperatorEvents(ctx, 'profile.open-contact-info@1', async () => {
    const target = profileTarget(ctx);
    if (!target || !targetAllowed(ctx, target) || !currentMatches(ctx, target)) return failResult(!target || !targetAllowed(ctx, target) ? 'TARGET_NOT_ALLOWED' : 'IDENTITY_MISMATCH');
    if (ctx.document) {
      if (hasChallenge(ctx.document)) return failResult('CAPTCHA_REQUIRED');
      const main = profileMain(ctx.document); if (!main) return failResult('PROFILE_MAIN_NOT_UNIQUE');
      const triggers = [...main.querySelectorAll('[data-contact-info-trigger]')].filter((node) => isVisible(node) && !node.closest(TRIGGER_EXCLUDED));
      if (triggers.length !== 1) return failResult(triggers.length === 0 ? 'CONTACT_INFO_TRIGGER_NOT_LOADED' : 'CONTACT_INFO_TRIGGER_NOT_UNIQUE');
      triggers[0].click?.();
      if (visibleContactDialog(ctx.document).length !== 1 && hasExcludedContactView(main)) return failResult('CONTACT_INFO_VIEW_NOT_OPEN');
    } else if (ctx.webContents?.executeJavaScript) {
      const raw = await ctx.webContents.executeJavaScript(CONTACT_OPEN_SCRIPT);
      if (raw?.ok !== true) return failResult(raw?.reason ?? 'CONTACT_INFO_TRIGGER_NOT_LOADED');
    } else return failResult('PAGE_UNAVAILABLE');
    try {
      await waitUntil(ctx, async () => {
        if (ctx.document) {
          assertMainIdentity(ctx.document, target);
          const views = visibleContactDialog(ctx.document);
          if (views.length === 1) assertViewIdentity(views[0], target);
          return views.length === 1;
        }
        const raw = await ctx.webContents.executeJavaScript(CONTACT_INFO_READ_SCRIPT);
        if (raw?.dialogCount === 1 && raw.profileUrl) {
          let actual;
          try { actual = canonicalizeLinkedInProfileUrl(raw.profileUrl); } catch { actual = null; }
          if (actual !== target) throw Object.assign(new Error('视图身份与当前 profile 不一致'), { code: 'IDENTITY_MISMATCH' });
        }
        return raw?.dialogCount === 1;
      }, 'CONTACT_INFO_VIEW_NOT_OPEN');
    } catch (error) { return failResult(error.code ?? 'NO_PROGRESS'); }
    return operatorResult({ status: 'OK', page: pageFor(target, 'CONTACT_INFO', 'CONTACT_INFO_DIALOG'), observations: ['CONTACT_INFO_VIEW_OPEN'], evidenceRefs: [], blockedReason: null });
  });
}

export async function readContactInfo(ctx = {}) {
  return withOperatorEvents(ctx, 'profile.read-contact-info@1', async () => {
    const target = profileTarget(ctx);
    if (!target || !targetAllowed(ctx, target) || !currentMatches(ctx, target)) return failResult(!target || !targetAllowed(ctx, target) ? 'TARGET_NOT_ALLOWED' : 'IDENTITY_MISMATCH');
    const raw = await readRaw(ctx, CONTACT_INFO_READ_SCRIPT);
    const parsed = raw?.document ? parseProfileContactInfo(raw.document, target, { observedAt: observedAt(ctx) }) : parseProfileContactInfoSnapshot(raw, target, { observedAt: observedAt(ctx) });
    return operatorResult({ ...parsed, page: pageFor(target, 'CONTACT_INFO', 'CONTACT_INFO_DIALOG') });
  });
}

export async function openActivity(ctx = {}) {
  return withOperatorEvents(ctx, 'profile.open-activity@1', async () => {
    const target = profileTarget(ctx);
    if (!target || !targetAllowed(ctx, target) || !currentMatches(ctx, target)) return failResult(!target || !targetAllowed(ctx, target) ? 'TARGET_NOT_ALLOWED' : 'IDENTITY_MISMATCH');
    const limit = activityLimit(ctx);
    if (limit === null) return failResult('INVALID_INPUT');
    if (limit === 0) return operatorResult({ status: 'OK', page: pageFor(target, 'PROFILE', 'ACTIVITY_LINK'), observations: ['ACTIVITY_LIMIT_ZERO'], evidenceRefs: [], blockedReason: null });
    if (ctx.document) {
      if (hasChallenge(ctx.document)) return failResult('CAPTCHA_REQUIRED');
      const main = profileMain(ctx.document); if (!main) return failResult('PROFILE_MAIN_NOT_UNIQUE');
      const triggers = [...main.querySelectorAll('[data-activity-trigger]')].filter((node) => isVisible(node) && !node.closest(TRIGGER_EXCLUDED));
      if (triggers.length !== 1) return failResult(triggers.length === 0 ? 'ACTIVITY_TRIGGER_NOT_LOADED' : 'ACTIVITY_TRIGGER_NOT_UNIQUE');
      triggers[0].click?.();
      if (visibleActivityList(ctx.document).length !== 1 && hasExcludedActivityView(main)) return failResult('ACTIVITY_VIEW_NOT_OPEN');
    } else if (ctx.webContents?.executeJavaScript) {
      const raw = await ctx.webContents.executeJavaScript(ACTIVITY_OPEN_SCRIPT);
      if (raw?.ok !== true) return failResult(raw?.reason ?? 'ACTIVITY_TRIGGER_NOT_LOADED');
    } else return failResult('PAGE_UNAVAILABLE');
    try {
      await waitUntil(ctx, async () => {
        if (ctx.document) {
          assertMainIdentity(ctx.document, target);
          const views = visibleActivityList(ctx.document);
          if (views.length === 1) assertViewIdentity(views[0], target);
          return views.length === 1;
        }
        const raw = await ctx.webContents.executeJavaScript(ACTIVITY_READ_SCRIPT);
        if (raw?.activityListCount === 1 && raw.profileUrl) {
          let actual;
          try { actual = canonicalizeLinkedInProfileUrl(raw.profileUrl); } catch { actual = null; }
          if (actual !== target) throw Object.assign(new Error('视图身份与当前 profile 不一致'), { code: 'IDENTITY_MISMATCH' });
        }
        return raw?.activityListCount === 1;
      }, 'ACTIVITY_VIEW_NOT_OPEN');
    } catch (error) { return failResult(error.code ?? 'NO_PROGRESS'); }
    return operatorResult({ status: 'OK', page: pageFor(target, 'ACTIVITY', 'ACTIVITY_LIST'), observations: ['ACTIVITY_VIEW_OPEN'], evidenceRefs: [], blockedReason: null });
  });
}

export async function readActivity(ctx = {}) {
  return withOperatorEvents(ctx, 'profile.read-activity@1', async () => {
    const target = profileTarget(ctx);
    if (!target || !targetAllowed(ctx, target) || !currentMatches(ctx, target)) return failResult(!target || !targetAllowed(ctx, target) ? 'TARGET_NOT_ALLOWED' : 'IDENTITY_MISMATCH');
    const limit = activityLimit(ctx);
    if (limit === null) return failResult('INVALID_INPUT');
    if (limit === 0) return operatorResult({ status: 'OK', fields: { activities: [] }, evidence: [], page: pageFor(target, 'ACTIVITY', 'ACTIVITY_LIST'), observations: ['ACTIVITY_LIMIT_ZERO'], evidenceRefs: [], blockedReason: null });
    const raw = await readRaw(ctx, ACTIVITY_READ_SCRIPT);
    const parsed = raw?.document ? parseProfileActivity(raw.document, target, { limit, observedAt: observedAt(ctx) }) : parseProfileActivitySnapshot(raw, target, { limit, observedAt: observedAt(ctx) });
    return operatorResult({ ...parsed, page: pageFor(target, 'ACTIVITY', 'ACTIVITY_LIST') });
  });
}

export { CONTACT_OPEN_SCRIPT, ACTIVITY_OPEN_SCRIPT };
