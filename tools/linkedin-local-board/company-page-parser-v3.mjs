import { createEvidence } from './collector-v3-contract.mjs';
import { normalizeContactValue } from './profile-page-parser-v3.mjs';

const COMPANY_PATH = /^\/company\/([^/]+)\/?$/u;
const EXCLUDED = 'aside, [role="dialog"], [data-overlay], [data-recommended], [data-promoted], [data-sponsored], [aria-label*="recommended" i], [aria-label*="promoted" i], [aria-label*="sponsored" i]';
const FIELDS = Object.freeze(['name', 'linkedinUrl', 'industry', 'size', 'headquarters', 'websiteUrl', 'description', 'followersCount']);
export const COMPANY_PAGE_SCRIPT_VERSION = 'linkedin-local-board.company@3';

function canonicalCompanyUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  const match = url.protocol === 'https:' && url.hostname === 'www.linkedin.com' && !url.username && !url.password && !/\/{2,}|%2f|%5c/iu.test(url.pathname) ? url.pathname.match(COMPANY_PATH) : null;
  return match ? `https://www.linkedin.com/company/${match[1]}/` : null;
}

function compact(value, max = 500) { return String(value ?? '').replaceAll(/\s+/gu, ' ').trim().slice(0, max); }
function safeObservedAt(value) { const date = new Date(value ?? new Date()); return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString(); }
function visible(node) {
  for (let current = node; current; current = current.parentElement) {
    if (current.hidden || current.getAttribute?.('aria-hidden') === 'true' || current.style?.display === 'none' || current.style?.visibility === 'hidden') return false;
  }
  return Boolean(node);
}
function isChallenge(document) {
  return Boolean(document?.querySelector?.('[data-security-challenge],[data-checkpoint],[data-captcha],[data-account-warning]')) || /captcha|security challenge|checkpoint|验证|安全挑战/iu.test(compact(document?.body?.textContent, 1_000));
}
function isRateLimited(document) {
  return Boolean(document?.querySelector?.('[data-rate-limit],[data-too-many-requests]')) || /too many requests|rate limit|限流|请求过于频繁|访问频率/iu.test(compact(document?.body?.textContent, 1_000));
}
function statusFrom(raw, fallback = 'UNKNOWN') {
  const value = String(raw ?? '').toLowerCase().replaceAll('-', '_');
  return value === 'not_public' ? 'NOT_PUBLIC' : value === 'not_loaded' ? 'NOT_LOADED' : value === 'blocked' ? 'BLOCKED' : fallback;
}
function parseFollowers(value) {
  const text = compact(value, 200);
  const compactMatch = text.match(/(?:^|\b)(\d+(?:\.\d+)?)\s*k\s*(?:followers|followers count|关注者|关注人数)\b/iu);
  if (compactMatch) { const count = Number(compactMatch[1]) * 1_000; return Number.isSafeInteger(count) ? count : null; }
  const match = text.match(/(?:^|\b)([\d][\d,._\s]*)\s*(?:followers|followers count|关注者|关注人数)\b/iu) || text.match(/(?:followers|followers count|关注者|关注人数)\s*[:：]?\s*([\d][\d,._\s]*)\b/iu);
  if (!match) return null;
  const digits = match[1].replaceAll(/[\s,._]/gu, '');
  const count = Number(digits);
  return Number.isSafeInteger(count) ? count : null;
}
function website(value) { return normalizeContactValue('website', value); }
function documentUrl(document) {
  try { return canonicalCompanyUrl(document?.defaultView?.location?.href); } catch { return null; }
}
function overviewNodes(document) {
  const mains = [...(document?.querySelectorAll?.('main') ?? [])];
  if (mains.length !== 1) return { main: null, nodes: [], mainsCount: mains.length };
  return { main: mains[0], nodes: [...mains[0].querySelectorAll('[data-company-overview], [data-section="company-overview"]')].filter((node) => visible(node) && !node.closest(EXCLUDED)), mainsCount: 1 };
}
function evidence(profileUrl, fieldPath, value, observedAt, status = 'OBSERVED', excerpt = value) {
  const observed = status === 'OBSERVED' && value !== null && value !== undefined && compact(excerpt, 500);
  return createEvidence({
    subjectType: 'COMPANY', subjectKey: profileUrl, fieldPath, value: observed ? value : null,
    sourceUrl: profileUrl, pageType: 'COMPANY', section: 'COMPANY_OVERVIEW', observedAt,
    operatorVersion: 'company.read-overview@1', excerpt: observed ? compact(excerpt, 500) : null,
    confidence: observed ? 1 : 0, status: observed ? 'OBSERVED' : status,
  });
}
function blocked(reason) { return { status: 'BLOCKED', company: null, fields: {}, evidence: [], observations: [reason], evidenceRefs: [], blockedReason: reason }; }
function rawField(node, name, max = 500) {
  const item = node?.querySelector?.(`[data-field="${name}"]`);
  return { node: item, value: item ? compact(item.getAttribute('data-value') ?? item.textContent, max) : null, state: statusFrom(item?.getAttribute('data-state')) };
}
function normalizeRaw(raw, target, observedAt) {
  if (!target || !canonicalCompanyUrl(raw?.url) || canonicalCompanyUrl(raw.url) !== target || raw.mainCount !== 1 || raw.overviewCount !== 1 || (raw.companyUrl && canonicalCompanyUrl(raw.companyUrl) !== target)) return blocked('IDENTITY_MISMATCH');
  if (raw.challenge) return blocked('CAPTCHA_REQUIRED');
  if (raw.rateLimited) return blocked('RATE_LIMITED');
  if (statusFrom(raw.overviewState) === 'BLOCKED') return blocked('FIELD_BLOCKED');
  if (raw.companyName && raw.fields?.name?.value && compact(raw.companyName, 300) !== compact(raw.fields.name.value, 300)) return blocked('IDENTITY_MISMATCH');
  const values = {};
  const evidenceItems = [];
  for (const field of FIELDS) {
    const item = raw.fields?.[field] ?? {};
    const state = statusFrom(item.state ?? raw.overviewState);
    if (state === 'BLOCKED') return blocked('FIELD_BLOCKED');
    const value = state !== 'UNKNOWN' ? null : field === 'followersCount' ? parseFollowers(item.value) : field === 'websiteUrl' ? website(item.value) : (item.value ? compact(item.value, field === 'description' ? 5_000 : field === 'name' ? 300 : 500) : null);
    const normalizedIdentity = field === 'linkedinUrl' ? canonicalCompanyUrl(value) : value;
    if (field === 'linkedinUrl' && (!normalizedIdentity || normalizedIdentity !== target)) return blocked('IDENTITY_MISMATCH');
    if ((field === 'name' || field === 'linkedinUrl') && !value) return blocked('IDENTITY_MISMATCH');
    const outputValue = field === 'linkedinUrl' ? normalizedIdentity : value;
    if (outputValue !== null && outputValue !== undefined) values[field] = outputValue;
    evidenceItems.push(outputValue !== null && outputValue !== undefined ? evidence(target, field, outputValue, observedAt, 'OBSERVED', item.rawValue ?? item.value) : evidence(target, field, null, observedAt, state));
  }
  const fields = { ...values, observedAt, sourceUrl: target };
  evidenceItems.push(evidence(target, 'observedAt', observedAt, observedAt, 'OBSERVED', observedAt));
  evidenceItems.push(evidence(target, 'sourceUrl', target, observedAt, 'OBSERVED', target));
  return { status: 'OK', company: fields, fields, evidence: evidenceItems, observations: ['COMPANY_IDENTITY_CONFIRMED', 'COMPANY_OVERVIEW_READ'], evidenceRefs: [], blockedReason: null };
}

export const COMPANY_READ_SCRIPT = `(() => {
  const clean = (value, max = 500) => String(value ?? '').replace(/\\s+/gu, ' ').trim().slice(0, max) || null;
  const visible = (node) => { for (let current = node; current; current = current.parentElement) { if (current.hidden || current.getAttribute('aria-hidden') === 'true' || current.style?.display === 'none' || current.style?.visibility === 'hidden') return false; } return Boolean(node); };
  const excluded = '${EXCLUDED}';
  const mains = [...document.querySelectorAll('main')];
  const main = mains.length === 1 ? mains[0] : null;
  const nodes = main ? [...main.querySelectorAll('[data-company-overview], [data-section="company-overview"]')].filter((node) => visible(node) && !node.closest(excluded)) : [];
  const overview = nodes.length === 1 ? nodes[0] : null;
  const field = (name, max = 500) => { const node = overview?.querySelector('[data-field="' + name + '"]'); const value = (name === 'websiteUrl' || name === 'linkedinUrl') ? (node?.getAttribute('href') || node?.getAttribute('data-value') || node?.textContent) : (node?.getAttribute('data-value') || node?.textContent); return { value: clean(value, max), rawValue: clean(node?.getAttribute('data-value') || node?.textContent, max), state: node?.getAttribute('data-state') || null }; };
  const bodyText = String(document.body?.textContent ?? '').slice(0, 1000);
  return { url: globalThis.location?.href ?? null, mainCount: mains.length, overviewCount: nodes.length, companyUrl: main?.getAttribute('data-company-url') || overview?.getAttribute('data-company-url') || null, companyName: main?.getAttribute('data-company-name') || overview?.getAttribute('data-company-name') || null, overviewState: overview?.getAttribute('data-company-overview-state') || overview?.getAttribute('data-state') || null, challenge: Boolean(document.querySelector('[data-security-challenge],[data-checkpoint],[data-captcha],[data-account-warning]')) || /captcha|security challenge|checkpoint|验证|安全挑战/iu.test(bodyText), rateLimited: Boolean(document.querySelector('[data-rate-limit],[data-too-many-requests]')) || /too many requests|rate limit|限流|请求过于频繁|访问频率/iu.test(bodyText), fields: { name: field('name', 300), linkedinUrl: field('linkedinUrl', 500), industry: field('industry', 500), size: field('size', 500), headquarters: field('headquarters', 500), websiteUrl: field('websiteUrl', 500), description: field('description', 5000), followersCount: field('followersCount', 200) } };
})()`;

export function parseCompanyOverview(document, pageUrl, options = {}) {
  const target = canonicalCompanyUrl(pageUrl);
  if (!target) return blocked('TARGET_NOT_ALLOWED');
  if (isRateLimited(document)) return blocked('RATE_LIMITED');
  if (isChallenge(document)) return blocked('CAPTCHA_REQUIRED');
  const actual = documentUrl(document);
  if (actual !== target) return blocked('IDENTITY_MISMATCH');
  const { main, nodes } = overviewNodes(document);
  if (!main) return blocked('COMPANY_MAIN_NOT_UNIQUE');
  if (nodes.length !== 1) return blocked(nodes.length === 0 ? 'COMPANY_OVERVIEW_NOT_LOADED' : 'COMPANY_OVERVIEW_NOT_UNIQUE');
  const node = nodes[0];
  const rootTarget = canonicalCompanyUrl(main.getAttribute('data-company-url') ?? node.getAttribute('data-company-url'));
  if (rootTarget && rootTarget !== target) return blocked('IDENTITY_MISMATCH');
  const overviewState = node.getAttribute('data-company-overview-state') ?? node.getAttribute('data-state') ?? null;
  const raw = { url: target, mainCount: 1, overviewCount: 1, companyUrl: rootTarget ?? target, companyName: main.getAttribute('data-company-name') ?? node.getAttribute('data-company-name') ?? null, overviewState, fields: Object.fromEntries(FIELDS.map((field) => { const item = rawField(node, field, field === 'description' ? 5_000 : field === 'name' ? 300 : 500); return [field, { value: ['websiteUrl', 'linkedinUrl'].includes(field) ? (item.node?.getAttribute('href') ?? item.value) : item.value, rawValue: item.value, state: item.state === 'UNKNOWN' ? overviewState : item.state }]; })) };
  if (raw.companyName && raw.companyName !== raw.fields.name.value) return blocked('IDENTITY_MISMATCH');
  return normalizeRaw(raw, target, safeObservedAt(options.observedAt));
}

export function parseCompanyOverviewSnapshot(raw, pageUrl, options = {}) {
  const target = canonicalCompanyUrl(pageUrl);
  if (!target) return blocked('TARGET_NOT_ALLOWED');
  return normalizeRaw(raw, target, safeObservedAt(options.observedAt));
}

export { canonicalCompanyUrl, normalizeRaw };
export const extractCompanyOverview = parseCompanyOverview;
