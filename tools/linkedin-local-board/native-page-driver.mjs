import { isAllowedLinkedInUrl } from './desktop-layout.mjs';
import { getOperatorDefinition, validateOperatorInvocation } from './operator-registry.mjs';
import { applySearch } from './operators/search-operators.mjs';
import { sessionAssert } from './operators/session-operators.mjs';
import { snapshotPage, waitForStablePage, scrollNextViewport, restoreSearchResults, readPageData, recordOperatorEvent } from './operators/page-operators.mjs';
import { readResults, nextResultsPage, selectNextResult } from './operators/results-operators.mjs';
import { enterStandardProfile, openProfileSection, readProfileSection } from './operators/profile-operators.mjs';
import { openContactInfo, readContactInfo, openActivity, readActivity } from './operators/contact-activity-operators.mjs';
import { enterCompany, readCompanyOverview } from './operators/company-operators.mjs';

const INVOCATION_KEYS = new Set(['operatorId', 'taskId', 'epoch', 'planHash', 'pageType', 'anchorKey', 'input']);
const TARGET = /^https:\/\/www\.linkedin\.com\/(?:in\/[^/]+|company\/[^/]+)\/$/u;
const NATIVE_EXECUTORS = Object.freeze({
  ASSERT_SESSION: (_invocation, ctx) => sessionAssert(ctx),
  READ_SNAPSHOT: (_invocation, ctx) => snapshotPage(ctx),
  WAIT_STABLE: (_invocation, ctx) => waitForStablePage(ctx),
  SCROLL_VIEWPORT: (invocation, ctx) => scrollNextViewport({ ...ctx, ...invocation.input }),
  APPLY_SEARCH: (invocation, ctx) => applySearch({ ...ctx, input: invocation.input }),
  READ_RESULT_CARDS: (_invocation, ctx) => readResults(ctx),
  OPEN_NEXT_PAGE: (invocation, ctx) => nextResultsPage({ ...ctx, input: invocation.input }),
  SELECT_CANDIDATE: (invocation, ctx) => selectNextResult({ ...ctx, input: invocation.input }),
  RESTORE_RESULTS: (invocation, ctx) => restoreSearchResults({ ...ctx, input: invocation.input }),
  OPEN_PROFILE: (invocation, ctx) => enterStandardProfile({ ...ctx, input: invocation.input }),
  EXPAND_SECTION: (invocation, ctx) => openProfileSection({ ...ctx, input: invocation.input }),
  READ_SECTION: (invocation, ctx) => readProfileSection({ ...ctx, input: invocation.input }),
  OPEN_CONTACT_INFO: (invocation, ctx) => openContactInfo({ ...ctx, input: invocation.input }),
  READ_CONTACT_INFO: (invocation, ctx) => readContactInfo({ ...ctx, input: invocation.input }),
  OPEN_ACTIVITY: (invocation, ctx) => openActivity({ ...ctx, input: invocation.input }),
  READ_ACTIVITY: (invocation, ctx) => readActivity({ ...ctx, input: invocation.input }),
  OPEN_COMPANY: (invocation, ctx) => enterCompany({ ...ctx, input: invocation.input }),
  READ_COMPANY_OVERVIEW: (_invocation, ctx) => readCompanyOverview(ctx),
});

function failure(code, message) { const error = new TypeError(message); error.code = code; return error; }
function plain(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value)); }
function currentUrl(webContents) {
  let value;
  try { value = webContents.getURL(); } catch { throw failure('PAGE_URL_NOT_ALLOWED', '无法读取页面 URL'); }
  if (!isAllowedLinkedInUrl(value)) throw failure('PAGE_URL_NOT_ALLOWED', '页面 URL 不在 LinkedIn 白名单');
  return value;
}
function targetUrls(value) {
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length) throw failure('INVALID_INVOCATION', '调用数组必须连续');
    for (const item of value) targetUrls(item);
    return;
  }
  if (!plain(value)) return;
  for (const [key, item] of Object.entries(value)) {
    if (/^(?:selector|selectors|coordinate|coordinates|script|executor|html|markup|javascript|sessionPartition|viewId|url|destination|sourceUrl|href)$/iu.test(key)) throw failure('INVALID_INVOCATION', '调用包含不受支持的页面控制数据');
    if (key === 'profileUrl' || key === 'companyUrl') {
      const prefix = key === 'profileUrl' ? 'https://www.linkedin.com/in/' : 'https://www.linkedin.com/company/';
      if (typeof item !== 'string' || !item.startsWith(prefix) || !TARGET.test(item)) throw failure('TARGET_NOT_ALLOWED', `${key} 不是规范目标`);
    }
    if (plain(item) || Array.isArray(item)) targetUrls(item);
    else if (typeof item === 'string' && /(?:javascript:|<html|selector|coordinate|script|<[^>]+>)/iu.test(item)) throw failure('INVALID_INVOCATION', '调用包含不受支持的页面控制数据');
  }
}
function validateInvocation(value) {
  if (!plain(value) || Object.keys(value).length !== INVOCATION_KEYS.size || Object.keys(value).some((key) => !INVOCATION_KEYS.has(key))) throw failure('INVALID_INVOCATION', '调用必须是 registry invocation');
  if (typeof value.operatorId !== 'string' || typeof value.taskId !== 'string' || !Number.isSafeInteger(value.epoch) || typeof value.planHash !== 'string' || typeof value.pageType !== 'string' || typeof value.anchorKey !== 'string' || !plain(value.input)) throw failure('INVALID_INVOCATION', '调用字段无效');
  targetUrls(value.input);
  let definition;
  try { definition = getOperatorDefinition(value.operatorId); } catch (cause) {
    if (cause?.code === 'WRITE_ACTION_FORBIDDEN') throw cause;
    throw failure('OPERATOR_NOT_IMPLEMENTED', `未实现本地算子：${value.operatorId}`);
  }
  return { invocation: value, definition };
}

function taskTargets(task) {
  const values = [];
  if (task?.currentContact?.profileUrl) values.push(task.currentContact.profileUrl);
  if (task?.currentContact?.companyUrl) values.push(task.currentContact.companyUrl);
  for (const candidate of task?.candidateQueue ?? []) if (candidate?.profileUrl) values.push(candidate.profileUrl);
  return [...new Set(values)];
}

function pageStateFor(url, task, definition, searchForm, detectedPageType = null) {
  let pageType = 'UNKNOWN';
  let pathname = '';
  try { pathname = new URL(url).pathname; } catch { return { pageType, anchorKey: definition?.anchor ?? 'SEARCH_FORM', currentUrl: url, allowedTargets: taskTargets(task) }; }
  if (/^\/in\/[^/]+\/?$/u.test(pathname)) pageType = 'PROFILE';
  else if (/^\/company\/[^/]+\/?$/u.test(pathname)) pageType = 'COMPANY';
  else if (/^\/search\/results\/people\/?$/u.test(pathname)) pageType = 'SEARCH_RESULTS';
  else if (/^\/(?:feed|jobs|mynetwork|messaging|notifications)\/?$/u.test(pathname)) pageType = 'AUTHENTICATED';
  else if (/^\/(?:login|signup|authwall)|\/checkpoint\/|\/challenge\//u.test(pathname)) pageType = 'AUTHENTICATED';
  if (['CONTACT_INFO', 'ACTIVITY'].includes(detectedPageType)) pageType = detectedPageType;
  const normalized = (() => { try { const parsed = new URL(url); return `https://www.linkedin.com${parsed.pathname || '/'}`.replace(/\/?$/u, '/'); } catch { return url; } })();
  return { pageType, anchorKey: definition?.anchor ?? 'SEARCH_FORM', currentUrl: normalized, allowedTargets: taskTargets(task), ...(searchForm ? { searchForm } : {}) };
}

export function createNativePageDriver({ webContents, viewId, sessionPartition, expectedSession, taskStore, registry, eventStore, clock = () => new Date().toISOString() }) {
  if (!webContents || typeof webContents.getURL !== 'function') throw new TypeError('webContents 无效');
  if (typeof viewId !== 'string' || !viewId) throw new TypeError('viewId 无效');
  if (typeof sessionPartition !== 'string' || !sessionPartition) throw new TypeError('sessionPartition 无效');
  if (!expectedSession || (typeof expectedSession !== 'object' && typeof expectedSession !== 'function')) throw failure('SESSION_REQUIRED', '必须提供受信 Electron Session');
  if (!taskStore || typeof taskStore.readTask !== 'function') throw new TypeError('taskStore 无效');
  if (!registry || typeof registry !== 'object') throw new TypeError('registry 无效');
  let active = null;
  async function assertSession() {
    if (webContents.isDestroyed?.()) throw failure('SESSION_UNAVAILABLE', 'LinkedIn view 已销毁');
    if (webContents.session !== expectedSession) throw failure('SESSION_MISMATCH', '页面会话与 collector 不匹配');
    currentUrl(webContents);
    return true;
  }
  const driver = {
    viewId,
    sessionPartition,
    handlesOperatorEvents: true,
    assertSession,
    async snapshot() {
      await assertSession();
      const data = await readPageData({ webContents });
      if (data.cardsOverflow || data.resultKeysOverflow) return Object.freeze({ status: 'BLOCKED', blockedReason: 'PAGE_DATA_OVERFLOW', page: { pageType: data.pageType, anchorKey: 'PAGE_DOCUMENT', currentUrl: data.url }, evidenceRefs: [] });
      if (data.pageType === 'UNKNOWN') return Object.freeze({ status: 'BLOCKED', blockedReason: 'UNKNOWN_PAGE', page: { pageType: data.pageType, anchorKey: 'PAGE_DOCUMENT', currentUrl: data.url }, evidenceRefs: [] });
      return Object.freeze({ pageType: data.pageType, anchorKey: anchorForPage(data), currentUrl: data.url, resultKeys: data.resultKeys ?? [], ...(data.searchForm ? { searchForm: data.searchForm } : {}), allowedTargets: [] });
    },
    async execute(invocation, options = {}) {
      if (options && typeof options === 'object' && ((options.sessionPartition !== undefined && options.sessionPartition !== sessionPartition)
        || (options.viewId !== undefined && options.viewId !== viewId))) throw failure('SESSION_MISMATCH', '调用会话与 collector 不匹配');
      const signal = options?.signal;
      if (signal !== undefined && (!signal || typeof signal.addEventListener !== 'function')) throw failure('ABORT_ERR', '调用信号无效');
      currentUrl(webContents);
      const validated = validateInvocation(invocation);
      if (!registry[invocation.operatorId]) throw failure('OPERATOR_NOT_IMPLEMENTED', `未注册本地算子：${invocation.operatorId}`);
      const controller = new AbortController();
      let stopped = false;
      const stop = () => { if (!stopped) { stopped = true; webContents.stop?.(); } };
      let abortEventPromise = null;
      const eventState = { started: false, finished: false };
      let rejectAbort;
      const abortPromise = new Promise((_, reject) => { rejectAbort = reject; });
      // The listener can fire while the STARTED event is still being persisted,
      // before the initial-read race has attached its rejection handler. Keep
      // that early cancellation rejection observed until the driver reaches it.
      abortPromise.catch(() => undefined);
      let resolveDeadline;
      const deadline = new Promise((resolve) => { resolveDeadline = resolve; });
      let releaseStart;
      const startGate = new Promise((resolve) => { releaseStart = resolve; });
      const eventCtx = { task: { taskId: invocation.taskId }, eventStore, eventState, clock };
      const startEventPromise = startGate.then(() => recordOperatorEvent(eventCtx, invocation.operatorId, 'STARTED'));
      let aborted = false;
      const abortInvocation = (reason, reject = true) => {
        if (aborted) return;
        aborted = true;
        stop();
        controller.abort();
        abortEventPromise = startEventPromise.then(() => recordOperatorEvent(eventCtx, invocation.operatorId, 'BLOCKED'));
        if (reject) rejectAbort(failure('ABORT_ERR', '调用已取消'));
        else resolveDeadline({ kind: 'timeout', result: { status: 'BLOCKED', page: null, observations: ['OPERATOR_TIMEOUT'], evidenceRefs: [], blockedReason: reason } });
      };
      const onExternalAbort = () => abortInvocation('ABORT_ERR', true);
      active = { controller, abort: onExternalAbort };
      signal?.addEventListener?.('abort', onExternalAbort, { once: true });
      const activeTimer = setTimeout(() => abortInvocation('TIMEOUT', false), validated.definition.timeoutMs);
      releaseStart();
      if (signal?.aborted) onExternalAbort();
      const taskRead = taskStore.readTask(invocation.taskId);
      let task = null;
      let pageState = pageStateFor(currentUrl(webContents), task, validated.definition);
      let beforeData = null;
      try {
        task = await taskRead;
        await startEventPromise;
        if (['profile.open-activity@1', 'profile.read-activity@1'].includes(invocation.operatorId) && task.plan.activityLimit === 0) {
          pageState = pageStateFor(currentUrl(webContents), task, validated.definition, null, invocation.pageType);
          validateOperatorInvocation(invocation, pageState, task);
          const raw = { status: 'OK', page: { pageType: invocation.pageType, currentUrl: pageState.currentUrl }, observations: ['ACTIVITY_LIMIT_ZERO'], evidenceRefs: [], blockedReason: null };
          await recordOperatorEvent(eventCtx, invocation.operatorId, 'OK');
          eventState.finished = true;
          return formatDriverOutput(validated.definition, invocation, raw, task, pageState, null, null);
        }
        const initial = await Promise.race([
          readPageData({ webContents }).then((data) => ({ kind: 'value', value: data })),
          abortPromise,
          deadline,
        ]);
        if (initial.kind === 'timeout') return formatDriverOutput(validated.definition, invocation, initial.result, task, pageState, null, null);
        beforeData = initial.value;
        pageState = pageStateFor(beforeData.url, task, validated.definition, beforeData.searchForm, beforeData.pageType);
        if (pageState.pageType === 'UNKNOWN') throw failure('INVALID_PAGE_STATE', '当前页面路径未在白名单中');
        validateOperatorInvocation(invocation, pageState, task);
        const dispatch = Promise.resolve().then(async () => {
          if (controller.signal.aborted) throw failure('ABORT_ERR', '调用已取消');
          if (!NATIVE_EXECUTORS[validated.definition.action]) throw failure('OPERATOR_NOT_IMPLEMENTED', `未实现本地算子：${invocation.operatorId}`);
          return NATIVE_EXECUTORS[validated.definition.action](invocation, { webContents, taskStore, eventStore, task, allowedTargets: pageState.allowedTargets, signal: controller.signal, clock, eventState, timeoutMs: validated.definition.timeoutMs, expectedProfileUrl: invocation.input?.profileUrl, expectedCompanyUrl: invocation.input?.companyUrl });
        });
        const dispatched = await Promise.race([dispatch.then((result) => ({ kind: 'value', value: result })), abortPromise, deadline]);
        const result = dispatched.kind === 'timeout' ? dispatched.result : dispatched.value;
        const afterData = dataFromOperatorResult(result, beforeData, pageState);
        return formatDriverOutput(validated.definition, invocation, result, task, pageState, beforeData, afterData);
      } catch (error) {
        if (!eventState.finished) {
          abortEventPromise = recordOperatorEvent(eventCtx, invocation.operatorId, 'BLOCKED');
          await abortEventPromise;
        }
        throw error;
      } finally {
        clearTimeout(activeTimer);
        if (abortEventPromise) await abortEventPromise;
        signal?.removeEventListener?.('abort', onExternalAbort);
        if (active?.controller === controller) active = null;
      }
    },
    abort() { active?.abort(); },
  };
  void clock;
  return Object.freeze(driver);
}

export { NATIVE_EXECUTORS };

function formatDriverOutput(definition, invocation, raw, task, pageState, beforeData, afterData) {
  const beforeCurrent = canonicalOutputUrl(beforeData?.url ?? pageState.currentUrl);
  const afterCurrent = canonicalOutputUrl(afterData?.url ?? raw?.page?.currentUrl ?? pageState.currentUrl);
  const base = { status: raw?.status ?? 'BLOCKED' };
  if (raw?.blockedReason) base.blockedReason = raw.blockedReason;
  let result = base;
  if (invocation.operatorId === 'page.snapshot@1') result = { pageType: raw?.page?.pageType ?? pageState.pageType, currentUrl: afterCurrent, ...(afterData?.searchForm ? { searchForm: afterData.searchForm } : {}), ...base };
  else if (invocation.operatorId === 'results.read@1') result = { discoveredCandidates: projectDiscoveredCandidates(raw?.candidates), ...base };
  else if (invocation.operatorId === 'results.next-page@1') result = { page: raw?.pageNumber ?? invocation.input.page, candidates: projectCandidates(raw?.candidates), ...base };
  else if (invocation.operatorId === 'results.select-next@1') result = { selected: raw?.selected ?? invocation.input.profileUrl, ...base };
  else if (invocation.operatorId === 'navigation.restore-results@1') result = { page: invocation.input.page, ...base };
  else if (invocation.operatorId === 'profile.enter-standard@1') result = {
    profileUrl: raw?.profile?.profileUrl ?? invocation.input.profileUrl,
    ...(raw?.profile?.fullName !== undefined ? { fullName: raw.profile.fullName } : {}),
    ...(raw?.profile?.headline !== undefined ? { headline: raw.profile.headline } : {}),
    ...(raw?.profile?.location !== undefined ? { location: raw.profile.location } : {}),
    ...(raw?.profile?.followersCount !== undefined ? { followersCount: raw.profile.followersCount } : {}),
    ...(raw?.profile?.connectionsCount !== undefined ? { connectionsCount: raw.profile.connectionsCount } : {}),
    ...(raw?.profile?.avatarAvailable !== undefined ? { avatarAvailable: raw.profile.avatarAvailable } : {}),
    ...base,
  };
  else if (invocation.operatorId === 'profile.open-section@1') result = { section: raw?.section ?? invocation.input.section, ...base };
  else if (invocation.operatorId === 'profile.read-section@1') result = { section: raw?.section ?? invocation.input.section, fields: raw?.fields ?? {}, ...(raw?.evidence ? { evidence: raw.evidence } : {}), ...base };
  else if (invocation.operatorId === 'profile.read-contact-info@1') result = { contacts: raw?.fields?.contacts ?? raw?.contacts ?? [], ...base };
  else if (invocation.operatorId === 'profile.read-activity@1') result = { activities: raw?.fields?.activities ?? raw?.activities ?? [], ...base };
  else if (invocation.operatorId === 'company.enter@1') result = { companyUrl: invocation.input.companyUrl, ...base };
  else if (invocation.operatorId === 'company.read-overview@1') result = {
    ...(raw?.fields ?? raw?.company ?? {}),
    ...base,
  };
  const before = { pageType: pageState.pageType, anchorKey: definition.anchor, currentUrl: beforeCurrent, targetUrl: null };
  const isNavigation = ['search.apply@1', 'results.next-page@1', 'navigation.restore-results@1'].includes(invocation.operatorId);
  // A migrated operator declares the page state a successful run lands in. When
  // the driver could not observe the resulting page type it reports the declared
  // one rather than falling back to the page it started from — the navigation
  // postcondition already proved the browser moved. If the observation and the
  // declaration disagree, nothing is overwritten and the registry schema fails
  // the output closed.
  const contractedAfterType = definition.ensures && raw?.status === 'OK' ? definition.ensures.pageType : pageState.pageType;
  const observedAfterType = afterData?.pageType ?? contractedAfterType;
  const afterPageType = raw?.status === 'OK' || definition.allowedPageTypes?.includes(observedAfterType) ? observedAfterType : pageState.pageType;
  const afterAnchor = definition.ensures && raw?.status === 'OK' && afterPageType === definition.ensures.pageType
    ? definition.ensures.anchors[0]
    : definition.anchor;
  const after = { pageType: afterPageType, anchorKey: afterAnchor, currentUrl: afterCurrent, targetUrl: isNavigation && raw?.status === 'OK' && beforeCurrent !== afterCurrent ? afterCurrent : null };
  const errorCode = raw?.blockedReason ? normalizeErrorCode(raw.blockedReason) : null;
  const output = { result, errorCode, evidenceRefs: Array.isArray(raw?.evidenceRefs) ? raw.evidenceRefs.slice(0, 20) : [], ...(Array.isArray(raw?.evidence) ? { evidence: raw.evidence } : {}), before, after };
  const allowNavigation = ['search.apply@1', 'results.next-page@1', 'navigation.restore-results@1'].includes(invocation.operatorId);
  const validationPageState = raw?.status === 'OK' ? pageState : { ...pageState, allowedTargets: [...new Set([...(pageState.allowedTargets ?? []), ...(isProfileOrCompanyUrl(afterCurrent) ? [afterCurrent] : [])]) ] };
  try { definition.outputSchema.validate(output, { task, pageState: validationPageState, allowNavigation }); } catch (error) { throw failure(error.code ?? 'INVALID_OUTPUT', `算子输出未通过 registry schema：${error.message}`); }
  return Object.freeze(output);
}

function projectCandidates(candidates) {
  return (Array.isArray(candidates) ? candidates : []).map((candidate) => ({ profileUrl: candidate.profileUrl, fullName: candidate.fullName, rank: candidate.rank, page: candidate.page }));
}
function projectDiscoveredCandidates(candidates) {
  return (Array.isArray(candidates) ? candidates : []).map((candidate) => ({ profileUrl: candidate.profileUrl, fullName: candidate.fullName, ...(candidate.headline ? { headline: candidate.headline } : {}), ...(candidate.location ? { location: candidate.location } : {}), rank: candidate.rank, page: candidate.page, sourceUrl: candidate.sourceUrl, evidenceRefs: candidate.evidenceRefs }));
}
function anchorForPage(data) { return data.pageType === 'SEARCH_RESULTS' ? 'RESULTS_LIST' : data.pageType === 'PROFILE' ? 'PROFILE_LINK' : data.pageType === 'CONTACT_INFO' ? 'CONTACT_INFO_DIALOG' : data.pageType === 'ACTIVITY' ? 'ACTIVITY_LIST' : data.pageType === 'COMPANY' ? 'COMPANY_LINK' : 'SEARCH_FORM'; }
function canonicalOutputUrl(value) {
  let parsed;
  try { parsed = new URL(value); } catch { throw failure('PAGE_URL_NOT_ALLOWED', '算子输出页面 URL 无效'); }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'www.linkedin.com') throw failure('PAGE_URL_NOT_ALLOWED', '算子输出页面 URL 不受信任');
  return `https://www.linkedin.com${parsed.pathname || '/'}`;
}
function isProfileOrCompanyUrl(value) { return /^https:\/\/www\.linkedin\.com\/(?:in|company)\/[^/]+\/$/u.test(value); }
function dataFromOperatorResult(raw, beforeData, pageState) {
  const page = raw?.page;
  if (!page?.currentUrl) return beforeData ?? { url: pageState.currentUrl, pageType: pageState.pageType };
  return {
    ...(beforeData ?? {}),
    url: page.currentUrl,
    pageType: page.pageType ?? pageState.pageType,
    contentHash: page.contentHash,
    resultKeys: page.resultKeys ?? [],
    cards: page.cards ?? [],
    cardsOverflow: page.cardsOverflow === true,
    resultKeysOverflow: page.resultKeysOverflow === true,
    searchForm: page.searchForm ?? null,
    nextPage: page.nextPage ?? null,
    noResults: page.noResults === true,
  };
}
function normalizeErrorCode(reason) {
  const known = new Set(['WRITE_ACTION_FORBIDDEN', 'UNKNOWN_OPERATOR', 'INVALID_INPUT', 'INVALID_PAGE_STATE', 'TARGET_NOT_ALLOWED', 'TASK_INPUT_UNAVAILABLE', 'TASK_MISMATCH', 'INVALID_TASK', 'NOT_LOGGED_IN', 'CAPTCHA_REQUIRED', 'RATE_LIMITED', 'NO_PROGRESS', 'IDENTITY_MISMATCH', 'STORAGE_BLOCKED']);
  return known.has(reason) ? reason : reason === 'LOGIN_REQUIRED' ? 'NOT_LOGGED_IN' : reason === 'PAGINATION_NOT_UNIQUE' ? 'INVALID_PAGE_STATE' : 'INVALID_PAGE_STATE';
}
