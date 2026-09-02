import { validateEvidence, validateTask } from './collector-v3-contract.mjs';
import { normalizeContactValue } from './profile-page-parser-v3.mjs';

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
  'TARGET_NOT_ALLOWED', 'TASK_INPUT_UNAVAILABLE', 'TASK_MISMATCH', 'INVALID_TASK', 'NOT_LOGGED_IN', 'CAPTCHA_REQUIRED',
  'RATE_LIMITED', 'NO_PROGRESS', 'IDENTITY_MISMATCH', 'STORAGE_BLOCKED',
]);
const PAGE_STATE_KEYS = ['pageType', 'anchorKey', 'currentUrl', 'allowedTargets', 'searchForm'];
const SNAPSHOT_KEYS = ['pageType', 'anchorKey', 'currentUrl', 'targetUrl'];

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
  assertDenseArray(value, label, 'INVALID_INPUT');
  return value;
}

function assertDenseArray(value, label, code) {
  const ownKeys = Reflect.ownKeys(value).filter((key) => key !== 'length');
  if (ownKeys.length !== value.length || ownKeys.some((key, index) => typeof key !== 'string' || key !== String(index)) || ownKeys.some((key) => !Object.hasOwn(value, key))) {
    fail(code, `${label} 必须是连续数组且不能带额外属性`);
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
    validate(value, context = {}) {
      validator(value, context);
      return value;
    },
    parse(value, context = {}) {
      validator(value, context);
      return value;
    },
  });
}

function schemaSpec(kind, options = {}) { return { kind, ...options }; }
const stringSpec = (options = {}) => schemaSpec('string', options);
const numberSpec = (options = {}) => schemaSpec('number', options);
const booleanSpec = () => schemaSpec('boolean');
const nullSpec = () => schemaSpec('null');
const arraySpec = (items, options = {}) => schemaSpec('array', { items, ...options });
const objectSpec = (properties, required = Object.keys(properties)) => schemaSpec('object', {
  properties, required, additionalProperties: false,
});
const nullableSpec = (spec) => schemaSpec('nullable', { value: spec });
const anySpec = () => schemaSpec('any');

function validateOutputArray(value, path, items, context) {
  if (!Array.isArray(value)) fail('INVALID_OUTPUT', `${path} 必须是数组`);
  assertDenseArray(value, path, 'INVALID_OUTPUT');
  if (value.length > 200) fail('INVALID_OUTPUT', `${path} 数组过长`);
  value.forEach((item, index) => validateOutputNode(items, item, `${path}[${index}]`, context));
}

function validateOutputNode(spec, value, path, context) {
  if (spec.kind === 'any') return;
  if (spec.kind === 'nullable') {
    if (value === null) return;
    validateOutputNode(spec.value, value, path, context);
    return;
  }
  if (spec.kind === 'null') {
    if (value !== null) fail('INVALID_OUTPUT', `${path} 必须为 null`);
    return;
  }
  if (spec.kind === 'string') {
    if (typeof value !== 'string' || value.length < (spec.min ?? 1) || value.length > (spec.max ?? 500)) fail('INVALID_OUTPUT', `${path} 字符串无效`);
    if (spec.enum && !spec.enum.includes(value)) fail('INVALID_OUTPUT', `${path} 枚举值无效`);
    if (spec.pattern && !spec.pattern.test(value)) fail('INVALID_OUTPUT', `${path} 格式无效`);
    if (spec.format === 'linkedinTarget') validateOutputUrl('profileUrl', value, context);
    if (spec.format === 'linkedinDiscoveredProfile') validateLinkedInTarget(value, 'profileUrl');
    if (spec.format === 'companyTarget') validateOutputUrl('companyUrl', value, context);
    if (spec.format === 'linkedinPage') validateOutputUrl('currentUrl', value, context);
    if (spec.format === 'authorizedTarget') validateOutputUrl('targetUrl', value, context);
    return;
  }
  if (spec.kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value) || (spec.integer && !Number.isSafeInteger(value)) || value < (spec.min ?? -Infinity) || value > (spec.max ?? Infinity)) fail('INVALID_OUTPUT', `${path} 数值无效`);
    return;
  }
  if (spec.kind === 'boolean') {
    if (typeof value !== 'boolean') fail('INVALID_OUTPUT', `${path} 布尔值无效`);
    return;
  }
  if (spec.kind === 'array') {
    validateOutputArray(value, path, spec.items, context);
    return;
  }
  if (spec.kind === 'object') {
    assertPlainObject(value, path);
    const keys = Object.keys(value);
    if (spec.additionalProperties !== false || keys.some((key) => !Object.hasOwn(spec.properties, key)) || spec.required.some((key) => !Object.hasOwn(value, key))) fail('INVALID_OUTPUT', `${path} 存在未知键或缺少必填键`);
    for (const key of keys) validateOutputNode(spec.properties[key], value[key], `${path}.${key}`, context);
    if (spec.discoveredCandidate === true) {
      if (context.pageState?.pageType !== 'SEARCH_RESULTS' || value.sourceUrl !== context.pageState.currentUrl) fail('INVALID_OUTPUT', `${path} sourceUrl 必须绑定 SEARCH_RESULTS 页面`);
    }
    return;
  }
  fail('INVALID_OUTPUT', `${path} schema kind 无效`);
}

function executableOutputSchema(name, spec, postValidate = null) {
  return deepFreeze({
    name,
    kind: spec.kind,
    properties: spec.properties,
    required: spec.required,
    additionalProperties: spec.additionalProperties,
    validate(value, context = {}) {
      validateOutputNode(spec, value, name, context);
      postValidate?.(value, context);
      return value;
    },
    parse(value, context = {}) {
      validateOutputNode(spec, value, name, context);
      postValidate?.(value, context);
      return value;
    },
  });
}

function validateProfileFieldPayload(value, path = 'fields', depth = 0) {
  if (depth > 6) fail('INVALID_OUTPUT', `${path} 嵌套过深`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    if (typeof value === 'string' && (value.length > 5_000 || /<!doctype|<html(?:\s|>)|<body(?:\s|>)/iu.test(value))) fail('INVALID_OUTPUT', `${path} 文本无效`);
    return;
  }
  if (typeof value === 'number') { if (!Number.isFinite(value)) fail('INVALID_OUTPUT', `${path} 数值无效`); return; }
  if (Array.isArray(value)) { assertDenseArray(value, path, 'INVALID_OUTPUT'); if (value.length > 200) fail('INVALID_OUTPUT', `${path} 数组过长`); value.forEach((item, index) => validateProfileFieldPayload(item, `${path}[${index}]`, depth + 1)); return; }
  if (!isPlainObject(value)) fail('INVALID_OUTPUT', `${path} 对象无效`);
  for (const [key, item] of Object.entries(value)) {
    if (/password|cookie|token|secret|authorization|apikey|api_key|rawhtml|html/iu.test(key)) fail('INVALID_OUTPUT', `${path}.${key} 包含敏感字段`);
    validateProfileFieldPayload(item, `${path}.${key}`, depth + 1);
  }
}

function profileTaskTarget(context = {}) {
  const target = context.task?.currentContact?.profileUrl ?? context.task?.candidateQueue?.find?.((item) => item?.profileUrl)?.profileUrl;
  return typeof target === 'string' ? target : null;
}
function validateProfileEvidence(item, target, section, operatorVersion) {
  validateEvidence(item);
  if (target && (item.subjectKey !== target || item.sourceUrl !== target)) fail('INVALID_OUTPUT', 'evidence provenance 与当前 task profile 不一致');
  if (item.pageType !== 'PERSON_PROFILE' || item.section !== section || item.operatorVersion !== operatorVersion) fail('INVALID_OUTPUT', 'evidence provenance 页面/区块/算子不一致');
}
function validateProfileSectionOutput(value, context = {}) {
  const section = value.result.section;
  const fields = value.result.fields;
  validateProfileFieldPayload(fields);
  const allowed = section === 'about' ? new Set(['about']) : section === 'experience' ? new Set(['currentRoles', 'experiences']) : section === 'education' ? new Set(['education']) : new Set(['skills']);
  if (!isPlainObject(fields) || Object.keys(fields).some((key) => !allowed.has(key))) fail('INVALID_OUTPUT', `${section} fields 键不受支持`);
  const roleKeys = new Set(['title', 'companyName', 'location', 'startDate', 'endDate', 'isCurrent', 'description', 'observedAt', 'sourceUrl']);
  const educationKeys = new Set(['schoolName', 'degree', 'fieldOfStudy', 'startDate', 'endDate', 'description', 'observedAt', 'sourceUrl']);
  const skillKeys = new Set(['name', 'endorsementsCount', 'observedAt', 'sourceUrl']);
  const checkEntries = (key, keys, types = {}, required = []) => {
    if (fields[key] === undefined) return;
    if (!Array.isArray(fields[key])) fail('INVALID_OUTPUT', `${section}.${key} 必须是数组`);
    assertDenseArray(fields[key], `${section}.${key}`, 'INVALID_OUTPUT');
    fields[key].forEach((item, index) => {
      if (!isPlainObject(item) || Object.keys(item).some((name) => !keys.has(name)) || required.some((name) => !Object.hasOwn(item, name))) fail('INVALID_OUTPUT', `${section}.${key}[${index}] 键或必填字段无效`);
      for (const [name, type] of Object.entries(types)) if (item[name] !== undefined && item[name] !== null && typeof item[name] !== type) fail('INVALID_OUTPUT', `${section}.${key}[${index}].${name} 类型无效`);
      if (key === 'skills' && item.endorsementsCount !== undefined && (!Number.isSafeInteger(item.endorsementsCount) || item.endorsementsCount < 0)) fail('INVALID_OUTPUT', `${section}.skills[${index}].endorsementsCount 数值无效`);
      if (key === 'currentRoles' && item.isCurrent !== true) fail('INVALID_OUTPUT', 'currentRoles 必须是明确当前任职');
    });
  };
  if (fields.about !== undefined && typeof fields.about !== 'string') fail('INVALID_OUTPUT', 'about 必须是字符串');
  checkEntries('currentRoles', roleKeys, { title: 'string', companyName: 'string', location: 'string', startDate: 'string', endDate: 'string', isCurrent: 'boolean', description: 'string', observedAt: 'string', sourceUrl: 'string' }, ['observedAt', 'sourceUrl', 'isCurrent']);
  checkEntries('experiences', roleKeys, { title: 'string', companyName: 'string', location: 'string', startDate: 'string', endDate: 'string', isCurrent: 'boolean', description: 'string', observedAt: 'string', sourceUrl: 'string' }, ['observedAt', 'sourceUrl']);
  checkEntries('education', educationKeys, { schoolName: 'string', degree: 'string', fieldOfStudy: 'string', startDate: 'string', endDate: 'string', description: 'string', observedAt: 'string', sourceUrl: 'string' }, ['observedAt', 'sourceUrl']);
  checkEntries('skills', skillKeys, { name: 'string', endorsementsCount: 'number', observedAt: 'string', sourceUrl: 'string' }, ['observedAt', 'sourceUrl']);
  const evidence = [...(value.evidence ?? []), ...(value.result.evidence ?? [])];
  const target = profileTaskTarget(context);
  for (const item of evidence) validateProfileEvidence(item, target, section.toUpperCase(), 'profile.read-section@1');
  for (const key of ['currentRoles', 'experiences', 'education', 'skills']) for (const item of fields[key] ?? []) {
    const itemDate = typeof item.observedAt === 'string' ? new Date(item.observedAt) : null;
    if (!item.observedAt || typeof item.observedAt !== 'string' || !itemDate || Number.isNaN(itemDate.getTime()) || itemDate.toISOString() !== item.observedAt) fail('INVALID_OUTPUT', `${section}.${key}.observedAt 无效`);
    if (typeof item.sourceUrl !== 'string' || !item.sourceUrl) fail('INVALID_OUTPUT', `${section}.${key}.sourceUrl 无效`);
    if (target && item.sourceUrl !== target) fail('INVALID_OUTPUT', 'entry sourceUrl 必须等于当前 task profile');
    validateOutputUrl('profileUrl', item.sourceUrl, context);
  }
  const observedPaths = [];
  if (fields.about) observedPaths.push('about');
  for (const key of ['currentRoles', 'experiences', 'education', 'skills']) for (const [index, item] of (fields[key] ?? []).entries()) for (const name of Object.keys(item)) if (name !== 'observedAt' && name !== 'sourceUrl' && item[name] !== null && item[name] !== undefined) observedPaths.push(`${key}[${index}].${name}`);
  const evidencePaths = new Set(evidence.map((item) => item.fieldPath));
  const evidenceByPath = new Map(evidence.map((item) => [item.fieldPath, item]));
  if (observedPaths.some((path) => !evidencePaths.has(path) || evidenceByPath.get(path)?.status !== 'OBSERVED')) fail('INVALID_OUTPUT', 'observed 字段必须由 OBSERVED evidence 支撑');
  return value;
}

function validateProfileTopOutput(value, context = {}) {
  const target = profileTaskTarget(context);
  for (const item of value.evidence ?? []) validateProfileEvidence(item, target, 'TOP_CARD', 'profile.enter-standard@1');
  const present = ['fullName', 'headline', 'location', 'followersCount', 'connectionsCount', 'avatarAvailable'].filter((key) => value.result[key] !== undefined && value.result[key] !== null);
  const paths = new Set((value.evidence ?? []).map((item) => item.fieldPath));
  if (present.some((key) => !paths.has(`identity.${key}`) || (value.evidence ?? []).find((item) => item.fieldPath === `identity.${key}`)?.status !== 'OBSERVED')) fail('INVALID_OUTPUT', 'top observed 字段必须由 OBSERVED evidence 支撑');
  if (value.result.avatarAvailable === null && ![...(value.evidence ?? [])].some((item) => item.fieldPath === 'identity.avatarAvailable' && item.status === 'UNKNOWN')) fail('INVALID_OUTPUT', 'avatarAvailable=null 必须有 UNKNOWN evidence');
  return value;
}

function validateContactOutput(value, context = {}) {
  const target = profileTaskTarget(context);
  const contacts = value.result.contacts;
  if (!Array.isArray(contacts) || contacts.length > 3) fail('INVALID_OUTPUT', 'contacts 数组无效');
  assertDenseArray(contacts, 'contacts', 'INVALID_OUTPUT');
  const seen = new Set();
  for (const [index, item] of contacts.entries()) {
    const allowed = ['type', 'value', 'label', 'observedAt', 'sourceUrl'];
    if (!isPlainObject(item) || Object.keys(item).some((key) => !allowed.includes(key)) || !['type', 'value', 'observedAt', 'sourceUrl'].every((key) => Object.hasOwn(item, key))) fail('INVALID_OUTPUT', `contacts[${index}] 键或证据来源无效`);
    if (!['email', 'phone', 'website'].includes(item.type) || seen.has(item.type) || typeof item.value !== 'string' || !item.value.trim()) fail('INVALID_OUTPUT', `contacts[${index}] 类型或值无效`);
    const normalized = normalizeContactValue(item.type, item.value);
    if (!normalized || normalized !== item.value) fail('INVALID_OUTPUT', `contacts[${index}] 值格式或规范化无效`);
    seen.add(item.type);
    const parsed = new Date(item.observedAt);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== item.observedAt) fail('INVALID_OUTPUT', `contacts[${index}].observedAt 无效`);
    if (typeof item.sourceUrl !== 'string' || item.sourceUrl !== target) fail('INVALID_OUTPUT', `contacts[${index}].sourceUrl 必须绑定当前 profile`);
    validateOutputUrl('profileUrl', item.sourceUrl, context);
    if (item.label !== undefined && typeof item.label !== 'string') fail('INVALID_OUTPUT', `contacts[${index}].label 无效`);
  }
  const evidence = [...(value.evidence ?? []), ...(value.result.evidence ?? [])];
  for (const item of evidence) {
    validateEvidence(item);
    if (!['contacts.email', 'contacts.phone', 'contacts.website'].includes(item.fieldPath)) fail('INVALID_OUTPUT', 'contact evidence fieldPath 不允许');
    if (target && (item.subjectKey !== target || item.sourceUrl !== target)) fail('INVALID_OUTPUT', 'contact evidence provenance 与当前 profile 不一致');
    if (item.subjectType !== 'CONTACT' || item.pageType !== 'PERSON_PROFILE' || item.section !== 'CONTACT_INFO' || item.operatorVersion !== 'profile.read-contact-info@1') fail('INVALID_OUTPUT', 'contact evidence provenance 不一致');
  }
  const evidenceByPath = new Map(evidence.map((item) => [item.fieldPath, item]));
  for (const type of ['email', 'phone', 'website']) {
    const item = evidenceByPath.get(`contacts.${type}`);
    if (!item) fail('INVALID_OUTPUT', `contacts.${type} 缺少 evidence`);
    const contact = contacts.find((entry) => entry.type === type);
    if (contact && item.status !== 'OBSERVED') fail('INVALID_OUTPUT', `contacts.${type} 必须由 OBSERVED evidence 支撑`);
  }
  return value;
}

function validateActivityOutput(value, context = {}) {
  const target = profileTaskTarget(context);
  const activities = value.result.activities;
  if (!Array.isArray(activities) || activities.length > 5) fail('INVALID_OUTPUT', 'activities 数组无效');
  assertDenseArray(activities, 'activities', 'INVALID_OUTPUT');
  for (const [index, item] of activities.entries()) {
    const allowed = ['type', 'title', 'excerpt', 'publishedAt', 'likeCount', 'commentCount', 'observedAt', 'sourceUrl'];
    if (!isPlainObject(item) || Object.keys(item).some((key) => !allowed.includes(key)) || !Object.hasOwn(item, 'observedAt') || !Object.hasOwn(item, 'sourceUrl')) fail('INVALID_OUTPUT', `activities[${index}] 键或证据来源无效`);
    for (const key of ['type', 'title', 'excerpt', 'publishedAt', 'observedAt', 'sourceUrl']) if (item[key] !== undefined && item[key] !== null && typeof item[key] !== 'string') fail('INVALID_OUTPUT', `activities[${index}].${key} 类型无效`);
    for (const key of ['likeCount', 'commentCount']) if (item[key] !== undefined && (!Number.isSafeInteger(item[key]) || item[key] < 0)) fail('INVALID_OUTPUT', `activities[${index}].${key} 数值无效`);
    const parsed = new Date(item.observedAt);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== item.observedAt || item.sourceUrl !== target) fail('INVALID_OUTPUT', `activities[${index}] provenance 无效`);
    validateOutputUrl('profileUrl', item.sourceUrl, context);
  }
  const evidence = [...(value.evidence ?? []), ...(value.result.evidence ?? [])];
  for (const item of evidence) {
    validateEvidence(item);
    const activityPath = /^activities\[(\d+)\]\.(?:type|title|excerpt|publishedAt|likeCount|commentCount)$/u.exec(item.fieldPath);
    const validPath = item.fieldPath === 'activities' ? activities.length === 0 : Boolean(activityPath) && Number(activityPath[1]) < activities.length;
    if (!validPath) fail('INVALID_OUTPUT', 'activity evidence fieldPath 不允许');
    if (target && (item.subjectKey !== target || item.sourceUrl !== target)) fail('INVALID_OUTPUT', 'activity evidence provenance 与当前 profile 不一致');
    if (item.subjectType !== 'ACTIVITY' || item.pageType !== 'PERSON_PROFILE' || item.section !== 'ACTIVITY' || item.operatorVersion !== 'profile.read-activity@1') fail('INVALID_OUTPUT', 'activity evidence provenance 不一致');
  }
  const evidenceByPath = new Map(evidence.map((item) => [item.fieldPath, item]));
  for (const [index, item] of activities.entries()) for (const field of Object.keys(item).filter((key) => !['observedAt', 'sourceUrl'].includes(key))) if (!evidenceByPath.get(`activities[${index}].${field}`) || evidenceByPath.get(`activities[${index}].${field}`).status !== 'OBSERVED') fail('INVALID_OUTPUT', `activities[${index}].${field} 缺少 OBSERVED evidence`);
  return value;
}

function companyTaskTarget(context = {}) {
  const target = context.task?.currentContact?.companyUrl;
  return typeof target === 'string' ? target : null;
}
function validateCompanyEvidence(item, target) {
  validateEvidence(item);
  if (target && (item.subjectKey !== target || item.sourceUrl !== target)) fail('INVALID_OUTPUT', 'company evidence provenance 与当前 task 不一致');
  if (item.subjectType !== 'COMPANY' || item.pageType !== 'COMPANY' || item.section !== 'COMPANY_OVERVIEW' || item.operatorVersion !== 'company.read-overview@1') fail('INVALID_OUTPUT', 'company evidence provenance 不一致');
  if (!['name', 'linkedinUrl', 'industry', 'size', 'headquarters', 'websiteUrl', 'description', 'followersCount', 'observedAt', 'sourceUrl'].includes(item.fieldPath)) fail('INVALID_OUTPUT', 'company evidence fieldPath 不允许');
}
function validateCompanyOutput(value, context = {}) {
  const result = value.result;
  if (result.status !== 'OK') return value;
  const target = companyTaskTarget(context);
  if (typeof result.name !== 'string' || typeof result.linkedinUrl !== 'string' || typeof result.observedAt !== 'string' || typeof result.sourceUrl !== 'string') fail('INVALID_OUTPUT', 'company 成功结果缺少身份与来源字段');
  if (target && result.linkedinUrl !== target) fail('INVALID_OUTPUT', 'company identity 必须绑定当前 task company');
  if (result.websiteUrl !== undefined && result.websiteUrl !== null && (!normalizeContactValue('website', result.websiteUrl) || normalizeContactValue('website', result.websiteUrl) !== result.websiteUrl)) fail('INVALID_OUTPUT', 'company websiteUrl 未规范化');
  if (result.sourceUrl !== undefined && result.sourceUrl !== target) fail('INVALID_OUTPUT', 'company sourceUrl 必须绑定当前 task company');
  const evidence = [...(value.evidence ?? []), ...(result.evidence ?? [])];
  const allowedPaths = ['name', 'linkedinUrl', 'industry', 'size', 'headquarters', 'websiteUrl', 'description', 'followersCount', 'observedAt', 'sourceUrl'];
  if (evidence.length !== allowedPaths.length || new Set(evidence.map((item) => item.fieldPath)).size !== evidence.length) fail('INVALID_OUTPUT', 'company evidence 必须逐字段且不可重复');
  if (evidence.some((item) => item.observedAt !== result.observedAt)) fail('INVALID_OUTPUT', 'company evidence observedAt 必须等于结果 observedAt');
  for (const item of evidence) validateCompanyEvidence(item, target);
  const byPath = new Map(evidence.map((item) => [item.fieldPath, item]));
  if (allowedPaths.some((field) => !byPath.has(field))) fail('INVALID_OUTPUT', 'company evidence 缺少字段');
  for (const field of allowedPaths) {
    const item = byPath.get(field);
    const expected = Object.hasOwn(result, field) ? result[field] : null;
    if (JSON.stringify(item.value) !== JSON.stringify(expected)) fail('INVALID_OUTPUT', `company evidence ${field} 值与结果不一致`);
    if (expected !== null && expected !== undefined) {
      if (item.status !== 'OBSERVED') fail('INVALID_OUTPUT', `company 字段 ${field} 必须由 OBSERVED evidence 支撑`);
    } else if (!['UNKNOWN', 'NOT_PUBLIC', 'NOT_LOADED'].includes(item.status)) fail('INVALID_OUTPUT', `company 缺失字段 ${field} 状态无效`);
  }
  const observedAt = new Date(result.observedAt);
  if (Number.isNaN(observedAt.getTime()) || observedAt.toISOString() !== result.observedAt) fail('INVALID_OUTPUT', 'company observedAt 无效');
  return value;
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
  assertString(value.keyword, 'keyword', { max: 200 });
  assertString(value.title, 'title', { min: 0, max: 120 });
  assertString(value.location, 'location', { min: 0, max: 120 });
  if (value.keyword !== value.keyword.trim() || value.title !== value.title.trim() || value.location !== value.location.trim()) {
    fail('INVALID_INPUT', 'search 字段必须是 TaskV3 规范化值');
  }
}

function validateScope(value) {
  assertArray(value, 'scope', 8);
  if (value.length === 0) fail('INVALID_INPUT', 'scope 不能为空');
  const allowed = new Set(['PERSON_BASIC', 'ABOUT', 'EXPERIENCE', 'EDUCATION', 'SKILLS', 'CONTACTS', 'ACTIVITIES', 'COMPANY_OVERVIEW']);
  if (value.some((item) => typeof item !== 'string' || !allowed.has(item))) fail('INVALID_INPUT', 'scope 无效');
  if (new Set(value).size !== value.length || JSON.stringify([...value].sort()) !== JSON.stringify(value)) fail('INVALID_INPUT', 'scope 必须唯一且按 TaskV3 canonical order');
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

function validateLinkedInPageUrl(value, label) {
  assertString(value, label, { max: 500 });
  let url;
  try { url = new URL(value); } catch { fail('INVALID_OUTPUT', `${label} URL 无效`); }
  if (url.protocol !== 'https:' || url.hostname !== 'www.linkedin.com' || url.search || url.hash) fail('INVALID_OUTPUT', `${label} 必须是规范 LinkedIn URL`);
  const pathname = url.pathname || '/';
  if (value !== `https://www.linkedin.com${pathname}`) fail('INVALID_OUTPUT', `${label} 必须是规范 LinkedIn URL`);
  return { value, pathname };
}

function taskTargetSet(task) {
  const targets = new Set();
  const addTarget = (value, kind) => {
    if (typeof value !== 'string') return;
    try { validateLinkedInTarget(value, kind); } catch { return; }
    targets.add(value);
  };
  if (task?.currentContact?.profileUrl) addTarget(task.currentContact.profileUrl, 'profileUrl');
  if (task?.currentContact?.companyUrl) addTarget(task.currentContact.companyUrl, 'companyUrl');
  for (const candidate of task?.candidateQueue ?? []) if (candidate?.profileUrl) addTarget(candidate.profileUrl, 'profileUrl');
  return targets;
}

function validateOutputUrl(key, value, context = {}) {
  const { pathname } = validateLinkedInPageUrl(value, key);
  const taskTargets = taskTargetSet(context.task);
  const pageTargets = new Set(context.pageState?.allowedTargets ?? []);
  const authorizedTargets = new Set([...taskTargets, ...pageTargets]);
  const isTargetPath = PROFILE_PATH_PATTERN.test(pathname) || COMPANY_PATH_PATTERN.test(pathname);
  if (key === 'profileUrl') validateLinkedInTarget(value, 'profileUrl');
  if (key === 'companyUrl') validateLinkedInTarget(value, 'companyUrl');
  if ((key === 'targetUrl' && context.allowNavigation !== true) || key === 'profileUrl' || key === 'companyUrl' || (key === 'currentUrl' && isTargetPath)) {
    if (!authorizedTargets.has(value)) fail('TARGET_NOT_ALLOWED', `${key} 不在权威 task/pageState 目标中`);
  }
  if (key === 'currentUrl' && context.pageState?.currentUrl && value !== context.pageState.currentUrl && !authorizedTargets.has(value) && context.allowNavigation !== true) {
    fail('TARGET_NOT_ALLOWED', 'currentUrl 未绑定当前 pageState');
  }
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

const identifierResultArray = arraySpec(stringSpec({ max: 128, pattern: IDENTIFIER_PATTERN }));
const searchFormSpec = objectSpec({ keyword: stringSpec({ max: 200 }), title: stringSpec({ max: 120 }), location: stringSpec({ max: 120 }), scope: arraySpec(stringSpec({ max: 40 }), { max: 8 }), peopleSelected: booleanSpec() });
const commonResultProperties = {
  status: stringSpec({ enum: ['OK', 'BLOCKED', 'NO_PROGRESS', 'NEEDS_USER', 'UNCHANGED'] }),
  blockedReason: stringSpec({ max: 500 }),
  evidenceRefs: identifierResultArray,
};
const minimalResultSpec = objectSpec(commonResultProperties, ['status']);
const candidateResultSpec = objectSpec({
  profileUrl: stringSpec({ format: 'linkedinTarget' }),
  fullName: stringSpec({ max: 200 }),
  rank: numberSpec({ integer: true, min: 1, max: 200 }),
  page: numberSpec({ integer: true, min: 1, max: 10 }),
}, ['profileUrl']);
const discoveredCandidateResultSpec = schemaSpec('object', {
  properties: {
    profileUrl: stringSpec({ format: 'linkedinDiscoveredProfile' }),
    fullName: stringSpec({ max: 200 }),
    headline: stringSpec({ max: 500 }),
    location: stringSpec({ max: 300 }),
    rank: numberSpec({ integer: true, min: 1, max: 200 }),
    page: numberSpec({ integer: true, min: 1, max: 10 }),
    sourceUrl: stringSpec({ format: 'linkedinPage' }),
    evidenceRefs: identifierResultArray,
  }, required: ['profileUrl', 'fullName', 'rank', 'page', 'sourceUrl', 'evidenceRefs'], additionalProperties: false, discoveredCandidate: true,
});
const resultSpecs = {
  'page.snapshot@1': objectSpec({
    pageType: stringSpec({ enum: [...PAGE_TYPES] }),
    currentUrl: stringSpec({ format: 'linkedinPage' }),
    ...commonResultProperties,
  }, ['pageType', 'currentUrl']),
  'results.read@1': objectSpec({ discoveredCandidates: arraySpec(discoveredCandidateResultSpec), ...commonResultProperties }, ['discoveredCandidates']),
  'results.next-page@1': objectSpec({ page: numberSpec({ integer: true, min: 1, max: 10 }), candidates: arraySpec(candidateResultSpec), ...commonResultProperties }, ['page']),
  'results.select-next@1': objectSpec({ selected: stringSpec({ format: 'linkedinTarget' }), ...commonResultProperties }, ['selected']),
  'profile.enter-standard@1': objectSpec({ profileUrl: stringSpec({ format: 'linkedinTarget' }), fullName: stringSpec({ max: 200 }), headline: nullableSpec(stringSpec({ max: 500 })), location: nullableSpec(stringSpec({ max: 300 })), followersCount: nullableSpec(numberSpec({ integer: true, min: 0 })), connectionsCount: nullableSpec(numberSpec({ integer: true, min: 0 })), avatarAvailable: nullableSpec(booleanSpec()), ...commonResultProperties }, ['profileUrl']),
  'profile.open-section@1': objectSpec({ section: stringSpec({ enum: [...SECTION_VALUES] }), ...commonResultProperties }, ['section']),
  'profile.read-section@1': objectSpec({ section: stringSpec({ enum: [...SECTION_VALUES] }), fields: anySpec(), evidence: arraySpec(anySpec()), ...commonResultProperties }, ['section']),
  'profile.open-contact-info@1': minimalResultSpec,
  'profile.read-contact-info@1': objectSpec({ contacts: arraySpec(objectSpec({ type: stringSpec({ max: 32, enum: ['email', 'phone', 'website'] }), value: stringSpec({ max: 500 }), label: stringSpec({ max: 100 }), observedAt: stringSpec({ max: 100 }), sourceUrl: stringSpec({ format: 'linkedinTarget' }) }, ['type', 'value', 'observedAt', 'sourceUrl'])), ...commonResultProperties }, ['contacts']),
  'profile.open-activity@1': minimalResultSpec,
  'profile.read-activity@1': objectSpec({ activities: arraySpec(objectSpec({ type: stringSpec({ max: 50 }), title: stringSpec({ max: 300 }), excerpt: stringSpec({ max: 500 }), publishedAt: stringSpec({ max: 100 }), likeCount: numberSpec({ integer: true, min: 0 }), commentCount: numberSpec({ integer: true, min: 0 }), observedAt: stringSpec({ max: 100 }), sourceUrl: stringSpec({ format: 'linkedinTarget' }) }, ['observedAt', 'sourceUrl'])), ...commonResultProperties }, ['activities']),
  'company.enter@1': objectSpec({ companyUrl: stringSpec({ format: 'companyTarget' }), ...commonResultProperties }, ['companyUrl']),
  'company.read-overview@1': objectSpec({ name: nullableSpec(stringSpec({ max: 300 })), linkedinUrl: nullableSpec(stringSpec({ format: 'companyTarget' })), industry: nullableSpec(stringSpec({ max: 500 })), size: nullableSpec(stringSpec({ max: 500 })), headquarters: nullableSpec(stringSpec({ max: 500 })), websiteUrl: nullableSpec(stringSpec({ max: 500 })), description: nullableSpec(stringSpec({ max: 5_000 })), followersCount: nullableSpec(numberSpec({ integer: true, min: 0 })), observedAt: nullableSpec(stringSpec({ max: 100 })), sourceUrl: nullableSpec(stringSpec({ format: 'linkedinPage' })), ...commonResultProperties }, []),
  'navigation.restore-results@1': objectSpec({ page: numberSpec({ integer: true, min: 1, max: 10 }), ...commonResultProperties }, ['page']),
};

const evidenceResultSpec = objectSpec({
  subjectType: stringSpec({ enum: ['PERSON', 'COMPANY', 'CONTACT', 'ACTIVITY'] }),
  subjectKey: stringSpec({ max: 500 }), fieldPath: stringSpec({ max: 300 }), value: anySpec(),
  sourceUrl: stringSpec({ format: 'linkedinPage' }), pageType: stringSpec({ max: 100 }), section: stringSpec({ max: 200 }),
  observedAt: stringSpec({ max: 100 }), operatorVersion: stringSpec({ max: 100 }), excerpt: nullableSpec(stringSpec({ max: 500 })),
  contentHash: stringSpec({ max: 64 }), confidence: numberSpec({ min: 0, max: 1 }), status: stringSpec({ enum: ['UNKNOWN', 'NOT_PUBLIC', 'NOT_LOADED', 'BLOCKED', 'OBSERVED'] }),
}, ['subjectType', 'subjectKey', 'fieldPath', 'value', 'sourceUrl', 'pageType', 'section', 'observedAt', 'operatorVersion', 'excerpt', 'contentHash', 'confidence', 'status']);

/**
 * `ensures` says where a successful run lands. Without it the `after` snapshot
 * can only be described by reusing the operator's own precondition, which is
 * wrong for any operator that moves the page: `profile.enter-standard@1` starts
 * at a PROFILE_LINK inside a search card and finishes on the profile page,
 * where that anchor no longer exists.
 *
 * Operators that have not been migrated pass `ensures = null` and keep the
 * previous behaviour byte-for-byte.
 */
function snapshotContractValidator(anchor, allowedPageTypes, ensures) {
  return (value) => {
    if (!allowedPageTypes.includes(value.before.pageType)) fail('INVALID_OUTPUT', 'before.pageType 不满足算子 requires');
    if (value.before.anchorKey !== anchor) fail('INVALID_OUTPUT', 'before.anchorKey 不满足算子 requires');
    const succeeded = value.errorCode === null && value.result?.status === 'OK';
    if (succeeded) {
      if (value.after.pageType !== ensures.pageType) fail('INVALID_OUTPUT', `after.pageType 必须是 ensures 声明的 ${ensures.pageType}`);
      if (!ensures.anchors.includes(value.after.anchorKey)) fail('INVALID_OUTPUT', 'after.anchorKey 不在 ensures 声明的锚点集合内');
      return;
    }
    // A blocked operator does not move the page, so it must still be inside its
    // own precondition. Claiming the ensures state without success would let a
    // failed step advertise a page the caller was never taken to.
    if (!allowedPageTypes.includes(value.after.pageType)) fail('INVALID_OUTPUT', '未成功的算子不得离开 requires 页面类型');
    if (value.after.anchorKey !== anchor) fail('INVALID_OUTPUT', '未成功的算子不得改变 requires 锚点');
  };
}

function outputSchemaFor(id, anchor, allowedPageTypes, ensures = null) {
  const navigationTarget = ['search.apply@1', 'results.next-page@1', 'navigation.restore-results@1'].includes(id);
  const snapshotPageTypes = id === 'profile.open-contact-info@1' ? ['PROFILE', 'CONTACT_INFO'] : id === 'profile.open-activity@1' ? ['PROFILE', 'ACTIVITY'] : allowedPageTypes;
  const makeSnapshotSpec = (pageTypes, anchorKeys) => objectSpec({
    pageType: stringSpec({ enum: [...pageTypes] }),
    anchorKey: stringSpec({ enum: [...anchorKeys] }),
    currentUrl: stringSpec({ format: 'linkedinPage' }),
    targetUrl: nullableSpec(stringSpec({ format: navigationTarget ? 'linkedinPage' : 'authorizedTarget' })),
    searchForm: nullableSpec(searchFormSpec),
  }, SNAPSHOT_KEYS);
  const beforeSpec = makeSnapshotSpec(snapshotPageTypes, [anchor]);
  const afterSpec = ensures
    ? makeSnapshotSpec([...new Set([...allowedPageTypes, ensures.pageType])], [...new Set([anchor, ...ensures.anchors])])
    : beforeSpec;
  const topSpec = objectSpec({
    result: id === 'page.snapshot@1'
      ? objectSpec({ pageType: stringSpec({ enum: [...allowedPageTypes] }), currentUrl: stringSpec({ format: 'linkedinPage' }), searchForm: nullableSpec(searchFormSpec), ...commonResultProperties }, ['pageType', 'currentUrl'])
      : resultSpecs[id] ?? minimalResultSpec,
    errorCode: nullableSpec(stringSpec({ enum: [...OUTPUT_ERROR_CODES], max: 100 })),
    evidenceRefs: identifierResultArray,
    evidence: arraySpec(evidenceResultSpec),
    before: beforeSpec,
    after: afterSpec,
  }, ['result', 'errorCode', 'evidenceRefs', 'before', 'after']);
  const basePostValidate = id === 'results.read@1' ? (value) => {
    if (value.before.pageType !== 'SEARCH_RESULTS' || value.after.pageType !== 'SEARCH_RESULTS' || value.before.currentUrl !== value.after.currentUrl) fail('INVALID_OUTPUT', 'discoveredCandidates 必须来自同一 SEARCH_RESULTS 页面');
    for (const candidate of value.result.discoveredCandidates) if (candidate.sourceUrl !== value.before.currentUrl) fail('INVALID_OUTPUT', '候选来源 URL 与前置搜索页面不一致');
  } : id === 'profile.read-section@1' ? validateProfileSectionOutput : id === 'profile.enter-standard@1' ? validateProfileTopOutput : id === 'profile.read-contact-info@1' ? validateContactOutput : id === 'profile.read-activity@1' ? validateActivityOutput : id === 'company.read-overview@1' ? validateCompanyOutput : null;
  const contractPostValidate = ensures ? snapshotContractValidator(anchor, allowedPageTypes, ensures) : null;
  const postValidate = contractPostValidate
    ? (value, context) => { contractPostValidate(value); return basePostValidate ? basePostValidate(value, context) : value; }
    : basePostValidate;
  return executableOutputSchema(`operator-output:${id}`, topSpec, postValidate);
}

/**
 * Post-execution page state, mirroring the `ensures` block of the operator's
 * SKILL.md contract in packages/agent-contracts/operators/linkedin/. Only
 * migrated operators appear here; the rest keep the legacy `after` shape until
 * they are migrated too. `anchors[0]` is the canonical anchor of the resulting
 * page, used when a caller must name one anchor without re-reading the DOM.
 */
const ENSURES = {
  'profile.enter-standard@1': {
    pageType: 'PROFILE',
    anchors: ['PROFILE_SECTION', 'CONTACT_INFO_TRIGGER', 'ACTIVITY_LINK', 'COMPANY_LINK', 'PAGE_DOCUMENT', 'SCROLL_CONTAINER', 'SAVED_RESULTS_CONTEXT'],
  },
};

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
  const ensures = ENSURES[id] ?? null;
  registry[id] = {
    name: id,
    labelZh: LABELS[id],
    version: 1,
    allowedPageTypes: [...allowedPageTypes],
    anchor,
    action,
    postcondition,
    // The declared precondition, kept next to `ensures` so both halves of the
    // composability contract are read from one place.
    requires: { pageTypes: [...allowedPageTypes], anchor },
    ensures: ensures ? { pageType: ensures.pageType, anchors: [...ensures.anchors] } : null,
    timeoutMs: id.startsWith('page.') ? 10_000 : 15_000,
    noProgressRule: { maxAttempts: id === 'page.scroll-next@1' ? 3 : 1, requiresChange: true },
    securityClass: id === 'profile.enter-standard@1' || id === 'company.enter@1' || id === 'navigation.restore-results@1' ? 'NAVIGATE_READONLY' : 'READ',
    inputSchema,
    outputSchema: outputSchemaFor(id, anchor, allowedPageTypes, ensures),
  };
}

export const OPERATOR_REGISTRY = deepFreeze(registry);

export function getOperatorDefinition(id) {
  if (typeof id === 'string' && WRITE_ACTION_NAMES.has(id.toLowerCase())) fail('WRITE_ACTION_FORBIDDEN', `禁止写操作：${id}`);
  const definition = OPERATOR_REGISTRY[id];
  if (!definition) fail('UNKNOWN_OPERATOR', `未知算子：${String(id)}`);
  return definition;
}

/**
 * Project a registry definition into the shared operator-contract shape used by
 * packages/agent-contracts (snake_case, same keys as the SKILL.md frontmatter),
 * so `canFollow` can be applied to live registry entries without duplicating
 * the declaration. Returns null for operators not yet migrated to `ensures`.
 */
export function operatorContract(id) {
  const definition = getOperatorDefinition(id);
  if (!definition.ensures) return null;
  return deepFreeze({
    requires: { page_type: [...definition.requires.pageTypes], anchor: definition.requires.anchor },
    ensures: { page_type: definition.ensures.pageType, anchors: [...definition.ensures.anchors] },
  });
}

export function assertReadOnlyOperator(id) {
  const definition = getOperatorDefinition(id);
  if (!SECURITY_CLASSES.has(definition.securityClass)) fail('WRITE_ACTION_FORBIDDEN', `算子安全分类不允许：${id}`);
  return definition;
}

function validateAllowedTargets(pageState) {
  assertPlainObject(pageState, 'pageState');
  assertKeysSubset(pageState, PAGE_STATE_KEYS, 'pageState');
  for (const key of ['pageType', 'anchorKey', 'currentUrl', 'allowedTargets']) if (!Object.hasOwn(pageState, key)) fail('INVALID_PAGE_STATE', `pageState 缺少 ${key}`);
  if (!PAGE_TYPES.has(pageState.pageType)) fail('INVALID_PAGE_STATE', 'pageState.pageType 无效');
  if (!OPERATOR_KEY_PATTERN.test(pageState.anchorKey)) fail('INVALID_PAGE_STATE', 'pageState.anchorKey 无效');
  validateLinkedInPageUrl(pageState.currentUrl, 'pageState.currentUrl');
  if (!Array.isArray(pageState.allowedTargets)) fail('INVALID_PAGE_STATE', 'pageState.allowedTargets 必须是数组');
  if (pageState.searchForm !== undefined && pageState.searchForm !== null) validateSearchForm(pageState.searchForm);
  for (const target of pageState.allowedTargets) {
    if (typeof target !== 'string' || target.length === 0) fail('INVALID_PAGE_STATE', 'allowedTargets 无效');
    let pathname;
    try { pathname = new URL(target).pathname; } catch { fail('INVALID_PAGE_STATE', 'allowedTargets URL 无效'); }
    const kind = PROFILE_PATH_PATTERN.test(pathname) ? 'profileUrl' : 'companyUrl';
    validateLinkedInTarget(target, kind);
  }
  return pageState.allowedTargets;
}

function validateSearchForm(value) {
  assertPlainObject(value, 'searchForm');
  assertExactKeys(value, new Set(['keyword', 'title', 'location', 'scope', 'peopleSelected']), 'searchForm');
  validateSearch({ keyword: value.keyword, title: value.title, location: value.location });
  validateScope(value.scope);
  if (typeof value.peopleSelected !== 'boolean') fail('INVALID_PAGE_STATE', 'searchForm.peopleSelected 无效');
}

function validateTargetBinding(input, allowedTargets) {
  if (Object.hasOwn(input, 'profileUrl')) {
    if (!allowedTargets.includes(input.profileUrl)) fail('TARGET_NOT_ALLOWED', 'profileUrl 不在 allowedTargets 中');
  }
  if (Object.hasOwn(input, 'companyUrl')) {
    if (!allowedTargets.includes(input.companyUrl)) fail('TARGET_NOT_ALLOWED', 'companyUrl 不在 allowedTargets 中');
  }
}

export function validateOperatorInvocation(invocation, pageState, task) {
  assertPlainObject(invocation, '算子调用');
  assertExactKeys(invocation, ['operatorId', 'taskId', 'epoch', 'planHash', 'pageType', 'anchorKey', 'input'], '算子调用');
  const definition = assertReadOnlyOperator(invocation.operatorId);
  try { validateTask(task); } catch (error) { fail('INVALID_TASK', `权威 task 无效：${error.message}`); }
  assertString(invocation.taskId, 'taskId', { max: 128 });
  if (!IDENTIFIER_PATTERN.test(invocation.taskId)) fail('INVALID_INPUT', 'taskId 无效');
  assertInteger(invocation.epoch, 'epoch');
  assertString(invocation.planHash, 'planHash', { max: 128 });
  if (invocation.taskId !== task.taskId || invocation.epoch !== task.epoch || invocation.planHash !== task.planHash) fail('TASK_MISMATCH', '算子调用与权威 task 不匹配');
  if (!PAGE_TYPES.has(invocation.pageType)) fail('INVALID_PAGE_STATE', 'pageType 无效');
  if (!definition.allowedPageTypes.includes(invocation.pageType)) fail('INVALID_PAGE_STATE', '算子不允许当前 page type');
  if (invocation.anchorKey !== definition.anchor || !OPERATOR_KEY_PATTERN.test(invocation.anchorKey)) fail('INVALID_PAGE_STATE', 'anchorKey 与算子不匹配');
  validateAllowedTargets(pageState);
  if (pageState.pageType !== invocation.pageType || pageState.anchorKey !== invocation.anchorKey) fail('INVALID_PAGE_STATE', 'pageState 与算子调用不匹配');
  const taskTargets = taskTargetSet(task);
  for (const target of pageState.allowedTargets) if (!taskTargets.has(target)) fail('TARGET_NOT_ALLOWED', 'pageState.allowedTargets 不能扩展 task 目标');
  definition.inputSchema.validate(invocation.input);
  if (['profile.open-activity@1', 'profile.read-activity@1'].includes(invocation.operatorId) && invocation.input.limit !== task.plan.activityLimit) fail('INVALID_INPUT', 'activity limit 必须绑定不可变任务计划');
  validateTargetBinding(invocation.input, pageState.allowedTargets);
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
