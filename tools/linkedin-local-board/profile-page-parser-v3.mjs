import { canonicalizeLinkedInProfileUrl } from './collection-contract.mjs';
import { createEvidence } from './collector-v3-contract.mjs';

const SECTIONS = Object.freeze(['about', 'experience', 'education', 'skills']);
const SECTION_SCOPE = Object.freeze({ about: 'ABOUT', experience: 'EXPERIENCE', education: 'EDUCATION', skills: 'SKILLS' });
const CURRENT_MARKER = /(?:\bPresent\b|至今|目前|当前)/iu;
const EXCLUDED = 'aside, [role="dialog"], [data-overlay], [data-recommended], [data-promoted]';
const EXPAND_SELECTOR = '[data-expand-section], button[aria-expanded="false"], [role="button"][aria-expanded="false"]';

export const PROFILE_PAGE_SCRIPT_VERSION = 'linkedin-local-board.profile@3';
// This is a fixed, bounded reader. It returns structured values only; no caller
// supplied selector, script, URL or HTML is ever interpolated into it.
export const PROFILE_READ_SCRIPT = `(() => {
  const mains = [...document.querySelectorAll('main')];
  const main = mains.length === 1 ? mains[0] : null;
  const clean = (value, max = 500) => String(value || '').replace(/\\s+/gu, ' ').trim().slice(0, max) || null;
  const nodes = (selector, root = main) => root ? [...root.querySelectorAll(selector)].filter((node) => !node.closest('${EXCLUDED}')) : [];
  const one = (selector, root = main) => { const found = nodes(selector, root); return found.length === 1 ? found[0] : null; };
  const field = (name, root = main) => clean(one('[data-field="' + name + '"]', root)?.textContent, 500);
  const sections = {};
  for (const name of ${JSON.stringify(SECTIONS)}) {
    const found = nodes('[data-section="' + name + '"],#' + name);
    sections[name] = found.length === 1 ? { state: found[0].getAttribute('data-section-state'), text: clean(found[0].textContent, 12000) } : null;
  }
  return { url: location.href, mainCount: mains.length, fullName: clean(one('h1,[data-field="fullName"]')?.textContent, 200), headline: field('headline'), location: field('location'), followers: field('followers'), connections: field('connections'), avatarAvailable: Boolean(one('[data-avatar],img[alt]')), sections };
})()`;
export const PROFILE_EXPAND_SCRIPT = `(section) => {
  const allowed = new Set(${JSON.stringify(SECTIONS)});
  if (!allowed.has(section)) return { ok: false, reason: 'INVALID_SECTION' };
  const mains = [...document.querySelectorAll('main')];
  if (mains.length !== 1) return { ok: false, reason: 'PROFILE_MAIN_NOT_UNIQUE' };
  const nodes = [...mains[0].querySelectorAll('[data-section="' + section + '"],#' + section)].filter((node) => !node.closest('${EXCLUDED}'));
  if (nodes.length !== 1) return { ok: false, reason: nodes.length === 0 ? 'SECTION_NOT_LOADED' : 'SECTION_NOT_UNIQUE' };
  const buttons = [...nodes[0].querySelectorAll('${EXPAND_SELECTOR}')].filter((button) => !button.closest('${EXCLUDED}'));
  if (buttons.length > 1) return { ok: false, reason: 'SECTION_BUTTON_NOT_UNIQUE' };
  if (buttons.length === 1) buttons[0].click();
  return { ok: true, expanded: buttons.length === 1 };
}`;

function blocked(reason, observations = []) { return { status: 'BLOCKED', profile: null, fields: {}, evidence: [], observations: [...observations, reason], evidenceRefs: [], blockedReason: reason }; }
function compact(value, max = 500) { return String(value ?? '').replaceAll(/\s+/gu, ' ').trim().slice(0, max); }
function canonicalUrl(value) { try { return canonicalizeLinkedInProfileUrl(value); } catch { return null; } }
function pageMain(document) {
  const mains = [...(document?.querySelectorAll?.('main') ?? [])];
  return mains.length === 1 ? mains[0] : null;
}
function documentProfileUrl(document) {
  try { return canonicalUrl(document?.defaultView?.location?.href); } catch { return null; }
}
function visibleText(node, max = 500) { return compact(node?.textContent ?? '', max) || null; }
function safeObservedAt(value) {
  const date = new Date(value ?? new Date());
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}
function fieldValue(node, name, max = 500) {
  return visibleText(node?.querySelector?.(`[data-field="${name}"]`), max);
}
function evidence({ profileUrl, fieldPath, value, excerpt, section, observedAt, status = 'OBSERVED', operatorVersion = 'profile.read-section@1' }) {
  const actualValue = status === 'OBSERVED' ? value : null;
  const actualExcerpt = status === 'OBSERVED' ? (excerpt || null) : null;
  return createEvidence({
    subjectType: 'PERSON', subjectKey: profileUrl, fieldPath, value: actualValue,
    sourceUrl: profileUrl, pageType: 'PERSON_PROFILE', section, observedAt,
    operatorVersion, excerpt: actualExcerpt,
    confidence: status === 'OBSERVED' ? 1 : 0, status,
  });
}
function statusForNode(node) {
  const state = node?.getAttribute?.('data-section-state')?.toLowerCase();
  if (state === 'not-public' || state === 'not_public') return 'NOT_PUBLIC';
  if (state === 'not-loaded' || state === 'not_loaded') return 'NOT_LOADED';
  return null;
}
function missingEvidence(profileUrl, fieldPath, section, observedAt, status = 'UNKNOWN') {
  return evidence({ profileUrl, fieldPath, value: null, excerpt: null, section, observedAt, status });
}
function parseCount(value) {
  if (!value) return null;
  const match = String(value).replaceAll(',', '').match(/\d+/u);
  return match ? Number(match[0]) : null;
}
function topNode(main, selector) {
  const nodes = [...main.querySelectorAll(selector)].filter((node) => !node.closest(EXCLUDED));
  return nodes.length === 1 ? nodes[0] : nodes[0] ?? null;
}
function topField(main, name, selectors = []) {
  const explicit = topNode(main, `[data-field="${name}"]`);
  if (explicit) return explicit;
  for (const selector of selectors) { const node = topNode(main, selector); if (node) return node; }
  return null;
}

export function parseProfileTop(document, pageUrl, options = {}) {
  if (pageUrl && typeof pageUrl === 'object') { options = pageUrl; pageUrl = options.profileUrl ?? options.canonicalProfileUrl; }
  const profileUrl = canonicalUrl(pageUrl);
  if (!profileUrl) return blocked('TARGET_NOT_ALLOWED');
  const actualUrl = documentProfileUrl(document);
  if (actualUrl && actualUrl !== profileUrl) return blocked('IDENTITY_MISMATCH');
  const main = pageMain(document);
  if (!main) return blocked('PROFILE_MAIN_NOT_UNIQUE');
  const expectedName = compact(options.expectedName ?? options.fullName ?? '', 200);
  const h1 = topField(main, 'fullName', ['h1']);
  const h2Match = expectedName
    ? [...main.querySelectorAll('h2')].find((node) => visibleText(node, 200) === expectedName)
    : null;
  const nameNode = h1 ?? h2Match;
  const fullName = visibleText(nameNode, 200);
  if (!fullName || (expectedName && fullName !== expectedName)) return blocked('IDENTITY_MISMATCH');
  const observedAt = safeObservedAt(options.observedAt);
  const fields = {
    fullName: fullName,
    headline: visibleText(topField(main, 'headline', ['.text-body-medium']), 500),
    location: visibleText(topField(main, 'location', ['.text-body-small']), 300),
    followersCount: parseCount(visibleText(topField(main, 'followers'), 100)),
    connectionsCount: parseCount(visibleText(topField(main, 'connections'), 100)),
    avatarAvailable: Boolean(topField(main, 'avatar', ['[data-avatar]', 'img[alt]'])),
  };
  const paths = ['fullName', 'headline', 'location', 'followersCount', 'connectionsCount', 'avatarAvailable'];
  const evidenceItems = paths.map((path) => {
    const nodeName = path === 'followersCount' ? 'followers' : path === 'connectionsCount' ? 'connections' : path === 'avatarAvailable' ? 'avatar' : path;
    const node = topField(main, nodeName, path === 'fullName' ? ['h1'] : []);
    const value = fields[path];
    if (value === null || value === undefined || (typeof value === 'string' && !value)) return missingEvidence(profileUrl, `identity.${path}`, 'TOP_CARD', observedAt);
    return evidence({ profileUrl, fieldPath: `identity.${path}`, value, excerpt: visibleText(node) ?? String(value), section: 'TOP_CARD', observedAt, operatorVersion: 'profile.enter-standard@1' });
  });
  return { status: 'OK', profile: { profileUrl, ...fields }, fields, evidence: evidenceItems, observations: ['PROFILE_IDENTITY_CONFIRMED'], evidenceRefs: [], blockedReason: null };
}

function sectionNodes(main, section) {
  return [...main.querySelectorAll(`[data-section="${section}"],#${section}`)].filter((node) => !node.closest(EXCLUDED));
}
function dateParts(value) {
  const text = compact(value, 200);
  if (!text) return { startDate: null, endDate: null, isCurrent: false };
  const parts = text.split(/\s*(?:-|–|—|至今|Present|目前|当前)\s*/iu).map((part) => compact(part, 100)).filter(Boolean);
  const isCurrent = CURRENT_MARKER.test(text);
  return { startDate: parts[0] ?? null, endDate: isCurrent ? null : parts[1] ?? null, isCurrent };
}
function roleEntry(node, profileUrl, observedAt) {
  const title = fieldValue(node, 'title', 300);
  const companyRaw = fieldValue(node, 'companyName', 300);
  const companyName = companyRaw?.split(/\s+·\s+/u)[0]?.trim() || null;
  const date = dateParts(fieldValue(node, 'dates', 200));
  const location = fieldValue(node, 'location', 300);
  const description = fieldValue(node, 'description', 5000);
  const value = { ...(title ? { title } : {}), ...(companyName ? { companyName } : {}), ...(location ? { location } : {}), startDate: date.startDate, endDate: date.endDate, isCurrent: date.isCurrent, ...(description ? { description } : {}), observedAt, sourceUrl: profileUrl };
  return value;
}
function educationEntry(node, profileUrl, observedAt) {
  const value = {};
  for (const [field, limit] of [['schoolName', 300], ['degree', 300], ['fieldOfStudy', 300], ['description', 5000]]) { const item = fieldValue(node, field, limit); if (item) value[field] = item; }
  const date = dateParts(fieldValue(node, 'dates', 200));
  value.startDate = date.startDate; value.endDate = date.endDate; value.observedAt = observedAt; value.sourceUrl = profileUrl;
  return value;
}
function sectionEvidence(profileUrl, section, fieldPath, value, excerpt, observedAt, status = 'OBSERVED') {
  return status === 'OBSERVED' && value !== null && value !== undefined && excerpt ? evidence({ profileUrl, fieldPath, value, excerpt, section: section.toUpperCase(), observedAt }) : missingEvidence(profileUrl, fieldPath, section.toUpperCase(), observedAt, status);
}

export function parseProfileSection(document, section, pageUrl, options = {}) {
  if (pageUrl && typeof pageUrl === 'object') { options = pageUrl; pageUrl = options.profileUrl ?? options.canonicalProfileUrl; }
  const profileUrl = canonicalUrl(pageUrl);
  if (!profileUrl || !SECTIONS.includes(section)) return blocked(profileUrl ? 'INVALID_SECTION' : 'TARGET_NOT_ALLOWED');
  const actualUrl = documentProfileUrl(document);
  if (actualUrl && actualUrl !== profileUrl) return blocked('IDENTITY_MISMATCH');
  const main = pageMain(document);
  if (!main) return blocked('PROFILE_MAIN_NOT_UNIQUE');
  const nodes = sectionNodes(main, section);
  if (nodes.length !== 1) return nodes.length === 0 ? { status: 'OK', fields: {}, evidence: [missingEvidence(profileUrl, `${section}`, section.toUpperCase(), safeObservedAt(options.observedAt))], observations: ['SECTION_NOT_LOADED'], evidenceRefs: [], blockedReason: null } : blocked('SECTION_NOT_UNIQUE');
  const node = nodes[0];
  const observedAt = safeObservedAt(options.observedAt);
  const state = statusForNode(node);
  if (state) return { status: 'OK', fields: {}, evidence: [missingEvidence(profileUrl, section, section.toUpperCase(), observedAt, state)], observations: [state], evidenceRefs: [], blockedReason: null };
  if (section === 'about') {
    const content = visibleText(node.querySelector('[data-section-content]') ?? node, 5000);
    const fields = content ? { about: content } : {};
    return { status: 'OK', fields, evidence: [sectionEvidence(profileUrl, section, 'about', content, content, observedAt)], observations: content ? ['SECTION_READ'] : ['SECTION_UNKNOWN'], evidenceRefs: [], blockedReason: null };
  }
  if (section === 'experience') {
    const entries = [...node.querySelectorAll('[data-role], li')].filter((item) => !item.closest(EXCLUDED));
    const experiences = entries.map((item) => roleEntry(item, profileUrl, observedAt));
    const currentRoles = experiences.filter((item) => item.isCurrent === true);
    const evidenceItems = [];
    for (const [index, item] of experiences.entries()) {
      const prefix = `experiences[${index}]`;
      const excerpt = [item.title, item.companyName, item.startDate, item.endDate ?? (item.isCurrent ? 'Present' : null)].filter(Boolean).join(' · ');
      for (const field of ['title', 'companyName', 'location', 'startDate', 'endDate', 'isCurrent']) {
        const value = item[field];
        evidenceItems.push(value === null || value === undefined || value === ''
          ? missingEvidence(profileUrl, `${prefix}.${field}`, 'EXPERIENCE', observedAt)
          : sectionEvidence(profileUrl, section, `${prefix}.${field}`, value, excerpt, observedAt));
      }
      if (item.description) evidenceItems.push(sectionEvidence(profileUrl, section, `${prefix}.description`, item.description, item.description, observedAt));
    }
    currentRoles.forEach((item, index) => evidenceItems.push(sectionEvidence(profileUrl, section, `currentRoles[${index}]`, item, [item.title, item.companyName, item.startDate, 'Present'].filter(Boolean).join(' · '), observedAt)));
    return { status: 'OK', fields: { currentRoles, experiences }, evidence: evidenceItems.length ? evidenceItems : [missingEvidence(profileUrl, 'experiences', 'EXPERIENCE', observedAt)], observations: entries.length ? ['SECTION_READ'] : ['SECTION_UNKNOWN'], evidenceRefs: [], blockedReason: null };
  }
  if (section === 'education') {
    const entries = [...node.querySelectorAll('[data-education], li')].filter((item) => !item.closest(EXCLUDED));
    const education = entries.map((item) => educationEntry(item, profileUrl, observedAt));
    const evidenceItems = [];
    for (const [index, item] of education.entries()) {
      const excerpt = Object.values(item).filter((value) => typeof value === 'string').join(' · ');
      for (const field of ['schoolName', 'degree', 'fieldOfStudy', 'startDate', 'endDate', 'description']) {
        const value = item[field];
        evidenceItems.push(value === null || value === undefined || value === '' ? missingEvidence(profileUrl, `education[${index}].${field}`, 'EDUCATION', observedAt) : sectionEvidence(profileUrl, section, `education[${index}].${field}`, value, excerpt, observedAt));
      }
    }
    return { status: 'OK', fields: { education }, evidence: evidenceItems.length ? evidenceItems : [missingEvidence(profileUrl, 'education', 'EDUCATION', observedAt)], observations: education.length ? ['SECTION_READ'] : ['SECTION_UNKNOWN'], evidenceRefs: [], blockedReason: null };
  }
  const entries = [...node.querySelectorAll('[data-skill], li')].filter((item) => !item.closest(EXCLUDED));
  const skills = entries.map((item) => { const name = fieldValue(item, 'name', 300) ?? visibleText(item, 300); const count = parseCount(fieldValue(item, 'endorsementsCount', 100)); return { ...(name ? { name } : {}), ...(count === null ? {} : { endorsementsCount: count }), observedAt, sourceUrl: profileUrl }; }).filter((item) => item.name);
  const evidenceItems = [];
  for (const [index, item] of skills.entries()) {
    evidenceItems.push(sectionEvidence(profileUrl, section, `skills[${index}].name`, item.name, item.name, observedAt));
    if (item.endorsementsCount !== undefined) evidenceItems.push(sectionEvidence(profileUrl, section, `skills[${index}].endorsementsCount`, item.endorsementsCount, item.name, observedAt));
  }
  return { status: 'OK', fields: { skills }, evidence: evidenceItems.length ? evidenceItems : [missingEvidence(profileUrl, 'skills', 'SKILLS', observedAt)], observations: skills.length ? ['SECTION_READ'] : ['SECTION_UNKNOWN'], evidenceRefs: [], blockedReason: null };
}

export function parseProfilePage(document, pageUrl, options = {}) {
  const top = parseProfileTop(document, pageUrl, options);
  if (top.status !== 'OK') return top;
  const sections = {};
  for (const section of SECTIONS) if (options.scope?.includes?.(SECTION_SCOPE[section]) ?? true) sections[section] = parseProfileSection(document, section, pageUrl, options);
  return { ...top, sections };
}

export { SECTIONS, SECTION_SCOPE, CURRENT_MARKER };
export const extractProfileTop = parseProfileTop;
export const extractProfileSection = parseProfileSection;
