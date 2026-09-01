const INTERPRETED_FIELDS = [
  'fullName',
  'headline',
  'title',
  'companyName',
  'location',
];
const COLLECTION_FIELDS = [
  ...INTERPRETED_FIELDS,
  'profileUrl',
  'observedAt',
];
const FIELD_LIMITS = {
  fullName: 200,
  headline: 500,
  title: 300,
  companyName: 300,
  location: 300,
};
const EVIDENCE_KEYS = new Set([
  'field',
  'status',
  'value',
  'sourceUrl',
  'pageTitle',
  'observedAt',
  'method',
  'excerpt',
]);
const MAX_TREE_DEPTH = 32;
const MAX_TREE_CHARS = 200_000;

export function canonicalizeLinkedInProfileUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError('必须提供有效的 LinkedIn 个人主页 URL');
  }
  if (url.protocol !== 'https:' || !isLinkedInHostname(url.hostname)) {
    throw new TypeError('必须提供 HTTPS LinkedIn 个人主页 URL');
  }
  if (/\/{2,}/u.test(url.pathname) || /%2f|%5c/iu.test(url.pathname)) throw new TypeError('LinkedIn 个人主页 URL 路径无效');
  const match = url.pathname.match(/^\/in\/([^/]+)\/?$/u);
  if (!match) throw new TypeError('必须提供 LinkedIn 个人主页 URL');
  return `https://www.linkedin.com/in/${match[1]}/`;
}

export function normalizeAccessibilitySnapshot(raw, { maxSnapshotChars = 12_000 } = {}) {
  assertPlainObject(raw, '页面证据');
  assertExactKeys(raw, new Set(['url', 'title', 'tree']), '页面证据');
  if (!Number.isSafeInteger(maxSnapshotChars) || maxSnapshotChars < 1 || maxSnapshotChars > 50_000) {
    throw new TypeError('accessibility snapshot 上限无效');
  }
  const url = normalizeLinkedInPageUrl(raw.url);
  const title = boundedText(raw.title, 300, '页面标题');
  const treeText = serializeAccessibilityTree(raw.tree);
  const accessibilitySnapshot = treeText.slice(0, maxSnapshotChars);
  return {
    url,
    title,
    accessibilitySnapshot,
    truncated: treeText.length > maxSnapshotChars,
  };
}

export function createCollectionRecord(raw, {
  profileUrl,
  observedAt,
  pageTitle,
  accessibilitySnapshot,
}) {
  assertPlainObject(raw, '页面理解结果');
  assertExactKeys(raw, new Set(['fields', 'evidence']), '页面理解结果');
  assertPlainObject(raw.fields, '页面理解字段');
  assertPlainObject(raw.evidence, '页面理解证据');
  const interpretedKeys = new Set(INTERPRETED_FIELDS);
  assertExactKeys(raw.fields, interpretedKeys, '页面理解字段');
  assertExactKeys(raw.evidence, interpretedKeys, '页面理解证据');

  const canonicalProfileUrl = canonicalizeLinkedInProfileUrl(profileUrl);
  const normalizedObservedAt = normalizeTimestamp(observedAt, '观察时间');
  const normalizedPageTitle = boundedText(pageTitle, 300, '页面标题');
  if (typeof accessibilitySnapshot !== 'string' || accessibilitySnapshot.length > 50_000) {
    throw new TypeError('accessibility snapshot 无效');
  }
  const visibleEvidence = `${normalizedPageTitle}\n${accessibilitySnapshot}`;
  const record = {
    fullName: null,
    headline: null,
    title: null,
    companyName: null,
    location: null,
    profileUrl: canonicalProfileUrl,
    observedAt: normalizedObservedAt,
    evidence: [],
  };

  for (const field of INTERPRETED_FIELDS) {
    const value = nullableBoundedText(raw.fields[field], FIELD_LIMITS[field], field);
    const excerpt = nullableBoundedText(raw.evidence[field], 500, `${field} evidence`);
    const observed = evidenceContainsValue(excerpt, value)
      && evidenceContainsExcerpt(visibleEvidence, excerpt)
      && evidenceClaimsCurrentRole(field, excerpt);
    record[field] = observed ? value : null;
    record.evidence.push({
      field,
      status: observed ? 'OBSERVED' : 'UNKNOWN',
      value: observed ? value : null,
      sourceUrl: canonicalProfileUrl,
      pageTitle: normalizedPageTitle,
      observedAt: normalizedObservedAt,
      method: 'accessibility_snapshot',
      excerpt: observed ? excerpt : null,
    });
  }

  record.evidence.push({
    field: 'profileUrl',
    status: 'OBSERVED',
    value: canonicalProfileUrl,
    sourceUrl: canonicalProfileUrl,
    pageTitle: normalizedPageTitle,
    observedAt: normalizedObservedAt,
    method: 'requested_profile_url',
    excerpt: canonicalProfileUrl,
  }, {
    field: 'observedAt',
    status: 'OBSERVED',
    value: normalizedObservedAt,
    sourceUrl: canonicalProfileUrl,
    pageTitle: normalizedPageTitle,
    observedAt: normalizedObservedAt,
    method: 'local_clock',
    excerpt: normalizedObservedAt,
  });

  validateCollectionRecord(record);
  return record;
}

export function validateCollectionRecord(record) {
  assertPlainObject(record, '采集记录');
  assertExactKeys(record, new Set([...COLLECTION_FIELDS, 'evidence']), '采集记录');
  const profileUrl = canonicalizeLinkedInProfileUrl(record.profileUrl);
  if (profileUrl !== record.profileUrl) throw new TypeError('采集记录主页 URL 未规范化');
  const observedAt = normalizeTimestamp(record.observedAt, '采集记录观察时间');
  for (const field of INTERPRETED_FIELDS) {
    nullableBoundedText(record[field], FIELD_LIMITS[field], `采集记录 ${field}`);
  }
  if (!Array.isArray(record.evidence) || record.evidence.length !== COLLECTION_FIELDS.length) {
    throw new TypeError('采集记录必须包含逐字段证据');
  }
  const evidenceByField = new Map();
  for (const evidence of record.evidence) {
    assertPlainObject(evidence, '字段证据');
    assertExactKeys(evidence, EVIDENCE_KEYS, '字段证据');
    if (!COLLECTION_FIELDS.includes(evidence.field) || evidenceByField.has(evidence.field)) {
      throw new TypeError('字段证据存在未知或重复字段');
    }
    if (!['OBSERVED', 'UNKNOWN'].includes(evidence.status)) {
      throw new TypeError('字段证据状态无效');
    }
    if (evidence.sourceUrl !== profileUrl || evidence.observedAt !== observedAt) {
      throw new TypeError('字段证据来源或观察时间不一致');
    }
    nullableBoundedText(evidence.pageTitle, 300, '字段证据页面标题');
    nullableBoundedText(evidence.excerpt, 500, '字段证据摘要');
    const expectedValue = record[evidence.field];
    if (evidence.value !== expectedValue) throw new TypeError('字段证据值与采集记录不一致');
    if ((expectedValue === null) !== (evidence.status === 'UNKNOWN')) {
      throw new TypeError('字段证据状态与采集值不一致');
    }
    const expectedMethod = evidence.field === 'profileUrl'
      ? 'requested_profile_url'
      : evidence.field === 'observedAt' ? 'local_clock' : 'accessibility_snapshot';
    if (evidence.method !== expectedMethod) throw new TypeError('字段证据方法无效');
    evidenceByField.set(evidence.field, evidence);
  }
  if (COLLECTION_FIELDS.some((field) => !evidenceByField.has(field))) {
    throw new TypeError('采集记录缺少字段证据');
  }
  return record;
}

function normalizeLinkedInPageUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError('页面证据 URL 无效');
  }
  if (url.protocol !== 'https:' || !isLinkedInHostname(url.hostname)) {
    throw new TypeError('页面证据必须来自 LinkedIn HTTPS 页面');
  }
  return `${url.origin}${url.pathname}`;
}

function isLinkedInHostname(hostname) {
  return hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com');
}

function evidenceContainsValue(excerpt, value) {
  if (!excerpt || !value) return false;
  return normalizeEvidence(excerpt).includes(normalizeEvidence(value));
}

function evidenceContainsExcerpt(visibleEvidence, excerpt) {
  if (!excerpt) return false;
  return normalizeEvidence(visibleEvidence).includes(normalizeEvidence(excerpt));
}

function evidenceClaimsCurrentRole(field, excerpt) {
  if (field !== 'title' && field !== 'companyName') return true;
  return typeof excerpt === 'string' && /\bPresent\b|至今|目前|当前/iu.test(excerpt);
}

function normalizeEvidence(value) {
  return value.replaceAll(/\s+/gu, ' ').trim().toLocaleLowerCase('en-US');
}

function serializeAccessibilityTree(tree) {
  if (typeof tree === 'string') {
    if (tree.length > MAX_TREE_CHARS) throw new TypeError('accessibility snapshot 体积超过上限');
    return tree;
  }
  if (tree === null || typeof tree !== 'object') {
    throw new TypeError('accessibility snapshot 必须是字符串、数组或对象');
  }

  const parts = [];
  const ancestors = new WeakSet();
  let length = 0;
  const append = (value) => {
    length += value.length;
    if (length > MAX_TREE_CHARS) throw new TypeError('accessibility snapshot 体积超过上限');
    parts.push(value);
  };
  const write = (value, depth) => {
    if (depth > MAX_TREE_DEPTH) throw new TypeError('accessibility snapshot 层级超过上限');
    if (value === null) {
      append('null');
      return;
    }
    if (typeof value === 'string' || typeof value === 'boolean') {
      append(JSON.stringify(value));
      return;
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new TypeError('accessibility snapshot 包含非有限数值');
      append(JSON.stringify(value));
      return;
    }
    if (typeof value !== 'object') {
      throw new TypeError('accessibility snapshot 包含不可序列化值');
    }
    if (ancestors.has(value)) throw new TypeError('accessibility snapshot 包含循环引用');
    ancestors.add(value);
    if (Array.isArray(value)) {
      append('[');
      value.forEach((item, index) => {
        if (index > 0) append(',');
        write(item, depth + 1);
      });
      append(']');
    } else {
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError('accessibility snapshot 包含非普通对象');
      }
      append('{');
      Object.keys(value).sort().forEach((key, index) => {
        if (index > 0) append(',');
        append(JSON.stringify(key));
        append(':');
        write(value[key], depth + 1);
      });
      append('}');
    }
    ancestors.delete(value);
  };

  write(tree, 0);
  return parts.join('');
}

function assertPlainObject(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象`);
  }
}

function assertExactKeys(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new TypeError(`${label}包含不支持的字段：${key}`);
  }
  for (const key of allowed) {
    if (!Object.hasOwn(value, key)) throw new TypeError(`${label}缺少字段：${key}`);
  }
}

function boundedText(value, limit, label) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${label}不能为空`);
  const text = value.replaceAll(/\s+/gu, ' ').trim();
  if (text.length > limit) throw new TypeError(`${label}超过长度上限`);
  return text;
}

function nullableBoundedText(value, limit, label) {
  if (value === null) return null;
  if (typeof value !== 'string') throw new TypeError(`${label}必须是字符串或 null`);
  if (!value.trim()) return null;
  const text = value.replaceAll(/\s+/gu, ' ').trim();
  if (text.length > limit) throw new TypeError(`${label}超过长度上限`);
  if (/<!doctype|<html(?:\s|>)/iu.test(text)) throw new TypeError(`${label}不能包含完整 HTML`);
  return text;
}

function normalizeTimestamp(value, label) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new TypeError(`${label}必须是有效时间`);
  }
  return value;
}
