import { createHash } from 'node:crypto';

import { canonicalizeLinkedInProfileUrl } from './collection-contract.mjs';

const TASK_KEYS = new Set([
  'schemaVersion', 'taskId', 'plan', 'planHash', 'search', 'scope', 'status',
  'controlOwner', 'epoch', 'phase', 'candidateQueue', 'currentContact',
  'currentOperator', 'checkpoint', 'counts', 'blockedReason', 'safeNextStep',
]);
const PLAN_KEYS = new Set(['search', 'scope', 'targetCount', 'activityLimit', 'maxPages', 'candidateQueueLimit']);
const SEARCH_KEYS = new Set(['keyword', 'title', 'location']);
const RECORD_KEYS = new Set([
  'recordSchemaVersion', 'recordId', 'taskId', 'canonicalProfileUrl', 'identity',
  'currentRoles', 'experiences', 'education', 'skills', 'certifications', 'languages',
  'contacts', 'activities', 'companies', 'evidenceRefs', 'operatorEventRefs',
  'contentHash', 'observedAt',
]);
const EVIDENCE_KEYS = new Set([
  'subjectType', 'subjectKey', 'fieldPath', 'value', 'sourceUrl', 'pageType', 'section',
  'observedAt', 'operatorVersion', 'excerpt', 'contentHash', 'confidence', 'status',
]);
const SCOPE_VALUES = new Set([
  'PERSON_BASIC', 'ABOUT', 'EXPERIENCE', 'EDUCATION', 'SKILLS', 'CONTACTS',
  'ACTIVITIES', 'COMPANY_OVERVIEW',
]);
const TASK_STATUSES = new Set(['IDLE', 'RUNNING', 'PAUSED', 'BLOCKED', 'COMPLETED', 'CANCELLED']);
const TASK_PHASES = new Set(['SEARCH', 'RESULTS', 'PROFILE_ENTRY', 'PROFILE_SECTION', 'COMPANY', 'COMMIT', 'ADVANCE']);
const EVIDENCE_STATUSES = new Set(['UNKNOWN', 'NOT_PUBLIC', 'NOT_LOADED', 'BLOCKED', 'OBSERVED']);
const SUBJECT_TYPES = new Set(['PERSON', 'COMPANY', 'CONTACT', 'ACTIVITY']);
const URL_KEYS = new Set(['sourceUrl', 'linkedinUrl', 'websiteUrl', 'url']);
const HASH_PATTERN = /^[a-f0-9]{64}$/u;

export function createTaskPlan(input, { now = new Date() } = {}) {
  assertPlainObject(input, '任务输入');
  assertKeysSubset(input, new Set(['taskId', 'search', 'scope', 'targetCount', 'activityLimit']), '任务输入');
  const taskId = boundedIdentifier(input.taskId, 'taskId');
  const search = normalizeSearch(input.search);
  const scope = normalizeScope(input.scope);
  const targetCount = boundedInteger(input.targetCount, 1, 100, 'targetCount');
  const activityLimit = boundedInteger(input.activityLimit ?? 3, 0, 5, 'activityLimit');
  normalizeTimestamp(now, '任务时间');
  const plan = {
    search,
    scope,
    targetCount,
    activityLimit,
    maxPages: 10,
    candidateQueueLimit: Math.min(200, targetCount * 2),
  };
  const task = {
    schemaVersion: 3,
    taskId,
    plan,
    planHash: computePlanHash(plan),
    search: cloneValue(search),
    scope: [...scope],
    status: 'IDLE',
    controlOwner: 'AUTOMATION',
    epoch: 0,
    phase: 'SEARCH',
    candidateQueue: [],
    currentContact: null,
    currentOperator: null,
    checkpoint: { page: 1, candidateCursor: 0 },
    counts: { target: targetCount, discovered: 0, completed: 0, failed: 0, blocked: 0 },
    blockedReason: null,
    safeNextStep: 'START',
  };
  return deepFreeze(task);
}

export function validateTask(task) {
  assertPlainObject(task, '任务');
  assertExactKeys(task, TASK_KEYS, '任务');
  if (task.schemaVersion !== 3) throw new TypeError('任务 schemaVersion 无效');
  boundedIdentifier(task.taskId, '任务 taskId');
  assertPlainObject(task.plan, '任务计划');
  validatePlan(task.plan);
  if (computePlanHash(task.plan) !== task.planHash) throw new TypeError('任务 planHash 不匹配');
  const expectedSearch = task.plan.search;
  const expectedScope = task.plan.scope;
  if (canonicalJson(task.search) !== canonicalJson(expectedSearch)) throw new TypeError('任务 search 与计划不一致');
  if (canonicalJson(task.scope) !== canonicalJson(expectedScope)) throw new TypeError('任务 scope 与计划不一致');
  if (!TASK_STATUSES.has(task.status)) throw new TypeError('任务状态无效');
  if (!['AUTOMATION', 'HUMAN'].includes(task.controlOwner)) throw new TypeError('任务控制权无效');
  boundedInteger(task.epoch, 0, Number.MAX_SAFE_INTEGER, '任务 epoch');
  if (!TASK_PHASES.has(task.phase)) throw new TypeError('任务阶段无效');
  assertArray(task.candidateQueue, '候选队列');
  if (task.candidateQueue.length > task.plan.candidateQueueLimit) throw new TypeError('候选队列超过计划上限');
  task.candidateQueue.forEach((candidate) => {
    assertPlainObject(candidate, '候选人');
    assertKeysSubset(candidate, new Set(['profileUrl', 'fullName', 'rank', 'page', 'observedAt']), '候选人');
    if (typeof candidate.profileUrl !== 'string') throw new TypeError('候选人缺少 profileUrl');
    if (canonicalizeLinkedInProfileUrl(candidate.profileUrl) !== candidate.profileUrl) throw new TypeError('候选人主页 URL 未规范化');
  });
  if (task.currentContact !== null) {
    assertPlainObject(task.currentContact, '当前联系人');
    if (typeof task.currentContact.profileUrl !== 'string') throw new TypeError('当前联系人缺少 profileUrl');
    if (canonicalizeLinkedInProfileUrl(task.currentContact.profileUrl) !== task.currentContact.profileUrl) throw new TypeError('当前联系人主页 URL 未规范化');
  }
  if (task.currentOperator !== null) boundedText(task.currentOperator, 200, '当前算子');
  assertPlainObject(task.checkpoint, '任务检查点');
  assertExactKeys(task.checkpoint, new Set(['page', 'candidateCursor']), '任务检查点');
  boundedInteger(task.checkpoint.page, 1, 10, '任务页码');
  boundedInteger(task.checkpoint.candidateCursor, 0, Number.MAX_SAFE_INTEGER, '候选游标');
  assertPlainObject(task.counts, '任务计数');
  assertExactKeys(task.counts, new Set(['target', 'discovered', 'completed', 'failed', 'blocked']), '任务计数');
  for (const key of ['target', 'discovered', 'completed', 'failed', 'blocked']) boundedInteger(task.counts[key], 0, Number.MAX_SAFE_INTEGER, `任务 ${key}`);
  if (task.counts.target !== task.plan.targetCount) throw new TypeError('任务目标计数与计划不一致');
  if (task.blockedReason !== null) boundedText(task.blockedReason, 500, '阻断原因');
  boundedText(task.safeNextStep, 200, '安全下一步');
  return task;
}

export function computePlanHash(plan) {
  assertPlainObject(plan, '任务计划');
  validatePlan(plan);
  return sha256(canonicalJson(plan));
}

export function createCollectorRecord(input) {
  assertPlainObject(input, '采集记录输入');
  assertKeysSubset(input, new Set([...RECORD_KEYS]), '采集记录输入');
  const taskId = boundedIdentifier(input.taskId, 'taskId');
  const canonicalProfileUrl = canonicalizeLinkedInProfileUrl(input.canonicalProfileUrl);
  const record = {
    recordSchemaVersion: 3,
    recordId: input.recordId === undefined
      ? `record-${sha256(`${taskId}\n${canonicalProfileUrl}`).slice(0, 32)}`
      : boundedIdentifier(input.recordId, 'recordId'),
    taskId,
    canonicalProfileUrl,
    identity: normalizeIdentity(input.identity),
    currentRoles: normalizeList(input.currentRoles, 'currentRoles'),
    experiences: normalizeList(input.experiences, 'experiences'),
    education: normalizeList(input.education, 'education'),
    skills: normalizeList(input.skills, 'skills'),
    certifications: normalizeList(input.certifications, 'certifications'),
    languages: normalizeList(input.languages, 'languages'),
    contacts: normalizeList(input.contacts, 'contacts'),
    activities: normalizeList(input.activities, 'activities'),
    companies: normalizeList(input.companies, 'companies'),
    evidenceRefs: normalizeStringList(input.evidenceRefs ?? [], 'evidenceRefs'),
    operatorEventRefs: normalizeStringList(input.operatorEventRefs ?? [], 'operatorEventRefs'),
    contentHash: null,
    observedAt: normalizeTimestamp(input.observedAt, '记录观察时间'),
  };
  const { contentHash: _ignoredContentHash, ...recordWithoutHash } = record;
  const content = sha256(canonicalJson(recordWithoutHash));
  if (input.contentHash !== undefined && input.contentHash !== content) throw new TypeError('采集记录 contentHash 不匹配');
  record.contentHash = content;
  return deepFreeze(record);
}

export function validateCollectorRecord(record) {
  assertPlainObject(record, '采集记录');
  assertExactKeys(record, RECORD_KEYS, '采集记录');
  if (record.recordSchemaVersion !== 3) throw new TypeError('采集记录 schemaVersion 无效');
  boundedIdentifier(record.recordId, '记录 recordId');
  boundedIdentifier(record.taskId, '记录 taskId');
  canonicalizeProfile(record.canonicalProfileUrl);
  const normalizedIdentity = normalizeIdentity(record.identity);
  if (canonicalJson(normalizedIdentity) !== canonicalJson(record.identity)) throw new TypeError('人员身份未规范化');
  for (const key of ['currentRoles', 'experiences', 'education', 'skills', 'certifications', 'languages', 'contacts', 'activities', 'companies']) {
    const normalized = normalizeList(record[key], key);
    if (canonicalJson(normalized) !== canonicalJson(record[key])) throw new TypeError(`${key} 未规范化`);
  }
  normalizeStringList(record.evidenceRefs, 'evidenceRefs');
  normalizeStringList(record.operatorEventRefs, 'operatorEventRefs');
  normalizeTimestamp(record.observedAt, '记录观察时间');
  if (!HASH_PATTERN.test(record.contentHash)) throw new TypeError('采集记录 contentHash 无效');
  const { contentHash: _ignoredContentHash, ...recordWithoutHash } = record;
  const expected = sha256(canonicalJson(recordWithoutHash));
  if (record.contentHash !== expected) throw new TypeError('采集记录 contentHash 不匹配');
  return record;
}

export function createEvidence(input) {
  assertPlainObject(input, '证据输入');
  assertKeysSubset(input, EVIDENCE_KEYS, '证据输入');
  const evidence = {
    subjectType: input.subjectType,
    subjectKey: boundedText(input.subjectKey, 500, '证据主体键'),
    fieldPath: boundedText(input.fieldPath, 300, '证据字段路径'),
    value: input.value === undefined ? null : cloneValue(input.value),
    sourceUrl: sanitizeEvidenceUrl(input.sourceUrl),
    pageType: boundedText(input.pageType, 100, '证据页面类型'),
    section: boundedText(input.section, 200, '证据区块'),
    observedAt: normalizeTimestamp(input.observedAt, '证据观察时间'),
    operatorVersion: boundedText(input.operatorVersion, 100, '证据算子版本'),
    excerpt: input.excerpt === null ? null : boundedText(input.excerpt, 2_000, '证据摘录'),
    contentHash: input.contentHash,
    confidence: input.confidence,
    status: input.status,
  };
  if (evidence.contentHash === undefined) evidence.contentHash = sha256(canonicalJson({ value: evidence.value, excerpt: evidence.excerpt }));
  validateEvidence(evidence);
  return deepFreeze(evidence);
}

export function validateEvidence(evidence) {
  assertPlainObject(evidence, '证据');
  assertExactKeys(evidence, EVIDENCE_KEYS, '证据');
  if (!SUBJECT_TYPES.has(evidence.subjectType)) throw new TypeError('证据主体类型无效');
  boundedText(evidence.subjectKey, 500, '证据主体键');
  boundedText(evidence.fieldPath, 300, '证据字段路径');
  cloneValue(evidence.value);
  const sanitizedSourceUrl = sanitizeEvidenceUrl(evidence.sourceUrl);
  if (sanitizedSourceUrl !== evidence.sourceUrl) throw new TypeError('证据来源 URL 未规范化');
  boundedText(evidence.pageType, 100, '证据页面类型');
  boundedText(evidence.section, 200, '证据区块');
  normalizeTimestamp(evidence.observedAt, '证据观察时间');
  if (!/^[\w.-]+@[1-9]\d*$/u.test(evidence.operatorVersion)) throw new TypeError('证据算子版本无效');
  if (evidence.excerpt !== null) boundedText(evidence.excerpt, 2_000, '证据摘录');
  if (!HASH_PATTERN.test(evidence.contentHash)) throw new TypeError('证据 contentHash 无效');
  if (!Number.isFinite(evidence.confidence) || evidence.confidence < 0 || evidence.confidence > 1) throw new TypeError('证据置信度无效');
  if (!EVIDENCE_STATUSES.has(evidence.status)) throw new TypeError('证据状态无效');
  if (evidence.status === 'OBSERVED') {
    if (evidence.value === null || evidence.excerpt === null || evidence.excerpt.trim() === '') throw new TypeError('OBSERVED 证据必须包含值和摘录');
    if (evidence.confidence < 0.85) throw new TypeError('OBSERVED 证据置信度不足');
  } else {
    if (evidence.value !== null) throw new TypeError('非 OBSERVED 证据值必须为 null');
    if (evidence.confidence >= 0.85) throw new TypeError('非 OBSERVED 证据置信度必须不足');
  }
  return evidence;
}

export function sanitizeEvidenceUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new TypeError('证据来源 URL 无效'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new TypeError('证据来源必须是无凭据 HTTPS URL');
  if (isPrivateOrLocalHostname(url.hostname)) throw new TypeError('证据来源 URL 不允许本地或私有地址');
  if (isLinkedInHostname(url.hostname)) {
    if (/^\/in\/[^/]+(?:\/|$)/u.test(url.pathname)) return canonicalizeLinkedInProfileUrl(url.toString());
    return `${url.origin}${url.pathname.replace(/\/+$|^$/u, '/')}`;
  }
  return `${url.origin}${url.pathname || '/'}`;
}

export function projectV3RecordToLegacy(record) {
  validateCollectorRecord(record);
  const roles = record.currentRoles;
  const warnings = [];
  let title = null;
  let companyName = null;
  if (roles.length === 1) {
    title = firstString(roles[0], ['title', 'role']);
    companyName = firstString(roles[0], ['companyName', 'company']);
  } else if (roles.length > 1) {
    warnings.push('MULTIPLE_CURRENT_ROLES');
  }
  const email = findContact(record.contacts, ['email']);
  const phone = findContact(record.contacts, ['phone', 'telephone']);
  return {
    recordId: record.recordId,
    fullName: firstString(record.identity, ['fullName', 'name']),
    title,
    companyName,
    location: firstString(record.identity, ['location']),
    linkedinUrl: record.canonicalProfileUrl,
    sourceUrl: record.canonicalProfileUrl,
    observedAt: record.observedAt,
    email,
    phone,
    warnings,
  };
}

function validatePlan(plan) {
  assertExactKeys(plan, PLAN_KEYS, '任务计划');
  const search = normalizeSearch(plan.search);
  if (canonicalJson(search) !== canonicalJson(plan.search)) throw new TypeError('计划 search 未规范化');
  const scope = normalizeScope(plan.scope);
  if (canonicalJson(scope) !== canonicalJson(plan.scope)) throw new TypeError('计划 scope 未规范化');
  boundedInteger(plan.targetCount, 1, 100, '计划 targetCount');
  boundedInteger(plan.activityLimit, 0, 5, '计划 activityLimit');
  if (plan.maxPages !== 10) throw new TypeError('计划 maxPages 无效');
  if (plan.candidateQueueLimit !== Math.min(200, plan.targetCount * 2)) throw new TypeError('计划候选队列上限无效');
  return plan;
}

function normalizeSearch(value) {
  assertPlainObject(value, '搜索条件');
  assertKeysSubset(value, SEARCH_KEYS, '搜索条件');
  if (!Object.hasOwn(value, 'keyword')) throw new TypeError('搜索条件缺少 keyword');
  return {
    keyword: boundedText(value.keyword, 200, '关键词', { min: 1, trim: true }),
    title: boundedText(value.title ?? '', 120, '职位', { min: 0, trim: true }),
    location: boundedText(value.location ?? '', 120, '地区', { min: 0, trim: true }),
  };
}

function normalizeScope(value) {
  assertArray(value, '采集范围');
  if (value.length === 0) throw new TypeError('采集范围不能为空');
  const normalized = [...value];
  for (const item of normalized) if (typeof item !== 'string' || !SCOPE_VALUES.has(item)) throw new TypeError(`未知采集范围：${String(item)}`);
  if (new Set(normalized).size !== normalized.length) throw new TypeError('采集范围不能重复');
  normalized.sort();
  return normalized;
}

function normalizeIdentity(value) {
  assertPlainObject(value, '人员身份');
  const allowed = new Set(['fullName', 'headline', 'location', 'followersCount', 'connectionsCount', 'avatarAvailable', 'avatarContentType']);
  assertKeysSubset(value, allowed, '人员身份');
  if (!Object.hasOwn(value, 'fullName')) throw new TypeError('人员身份缺少 fullName');
  for (const key of ['fullName', 'headline', 'location', 'avatarContentType']) if (Object.hasOwn(value, key) && value[key] !== null) boundedText(value[key], 500, `人员身份 ${key}`);
  for (const key of ['followersCount', 'connectionsCount']) if (Object.hasOwn(value, key) && value[key] !== null) boundedInteger(value[key], 0, Number.MAX_SAFE_INTEGER, `人员身份 ${key}`);
  if (Object.hasOwn(value, 'avatarAvailable') && value.avatarAvailable !== null && typeof value.avatarAvailable !== 'boolean') throw new TypeError('人员身份 avatarAvailable 无效');
  return cloneValue(value);
}

function normalizeList(value, label) {
  assertArray(value ?? [], label);
  return value === undefined ? [] : value.map((item) => normalizeNested(item, label));
}

function normalizeStringList(value, label) {
  assertArray(value, label);
  return value.map((item) => boundedText(item, 500, label));
}

function normalizeNested(value, label) {
  if (value === null || typeof value !== 'object') throw new TypeError(`${label} 必须包含对象`);
  return normalizeNestedObject(value, label);
}

function normalizeNestedObject(value, label) {
  assertPlainObject(value, label);
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (URL_KEYS.has(key) && item !== null) {
      result[key] = sanitizeEvidenceUrl(item);
    } else if (Array.isArray(item)) {
      assertArray(item, `${label}.${key}`);
      result[key] = item.map((nested) => nested && typeof nested === 'object' ? normalizeNestedObject(nested, `${label}.${key}`) : cloneValue(nested));
    } else if (item && typeof item === 'object') {
      result[key] = normalizeNestedObject(item, `${label}.${key}`);
    } else {
      result[key] = cloneValue(item);
    }
  }
  return result;
}

function findContact(contacts, names) {
  for (const contact of contacts) {
    if (!contact || typeof contact !== 'object') continue;
    const type = typeof (contact.type ?? contact.kind ?? contact.channel) === 'string'
      ? (contact.type ?? contact.kind ?? contact.channel).toLowerCase()
      : '';
    for (const name of names) {
      const value = contact[name] ?? (type === name ? contact.value : undefined);
      if (typeof value === 'string' && value.trim()) return value;
    }
  }
  return null;
}

function firstString(object, keys) {
  for (const key of keys) if (typeof object?.[key] === 'string' && object[key].trim()) return object[key];
  return null;
}

function canonicalizeProfile(value) {
  const normalized = canonicalizeLinkedInProfileUrl(value);
  if (normalized !== value) throw new TypeError('个人主页 URL 未规范化');
  return normalized;
}

function normalizeTimestamp(value, label) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime()) || typeof value === 'object' && !(value instanceof Date)) throw new TypeError(`${label}无效`);
  if (date.toISOString() !== new Date(date.getTime()).toISOString()) throw new TypeError(`${label}无效`);
  return date.toISOString();
}

function boundedIdentifier(value, label) {
  return boundedText(value, 200, label, { min: 1, trim: true, pattern: /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u });
}

function boundedText(value, max, label, { min = 1, trim = false, pattern } = {}) {
  if (typeof value !== 'string') throw new TypeError(`${label}必须是字符串`);
  const normalized = trim ? value.trim() : value;
  if (normalized.length < min || normalized.length > max) throw new TypeError(`${label}长度无效`);
  if (pattern && !pattern.test(normalized)) throw new TypeError(`${label}格式无效`);
  return normalized;
}

function boundedInteger(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new TypeError(`${label}数值无效`);
  return value;
}

function assertPlainObject(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) throw new TypeError(`${label}必须是普通对象`);
}

function assertArray(value, label) {
  if (!Array.isArray(value) || value.some((_, index) => !Object.hasOwn(value, index))) throw new TypeError(`${label}必须是连续数组`);
}

function assertExactKeys(value, allowed, label) {
  for (const key of Object.keys(value)) if (!allowed.has(key)) throw new TypeError(`${label}包含不支持的字段：${key}`);
  for (const key of allowed) if (!Object.hasOwn(value, key)) throw new TypeError(`${label}缺少字段：${key}`);
}

function assertKeysSubset(value, allowed, label) {
  for (const key of Object.keys(value)) if (!allowed.has(key)) throw new TypeError(`${label}包含不支持的字段：${key}`);
}

function cloneValue(value, ancestors = new WeakSet()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('数据包含非有限数值');
    return value;
  }
  if (typeof value !== 'object') throw new TypeError('数据包含不可序列化值');
  if (ancestors.has(value)) throw new TypeError('数据包含循环引用');
  ancestors.add(value);
  let result;
  if (Array.isArray(value)) {
    assertArray(value, '数据数组');
    result = value.map((item) => cloneValue(item, ancestors));
  } else {
    assertPlainObject(value, '数据对象');
    result = {};
    for (const key of Object.keys(value).sort()) result[key] = cloneValue(value[key], ancestors);
  }
  ancestors.delete(value);
  return result;
}

function canonicalJson(value) {
  return JSON.stringify(cloneValue(value));
}

function deepFreeze(value, ancestors = new WeakSet()) {
  if (value === null || typeof value !== 'object' || ancestors.has(value)) return value;
  ancestors.add(value);
  for (const child of Object.values(value)) deepFreeze(child, ancestors);
  Object.freeze(value);
  return value;
}

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function isLinkedInHostname(hostname) {
  return hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com');
}

function isPrivateOrLocalHostname(hostname) {
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) return true;
  if (hostname.endsWith('.example') || hostname.endsWith('.invalid') || hostname.endsWith('.test')) return true;
  if (/^127\.|^10\.|^192\.168\.|^169\.254\./u.test(hostname)) return true;
  const match = hostname.match(/^172\.(\d+)\./u);
  return Boolean(match && Number(match[1]) >= 16 && Number(match[1]) <= 31);
}
