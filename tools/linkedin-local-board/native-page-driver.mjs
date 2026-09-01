import { isAllowedLinkedInUrl } from './desktop-layout.mjs';
import { getOperatorDefinition, validateOperatorInvocation } from './operator-registry.mjs';

const INVOCATION_KEYS = new Set(['operatorId', 'taskId', 'epoch', 'planHash', 'pageType', 'anchorKey', 'input']);
const TARGET = /^https:\/\/www\.linkedin\.com\/(?:in\/[^/]+|company\/[^/]+)\/$/u;
const NATIVE_EXECUTORS = Object.freeze({});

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

function pageStateFor(url, task) {
  if (/^https:\/\/www\.linkedin\.com\/in\/[^/]+\/$/u.test(url)) return { pageType: 'PROFILE', anchorKey: 'PROFILE_LINK', currentUrl: url, allowedTargets: taskTargets(task) };
  if (/^https:\/\/www\.linkedin\.com\/company\/[^/]+\/$/u.test(url)) return { pageType: 'COMPANY', anchorKey: 'COMPANY_LINK', currentUrl: url, allowedTargets: taskTargets(task) };
  return { pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', currentUrl: url, allowedTargets: taskTargets(task) };
}

export function createNativePageDriver({ webContents, viewId, sessionPartition, expectedSession, taskStore, registry, clock = () => new Date().toISOString() }) {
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
    assertSession,
    async snapshot() {
      await assertSession();
      const url = currentUrl(webContents);
      return Object.freeze({ pageType: 'AUTHENTICATED', anchorKey: 'SEARCH_FORM', currentUrl: url, allowedTargets: [] });
    },
    async execute(invocation, options = {}) {
      if (options && typeof options === 'object' && ((options.sessionPartition !== undefined && options.sessionPartition !== sessionPartition)
        || (options.viewId !== undefined && options.viewId !== viewId))) throw failure('SESSION_MISMATCH', '调用会话与 collector 不匹配');
      const signal = options?.signal;
      if (signal !== undefined && (!signal || typeof signal.addEventListener !== 'function')) throw failure('ABORT_ERR', '调用信号无效');
      currentUrl(webContents);
      const validated = validateInvocation(invocation);
      const task = await taskStore.readTask(invocation.taskId);
      if (!registry[invocation.operatorId]) throw failure('OPERATOR_NOT_IMPLEMENTED', `未注册本地算子：${invocation.operatorId}`);
      const pageState = pageStateFor(currentUrl(webContents), task);
      try { validateOperatorInvocation(invocation, pageState, task); } catch (cause) { throw cause; }
      const controller = new AbortController();
      let rejectAbort;
      const abortPromise = new Promise((_, reject) => { rejectAbort = reject; });
      const onAbort = () => { controller.abort(); rejectAbort(failure('ABORT_ERR', '调用已取消')); };
      active = { controller, onAbort };
      signal?.addEventListener?.('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
      try {
        const dispatch = Promise.resolve().then(() => {
          if (controller.signal.aborted) throw failure('ABORT_ERR', '调用已取消');
          if (!NATIVE_EXECUTORS[validated.definition.action]) throw failure('OPERATOR_NOT_IMPLEMENTED', `未实现本地算子：${invocation.operatorId}`);
          return NATIVE_EXECUTORS[validated.definition.action](invocation, { signal: controller.signal, clock });
        });
        return await Promise.race([dispatch, abortPromise]);
      } finally {
        signal?.removeEventListener?.('abort', onAbort);
        if (active?.controller === controller) active = null;
      }
    },
    abort() { active?.onAbort(); },
  };
  void clock;
  return Object.freeze(driver);
}

export { NATIVE_EXECUTORS };
