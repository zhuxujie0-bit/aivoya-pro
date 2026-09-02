import { isIP } from 'node:net';
import { canonicalizeLinkedInProfileUrl } from './collection-contract.mjs';
import { createEvidence } from './collector-v3-contract.mjs';
import { canonicalCompanyUrl } from './company-page-parser-v3.mjs';

const SECTIONS = Object.freeze(['about', 'experience', 'education', 'skills']);
const SECTION_SCOPE = Object.freeze({ about: 'ABOUT', experience: 'EXPERIENCE', education: 'EDUCATION', skills: 'SKILLS' });
const CURRENT_MARKER = /^(?:present|至今|目前|当前)$/iu;
const END_DATE_PATTERN = /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{4}|\d{4}(?:[./-]\d{1,2})?(?:年\d{1,2}月)?|\d{1,2}\/\d{4})$/iu;
const EXCLUDED = 'aside, [role="dialog"], [data-overlay], [data-recommended], [data-promoted]';
const EXPAND_SELECTOR = '[data-expand-section], button[aria-expanded="false"], [role="button"][aria-expanded="false"]';

export const PROFILE_PAGE_SCRIPT_VERSION = 'linkedin-local-board.profile@3';
// This is a fixed, bounded reader. It returns structured values only; no caller
// supplied selector, script, URL or HTML is ever interpolated into it.
export const PROFILE_READ_SCRIPT = `(() => {
  const MAX_TEXT = 5000;
  const MAX_ENTRIES = 200;
  const mains = [...document.querySelectorAll('main')];
  const main = mains.length === 1 ? mains[0] : null;
  const clean = (value, max = 500) => String(value ?? '').replace(/\\s+/gu, ' ').trim().slice(0, max) || null;
  const nodes = (selector, root = main) => root ? [...root.querySelectorAll(selector)].filter((node) => !node.closest('${EXCLUDED}')) : [];
  const unique = (selector, root = main) => { const found = nodes(selector, root); return { node: found.length === 1 ? found[0] : null, ambiguous: found.length > 1 }; };
  const value = (name, max = 500, root = main, fallback = '') => { const found = unique('[data-field="' + name + '"]' + fallback, root); const rawText = found.node?.textContent ? String(found.node.textContent).replace(/\\s+/gu, ' ').trim() : null; return { value: clean(rawText, max), rawText: clean(rawText, max), ambiguous: found.ambiguous }; };
  const entryValue = (entry, name, max = 500) => value(name, max, entry);
  const section = (name) => {
    const found = nodes('[data-section="' + name + '"],#' + name);
    if (found.length !== 1) return { count: found.length, state: null, text: null, textOverflow: false, entries: [], entriesOverflow: false };
    const node = found[0];
    const state = node.getAttribute('data-section-state');
    const expandButtons = nodes('${EXPAND_SELECTOR}', node);
    const content = unique('[data-section-content]', node);
    const textValue = clean(content.node?.textContent, MAX_TEXT);
    const rawContent = content.node?.textContent ?? '';
    const roleNodes = name === 'experience' ? nodes('[data-role],li', node) : [];
    const educationNodes = name === 'education' ? nodes('[data-education],li', node) : [];
    const skillNodes = name === 'skills' ? nodes('[data-skill],li', node) : [];
    const entries = name === 'experience' ? roleNodes.slice(0, MAX_ENTRIES).map((entry) => ({
      rawText: clean(entry.textContent, MAX_TEXT),
      title: entryValue(entry, 'title', 300).value,
      companyName: entryValue(entry, 'companyName', 300).value,
      location: entryValue(entry, 'location', 300).value,
      dates: entryValue(entry, 'dates', 200).value,
      description: entryValue(entry, 'description', MAX_TEXT).value,
      companyUrl: (() => { try { return canonicalCompanyUrl(entry.querySelector('a[href*="/company/"]')?.href); } catch { return undefined; } })(),
    })) : name === 'education' ? educationNodes.slice(0, MAX_ENTRIES).map((entry) => ({
      rawText: clean(entry.textContent, MAX_TEXT),
      schoolName: entryValue(entry, 'schoolName', 300).value,
      degree: entryValue(entry, 'degree', 300).value,
      fieldOfStudy: entryValue(entry, 'fieldOfStudy', 300).value,
      dates: entryValue(entry, 'dates', 200).value,
      description: entryValue(entry, 'description', MAX_TEXT).value,
    })) : skillNodes.slice(0, MAX_ENTRIES).map((entry) => ({ rawText: clean(entry.textContent, MAX_TEXT), name: entryValue(entry, 'name', 300).value ?? clean(entry.firstElementChild?.textContent ?? entry.textContent, 300), endorsementsCount: entryValue(entry, 'endorsementsCount', 100).value }));
    return { count: 1, state, expanded: expandButtons.length === 0 || expandButtons.every((button) => button.getAttribute('aria-expanded') === 'true'), rawText: textValue, text: textValue, textOverflow: rawContent.length > MAX_TEXT, entries, entriesOverflow: roleNodes.length > MAX_ENTRIES || educationNodes.length > MAX_ENTRIES || skillNodes.length > MAX_ENTRIES };
  };
  const topRoots = nodes('[data-top-card],section[aria-label*="top card" i]');
  const topRoot = topRoots.length === 1 ? topRoots[0] : main;
  const name = unique('h1,[data-field="fullName"],[data-top-card] h2,section:first-of-type h2', topRoot);
  const headline = value('headline', 500, topRoot, ',.text-body-medium');
  const locationField = value('location', 300, topRoot, ',.text-body-small');
  const followers = value('followers', 100, topRoot);
  const connections = value('connections', 100, topRoot);
  const avatar = unique('[data-avatar],img[alt]', topRoot);
  return {
    url: globalThis.location?.href ?? null, mainCount: mains.length,
    fullName: clean(name.node?.textContent, 200), fullNameRawText: name.node?.textContent ? clean(name.node.textContent, 500) : null, headline: headline.value, headlineRawText: headline.rawText, location: locationField.value, locationRawText: locationField.rawText,
    followers: followers.value, followersRawText: followers.rawText, connections: connections.value, connectionsRawText: connections.rawText, avatarAvailable: avatar.node ? true : null,
    topAmbiguous: [name.ambiguous ? 'fullName' : null, headline.ambiguous ? 'headline' : null, locationField.ambiguous ? 'location' : null, followers.ambiguous ? 'followers' : null, connections.ambiguous ? 'connections' : null, avatar.ambiguous ? 'avatar' : null].filter(Boolean),
    sections: { about: section('about'), experience: section('experience'), education: section('education'), skills: section('skills') },
  };
})()`;
export const PROFILE_EXPAND_SCRIPT = `(section) => {
  const allowed = new Set(${JSON.stringify(SECTIONS)});
  if (!allowed.has(section)) return { clicked: false, expanded: false, reason: 'INVALID_SECTION' };
  const mains = [...document.querySelectorAll('main')];
  if (mains.length !== 1) return { clicked: false, expanded: false, reason: 'PROFILE_MAIN_NOT_UNIQUE' };
  const nodes = [...mains[0].querySelectorAll('[data-section="' + section + '"],#' + section)].filter((node) => !node.closest('${EXCLUDED}'));
  if (nodes.length !== 1) return { clicked: false, expanded: false, reason: nodes.length === 0 ? 'SECTION_NOT_LOADED' : 'SECTION_NOT_UNIQUE' };
  const buttons = [...nodes[0].querySelectorAll('${EXPAND_SELECTOR}')].filter((button) => !button.closest('${EXCLUDED}'));
  if (buttons.length > 1) return { clicked: false, expanded: false, reason: 'SECTION_BUTTON_NOT_UNIQUE' };
  if (buttons.length === 1) buttons[0].click();
  return { clicked: buttons.length === 1, expanded: buttons.length === 0 || buttons.every((button) => button.getAttribute('aria-expanded') === 'true') };
}`;

function blocked(reason, observations = []) { return { status: 'BLOCKED', profile: null, fields: {}, evidence: [], observations: [...observations, reason], evidenceRefs: [], blockedReason: reason }; }
function compact(value, max = 500) { return String(value ?? '').replaceAll(/\s+/gu, ' ').trim().slice(0, max); }
function excerptText(value) { return compact(value, 500); }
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
function topRoot(main) {
  const roots = [...main.querySelectorAll('[data-top-card],section[aria-label*="top card" i]')].filter((node) => !node.closest(EXCLUDED));
  return roots.length === 1 ? roots[0] : main;
}
function topNode(main, selector) {
  const root = topRoot(main);
  const nodes = [...root.querySelectorAll(selector)].filter((node) => !node.closest(EXCLUDED));
  return nodes.length === 1 ? nodes[0] : null;
}
function topField(main, name, selectors = []) {
  const root = topRoot(main);
  const selector = [`[data-field="${name}"]`, ...selectors].join(',');
  const nodes = [...root.querySelectorAll(selector)].filter((node) => !node.closest(EXCLUDED));
  return nodes.length === 1 ? nodes[0] : null;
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
    avatarAvailable: (() => { const node = topField(main, 'avatar', ['[data-avatar]', 'img[alt]']); return node ? true : null; })(),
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

function snapshotTarget(raw, target) {
  const actual = canonicalUrl(raw?.url);
  return actual && actual === target ? target : null;
}
function snapshotEvidence(profileUrl, fieldPath, value, section, observedAt, status = 'OBSERVED', excerptOverride = undefined) {
  const excerpt = value === null || value === undefined ? null : excerptOverride ?? (typeof value === 'string' ? excerptText(value) : String(value));
  return status === 'OBSERVED' && value !== null && value !== undefined && excerpt
    ? evidence({ profileUrl, fieldPath, value, excerpt, section, observedAt, operatorVersion: section === 'TOP_CARD' ? 'profile.enter-standard@1' : 'profile.read-section@1' })
    : missingEvidence(profileUrl, fieldPath, section, observedAt, status);
}
export function parseProfileTopSnapshot(raw, pageUrl, options = {}) {
  const profileUrl = canonicalUrl(pageUrl);
  if (!profileUrl || !snapshotTarget(raw, profileUrl) || raw?.mainCount !== 1) return blocked('IDENTITY_MISMATCH');
  const expectedName = compact(options.expectedName ?? options.fullName ?? '', 200);
  if (!raw.fullName || (expectedName && raw.fullName !== expectedName) || raw.topAmbiguous?.includes?.('fullName')) return blocked('IDENTITY_MISMATCH');
  const observedAt = safeObservedAt(options.observedAt);
  const ambiguous = new Set(raw.topAmbiguous ?? []);
  const fields = {
    fullName: compact(raw.fullName, 200),
    headline: ambiguous.has('headline') ? null : raw.headline ?? null,
    location: ambiguous.has('location') ? null : raw.location ?? null,
    followersCount: ambiguous.has('followers') ? null : parseCount(raw.followers),
    connectionsCount: ambiguous.has('connections') ? null : parseCount(raw.connections),
    avatarAvailable: ambiguous.has('avatar') ? null : raw.avatarAvailable === true ? true : null,
  };
  const evidenceItems = ['fullName', 'headline', 'location', 'followersCount', 'connectionsCount', 'avatarAvailable'].map((path) => {
    const value = fields[path];
    const isAmbiguous = ambiguous.has(path === 'followersCount' ? 'followers' : path === 'connectionsCount' ? 'connections' : path === 'avatarAvailable' ? 'avatar' : path);
    const rawText = path === 'fullName' ? raw.fullNameRawText : path === 'headline' ? raw.headlineRawText : path === 'location' ? raw.locationRawText : path === 'followersCount' ? raw.followersRawText : path === 'connectionsCount' ? raw.connectionsRawText : undefined;
    return value === null || value === undefined ? snapshotEvidence(profileUrl, `identity.${path}`, null, 'TOP_CARD', observedAt, 'UNKNOWN') : snapshotEvidence(profileUrl, `identity.${path}`, value, 'TOP_CARD', observedAt, 'OBSERVED', rawText);
  });
  return { status: 'OK', profile: { profileUrl, ...fields }, fields, evidence: evidenceItems, observations: ['PROFILE_IDENTITY_CONFIRMED'], evidenceRefs: [], blockedReason: null };
}

function sectionNodes(main, section) {
  return [...main.querySelectorAll(`[data-section="${section}"],#${section}`)].filter((node) => !node.closest(EXCLUDED));
}
function dateParts(value) {
  const text = compact(value, 200);
  if (!text) return { startDate: null, endDate: null };
  const parts = text.split(/\s+-\s+|[–—]/u).map((part) => compact(part, 100)).filter(Boolean);
  const end = parts[1] ?? '';
  const isCurrent = CURRENT_MARKER.test(end);
  const hasRecognizedEnd = END_DATE_PATTERN.test(end);
  return { startDate: parts[0] ?? null, endDate: isCurrent ? null : hasRecognizedEnd ? end : null, ...(isCurrent ? { isCurrent: true } : hasRecognizedEnd ? { isCurrent: false } : {}) };
}
function roleEntry(node, profileUrl, observedAt) {
  const title = fieldValue(node, 'title', 300);
  const companyRaw = fieldValue(node, 'companyName', 300);
  const companyName = companyRaw?.split(/\s+·\s+/u)[0]?.trim() || null;
  const date = dateParts(fieldValue(node, 'dates', 200));
  const location = fieldValue(node, 'location', 300);
  const description = fieldValue(node, 'description', 5000);
  const companyUrl = (() => { try { return canonicalCompanyUrl(node.querySelector('a[href*="/company/"]')?.href); } catch { return undefined; } })();
  const value = { ...(title ? { title } : {}), ...(companyName ? { companyName } : {}), ...(companyUrl ? { companyUrl } : {}), ...(location ? { location } : {}), startDate: date.startDate, endDate: date.endDate, ...(date.isCurrent === undefined ? {} : { isCurrent: date.isCurrent }), ...(description ? { description } : {}), observedAt, sourceUrl: profileUrl };
  return value;
}
function roleSnapshotEntry(item, profileUrl, observedAt) {
  const date = dateParts(item?.dates);
  const companyUrl = (() => { try { return canonicalCompanyUrl(item?.companyUrl); } catch { return undefined; } })();
  return { ...(item?.title ? { title: compact(item.title, 300) } : {}), ...(item?.companyName ? { companyName: compact(item.companyName, 300).split(/\s+·\s+/u)[0] } : {}), ...(companyUrl ? { companyUrl } : {}), ...(item?.location ? { location: compact(item.location, 300) } : {}), startDate: date.startDate, endDate: date.endDate, ...(date.isCurrent === undefined ? {} : { isCurrent: date.isCurrent }), ...(item?.description ? { description: compact(item.description, 5000) } : {}), observedAt, sourceUrl: profileUrl };
}
function educationSnapshotEntry(item, profileUrl, observedAt) {
  const date = dateParts(item?.dates);
  return { ...(item?.schoolName ? { schoolName: compact(item.schoolName, 300) } : {}), ...(item?.degree ? { degree: compact(item.degree, 300) } : {}), ...(item?.fieldOfStudy ? { fieldOfStudy: compact(item.fieldOfStudy, 300) } : {}), ...(item?.description ? { description: compact(item.description, 5000) } : {}), startDate: date.startDate, endDate: date.endDate, observedAt, sourceUrl: profileUrl };
}
function educationEntry(node, profileUrl, observedAt) {
  const value = {};
  for (const [field, limit] of [['schoolName', 300], ['degree', 300], ['fieldOfStudy', 300], ['description', 5000]]) { const item = fieldValue(node, field, limit); if (item) value[field] = item; }
  const date = dateParts(fieldValue(node, 'dates', 200));
  value.startDate = date.startDate; value.endDate = date.endDate; value.observedAt = observedAt; value.sourceUrl = profileUrl;
  return value;
}
function sectionEvidence(profileUrl, section, fieldPath, value, excerpt, observedAt, status = 'OBSERVED') {
  return status === 'OBSERVED' && value !== null && value !== undefined && excerpt ? evidence({ profileUrl, fieldPath, value, excerpt: excerptText(excerpt), section: section.toUpperCase(), observedAt }) : missingEvidence(profileUrl, fieldPath, section.toUpperCase(), observedAt, status);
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
    currentRoles.forEach((item, index) => {
      const prefix = `currentRoles[${index}]`;
      const excerpt = [item.title, item.companyName, item.startDate, 'Present'].filter(Boolean).join(' · ');
      for (const field of ['title', 'companyName', 'location', 'startDate', 'endDate', 'isCurrent']) evidenceItems.push(item[field] === undefined || item[field] === null ? missingEvidence(profileUrl, `${prefix}.${field}`, 'EXPERIENCE', observedAt) : sectionEvidence(profileUrl, section, `${prefix}.${field}`, item[field], excerpt, observedAt));
      if (item.description) evidenceItems.push(sectionEvidence(profileUrl, section, `${prefix}.description`, item.description, item.description, observedAt));
    });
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
  const skills = entries.map((item) => { const name = fieldValue(item, 'name', 300) ?? visibleText(item.firstElementChild ?? item, 300); const count = parseCount(fieldValue(item, 'endorsementsCount', 100)); return { ...(name ? { name } : {}), ...(count === null ? {} : { endorsementsCount: count }), observedAt, sourceUrl: profileUrl }; }).filter((item) => item.name);
  const evidenceItems = [];
  for (const [index, item] of skills.entries()) {
    evidenceItems.push(sectionEvidence(profileUrl, section, `skills[${index}].name`, item.name, item.name, observedAt));
    if (item.endorsementsCount !== undefined) evidenceItems.push(sectionEvidence(profileUrl, section, `skills[${index}].endorsementsCount`, item.endorsementsCount, item.name, observedAt));
  }
  return { status: 'OK', fields: { skills }, evidence: evidenceItems.length ? evidenceItems : [missingEvidence(profileUrl, 'skills', 'SKILLS', observedAt)], observations: skills.length ? ['SECTION_READ'] : ['SECTION_UNKNOWN'], evidenceRefs: [], blockedReason: null };
}

export function parseProfileSectionSnapshot(raw, section, pageUrl, options = {}) {
  const profileUrl = canonicalUrl(pageUrl);
  if (!profileUrl || !snapshotTarget(raw, profileUrl)) return blocked('IDENTITY_MISMATCH');
  if (!SECTIONS.includes(section)) return blocked('INVALID_SECTION');
  const source = raw?.sections?.[section];
  if (!source || source.count !== 1) return source?.count > 1 ? blocked('SECTION_NOT_UNIQUE') : { status: 'OK', fields: {}, evidence: [missingEvidence(profileUrl, section, section.toUpperCase(), safeObservedAt(options.observedAt))], observations: ['SECTION_NOT_LOADED'], evidenceRefs: [], blockedReason: null };
  const observed = safeObservedAt(options.observedAt);
  const state = String(source.state ?? '').toLowerCase();
  if (state === 'not-public' || state === 'not_public' || state === 'not-loaded' || state === 'not_loaded') {
    const status = state.replace('-', '_').toUpperCase();
    return { status: 'OK', fields: {}, evidence: [missingEvidence(profileUrl, section, section.toUpperCase(), observed, status)], observations: [status], evidenceRefs: [], blockedReason: null };
  }
  if (section === 'about') {
    const value = source.text ?? null;
    return { status: 'OK', fields: value ? { about: compact(value, 5000) } : {}, evidence: [snapshotEvidence(profileUrl, 'about', value, 'ABOUT', observed)], observations: value ? ['SECTION_READ'] : ['SECTION_UNKNOWN'], evidenceRefs: [], blockedReason: null };
  }
  if (section === 'experience') {
    const experiences = Array.from(Array.isArray(source.entries) ? source.entries : [], (item) => roleSnapshotEntry(item, profileUrl, observed));
    const currentRoles = experiences.filter((item) => item.isCurrent === true);
    const evidenceItems = [];
    for (const [index, item] of experiences.entries()) {
      const excerpt = [item.title, item.companyName, item.startDate, item.endDate ?? (item.isCurrent ? 'Present' : null)].filter(Boolean).join(' · ');
      for (const field of ['title', 'companyName', 'location', 'startDate', 'endDate', 'isCurrent']) evidenceItems.push(item[field] === undefined || item[field] === null ? missingEvidence(profileUrl, `experiences[${index}].${field}`, 'EXPERIENCE', observed) : snapshotEvidence(profileUrl, `experiences[${index}].${field}`, item[field], 'EXPERIENCE', observed, 'OBSERVED', excerpt));
      if (item.description) evidenceItems.push(snapshotEvidence(profileUrl, `experiences[${index}].description`, item.description, 'EXPERIENCE', observed, 'OBSERVED', item.description));
    }
    currentRoles.forEach((item, index) => {
      const prefix = `currentRoles[${index}]`;
      const excerpt = [item.title, item.companyName, item.startDate, 'Present'].filter(Boolean).join(' · ');
      for (const field of ['title', 'companyName', 'location', 'startDate', 'endDate', 'isCurrent']) evidenceItems.push(item[field] === undefined || item[field] === null ? missingEvidence(profileUrl, `${prefix}.${field}`, 'EXPERIENCE', observed) : snapshotEvidence(profileUrl, `${prefix}.${field}`, item[field], 'EXPERIENCE', observed, 'OBSERVED', excerpt));
      if (item.description) evidenceItems.push(snapshotEvidence(profileUrl, `${prefix}.description`, item.description, 'EXPERIENCE', observed, 'OBSERVED', item.description));
    });
    return { status: 'OK', fields: { currentRoles, experiences }, evidence: evidenceItems.length ? evidenceItems : [missingEvidence(profileUrl, 'experiences', 'EXPERIENCE', observed)], observations: experiences.length ? ['SECTION_READ'] : ['SECTION_UNKNOWN'], evidenceRefs: [], blockedReason: null };
  }
  if (section === 'education') {
    const education = Array.from(Array.isArray(source.entries) ? source.entries : [], (item) => educationSnapshotEntry(item, profileUrl, observed));
    const evidenceItems = [];
    for (const [index, item] of education.entries()) {
      const prefix = `education[${index}]`;
      const excerpt = Object.values(item).filter((value) => typeof value === 'string').join(' · ');
      for (const field of ['schoolName', 'degree', 'fieldOfStudy', 'startDate', 'endDate', 'description']) evidenceItems.push(item[field] === undefined || item[field] === null ? missingEvidence(profileUrl, `${prefix}.${field}`, 'EDUCATION', observed) : snapshotEvidence(profileUrl, `${prefix}.${field}`, item[field], 'EDUCATION', observed, 'OBSERVED', excerpt));
    }
    return { status: 'OK', fields: { education }, evidence: evidenceItems.length ? evidenceItems : [missingEvidence(profileUrl, 'education', 'EDUCATION', observed)], observations: education.length ? ['SECTION_READ'] : ['SECTION_UNKNOWN'], evidenceRefs: [], blockedReason: null };
  }
  const skills = Array.from(Array.isArray(source.entries) ? source.entries : [], (item) => ({ ...(item?.name ? { name: compact(item.name, 300) } : {}), ...(parseCount(item?.endorsementsCount) === null ? {} : { endorsementsCount: parseCount(item.endorsementsCount) }), observedAt: observed, sourceUrl: profileUrl })).filter((item) => item.name);
  const evidenceItems = skills.flatMap((item, index) => [snapshotEvidence(profileUrl, `skills[${index}].name`, item.name, 'SKILLS', observed), ...(item.endorsementsCount === undefined ? [] : [snapshotEvidence(profileUrl, `skills[${index}].endorsementsCount`, item.endorsementsCount, 'SKILLS', observed, 'OBSERVED', item.name)])]);
  return { status: 'OK', fields: { skills }, evidence: evidenceItems.length ? evidenceItems : [missingEvidence(profileUrl, 'skills', 'SKILLS', observed)], observations: skills.length ? ['SECTION_READ'] : ['SECTION_UNKNOWN'], evidenceRefs: [], blockedReason: null };
}

export function parseProfilePage(document, pageUrl, options = {}) {
  const top = parseProfileTop(document, pageUrl, options);
  if (top.status !== 'OK') return top;
  const sections = {};
  for (const section of SECTIONS) if (options.scope?.includes?.(SECTION_SCOPE[section]) ?? true) sections[section] = parseProfileSection(document, section, pageUrl, options);
  return { ...top, sections };
}

const CONTACT_TYPES = Object.freeze(['email', 'phone', 'website']);
const CONTACT_DIALOG_SELECTOR = '[role="dialog"][data-contact-info-dialog], [data-contact-info-dialog]';
const ACTIVITY_LIST_SELECTOR = '[data-activity-list]';
const CHALLENGE_SELECTOR = '[data-security-challenge], [data-checkpoint], [data-captcha], [data-account-warning]';
const CONTACT_ACTIVITY_EXCLUDED = 'aside, [data-overlay], [data-recommended], [data-promoted], [data-sponsored]';
const CONTACT_INFO_READ_SCRIPT = `(() => {
  const clean = (value, max = 500) => String(value ?? '').replace(/\\s+/gu, ' ').trim().slice(0, max) || null;
  const visible = (node) => { for (let current = node; current; current = current.parentElement) { if (current.hidden || current.getAttribute('aria-hidden') === 'true' || current.style?.display === 'none' || current.style?.visibility === 'hidden') return false; } return Boolean(node); };
  const mains = [...document.querySelectorAll('main')];
  const dialogs = mains.length === 1 ? [...mains[0].querySelectorAll('${CONTACT_DIALOG_SELECTOR}')].filter((node) => visible(node) && !node.matches('aside,[data-overlay],[data-recommended],[data-promoted],[data-sponsored]') && !node.parentElement?.closest('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]')) : [];
  const dialog = dialogs.length === 1 ? dialogs[0] : null;
  const contacts = dialog ? ['email', 'phone', 'website'].flatMap((type) => {
    const nodes = [...dialog.querySelectorAll('[data-contact-type="' + type + '"]')].filter(visible);
    if (nodes.length !== 1) return [];
    const valueNodes = [...nodes[0].querySelectorAll('[data-contact-value]')].filter(visible);
    if (valueNodes.length !== 1) return [];
    const valueNode = valueNodes[0];
    const value = type === 'website' ? (valueNode.getAttribute('href') || valueNode.textContent) : valueNode.textContent;
    return value ? [{ type, value: clean(value, 500), label: clean(nodes[0].querySelector('[data-contact-label]')?.textContent, 100) }] : [];
  }) : [];
  const states = dialog ? Object.fromEntries(['email', 'phone', 'website'].map((type) => [type, dialog.getAttribute('data-contact-' + type + '-state') || dialog.querySelector('[data-contact-type="' + type + '"]')?.getAttribute('data-state') || null])) : {};
  const bodyText = String(document.body?.textContent ?? '').slice(0, 1000);
  const challenge = Boolean(document.querySelector('[data-security-challenge],[data-checkpoint],[data-captcha],[data-account-warning]')) || /captcha|security challenge|checkpoint|验证|安全挑战/iu.test(bodyText);
  return { url: globalThis.location?.href ?? null, mainCount: mains.length, dialogCount: dialogs.length, profileUrl: dialog?.getAttribute('data-profile-url') ?? null, contacts, states, challenge };
})()`;
const ACTIVITY_READ_SCRIPT = `(() => {
  const clean = (value, max = 500) => String(value ?? '').replace(/\\s+/gu, ' ').trim().slice(0, max) || null;
  const visible = (node) => { for (let current = node; current; current = current.parentElement) { if (current.hidden || current.getAttribute('aria-hidden') === 'true' || current.style?.display === 'none' || current.style?.visibility === 'hidden') return false; } return Boolean(node); };
  const mains = [...document.querySelectorAll('main')];
  const lists = mains.length === 1 ? [...mains[0].querySelectorAll('${ACTIVITY_LIST_SELECTOR}')].filter((node) => visible(node) && !node.matches('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]') && !node.parentElement?.closest('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]')) : [];
  const list = lists.length === 1 ? lists[0] : null;
  const activities = list ? [...list.querySelectorAll('[data-activity]')].filter((item) => visible(item) && !item.closest('[data-promoted],[data-sponsored]')).map((item) => ({
    type: clean(item.getAttribute('data-activity-type'), 50), title: clean(item.querySelector('[data-field="title"]')?.textContent, 300), excerpt: clean(item.querySelector('[data-field="excerpt"]')?.textContent, 500), publishedAt: clean(item.querySelector('[data-field="publishedAt"]')?.textContent, 100), likeCount: clean(item.querySelector('[data-field="likeCount"]')?.textContent, 100), commentCount: clean(item.querySelector('[data-field="commentCount"]')?.textContent, 100), states: Object.fromEntries(['type', 'title', 'excerpt', 'publishedAt', 'likeCount', 'commentCount'].map((field) => [field, item.querySelector('[data-field="' + field + '"]')?.getAttribute('data-state') || null])),
  })) : [];
  const bodyText = String(document.body?.textContent ?? '').slice(0, 1000);
  const challenge = Boolean(document.querySelector('[data-security-challenge],[data-checkpoint],[data-captcha],[data-account-warning]')) || /captcha|security challenge|checkpoint|验证|安全挑战/iu.test(bodyText);
  return { url: globalThis.location?.href ?? null, mainCount: mains.length, activityListCount: lists.length, profileUrl: list?.getAttribute('data-profile-url') ?? null, activityState: list?.getAttribute('data-activity-state') ?? null, activities, challenge };
})()`;

function challengeReason(document) {
  if (document?.querySelector?.(CHALLENGE_SELECTOR)) return 'CAPTCHA_REQUIRED';
  const text = compact(document?.body?.textContent ?? '', 1_000);
  return /captcha|security challenge|checkpoint|验证|安全挑战/iu.test(text) ? 'CAPTCHA_REQUIRED' : null;
}
function visibleContactDialog(document) {
  const mains = [...(document?.querySelectorAll?.('main') ?? [])];
  if (mains.length !== 1) return { main: null, dialog: null, count: 0 };
  const dialogs = [...mains[0].querySelectorAll(CONTACT_DIALOG_SELECTOR)].filter((node) => !node.matches('aside,[data-overlay],[data-recommended],[data-promoted],[data-sponsored]') && !node.parentElement?.closest('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]') && isVisibleNode(node));
  return { main: mains[0], dialog: dialogs.length === 1 ? dialogs[0] : null, count: dialogs.length };
}
function visibleActivityList(document) {
  const mains = [...(document?.querySelectorAll?.('main') ?? [])];
  if (mains.length !== 1) return { main: null, list: null, count: 0 };
  const lists = [...mains[0].querySelectorAll(ACTIVITY_LIST_SELECTOR)].filter((node) => !node.matches('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]') && !node.parentElement?.closest('aside,[role="dialog"],[data-overlay],[data-recommended],[data-promoted],[data-sponsored]') && isVisibleNode(node));
  return { main: mains[0], list: lists.length === 1 ? lists[0] : null, count: lists.length };
}
function isVisibleNode(node) {
  for (let current = node; current; current = current.parentElement) {
    if (current.hidden || current.getAttribute?.('aria-hidden') === 'true' || current.style?.display === 'none' || current.style?.visibility === 'hidden') return false;
  }
  return Boolean(node);
}
function contactState(dialog, type, nodeCount) {
  const raw = dialog?.getAttribute?.(`data-contact-${type}-state`) ?? dialog?.querySelector?.(`[data-contact-type="${type}"]`)?.getAttribute?.('data-state');
  const state = String(raw ?? '').toLowerCase().replaceAll('-', '_');
  if (state === 'not_public') return 'NOT_PUBLIC';
  if (state === 'not_loaded') return 'NOT_LOADED';
  return nodeCount === 0 ? 'UNKNOWN' : 'UNKNOWN';
}
function activityState(list) {
  const raw = list?.getAttribute?.('data-activity-state');
  const state = String(raw ?? '').toLowerCase().replaceAll('-', '_');
  return state === 'not_public' ? 'NOT_PUBLIC' : state === 'not_loaded' ? 'NOT_LOADED' : state === 'blocked' ? 'BLOCKED' : 'UNKNOWN';
}
function missingState(value, fallback = 'UNKNOWN') {
  const normalized = String(value ?? '').toLowerCase().replaceAll('-', '_');
  return normalized === 'not_public' ? 'NOT_PUBLIC' : normalized === 'not_loaded' ? 'NOT_LOADED' : normalized === 'blocked' ? 'BLOCKED' : fallback;
}
function isPrivateOrLocalHostname(hostname) {
  const normalized = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/gu, '');
  if (!normalized || normalized === 'localhost' || normalized.endsWith('.localhost') || normalized.endsWith('.local')) return true;
  if (normalized.endsWith('.example') || normalized.endsWith('.invalid') || normalized.endsWith('.test')) return true;
  if (isIP(normalized) === 4) return isBlockedIPv4(normalized);
  if (isIP(normalized) === 6) {
    const groups = parseIPv6Groups(normalized);
    if (!groups) return true;
    if (groups.every((group) => group === 0n) || (groups.slice(0, 7).every((group) => group === 0n) && groups[7] === 1n)) return true;
    if ((groups[0] & 0xfe00n) === 0xfc00n || (groups[0] & 0xffc0n) === 0xfe80n) return true;
    if (groups.slice(0, 5).every((group) => group === 0n) && groups[5] === 0xffffn) return isBlockedIPv4(`${Number(groups[6] >> 8n)}.${Number(groups[6] & 255n)}.${Number(groups[7] >> 8n)}.${Number(groups[7] & 255n)}`);
  }
  return false;
}
function isBlockedIPv4(value) {
  const parts = value.split('.').map(Number);
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [first, second] = parts;
  if (first === 0 || first === 10 || first === 127 || (first === 169 && second === 254) || (first === 192 && second === 168)) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 100 && second >= 64 && second <= 127) return true;
  if (first === 192 && second === 0) return true;
  if (first === 198 && second >= 18 && second <= 19) return true;
  return false;
}
function parseIPv6Groups(value) {
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const expand = (part) => {
    if (!part) return [];
    const groups = [];
    for (const token of part.split(':')) {
      if (token.includes('.')) {
        const octets = token.split('.').map(Number);
        if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
        groups.push(BigInt((octets[0] << 8) | octets[1]), BigInt((octets[2] << 8) | octets[3]));
      } else if (/^[0-9a-f]{1,4}$/iu.test(token)) groups.push(BigInt(`0x${token}`));
      else return null;
    }
    return groups;
  };
  const left = expand(halves[0]);
  const right = halves.length === 2 ? expand(halves[1]) : [];
  if (!left || !right || (halves.length === 1 && left.length !== 8) || (halves.length === 2 && left.length + right.length >= 8)) return null;
  return halves.length === 2 ? [...left, ...Array.from({ length: 8 - left.length - right.length }, () => 0n), ...right] : left;
}
function isPrivateWebsiteHost(hostname) {
  return isPrivateOrLocalHostname(hostname);
}
function normalizeEmail(value) {
  const normalized = compact(value, 320).toLowerCase();
  return normalized && /^[^\s@/,:]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/iu.test(normalized) ? normalized : null;
}
function normalizePhone(value) {
  const normalized = compact(value, 50);
  const digits = normalized.replace(/\D/gu, '');
  return normalized && /^[0-9+().\s-]+$/u.test(normalized) && digits.length >= 7 && digits.length <= 15 ? normalized : null;
}
function normalizeWebsite(value) {
  let url;
  try { url = new URL(String(value ?? '').trim()); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || isPrivateWebsiteHost(url.hostname)) return null;
  return `${url.origin}${url.pathname || '/'}`;
}
function normalizeContactValue(type, value) {
  if (type === 'email') return normalizeEmail(value);
  if (type === 'phone') return normalizePhone(value);
  return normalizeWebsite(value);
}
function activityNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const match = String(value).replaceAll(',', '').match(/\d+/u);
  return match ? Number(match[0]) : null;
}
function contactEvidence(profileUrl, type, value, observedAt, status = 'OBSERVED', excerpt = value) {
  return createEvidence({ subjectType: 'CONTACT', subjectKey: profileUrl, fieldPath: `contacts.${type}`, value: status === 'OBSERVED' ? value : null, sourceUrl: profileUrl, pageType: 'PERSON_PROFILE', section: 'CONTACT_INFO', observedAt, operatorVersion: 'profile.read-contact-info@1', excerpt: status === 'OBSERVED' ? excerptText(excerpt) : null, confidence: status === 'OBSERVED' ? 1 : 0, status });
}
function activityEvidence(profileUrl, index, field, value, observedAt, status = 'OBSERVED', excerpt = value) {
  return createEvidence({ subjectType: 'ACTIVITY', subjectKey: profileUrl, fieldPath: index === null ? field : `activities[${index}].${field}`, value: status === 'OBSERVED' ? value : null, sourceUrl: profileUrl, pageType: 'PERSON_PROFILE', section: 'ACTIVITY', observedAt, operatorVersion: 'profile.read-activity@1', excerpt: status === 'OBSERVED' ? excerptText(excerpt) : null, confidence: status === 'OBSERVED' ? 1 : 0, status });
}
function blockedContactInfo(profileUrl, reason, observedAt) {
  return { status: 'BLOCKED', fields: { contacts: [] }, evidence: CONTACT_TYPES.map((type) => contactEvidence(profileUrl, type, null, observedAt, 'BLOCKED')), observations: [reason], evidenceRefs: [], blockedReason: reason };
}
function blockedActivity(profileUrl, reason, observedAt) {
  return { status: 'BLOCKED', fields: { activities: [] }, evidence: [activityEvidence(profileUrl, null, 'activities', null, observedAt, 'BLOCKED')], observations: [reason], evidenceRefs: [], blockedReason: reason };
}
export function parseProfileContactInfo(document, pageUrl, options = {}) {
  const profileUrl = canonicalUrl(pageUrl);
  if (!profileUrl) return blocked('TARGET_NOT_ALLOWED');
  const observedAt = safeObservedAt(options.observedAt);
  if (documentProfileUrl(document) && documentProfileUrl(document) !== profileUrl) return blockedContactInfo(profileUrl, 'IDENTITY_MISMATCH', observedAt);
  const challenge = challengeReason(document);
  if (challenge) return blockedContactInfo(profileUrl, challenge, observedAt);
  const view = visibleContactDialog(document);
  if (!view.dialog) return blockedContactInfo(profileUrl, view.count > 1 ? 'CONTACT_INFO_NOT_UNIQUE' : 'CONTACT_INFO_NOT_OPEN', observedAt);
  const dialogProfile = canonicalUrl(view.dialog.getAttribute('data-profile-url'));
  if (dialogProfile && dialogProfile !== profileUrl) return blockedContactInfo(profileUrl, 'IDENTITY_MISMATCH', observedAt);
  const contacts = [];
  const evidenceItems = [];
  for (const type of CONTACT_TYPES) {
    const nodes = [...view.dialog.querySelectorAll(`[data-contact-type="${type}"]`)].filter(isVisibleNode);
    const valueNodes = nodes.flatMap((node) => [...node.querySelectorAll('[data-contact-value]')].filter(isVisibleNode).map((valueNode) => ({ node, valueNode })));
    if (valueNodes.length === 1 && nodes.length === 1) {
      const rawValue = type === 'website' ? (valueNodes[0].valueNode.getAttribute('href') ?? visibleText(valueNodes[0].valueNode, 500)) : visibleText(valueNodes[0].valueNode, 500);
      const value = normalizeContactValue(type, rawValue);
      const label = visibleText(valueNodes[0].node.querySelector('[data-contact-label]'), 100);
      if (value) {
        contacts.push({ type, value, ...(label ? { label } : {}), observedAt, sourceUrl: profileUrl });
        evidenceItems.push(contactEvidence(profileUrl, type, value, observedAt, 'OBSERVED', `${label ? `${label}: ` : ''}${value}`));
      } else evidenceItems.push(contactEvidence(profileUrl, type, null, observedAt, contactState(view.dialog, type, nodes.length)));
    } else evidenceItems.push(contactEvidence(profileUrl, type, null, observedAt, contactState(view.dialog, type, nodes.length)));
  }
  return { status: 'OK', fields: { contacts }, evidence: evidenceItems, observations: ['CONTACT_INFO_READ'], evidenceRefs: [], blockedReason: null };
}

export function parseProfileContactInfoSnapshot(raw, pageUrl, options = {}) {
  const profileUrl = canonicalUrl(pageUrl);
  const observedAt = safeObservedAt(options.observedAt);
  if (!profileUrl) return blocked('TARGET_NOT_ALLOWED');
  if (raw?.challenge === true) return blockedContactInfo(profileUrl, 'CAPTCHA_REQUIRED', observedAt);
  if (!canonicalUrl(raw?.url) || canonicalUrl(raw.url) !== profileUrl || raw.mainCount !== 1 || (raw.profileUrl && canonicalUrl(raw.profileUrl) !== profileUrl)) return blockedContactInfo(profileUrl, 'IDENTITY_MISMATCH', observedAt);
  if (raw.dialogCount !== 1) return blockedContactInfo(profileUrl, raw.dialogCount > 1 ? 'CONTACT_INFO_NOT_UNIQUE' : 'CONTACT_INFO_NOT_OPEN', observedAt);
  const contacts = [];
  const byType = new Map();
  const typeCounts = new Map();
  for (const item of Array.isArray(raw.contacts) ? raw.contacts : []) {
    const type = item?.type;
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
    byType.set(type, item);
  }
  const evidenceItems = CONTACT_TYPES.map((type) => {
    const item = byType.get(type);
    if (typeCounts.get(type) !== 1 || !item?.value) return contactEvidence(profileUrl, type, null, observedAt, missingState(raw?.states?.[type]));
    const value = normalizeContactValue(type, item.value);
    if (!value) return contactEvidence(profileUrl, type, null, observedAt, missingState(raw?.states?.[type]));
    const label = compact(item.label, 100);
    contacts.push({ type, value, ...(label ? { label } : {}), observedAt, sourceUrl: profileUrl });
    return contactEvidence(profileUrl, type, value, observedAt, 'OBSERVED', `${label ? `${label}: ` : ''}${value}`);
  });
  return { status: 'OK', fields: { contacts }, evidence: evidenceItems, observations: ['CONTACT_INFO_READ'], evidenceRefs: [], blockedReason: null };
}

function parseActivityEntries(list, profileUrl, observedAt, limit) {
  const entries = [...list.querySelectorAll('[data-activity]')].filter((node) => isVisibleNode(node) && !node.closest('[data-promoted], [data-sponsored]')).slice(0, limit);
  const activities = [];
  const evidenceItems = [];
  for (const [index, node] of entries.entries()) {
    const value = { ...(node.getAttribute('data-activity-type') ? { type: compact(node.getAttribute('data-activity-type'), 50) } : {}) };
    for (const [field, max] of [['title', 300], ['excerpt', 500], ['publishedAt', 100]]) { const item = visibleText(node.querySelector(`[data-field="${field}"]`), max); if (item) value[field] = item; }
    for (const [field, max] of [['likeCount', 100], ['commentCount', 100]]) { const item = activityNumber(visibleText(node.querySelector(`[data-field="${field}"]`), max)); if (item !== null) value[field] = item; }
    value.observedAt = observedAt; value.sourceUrl = profileUrl; activities.push(value);
    const excerpt = [value.type, value.title, value.publishedAt].filter(Boolean).join(' · ');
    for (const field of ['type', 'title', 'excerpt', 'publishedAt', 'likeCount', 'commentCount']) evidenceItems.push(value[field] === undefined ? activityEvidence(profileUrl, index, field, null, observedAt, missingState(node.querySelector(`[data-field="${field}"]`)?.getAttribute?.('data-state'))) : activityEvidence(profileUrl, index, field, value[field], observedAt, 'OBSERVED', excerpt || String(value[field])));
  }
  return { activities, evidence: evidenceItems };
}
export function parseProfileActivity(document, pageUrl, options = {}) {
  const profileUrl = canonicalUrl(pageUrl);
  if (!profileUrl) return blocked('TARGET_NOT_ALLOWED');
  const observedAt = safeObservedAt(options.observedAt);
  if (documentProfileUrl(document) && documentProfileUrl(document) !== profileUrl) return blockedActivity(profileUrl, 'IDENTITY_MISMATCH', observedAt);
  const limit = options.limit ?? 3;
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 5) throw new TypeError('activity limit 必须为 0–5');
  const challenge = challengeReason(document);
  if (challenge) return blockedActivity(profileUrl, challenge, observedAt);
  if (limit === 0) return { status: 'OK', fields: { activities: [] }, evidence: [], observations: ['ACTIVITY_LIMIT_ZERO'], evidenceRefs: [], blockedReason: null };
  const view = visibleActivityList(document);
  if (!view.list) return { status: 'OK', fields: { activities: [] }, evidence: [activityEvidence(profileUrl, null, 'activities', null, safeObservedAt(options.observedAt), view.count > 1 ? 'UNKNOWN' : 'NOT_LOADED')], observations: [view.count > 1 ? 'ACTIVITY_NOT_UNIQUE' : 'ACTIVITY_NOT_LOADED'], evidenceRefs: [], blockedReason: null };
  const listProfile = canonicalUrl(view.list.getAttribute('data-profile-url'));
  if (view.list.getAttribute('data-profile-url') && listProfile !== profileUrl) return blockedActivity(profileUrl, 'IDENTITY_MISMATCH', observedAt);
  if (activityState(view.list) === 'BLOCKED') return blockedActivity(profileUrl, 'ACTIVITY_BLOCKED', observedAt);
  const parsed = parseActivityEntries(view.list, profileUrl, observedAt, limit);
  return { status: 'OK', fields: { activities: parsed.activities }, evidence: parsed.evidence.length ? parsed.evidence : [activityEvidence(profileUrl, null, 'activities', null, observedAt, activityState(view.list))], observations: parsed.activities.length ? ['ACTIVITY_READ'] : ['ACTIVITY_UNKNOWN'], evidenceRefs: [], blockedReason: null };
}
export function parseProfileActivitySnapshot(raw, pageUrl, options = {}) {
  const profileUrl = canonicalUrl(pageUrl);
  const limit = options.limit ?? 3;
  const observedAt = safeObservedAt(options.observedAt);
  if (!profileUrl) return blocked('TARGET_NOT_ALLOWED');
  if (!canonicalUrl(raw?.url) || canonicalUrl(raw.url) !== profileUrl || raw.mainCount !== 1) return blockedActivity(profileUrl, 'IDENTITY_MISMATCH', observedAt);
  if (raw?.challenge === true) return blockedActivity(profileUrl, 'CAPTCHA_REQUIRED', observedAt);
  if (raw?.profileUrl && canonicalUrl(raw.profileUrl) !== profileUrl) return blockedActivity(profileUrl, 'IDENTITY_MISMATCH', observedAt);
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 5) throw new TypeError('activity limit 必须为 0–5');
  if (limit === 0) return { status: 'OK', fields: { activities: [] }, evidence: [], observations: ['ACTIVITY_LIMIT_ZERO'], evidenceRefs: [], blockedReason: null };
  if (raw.activityListCount !== 1) return { status: 'OK', fields: { activities: [] }, evidence: [activityEvidence(profileUrl, null, 'activities', null, observedAt, raw.activityListCount > 1 ? 'UNKNOWN' : 'NOT_LOADED')], observations: [raw.activityListCount > 1 ? 'ACTIVITY_NOT_UNIQUE' : 'ACTIVITY_NOT_LOADED'], evidenceRefs: [], blockedReason: null };
  if (missingState(raw.activityState) === 'BLOCKED') return blockedActivity(profileUrl, 'ACTIVITY_BLOCKED', observedAt);
  if (!Array.isArray(raw.activities) || raw.activities.length === 0) return { status: 'OK', fields: { activities: [] }, evidence: [activityEvidence(profileUrl, null, 'activities', null, observedAt, missingState(raw.activityState))], observations: ['ACTIVITY_UNKNOWN'], evidenceRefs: [], blockedReason: null };
  const activities = [];
  const evidenceItems = [];
  for (const [index, item] of (Array.isArray(raw.activities) ? raw.activities : []).slice(0, limit).entries()) {
    const value = { ...(item?.type ? { type: compact(item.type, 50) } : {}), ...(item?.title ? { title: compact(item.title, 300) } : {}), ...(item?.excerpt ? { excerpt: compact(item.excerpt, 500) } : {}), ...(item?.publishedAt ? { publishedAt: compact(item.publishedAt, 100) } : {}), ...(activityNumber(item?.likeCount) === null ? {} : { likeCount: activityNumber(item.likeCount) }), ...(activityNumber(item?.commentCount) === null ? {} : { commentCount: activityNumber(item.commentCount) }), observedAt, sourceUrl: profileUrl };
    activities.push(value);
    const excerpt = [value.type, value.title, value.publishedAt].filter(Boolean).join(' · ');
    for (const field of ['type', 'title', 'excerpt', 'publishedAt', 'likeCount', 'commentCount']) evidenceItems.push(value[field] === undefined ? activityEvidence(profileUrl, index, field, null, observedAt, missingState(item?.states?.[field])) : activityEvidence(profileUrl, index, field, value[field], observedAt, 'OBSERVED', excerpt || String(value[field])));
  }
  return { status: 'OK', fields: { activities }, evidence: evidenceItems, observations: activities.length ? ['ACTIVITY_READ'] : ['ACTIVITY_UNKNOWN'], evidenceRefs: [], blockedReason: null };
}

export { SECTIONS, SECTION_SCOPE, CURRENT_MARKER, CONTACT_TYPES };
export { normalizeContactValue };
export { CONTACT_INFO_READ_SCRIPT, ACTIVITY_READ_SCRIPT };
export const extractProfileTop = parseProfileTop;
export const extractProfileSection = parseProfileSection;
