import { canonicalizeLinkedInProfileUrl } from '../collection-contract.mjs';
import { operatorResult, withOperatorEvents, waitForNavigation, canonicalPageUrl } from './page-operators.mjs';
import { PROFILE_READ_SCRIPT, PROFILE_EXPAND_SCRIPT, SECTIONS, SECTION_SCOPE, parseProfileTop, parseProfileSection, parseProfileTopSnapshot, parseProfileSectionSnapshot } from '../profile-page-parser-v3.mjs';

const SECTION_BUTTONS = '[data-expand-section], button[aria-expanded="false"], [role="button"][aria-expanded="false"]';

function failResult(reason, observations = []) {
  return operatorResult({ status: 'BLOCKED', page: null, observations: [...observations, reason], evidenceRefs: [], blockedReason: reason });
}
function profileUrlFrom(ctx, input = {}) {
  const value = input.profileUrl ?? ctx.expectedProfileUrl ?? ctx.task?.currentContact?.profileUrl;
  try { return canonicalizeLinkedInProfileUrl(value); } catch { return null; }
}
function profileTargetAllowed(ctx, target) {
  const taskTargets = [ctx.task?.currentContact?.profileUrl, ...(ctx.task?.candidateQueue ?? []).map((candidate) => candidate?.profileUrl)].filter(Boolean).map((value) => { try { return canonicalizeLinkedInProfileUrl(value); } catch { return null; } }).filter(Boolean);
  return taskTargets.length === 0 || taskTargets.includes(target);
}
function pageForProfile(profileUrl) {
  return { pageType: 'PROFILE', anchorKey: 'PROFILE_LINK', currentUrl: profileUrl, resultsListCount: 0, resultKeys: [], cards: [], searchForm: null };
}
function observedAt(ctx) { return typeof ctx.now === 'function' ? ctx.now() : new Date().toISOString(); }
async function readProfileRaw(ctx) {
  if (ctx.document) return { document: ctx.document, url: ctx.url ?? ctx.webContents?.getURL?.() };
  if (typeof ctx.readProfile === 'function') return ctx.readProfile();
  if (ctx.webContents?.executeJavaScript) return ctx.webContents.executeJavaScript(PROFILE_READ_SCRIPT);
  throw Object.assign(new Error('页面资料不可读'), { code: 'PAGE_UNAVAILABLE' });
}
function parseTopRaw(raw, target, ctx) {
  if (raw?.document) return parseProfileTop(raw.document, target, { expectedName: ctx.expectedName ?? ctx.task?.currentContact?.fullName, observedAt: observedAt(ctx) });
  return parseProfileTopSnapshot(raw, target, { expectedName: ctx.expectedName ?? ctx.task?.currentContact?.fullName, observedAt: observedAt(ctx) });
}
async function readTop(ctx, target) {
  const raw = await readProfileRaw(ctx);
  return parseTopRaw(raw, target, ctx);
}
function requestedSection(ctx, section) { return section ?? ctx.input?.section; }
function sectionAllowed(ctx, section) {
  const scope = ctx.task?.plan?.scope ?? ctx.task?.scope;
  return Array.isArray(scope) ? scope.includes(SECTION_SCOPE[section]) : true;
}
async function waitForSectionPostcondition(ctx, target, section) {
  const limit = Math.max(1, Math.min(15_000, Number.isFinite(ctx.timeoutMs) ? ctx.timeoutMs : 1_000));
  const check = async () => {
    if (ctx.document) {
      const mains = [...(ctx.document.querySelectorAll?.('main') ?? [])];
      if (mains.length !== 1) return false;
      const nodes = [...mains[0].querySelectorAll(`[data-section="${section}"],#${section}`)].filter((node) => !node.closest('aside,[role="dialog"],[data-overlay]'));
      if (nodes.length !== 1) return false;
      const buttons = [...nodes[0].querySelectorAll(SECTION_BUTTONS)];
      return buttons.length === 0 || buttons.every((button) => button.getAttribute('aria-expanded') === 'true') || Boolean(nodes[0].querySelector('[data-section-content]')?.textContent?.trim());
    }
    const raw = await readProfileRaw(ctx);
    const actual = raw?.url ? canonicalPageUrl(raw.url) : null;
    const source = raw?.sections?.[section];
    return actual === target && source?.count === 1 && source.expanded === true;
  };
  let timer = null;
  let onAbort = null;
  let settled = false;
  const cleanup = () => { if (timer) clearTimeout(timer); ctx.signal?.removeEventListener?.('abort', onAbort); };
  return new Promise((resolve, reject) => {
    const finish = (error) => { if (settled) return; settled = true; cleanup(); error ? reject(error) : resolve(); };
    onAbort = () => finish(Object.assign(new Error('展开已取消'), { code: 'ABORT_ERR' }));
    ctx.signal?.addEventListener?.('abort', onAbort, { once: true });
    timer = setTimeout(() => finish(Object.assign(new Error('区块展开未完成'), { code: 'NO_PROGRESS' })), limit);
    const poll = async () => {
      while (!settled) {
        if (ctx.signal?.aborted) return;
        try { if (await check()) { finish(); return; } } catch { /* keep polling until the bounded deadline */ }
        await new Promise((resolveTick) => setTimeout(resolveTick, 0));
      }
    };
    void poll();
  });
}

export async function enterStandardProfile(ctx = {}) {
  return withOperatorEvents(ctx, 'profile.enter-standard@1', async () => {
    const target = profileUrlFrom(ctx, ctx.input);
    if (!target || !profileTargetAllowed(ctx, target)) return failResult('TARGET_NOT_ALLOWED');
    let current = null;
    try { current = canonicalPageUrl(ctx.webContents?.getURL?.() ?? ctx.url ?? target); } catch { current = target; }
    if (current !== target) {
      if (typeof ctx.webContents?.loadURL !== 'function') return failResult('NAVIGATION_UNAVAILABLE');
      try {
        await waitForNavigation(ctx.webContents, ctx.signal, ctx.timeoutMs ?? 15_000, () => ctx.webContents.loadURL(target), {
          postcondition: () => { try { return canonicalPageUrl(ctx.webContents.getURL()) === target; } catch { return false; } },
        });
      } catch (error) { return failResult(error.code ?? 'NO_PROGRESS'); }
    }
    const top = await readTop(ctx, target);
    if (top.status !== 'OK') return top;
    return operatorResult({ ...top, page: pageForProfile(target), observations: [...top.observations, 'PROFILE_OPENED'], blockedReason: null });
  });
}

export async function openProfileSection(ctx = {}, sectionArg) {
  return withOperatorEvents(ctx, 'profile.open-section@1', async () => {
    const section = requestedSection(ctx, sectionArg);
    const target = profileUrlFrom(ctx);
    if (!target || !SECTIONS.includes(section)) return failResult('INVALID_SECTION');
    if (!sectionAllowed(ctx, section)) return operatorResult({ status: 'OK', page: pageForProfile(target), observations: ['SCOPE_SKIPPED'], evidenceRefs: [], blockedReason: null, section });
    const main = ctx.document?.querySelectorAll?.('main');
    if (main && main.length !== 1) return failResult('PROFILE_MAIN_NOT_UNIQUE');
    const root = main?.[0] ?? null;
    if (!root) {
      if (!ctx.webContents?.executeJavaScript) return failResult('PAGE_UNAVAILABLE');
      const raw = await ctx.webContents.executeJavaScript(`(${PROFILE_EXPAND_SCRIPT})(${JSON.stringify(section)})`);
      if (raw?.clicked !== true && raw?.expanded !== true) return failResult('SECTION_NOT_LOADED');
      try { await waitForSectionPostcondition(ctx, target, section); } catch (error) { return failResult(error.code ?? 'NO_PROGRESS'); }
      return operatorResult({ status: 'OK', page: pageForProfile(target), observations: [raw.clicked ? 'SECTION_EXPANDED' : 'SECTION_ALREADY_LOADED'], evidenceRefs: [], blockedReason: null, section });
    }
    const sections = [...root.querySelectorAll(`[data-section="${section}"],#${section}`)].filter((node) => !node.closest('aside,[role="dialog"],[data-overlay]'));
    if (sections.length !== 1) return failResult(sections.length === 0 ? 'SECTION_NOT_LOADED' : 'SECTION_NOT_UNIQUE');
    const buttons = [...sections[0].querySelectorAll(SECTION_BUTTONS)].filter((button) => !button.closest('aside,[role="dialog"],[data-overlay]'));
    if (buttons.length > 1) return failResult('SECTION_BUTTON_NOT_UNIQUE');
    if (buttons.length === 1) buttons[0].click?.();
    try { await waitForSectionPostcondition(ctx, target, section); } catch (error) { return failResult(error.code ?? 'NO_PROGRESS'); }
    return operatorResult({ status: 'OK', page: pageForProfile(target), observations: [buttons.length ? 'SECTION_EXPANDED' : 'SECTION_ALREADY_LOADED'], evidenceRefs: [], blockedReason: null, section });
  });
}

export async function readProfileSection(ctx = {}, sectionArg) {
  return withOperatorEvents(ctx, 'profile.read-section@1', async () => {
    const section = requestedSection(ctx, sectionArg);
    const target = profileUrlFrom(ctx);
    if (!target || !SECTIONS.includes(section)) return failResult('INVALID_SECTION');
    if (!sectionAllowed(ctx, section)) return operatorResult({ status: 'OK', page: pageForProfile(target), fields: {}, evidence: [], observations: ['SCOPE_SKIPPED'], evidenceRefs: [], blockedReason: null, section });
    const raw = await readProfileRaw(ctx);
    const parsed = raw?.document
      ? parseProfileSection(raw.document, section, target, { observedAt: observedAt(ctx) })
      : parseProfileSectionSnapshot(raw, section, target, { observedAt: observedAt(ctx) });
    return operatorResult({ ...parsed, page: pageForProfile(target), section, blockedReason: parsed.blockedReason ?? null });
  });
}

export { PROFILE_READ_SCRIPT };
