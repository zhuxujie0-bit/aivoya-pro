import { validateTask } from './collector-v3-contract.mjs';

const PAGE_TYPES = new Set([
  'AUTHENTICATED', 'SEARCH_RESULTS', 'PROFILE', 'CONTACT_INFO',
  'ACTIVITY', 'COMPANY', 'LOCAL_STATE',
]);
const SECURITY_CLASSES = new Set(['READ', 'NAVIGATE_READONLY']);
const SECTION_VALUES = new Set(['about', 'experience', 'education', 'skills']);
const OPERATOR_KEY_PATTERN = /^[A-Z][A-Z0-9_.-]+$/u;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const PROFILE_PATH_PATTERN = /^\/in\/[^/]+\/$/u;
const COMPANY_PATH_PATTERN = /^\/company\/[^/]+\/$/u;
const WRITE_ACTION_NAMES = new Set(['connect', 'follow', 'message', 'like', 'comment', 'repost', 'post', 'apply']);
const OUTPUT_ERROR_CODES = new Set([
  'WRITE_ACTION_FORBIDDEN', 'UNKNOWN_OPERATOR', 'INVALID_INPUT', 'INVALID_PAGE_STATE',
  'TARGET_NOT_ALLOWED', 'TASK_INPUT_UNAVAILABLE', 'NOT_LOGGED_IN', 'CAPTCHA_REQUIRED',
  'RATE_LIMITED', 'NO_PROGRESS', 'IDENTITY_MISMATCH', 'STORAGE_BLOCKED',
]);

const LABELS = {
  'session.assert@1': '确认登录状态',
  'page.snapshot@1': '读取当前页面',
  'page.wait-stable@1': '等待页面稳定',
  'page.scroll-next@1': '加载更多内容',
  'search.apply@1': '应用搜索条件',
  'results.read@1': '读取搜索结果',
  'results.next-page@1': '进入下一页结果',
  'results.select-next@1': '选择下一位联系人',
  'profile.enter-standard@1': '打开联系人资料',
  'profile.open-section@1': '展开资料区块',
  'profile.read-section@1': '读取资料区块',
  'profile.open-contact-info@1': '打开联系方式',
  'profile.read-contact-info@1': '读取联系方式',
  'profile.open-activity@1': '打开近期动态',
  'profile.read-activity@1': '读取近期动态',
  'company.enter@1': '打开任职公司',
  'company.read-overview@1': '读取公司概览',
  'navigation.restore-results@1': '返回搜索结果',
  'evidence.commit@1': '保存联系人证据',
  'contact.advance@1': '进入下一位联系人',
};

function operatorError(code, message) {
  const error = new TypeError(message);
  error.code = code;
  return error;
}

function fail(code, message) {
  throw operatorError(code, message);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertPlainObject(value, label) {
  if (!isPlainObject(value)) fail('INVALID_INPUT', `${label} 必须是普通对象`);
}

function assertExactKeys(value, keys, label) {
  const allowed = new Set(keys);
  const actual = Object.keys(value);
  if (actual.length !== allowed.size || actual.some((key) => !allowed.has(key))) {
    fail('INVALID_INPUT', `${label} 键不匹配`);
  }
}

function assertKeysSubset(value, keys, label) {
  const allowed = new Set(keys);
  if (Object.keys(value).some((key) => !allowed.has(key))) fail('INVALID_INPUT', `${label} 存在未知键`);
}

function assertString(value, label, { min = 1, max = 500 } = {}) {
  if (typeof value !== 'string' || value.length < min || value.length > max) fail('INVALID_INPUT', `${label} 无效`);
  return value;
}

function assertInteger(value, label, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail('INVALID_INPUT', `${label} 无效`);
  return value;
}

function assertArray(value, label, max = 200) {
  if (!Array.isArray(value) || value.length > max) fail('INVALID_INPUT', `${label} 无效`);
  return value;
}

function assertJsonSafe(value, label = '结果', depth = 0) {
  if (depth > 6) fail('INVALID_OUTPUT', `${label} 层级过深`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('INVALID_OUTPUT', `${label} 数值无效`);
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 200) fail('INVALID_OUTPUT', `${label} 数组过长`);
    value.forEach((item) => assertJsonSafe(item, label, depth + 1));
    return;
  }
  if (!isPlainObject(value)) fail('INVALID_OUTPUT', `${label} 不是结构化值`);
  for (const [key, item] of Object.entries(value)) {
    if (/selector|script|javascript|coordinate|xpath|css/iu.test(key)) fail('INVALID_OUTPUT', `${label} 包含浏览器指令键`);
    assertJsonSafe(item, label, depth + 1);
  }
}

function deepClone(value) {
  if (Array.isArray(value)) return value.map(deepClone);
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deepClone(item)]));
  return value;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function') || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) deepFreeze(child, seen);
  return Object.freeze(value);
}

function createSchema(name, validator) {
  return deepFreeze({
    name,
    validate(value) {
      validator(value);
      return value;
    },
    parse(value) {
      validator(value);
      return value;
    },
  });
}

function emptyInput(name) {
  return createSchema(name, (value) => {
    assertPlainObject(value, `${name} input`);
    assertExactKeys(value, [], `${name} input`);
  });
}

function pageInput(name, keys, validator) {
  return createSchema(name, (value) => {
    assertPlainObject(value, `${name} input`);
    assertExactKeys(value, keys, `${name} input`);
    validator(value);
  });
}

function validateSearch(value) {
  assertPlainObject(value, 'search');
  assertExactKeys(value, ['keyword', 'title', 'location'], 'search');
  assertString(value.keyword, 'keyword');
  assertString(value.title, 'title', { min: 0, max: 120 });
  assertString(value.location, 'location', { min: 0, max: 120 });
}

function validateScope(value) {
  assertArray(value, 'scope', 8);
  const allowed = new Set(['PERSON_BASIC', 'ABOUT', 'EXPERIENCE', 'EDUCATION', 'SKILLS', 'CONTACTS', 'ACTIVITIES', 'COMPANY_OVERVIEW']);
  if (value.some((item) => typeof item !== 'string' || !allowed.has(item))) fail('INVALID_INPUT', 'scope 无效');
}

function validatePageNumber(value) { assertInteger(value, 'page', 1, 10); }

function validateLinkedInTarget(value, kind) {
  assertString(value, kind, { max: 500 });
  let url;
  try { url = new URL(value); } catch { fail('INVALID_INPUT', `${kind} URL 无效`); }
  if (url.protocol !== 'https:' || url.hostname !== 'www.linkedin.com' || url.search || url.hash) fail('INVALID_INPUT', `${kind} 必须是规范 LinkedIn URL`);
  const matches = kind === 'profileUrl' ? PROFILE_PATH_PATTERN.test(url.pathname) : COMPANY_PATH_PATTERN.test(url.pathname);
  if (!matches || value !== `https://www.linkedin.com${url.pathname}`) fail('INVALID_INPUT', `${kind} 必须是规范 LinkedIn URL`);
}

const inputSchemas = {
  sessionAssert: emptyInput('session.assert@1'),
  pageSnapshot: emptyInput('page.snapshot@1'),
  pageWaitStable: emptyInput('page.wait-stable@1'),
  pageScrollNext: pageInput('page.scroll-next@1', ['maxScrolls'], (value) => assertInteger(value.maxScrolls, 'maxScrolls', 1, 3)),
  searchApply: pageInput('search.apply@1', ['search', 'scope'], (value) => { validateSearch(value.search); validateScope(value.scope); }),
  resultsRead: emptyInput('results.read@1'),
  resultsNextPage: pageInput('results.next-page@1', ['page'], (value) => validatePageNumber(value.page)),
  resultsSelectNext: pageInput('results.select-next@1', ['candidateCursor'], (value) => assertInteger(value.candidateCursor, 'candidateCursor')),
  profileEnter: pageInput('profile.enter-standard@1', ['profileUrl'], (value) => validateLinkedInTarget(value.profileUrl, 'profileUrl')),
  profileOpenSection: pageInput('profile.open-section@1', ['section'], (value) => { if (!SECTION_VALUES.has(value.section)) fail('INVALID_INPUT', 'section 无效'); }),
  profileReadSection: pageInput('profile.read-section@1', ['section'], (value) => { if (!SECTION_VALUES.has(value.section)) fail('INVALID_INPUT', 'section 无效'); }),
  profileOpenContactInfo: emptyInput('profile.open-contact-info@1'),
  profileReadContactInfo: emptyInput('profile.read-contact-info@1'),
  profileOpenActivity: pageInput('profile.open-activity@1', ['limit'], (value) => assertInteger(value.limit, 'limit', 0, 5)),
  profileReadActivity: pageInput('profile.read-activity@1', ['limit'], (value) => assertInteger(value.limit, 'limit', 0, 5)),
  companyEnter: pageInput('company.enter@1', ['companyUrl'], (value) => validateLinkedInTarget(value.companyUrl, 'companyUrl')),
  companyReadOverview: emptyInput('company.read-overview@1'),
  navigationRestoreResults: pageInput('navigation.restore-results@1', ['page'], (value) => validatePageNumber(value.page)),
  evidenceCommit: emptyInput('evidence.commit@1'),
  contactAdvance: pageInput('contact.advance@1', ['candidateCursor'], (value) => assertInteger(value.candidateCursor, 'candidateCursor')),
};

const outputSchema = createSchema('operator-output', (value) => {
  assertPlainObject(value, 'operator output');
  assertExactKeys(value, ['result', 'errorCode', 'evidenceRefs', 'before', 'after'], 'operator output');
  assertJsonSafe(value.result);
  if (value.errorCode !== null) {
    assertString(value.errorCode, 'errorCode', { max: 100 });
    if (!OUTPUT_ERROR_CODES.has(value.errorCode)) fail('INVALID_OUTPUT', 'errorCode 不稳定');
  }
  assertArray(value.evidenceRefs, 'evidenceRefs');
  if (value.evidenceRefs.some((item) => typeof item !== 'string' || !IDENTIFIER_PATTERN.test(item))) fail('INVALID_OUTPUT', 'evidenceRefs 无效');
  for (const condition of [value.before, value.after]) {
    assertPlainObject(condition, '前后条件');
    assertKeysSubset(condition, ['pageType', 'anchorKey', 'targetUrl'], '前后条件');
    if (Object.hasOwn(condition, 'pageType') && !PAGE_TYPES.has(condition.pageType)) fail('INVALID_OUTPUT', '前后条件 pageType 无效');
    if (Object.hasOwn(condition, 'anchorKey') && !OPERATOR_KEY_PATTERN.test(condition.anchorKey)) fail('INVALID_OUTPUT', '前后条件 anchorKey 无效');
    if (Object.hasOwn(condition, 'targetUrl')) assertString(condition.targetUrl, '前后条件 targetUrl', { max: 500 });
  }
});

const definitions = [
  ['session.assert@1', ['AUTHENTICATED'], 'SESSION_GATE', 'ASSERT_SESSION', 'SESSION_CONFIRMED', inputSchemas.sessionAssert],
  ['page.snapshot@1', ['AUTHENTICATED', 'SEARCH_RESULTS', 'PROFILE', 'CONTACT_INFO', 'ACTIVITY', 'COMPANY'], 'PAGE_DOCUMENT', 'READ_SNAPSHOT', 'SNAPSHOT_CAPTURED', inputSchemas.pageSnapshot],
  ['page.wait-stable@1', ['AUTHENTICATED', 'SEARCH_RESULTS', 'PROFILE', 'CONTACT_INFO', 'ACTIVITY', 'COMPANY'], 'PAGE_DOCUMENT', 'WAIT_STABLE', 'PAGE_STABLE', inputSchemas.pageWaitStable],
  ['page.scroll-next@1', ['SEARCH_RESULTS', 'PROFILE', 'ACTIVITY'], 'SCROLL_CONTAINER', 'SCROLL_VIEWPORT', 'NEW_CONTENT_VISIBLE', inputSchemas.pageScrollNext],
  ['search.apply@1', ['AUTHENTICATED', 'SEARCH_RESULTS'], 'SEARCH_FORM', 'APPLY_SEARCH', 'SEARCH_CONTEXT_APPLIED', inputSchemas.searchApply],
  ['results.read@1', ['SEARCH_RESULTS'], 'RESULTS_LIST', 'READ_RESULT_CARDS', 'CANDIDATES_PERSISTED', inputSchemas.resultsRead],
  ['results.next-page@1', ['SEARCH_RESULTS'], 'RESULTS_PAGINATION', 'OPEN_NEXT_PAGE', 'NEXT_RESULTS_PAGE', inputSchemas.resultsNextPage],
  ['results.select-next@1', ['SEARCH_RESULTS'], 'RESULTS_QUEUE', 'SELECT_CANDIDATE', 'CURRENT_CONTACT_SELECTED', inputSchemas.resultsSelectNext],
  ['profile.enter-standard@1', ['SEARCH_RESULTS', 'PROFILE'], 'PROFILE_LINK', 'OPEN_PROFILE', 'PROFILE_IDENTITY_CONFIRMED', inputSchemas.profileEnter],
  ['profile.open-section@1', ['PROFILE'], 'PROFILE_SECTION', 'EXPAND_SECTION', 'SECTION_EXPANDED', inputSchemas.profileOpenSection],
  ['profile.read-section@1', ['PROFILE'], 'PROFILE_SECTION', 'READ_SECTION', 'SECTION_EVIDENCE_CAPTURED', inputSchemas.profileReadSection],
  ['profile.open-contact-info@1', ['PROFILE'], 'CONTACT_INFO_TRIGGER', 'OPEN_CONTACT_INFO', 'CONTACT_INFO_VIEW_OPEN', inputSchemas.profileOpenContactInfo],
  ['profile.read-contact-info@1', ['CONTACT_INFO'], 'CONTACT_INFO_DIALOG', 'READ_CONTACT_INFO', 'CONTACT_INFO_EVIDENCE_CAPTURED', inputSchemas.profileReadContactInfo],
  ['profile.open-activity@1', ['PROFILE'], 'ACTIVITY_LINK', 'OPEN_ACTIVITY', 'ACTIVITY_VIEW_OPEN', inputSchemas.profileOpenActivity],
  ['profile.read-activity@1', ['ACTIVITY'], 'ACTIVITY_LIST', 'READ_ACTIVITY', 'ACTIVITY_EVIDENCE_CAPTURED', inputSchemas.profileReadActivity],
  ['company.enter@1', ['PROFILE', 'COMPANY'], 'COMPANY_LINK', 'OPEN_COMPANY', 'COMPANY_IDENTITY_CONFIRMED', inputSchemas.companyEnter],
  ['company.read-overview@1', ['COMPANY'], 'COMPANY_OVERVIEW', 'READ_COMPANY_OVERVIEW', 'COMPANY_EVIDENCE_CAPTURED', inputSchemas.companyReadOverview],
  ['navigation.restore-results@1', ['PROFILE', 'CONTACT_INFO', 'ACTIVITY', 'COMPANY', 'SEARCH_RESULTS'], 'SAVED_RESULTS_CONTEXT', 'RESTORE_RESULTS', 'RESULTS_CONTEXT_RESTORED', inputSchemas.navigationRestoreResults],
  ['evidence.commit@1', ['LOCAL_STATE'], 'TASK_RECORD', 'COMMIT_EVIDENCE', 'EVIDENCE_COMMITTED', inputSchemas.evidenceCommit],
  ['contact.advance@1', ['LOCAL_STATE'], 'TASK_CHECKPOINT', 'ADVANCE_CONTACT', 'CONTACT_CURSOR_ADVANCED', inputSchemas.contactAdvance],
];

const registry = {};
for (const [id, allowedPageTypes, anchor, action, postcondition, inputSchema] of definitions) {
  registry[id] = {
    name: id,
    labelZh: LABELS[id],
    version: 1,
    allowedPageTypes: [...allowedPageTypes],
    anchor,
    action,
    postcondition,
    timeoutMs: id.startsWith('page.') ? 10_000 : 15_000,
    noProgressRule: { maxAttempts: id === 'page.scroll-next@1' ? 3 : 1, requiresChange: true },
    securityClass: id === 'profile.enter-standard@1' || id === 'company.enter@1' || id === 'navigation.restore-results@1' ? 'NAVIGATE_READONLY' : 'READ',
    inputSchema,
    outputSchema,
  };
}

export const OPERATOR_REGISTRY = deepFreeze(registry);

export function getOperatorDefinition(id) {
  if (typeof id === 'string' && WRITE_ACTION_NAMES.has(id.toLowerCase())) fail('WRITE_ACTION_FORBIDDEN', `禁止写操作：${id}`);
  const definition = OPERATOR_REGISTRY[id];
  if (!definition) fail('UNKNOWN_OPERATOR', `未知算子：${String(id)}`);
  return definition;
}

export function assertReadOnlyOperator(id) {
  const definition = getOperatorDefinition(id);
  if (!SECURITY_CLASSES.has(definition.securityClass)) fail('WRITE_ACTION_FORBIDDEN', `算子安全分类不允许：${id}`);
  return definition;
}

function validateAllowedTargets(pageState) {
  assertPlainObject(pageState, 'pageState');
  if (!Object.hasOwn(pageState, 'allowedTargets')) return [];
  if (!Array.isArray(pageState.allowedTargets)) fail('INVALID_PAGE_STATE', 'pageState.allowedTargets 必须是数组');
  if (pageState.allowedTargets.some((target) => typeof target !== 'string' || target.length === 0)) fail('INVALID_PAGE_STATE', 'allowedTargets 无效');
  return pageState.allowedTargets;
}

function validateTargetBinding(input, allowedTargets) {
  if (Object.hasOwn(input, 'profileUrl')) {
    if (!allowedTargets.includes(input.profileUrl)) fail('TARGET_NOT_ALLOWED', 'profileUrl 不在 allowedTargets 中');
  }
  if (Object.hasOwn(input, 'companyUrl')) {
    if (!allowedTargets.includes(input.companyUrl)) fail('TARGET_NOT_ALLOWED', 'companyUrl 不在 allowedTargets 中');
  }
}

export function validateOperatorInvocation(invocation, pageState) {
  assertPlainObject(invocation, '算子调用');
  assertExactKeys(invocation, ['operatorId', 'taskId', 'epoch', 'pageType', 'anchorKey', 'input'], '算子调用');
  const definition = assertReadOnlyOperator(invocation.operatorId);
  assertString(invocation.taskId, 'taskId', { max: 128 });
  if (!IDENTIFIER_PATTERN.test(invocation.taskId)) fail('INVALID_INPUT', 'taskId 无效');
  assertInteger(invocation.epoch, 'epoch');
  if (!PAGE_TYPES.has(invocation.pageType)) fail('INVALID_PAGE_STATE', 'pageType 无效');
  if (!definition.allowedPageTypes.includes(invocation.pageType)) fail('INVALID_PAGE_STATE', '算子不允许当前 page type');
  if (invocation.anchorKey !== definition.anchor || !OPERATOR_KEY_PATTERN.test(invocation.anchorKey)) fail('INVALID_PAGE_STATE', 'anchorKey 与算子不匹配');
  definition.inputSchema.validate(invocation.input);
  const allowedTargets = validateAllowedTargets(pageState);
  validateTargetBinding(invocation.input, allowedTargets);
  const result = deepClone(invocation);
  return deepFreeze(result);
}

function taskTarget(task, kind) {
  const current = task.currentContact;
  if (kind === 'profileUrl' && current?.profileUrl) return current.profileUrl;
  if (kind === 'companyUrl' && current?.companyUrl) return current.companyUrl;
  if (kind === 'profileUrl') {
    const candidate = task.candidateQueue[task.checkpoint.candidateCursor];
    if (candidate?.profileUrl) return candidate.profileUrl;
  }
  fail('TASK_INPUT_UNAVAILABLE', `任务缺少 ${kind === 'profileUrl' ? '联系人主页' : '公司主页'} 目标`);
}

export function operatorInputFromTask(task, id) {
  validateTask(task);
  const definition = assertReadOnlyOperator(id);
  let input;
  switch (id) {
    case 'page.scroll-next@1': input = { maxScrolls: 1 }; break;
    case 'search.apply@1': input = { search: deepClone(task.plan.search), scope: [...task.plan.scope] }; break;
    case 'results.next-page@1': input = { page: task.checkpoint.page }; break;
    case 'results.select-next@1': input = { candidateCursor: task.checkpoint.candidateCursor }; break;
    case 'profile.enter-standard@1': input = { profileUrl: taskTarget(task, 'profileUrl') }; break;
    case 'profile.open-section@1':
    case 'profile.read-section@1': {
      const byScope = [['ABOUT', 'about'], ['EXPERIENCE', 'experience'], ['EDUCATION', 'education'], ['SKILLS', 'skills']];
      const section = byScope.find(([scope]) => task.plan.scope.includes(scope))?.[1];
      if (!section) fail('TASK_INPUT_UNAVAILABLE', '任务没有资料区块范围');
      input = { section };
      break;
    }
    case 'profile.open-activity@1':
    case 'profile.read-activity@1': input = { limit: task.plan.activityLimit }; break;
    case 'company.enter@1': input = { companyUrl: taskTarget(task, 'companyUrl') }; break;
    case 'navigation.restore-results@1': input = { page: task.checkpoint.page }; break;
    case 'contact.advance@1': input = { candidateCursor: task.checkpoint.candidateCursor }; break;
    default: input = {};
  }
  definition.inputSchema.validate(input);
  return deepFreeze(input);
}
