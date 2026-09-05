/*
 * Aivoya LinkedIn search operator execution layer.
 *
 * blockedReason union:
 * LOGIN_REQUIRED | ANCHOR_NOT_FOUND | ANCHOR_NOT_UNIQUE |
 * INPUT_NOT_EDITABLE | VALUE_NOT_REFLECTED | SUBMIT_NOT_CONFIRMED |
 * NAVIGATION_TIMEOUT | RATE_LIMITED | SECURITY_CHECK |
 * UNEXPECTED_NAVIGATION |
 * PEOPLE_FILTER_NOT_FOUND | PAGE_TYPE_MISMATCH |
 * LOCATIONS_FILTER_NOT_FOUND | LOCATION_INPUT_NOT_FOUND |
 * TYPEAHEAD_EMPTY | TYPEAHEAD_AMBIGUOUS | SELECTION_NOT_REFLECTED |
 * ALL_FILTERS_NOT_FOUND | INDUSTRY_FILTER_NOT_FOUND |
 * COMPANY_FILTER_NOT_FOUND | FILTER_NOT_APPLIED
 *
 * This file intentionally does not import collector-content.js.  It owns only
 * the eleven search steps and answers only AIVOYA_SEARCH_STEP messages.
 */
(function installSearchOperator(root) {
  if (root.__aivoyaSearchOperatorInstalled) return;
  root.__aivoyaSearchOperatorInstalled = true;

  const PACE_MIN_MS = 1500;
  const PACE_MAX_MS = 4000;
  const TYPEAHEAD_MIN_MS = 800;
  const TYPEAHEAD_MAX_MS = 1500;
  const TYPEAHEAD_TIMEOUT_MS = 3000;
  const NAVIGATION_TIMEOUT_MS = 15000;
  const POLL_INTERVAL_MS = 120;

  const STEPS = Object.freeze([
    'SEARCH_FOCUS_GLOBAL',
    'SEARCH_TYPE_QUERY',
    'SEARCH_SUBMIT',
    'SEARCH_SELECT_PEOPLE',
    'SEARCH_OPEN_LOCATIONS',
    'SEARCH_TYPE_LOCATION',
    'SEARCH_SELECT_LOCATION',
    'SEARCH_OPEN_ALL_FILTERS',
    'SEARCH_SET_INDUSTRY',
    'SEARCH_SET_CURRENT_COMPANY',
    'SEARCH_APPLY_FILTERS'
  ]);

  const BLOCKED_REASONS = Object.freeze([
    'LOGIN_REQUIRED',
    'ANCHOR_NOT_FOUND',
    'ANCHOR_NOT_UNIQUE',
    'INPUT_NOT_EDITABLE',
    'VALUE_NOT_REFLECTED',
    'SUBMIT_NOT_CONFIRMED',
    'NAVIGATION_TIMEOUT',
    'RATE_LIMITED',
    'SECURITY_CHECK',
    'UNEXPECTED_NAVIGATION',
    'PEOPLE_FILTER_NOT_FOUND',
    'PAGE_TYPE_MISMATCH',
    'LOCATIONS_FILTER_NOT_FOUND',
    'LOCATION_INPUT_NOT_FOUND',
    'TYPEAHEAD_EMPTY',
    'TYPEAHEAD_AMBIGUOUS',
    'SELECTION_NOT_REFLECTED',
    'ALL_FILTERS_NOT_FOUND',
    'INDUSTRY_FILTER_NOT_FOUND',
    'COMPANY_FILTER_NOT_FOUND',
    'FILTER_NOT_APPLIED'
  ]);

  const RATE_LIMIT_RE = /(commercial\s+use\s+limit|you'?ve\s+reached\s+(?:the\s+)?(?:monthly|weekly|daily)?\s*limit|too\s+many\s+requests|try\s+again\s+later|访问过于频繁|操作过于频繁|请稍后再试)/iu;
  const CAPTCHA_RE = /(captcha|verify\s+(?:you'?re|that\s+you\s+are)\s+human|security\s+check|challenge)/iu;
  const SEARCH_NAME_RE = /search|搜索|搜尋|検索|검색/iu;
  const LOCATION_INPUT_RE = /^(?:add\s+(?:a\s+)?location|add\s+a\s+country\/?region|filter\s+by\s+location|添加地点|新增地點)/iu;
  const INDUSTRY_INPUT_RE = /^(?:add\s+an\s+industry|添加行业|新增行業)/iu;
  const COMPANY_INPUT_RE = /^(?:add\s+(?:a\s+)?company|search\s+for\s+current\s+company|添加公司|新增公司)/iu;
  const SEE_ALL_RE = /^(?:see\s+all|view\s+all|查看全部|查看全部结果|顯示全部)$/iu;
  const NO_RESULTS_RE = /no\s+results?|没有结果|沒有結果|无结果/iu;

  function clean(value) {
    if (typeof value !== 'string') return null;
    const text = value.replaceAll(/[​-‍﻿]/gu, '').replaceAll(/\s+/gu, ' ').trim();
    return text || null;
  }

  function normalize(value) {
    return clean(value)?.toLocaleLowerCase() ?? '';
  }

  function pageWindow(document) {
    return document?.defaultView ?? root;
  }

  function currentUrl(location, document) {
    try { return String(location?.href ?? document?.defaultView?.location?.href ?? ''); } catch { return ''; }
  }

  function urlPath(href) {
    try { return new URL(href).pathname.toLowerCase(); } catch { return ''; }
  }

  function isSearchResultsUrl(href) {
    return urlPath(href).startsWith('/search/results/');
  }

  function isPeopleResultsUrl(href) {
    return urlPath(href).startsWith('/search/results/people/');
  }

  function navigationAnchor(node) {
    let current = node;
    for (let depth = 0; current && depth < 12; depth += 1, current = current.parentElement) {
      if (current.tagName === 'A' && current.hasAttribute('href')) return current;
    }
    return null;
  }

  function sameOriginSearchResultsHref(href, baseHref) {
    try {
      const target = new URL(href, baseHref);
      const base = new URL(baseHref);
      return target.origin === base.origin && isSearchResultsUrl(target.href);
    } catch { return false; }
  }

  function isFilterBarControl(node) {
    if (node?.closest?.('[data-testid="filter-bar"], [aria-label="Search filters"]')) return true;
    const section = node?.closest?.('section');
    return Boolean(section?.querySelector?.('[role="radio"]'));
  }

  function nodeVisible(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.matches?.('[hidden], [aria-hidden="true"]') || node.closest?.('[hidden], [aria-hidden="true"]')) return false;
    if (node.getAttribute?.('type') === 'hidden') return false;
    const style = node.getAttribute?.('style') ?? '';
    return !/(?:^|[;\s])(display\s*:\s*none|visibility\s*:\s*hidden)/iu.test(style);
  }

  function accessibleName(node, document) {
    if (!node) return '';
    const aria = clean(node.getAttribute?.('aria-label'));
    if (aria) return aria;
    const labelledBy = clean(node.getAttribute?.('aria-labelledby'));
    if (labelledBy && document) {
      const text = labelledBy.split(/\s+/u)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
      if (clean(text)) return clean(text);
    }
    return clean(node.textContent) ?? clean(node.getAttribute?.('placeholder')) ?? '';
  }

  function hasSecurityCheck(document, path) {
    if (/(?:^|\/)(?:checkpoint|challenge)(?:\/|$)/iu.test(path)) return true;

    const main = document?.querySelector?.('main') ?? document?.body;
    // 正常内容必须使用该页面类型特有的信号；li/article 等通用元素不能作为结果页证据。
    const profileLinkCount = main?.querySelectorAll?.('a[href*="/in/"]')?.length ?? 0;
    const hasResultMarker = Boolean(main?.querySelector?.('[componentkey*="result" i], [data-testid*="result" i]'));
    const hasNormalContent = profileLinkCount > 1 || hasResultMarker;
    if (hasNormalContent) return false;

    const hasVisibleCaptchaFrame = [...(document?.querySelectorAll?.('iframe[src*="captcha" i]') ?? [])]
      .some((frame) => {
        if (frame.matches?.('[hidden], [aria-hidden="true"]') || frame.closest?.('[hidden], [aria-hidden="true"]')) return false;
        const style = document?.defaultView?.getComputedStyle?.(frame);
        const inlineStyle = frame.getAttribute?.('style') ?? '';
        if (style?.display === 'none' || style?.visibility === 'hidden') return false;
        if (/(?:^|;|\s)(?:display\s*:\s*none|visibility\s*:\s*hidden)(?:;|\s|$)/iu.test(inlineStyle)) return false;
        const rect = frame.getBoundingClientRect?.() ?? {};
        const dimension = (cssValue, attribute, rectValue) => {
          const css = Number.parseFloat(cssValue);
          if (Number.isFinite(css)) return css;
          const attr = Number.parseFloat(attribute);
          if (Number.isFinite(attr)) return attr;
          return Number(rectValue) || 0;
        };
        return dimension(style?.width, frame.getAttribute?.('width'), rect.width) > 0
          && dimension(style?.height, frame.getAttribute?.('height'), rect.height) > 0;
      });
    if (hasVisibleCaptchaFrame) return true;
    if (document?.querySelector?.('[data-captcha], [data-sitekey], [data-checkpoint], [data-security-challenge]')) return true;
    const scope = document?.querySelector?.('main') ?? document?.body;
    return CAPTCHA_RE.test(clean(scope?.textContent)?.slice(0, 5000) ?? '');
  }

  function isRateLimited(document) {
    const scope = document?.querySelector?.('main') ?? document?.body;
    return RATE_LIMIT_RE.test(clean(scope?.textContent)?.slice(0, 5000) ?? '');
  }

  const POSITIVE_AUTH_ANCHORS = Object.freeze([
    ['nav-messaging', 'nav a[href*="/messaging/"]'],
    ['role-search', '[role="search"]'],
    ['nav-global', 'nav.global-nav'],
    ['header-global', 'header.global-nav'],
    ['role-navigation', '[role="navigation"]'],
    ['data-test-global-nav-link', '[data-test-global-nav-link]'],
  ]);

  function isLoginPath(path) {
    return path.startsWith('/login')
      || path.startsWith('/uas/login')
      || path.startsWith('/signup')
      || path.startsWith('/authwall')
      || path.startsWith('/m/logout');
  }

  function authGate(document, href) {
    const path = urlPath(href);
    const positiveAnchorsHit = POSITIVE_AUTH_ANCHORS
      .filter(([, selector]) => Boolean(document?.querySelector?.(selector)))
      .map(([name]) => name);
    let reason = 'NO_NEGATIVE_SIGNAL';
    if (isLoginPath(path)) reason = 'LOGIN_URL';
    else if (document?.querySelector?.('input[type="password"]')) reason = 'PASSWORD_FIELD';
    else if (document?.querySelector?.('form[action*="login" i], form[action*="signup" i]')) reason = 'LOGIN_FORM';

    return {
      verdict: reason === 'NO_NEGATIVE_SIGNAL' ? 'AUTHENTICATED' : 'UNAUTHENTICATED',
      reason,
      positiveAnchorsHit,
      positiveAnchorCount: positiveAnchorsHit.length,
    };
  }

  function isAuthenticated(document, href) {
    return authGate(document, href).verdict === 'AUTHENTICATED';
  }

  function hasPeopleRadio(document) {
    return [...(document?.querySelectorAll?.('[role="radio"]') ?? [])]
      .some((node) => nodeVisible(node) && isPeopleRadio(node, document));
  }

  function isPeopleRadio(node, document) {
    const name = normalize(accessibleName(node, document));
    return name === 'people' || name === 'filter by people' || name === '人脉' || name === '人员';
  }

  function detectPageType(document, href) {
    let url;
    try { url = new URL(href); } catch { return 'UNKNOWN'; }
    const path = url.pathname.toLowerCase();
    if (hasSecurityCheck(document, path)) return 'CHECKPOINT';
    if (!isAuthenticated(document, href)) return 'LOGIN';
    // URL 路径优先于页面内偶然出现的 role=radio；合成页 /search.html 再用
    // 搜索控件语义兜底，避免资料页里被复用的控件改变 pageType。
    if (path.startsWith('/search/results/')) return 'SEARCH_RESULTS';
    if (/^\/in\/[^/]+/u.test(path)) return 'PROFILE';
    if (/^\/(?:company|school|showcase)\/[^/]+/u.test(path)) return 'COMPANY';
    if (path.startsWith('/feed') || path === '/' || path === '' || path.endsWith('/feed.html')) return 'FEED';
    if (hasPeopleRadio(document)) return 'SEARCH_RESULTS';
    return 'UNKNOWN';
  }

  function uniqueVisible(nodes) {
    return [...new Set(nodes)].filter(nodeVisible);
  }

  function globalSearchInputs(document) {
    if (!document) return [];
    const found = [];
    for (const node of document.querySelectorAll('[role="search"] input')) found.push(node);
    for (const node of document.querySelectorAll('input[aria-label], input[placeholder]')) {
      const name = `${node.getAttribute('aria-label') ?? ''} ${node.getAttribute('placeholder') ?? ''}`;
      if (SEARCH_NAME_RE.test(name)) found.push(node);
    }
    return uniqueVisible(found);
  }

  function locationDialogs(document) {
    return uniqueVisible([
      ...(document?.querySelectorAll?.('[role="dialog"], [aria-modal="true"]') ?? [])
    ]);
  }

  function allFiltersDialogs(document) {
    return locationDialogs(document).filter((dialog) => {
      const title = normalize(dialog.getAttribute?.('aria-label'));
      const headings = [...(dialog.querySelectorAll?.('h1, h2, h3, h4, h5, h6, [role="heading"]') ?? [])]
        .map((node) => normalize(node.textContent));
      return /all\s+filters|所有筛选条件|所有篩選條件/iu.test(title)
        || headings.some((heading) => /all\s+filters|所有筛选条件|所有篩選條件/iu.test(heading))
        || /all\s+filters|所有筛选条件|所有篩選條件/iu.test(normalize(dialog.textContent));
    });
  }

  function typeaheadInputs(scope, placeholderRe, allowTestId = false) {
    if (!scope) return [];
    return uniqueVisible([...scope.querySelectorAll('input[data-testid="typeahead-input"], input[placeholder]')]
      .filter((input) => {
        const placeholder = clean(input.getAttribute('placeholder')) ?? '';
        return (allowTestId && input.getAttribute('data-testid') === 'typeahead-input') || placeholderRe.test(placeholder);
      }));
  }

  function locationInputs(document) {
    const found = [];
    for (const dialog of locationDialogs(document)) {
      if (allFiltersDialogs(document).includes(dialog)) continue;
      found.push(...typeaheadInputs(dialog, LOCATION_INPUT_RE, true));
    }
    return uniqueVisible(found);
  }

  function typeaheadListbox(input, document) {
    const owns = clean(input?.getAttribute?.('aria-owns'));
    if (!owns || !document?.getElementById) return null;
    const listbox = document.getElementById(owns);
    return listbox?.getAttribute?.('role') === 'listbox' && nodeVisible(listbox) ? listbox : null;
  }

  function optionText(option) {
    const paragraphs = [...(option?.querySelectorAll?.('p') ?? [])]
      .map((node) => clean(node.textContent))
      .filter(Boolean);
    return clean(paragraphs.join(' ')) ?? clean(option?.textContent);
  }

  function typeaheadOptions(input, document) {
    const listbox = typeaheadListbox(input, document);
    if (!listbox) return [];
    return uniqueVisible([
      ...listbox.querySelectorAll('div[role="option"][aria-selected="false"][id]')
    ]);
  }

  function typeaheadSuggestions(input, document) {
    const output = [];
    const seen = new Set();
    for (const option of typeaheadOptions(input, document)) {
      const text = optionText(option);
      const key = normalize(text);
      if (!text || !key || seen.has(key)) continue;
      seen.add(key);
      output.push(text);
    }
    return output;
  }

  function typeaheadStatus(input, document) {
    const scope = input?.closest?.('[role="dialog"], [aria-modal="true"]') ?? document?.body;
    return [...(scope?.querySelectorAll?.('[aria-live]') ?? []), ...(document?.querySelectorAll?.('[aria-live]') ?? [])]
      .filter(nodeVisible)
      .map((node) => clean(node.textContent))
      .filter(Boolean)
      .join(' ');
  }

  function typeaheadReady(input, document) {
    return typeaheadOptions(input, document).length > 0 || NO_RESULTS_RE.test(typeaheadStatus(input, document));
  }

  function resultBodyLoaded(document) {
    const main = document?.querySelector?.('main');
    if (!main || !nodeVisible(main)) return false;
    return Boolean(main.querySelector('[role="radiogroup"], [role="radio"], ul, article, [role="list"]'));
  }

  function suggestionsFrom(document) {
    const input = locationInputs(document)[0];
    return input ? typeaheadSuggestions(input, document) : [];
  }

  function suggestionTargets(input, document, wanted) {
    return typeaheadOptions(input, document)
      .filter((option) => normalize(optionText(option)) === normalize(wanted))
      .map((option) => option.querySelector('[role="button"][tabindex="-1"]') ?? option);
  }

  function selectionReflected(input, document, selected) {
    const wanted = normalize(selected);
    const listbox = typeaheadListbox(input, document);
    for (const node of uniqueVisible([...(listbox?.querySelectorAll?.('[role="option"], [role="checkbox"]') ?? [])])) {
      const name = normalize(optionText(node) ?? accessibleName(node, document));
      const selectedState = node.getAttribute?.('aria-selected') === 'true'
        || node.getAttribute?.('aria-checked') === 'true'
        || node.checked === true;
      if (selectedState && name.includes(wanted)) return true;
    }
    const scope = input?.closest?.('[role="dialog"], [aria-modal="true"]') ?? document?.body;
    const reflectedNodes = uniqueVisible([
      ...(scope?.querySelectorAll?.('[data-testid="selected-filter"], [data-testid="filter-chip"], [role="checkbox"], [role="status"], [aria-label]') ?? [])
    ]);
    if (reflectedNodes.some((node) => normalize(node.textContent ?? accessibleName(node, document)).includes(wanted))) return true;
    if (!clean(input?.value) && normalize(scope?.textContent).includes(wanted)) return true;
    return false;
  }

  function makeEvents(document) {
    const view = pageWindow(document);
    return {
      keyboard: (type, key) => new (view.KeyboardEvent ?? KeyboardEvent)(type, { key, code: key === 'Enter' ? 'Enter' : `Key${key.toUpperCase()}`, bubbles: true, cancelable: true }),
      input: () => new (view.Event ?? Event)('input', { bubbles: true, cancelable: false })
    };
  }

  function setNativeValue(input, value) {
    const prototype = Object.getPrototypeOf(input);
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
    if (descriptor?.set) descriptor.set.call(input, value);
    else input.value = value;
  }

  function typeWithRealEvents(input, value, document) {
    if (!input || input.disabled || input.readOnly || input.getAttribute('aria-disabled') === 'true') return false;
    if (typeof input.focus === 'function') input.focus();
    const events = makeEvents(document);
    let current = '';
    for (const character of value) {
      current += character;
      input.dispatchEvent(events.keyboard('keydown', character));
      input.dispatchEvent(events.keyboard('keypress', character));
      setNativeValue(input, current);
      input.dispatchEvent(events.input());
      input.dispatchEvent(events.keyboard('keyup', character));
    }
    return true;
  }

  function pressEnter(input, document) {
    if (!input || input.disabled || input.readOnly || input.getAttribute('aria-disabled') === 'true') return false;
    const events = makeEvents(document);
    input.dispatchEvent(events.keyboard('keydown', 'Enter'));
    input.dispatchEvent(events.keyboard('keyup', 'Enter'));
    return true;
  }

  function createExecutor(env = {}) {
    const document = env.document ?? root.document;
    const location = env.location ?? root.location;
    const random = env.random ?? Math.random;
    const clock = env.clock ?? (() => Date.now());
    const stamp = env.stamp ?? (() => new Date().toISOString());
    const sleep = env.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const navigationTimeoutMs = env.navigationTimeoutMs ?? NAVIGATION_TIMEOUT_MS;
    const sessionStorage = env.sessionStorage ?? root.sessionStorage ?? document?.defaultView?.sessionStorage;
    const history = env.history ?? document?.defaultView?.history ?? root.history;
    let focusedInput = null;

    const href = () => currentUrl(location, document);
    const envelope = (step, status, blockedReason, data = {}) => {
      const currentHref = href();
      return {
        ok: status !== 'BLOCKED',
        step,
        status,
        blockedReason: blockedReason ?? null,
        pageType: detectPageType(document, currentHref),
        currentUrl: currentHref,
        data: { ...data, authGate: authGate(document, currentHref) },
        observedAt: stamp()
      };
    };
    const blocked = (step, reason, data = {}) => envelope(step, 'BLOCKED', reason, data);

    async function recoverUnexpectedNavigation(beforeHref, navigatedTo) {
      let recovered = false;
      try {
        if (typeof history?.back === 'function') {
          history.back();
          recovered = await waitFor(() => href() === beforeHref, 5000);
        }
      } catch { /* 页面切换期间仍需返回阻断结果 */ }
      return { navigatedTo, recovered };
    }

    async function unexpectedNavigation(step, beforeHref, navigatedTo = href()) {
      return blocked(step, 'UNEXPECTED_NAVIGATION', await recoverUnexpectedNavigation(beforeHref, navigatedTo));
    }

    function guardFailure(step, result) {
      return blocked(step, result?.blockedReason ?? 'ANCHOR_NOT_FOUND', result?.data ?? {});
    }

    async function clickGuarded(node, isAllowed, { expectNavigation = false } = {}) {
      const beforeHref = href();
      const beforePath = urlPath(beforeHref);
      if (!node || !isAllowed(node, beforeHref, beforePath)) {
        return { blockedReason: 'ANCHOR_NOT_FOUND', data: {} };
      }
      const anchor = navigationAnchor(node);
      if (anchor && (!expectNavigation || !sameOriginSearchResultsHref(anchor.getAttribute('href'), beforeHref))) {
        return { blockedReason: 'ANCHOR_NOT_FOUND', data: {} };
      }
      node.click();
      if (expectNavigation) return { ok: true };
      await sleep(POLL_INTERVAL_MS);
      const navigatedTo = href();
      if (navigatedTo === beforeHref) return { ok: true };
      return {
        blockedReason: 'UNEXPECTED_NAVIGATION',
        data: await recoverUnexpectedNavigation(beforeHref, navigatedTo),
      };
    }

    async function pace(min = PACE_MIN_MS, max = PACE_MAX_MS) {
      await sleep(Math.round(min + random() * (max - min)));
    }

    async function waitFor(predicate, timeoutMs = navigationTimeoutMs) {
      const started = clock();
      for (;;) {
        try { if (predicate()) return true; } catch { /* 页面切换期间 DOM 可能暂不可读 */ }
        if (clock() - started >= timeoutMs) return false;
        await sleep(POLL_INTERVAL_MS);
      }
    }

    function safetyStop(step) {
      let path = '';
      try { path = new URL(href()).pathname.toLowerCase(); } catch { /* envelope 会带回原始 URL */ }
      const pageType = detectPageType(document, href());
      if (pageType === 'CHECKPOINT' || hasSecurityCheck(document, path)) return blocked(step, 'SECURITY_CHECK', { pageType });
      if (pageType === 'LOGIN') return blocked(step, 'LOGIN_REQUIRED', { pageType, loggedIn: false });
      if (isRateLimited(document)) return blocked(step, 'RATE_LIMITED', { pageType, loggedIn: true });
      return null;
    }

    function findUniqueGlobal(step) {
      const candidates = globalSearchInputs(document);
      if (!candidates.length) return blocked(step, 'ANCHOR_NOT_FOUND');
      if (candidates.length !== 1) return blocked(step, 'ANCHOR_NOT_UNIQUE', { candidateCount: candidates.length });
      return candidates[0];
    }

    function ensureSearchResults(step) {
      if (detectPageType(document, href()) !== 'SEARCH_RESULTS') return blocked(step, 'PAGE_TYPE_MISMATCH');
      return null;
    }

    async function focusGlobal() {
      const stop = safetyStop('SEARCH_FOCUS_GLOBAL');
      if (stop) return stop;
      const input = findUniqueGlobal('SEARCH_FOCUS_GLOBAL');
      if (input?.ok === false) return input;
      if (input.disabled || input.readOnly || input.getAttribute('aria-disabled') === 'true') return blocked('SEARCH_FOCUS_GLOBAL', 'ANCHOR_NOT_FOUND');
      await pace();
      const beforeHref = href();
      input.focus();
      focusedInput = input;
      if (href() !== beforeHref) return unexpectedNavigation('SEARCH_FOCUS_GLOBAL', beforeHref);
      return envelope('SEARCH_FOCUS_GLOBAL', 'OK', null, { focused: true });
    }

    async function typeQuery(input) {
      const query = clean(input?.query);
      const stop = safetyStop('SEARCH_TYPE_QUERY');
      if (stop) return stop;
      const target = focusedInput && document?.contains?.(focusedInput) ? focusedInput : findUniqueGlobal('SEARCH_TYPE_QUERY');
      if (target?.ok === false) return blocked('SEARCH_TYPE_QUERY', 'INPUT_NOT_EDITABLE');
      if (!target || target.disabled || target.readOnly || target.getAttribute('aria-disabled') === 'true') return blocked('SEARCH_TYPE_QUERY', 'INPUT_NOT_EDITABLE');
      if (!query) return blocked('SEARCH_TYPE_QUERY', 'VALUE_NOT_REFLECTED', { query: query ?? '' });
      if (globalSearchInputs(document).length !== 1 && target === focusedInput) return blocked('SEARCH_TYPE_QUERY', 'VALUE_NOT_REFLECTED', { query });
      const beforeHref = href();
      const typed = typeWithRealEvents(target, query, document);
      await pace(TYPEAHEAD_MIN_MS, TYPEAHEAD_MAX_MS);
      if (href() !== beforeHref) return unexpectedNavigation('SEARCH_TYPE_QUERY', beforeHref);
      if (!typed) return blocked('SEARCH_TYPE_QUERY', 'INPUT_NOT_EDITABLE', { query });
      if (target.value !== query) return blocked('SEARCH_TYPE_QUERY', 'VALUE_NOT_REFLECTED', { query, inputValue: target.value });
      return envelope('SEARCH_TYPE_QUERY', 'OK', null, { query, inputValue: target.value });
    }

    function writePending(query) {
      try {
        sessionStorage?.setItem('aivoyaSearchPending', JSON.stringify({ step: 'SEARCH_SUBMIT', query, at: stamp() }));
      } catch { /* 某些隔离页不提供 sessionStorage，不能接触更广泛的存储 */ }
    }

    async function submit(input) {
      const query = clean(input?.query);
      const stop = safetyStop('SEARCH_SUBMIT');
      if (stop) return stop;
      const target = focusedInput && document?.contains?.(focusedInput) ? focusedInput : findUniqueGlobal('SEARCH_SUBMIT');
      if (!target || target?.ok === false || target.disabled || target.readOnly) return blocked('SEARCH_SUBMIT', 'SUBMIT_NOT_CONFIRMED', { submittedQuery: query });
      if (!query || target.value !== query) return blocked('SEARCH_SUBMIT', 'SUBMIT_NOT_CONFIRMED', { submittedQuery: query });
      writePending(query);
      await pace();
      const before = href();
      if (!pressEnter(target, document)) return blocked('SEARCH_SUBMIT', 'SUBMIT_NOT_CONFIRMED', { submittedQuery: query });
      if (href() !== before && !isSearchResultsUrl(href())) return unexpectedNavigation('SEARCH_SUBMIT', before);
      const arrived = await waitFor(() => {
        const next = href();
        const nextPage = detectPageType(document, next);
        if (nextPage === 'CHECKPOINT' || hasSecurityCheck(document, next)) return true;
        if (isRateLimited(document)) return true;
        return isSearchResultsUrl(next) && next !== before && resultBodyLoaded(document);
      });
      const afterStop = safetyStop('SEARCH_SUBMIT');
      if (afterStop) return afterStop;
      if (href() !== before && !isSearchResultsUrl(href())) return unexpectedNavigation('SEARCH_SUBMIT', before);
      if (!arrived) return blocked('SEARCH_SUBMIT', 'NAVIGATION_TIMEOUT', { submittedQuery: query });
      const nextPage = detectPageType(document, href());
      if (nextPage !== 'SEARCH_RESULTS' || !isSearchResultsUrl(href())) return blocked('SEARCH_SUBMIT', 'SUBMIT_NOT_CONFIRMED', { submittedQuery: query });
      return envelope('SEARCH_SUBMIT', 'OK', null, { submittedQuery: query });
    }

    async function selectPeople() {
      const stop = safetyStop('SEARCH_SELECT_PEOPLE');
      if (stop) return stop;
      const pageStop = ensureSearchResults('SEARCH_SELECT_PEOPLE');
      if (pageStop) return pageStop;
      const candidates = uniqueVisible([...(document?.querySelectorAll?.('[role="radio"]') ?? [])])
        .filter((node) => isPeopleRadio(node, document) && isFilterBarControl(node));
      if (!candidates.length) return blocked('SEARCH_SELECT_PEOPLE', 'PEOPLE_FILTER_NOT_FOUND');
      if (candidates.length !== 1) return blocked('SEARCH_SELECT_PEOPLE', 'ANCHOR_NOT_UNIQUE', { candidateCount: candidates.length });
      const alreadySelected = isPeopleResultsUrl(href());
      if (alreadySelected) return envelope('SEARCH_SELECT_PEOPLE', 'OK', null, { selected: 'People' });
      await pace();
      const beforeHref = href();
      const clickResult = await clickGuarded(candidates[0], (node, before) => {
        const anchor = navigationAnchor(node);
        return isPeopleRadio(node, document)
          && (!anchor || isPeopleResultsUrl(new URL(anchor.getAttribute('href'), before).href));
      }, { expectNavigation: true });
      if (clickResult?.blockedReason) return guardFailure('SEARCH_SELECT_PEOPLE', clickResult);
      const selected = await waitFor(() => isPeopleResultsUrl(href()) || href() !== beforeHref, 3000);
      if (!selected) return blocked('SEARCH_SELECT_PEOPLE', 'PEOPLE_FILTER_NOT_FOUND');
      if (!isPeopleResultsUrl(href())) return unexpectedNavigation('SEARCH_SELECT_PEOPLE', beforeHref);
      const afterPageStop = ensureSearchResults('SEARCH_SELECT_PEOPLE');
      if (afterPageStop) return afterPageStop;
      return envelope('SEARCH_SELECT_PEOPLE', 'OK', null, { selected: 'People' });
    }

    async function openLocations() {
      const stop = safetyStop('SEARCH_OPEN_LOCATIONS');
      if (stop) return stop;
      const pageStop = ensureSearchResults('SEARCH_OPEN_LOCATIONS');
      if (pageStop) return pageStop;
      const candidates = uniqueVisible([
        ...(document?.querySelectorAll?.('[role="button"], button') ?? [])
      ]).filter((node) => {
        const name = accessibleName(node, document);
        return /^(?:locations|地点)$/iu.test(name)
          && isFilterBarControl(node)
          && !node.hasAttribute('href')
          && !navigationAnchor(node);
      });
      if (!candidates.length) return blocked('SEARCH_OPEN_LOCATIONS', 'LOCATIONS_FILTER_NOT_FOUND');
      if (candidates.length !== 1) return blocked('SEARCH_OPEN_LOCATIONS', 'ANCHOR_NOT_UNIQUE', { candidateCount: candidates.length });
      if (candidates[0].getAttribute('aria-expanded') !== 'true') {
        await pace();
        const clickResult = await clickGuarded(candidates[0], (node) => !node.hasAttribute('href') && !navigationAnchor(node), { expectNavigation: false });
        if (clickResult?.blockedReason) return guardFailure('SEARCH_OPEN_LOCATIONS', clickResult);
      }
      const opened = await waitFor(() => candidates[0].getAttribute('aria-expanded') === 'true', 3000);
      if (!opened) return blocked('SEARCH_OPEN_LOCATIONS', 'LOCATIONS_FILTER_NOT_FOUND');
      return envelope('SEARCH_OPEN_LOCATIONS', 'OK', null, { filter: 'Locations', opened: true });
    }

    async function runTypeahead(step, input, query, missingReason) {
      if (!query || !typeWithRealEvents(input, query, document)) {
        return blocked(step, 'TYPEAHEAD_EMPTY', { suggestions: [] });
      }
      await pace(TYPEAHEAD_MIN_MS, TYPEAHEAD_MAX_MS);
      const ready = await waitFor(() => typeaheadReady(input, document), TYPEAHEAD_TIMEOUT_MS);
      const suggestions = typeaheadSuggestions(input, document);
      if (input.value !== query || !ready || !suggestions.length) {
        return blocked(step, 'TYPEAHEAD_EMPTY', { suggestions });
      }
      return { input, query, suggestions, missingReason };
    }

    async function chooseTypeahead(step, query, typeahead) {
      const uniqueSuggestions = [...new Set(typeahead.suggestions)];
      if (!uniqueSuggestions.length) return blocked(step, 'TYPEAHEAD_EMPTY', { suggestions: uniqueSuggestions });
      const exact = uniqueSuggestions.filter((suggestion) => normalize(suggestion) === normalize(query));
      let selected = null;
      let selectionBasis = null;
      if (exact.length === 1) {
        selected = exact[0];
        selectionBasis = 'ONE_EXACT_MATCH';
      } else if (uniqueSuggestions.length === 1) {
        selected = uniqueSuggestions[0];
        selectionBasis = 'ONE_CANDIDATE';
      } else {
        return blocked(step, 'TYPEAHEAD_AMBIGUOUS', { suggestions: uniqueSuggestions });
      }
      const targets = suggestionTargets(typeahead.input, document, selected);
      if (targets.length !== 1) return blocked(step, 'SELECTION_NOT_REFLECTED', { suggestions: uniqueSuggestions });
      if (selectionReflected(typeahead.input, document, selected)) {
        return { selected, selectionBasis };
      }
      await pace();
      const clickResult = await clickGuarded(targets[0], (node) => !node.hasAttribute('href') && !navigationAnchor(node), { expectNavigation: false });
      if (clickResult?.blockedReason) return guardFailure(step, clickResult);
      const reflected = await waitFor(() => selectionReflected(typeahead.input, document, selected), TYPEAHEAD_TIMEOUT_MS);
      if (!reflected) return blocked(step, 'SELECTION_NOT_REFLECTED', { suggestions: uniqueSuggestions });
      return { selected, selectionBasis };
    }

    async function typeLocation(input) {
      const locationQuery = clean(input?.location);
      const stop = safetyStop('SEARCH_TYPE_LOCATION');
      if (stop) return stop;
      const pageStop = ensureSearchResults('SEARCH_TYPE_LOCATION');
      if (pageStop) return pageStop;
      const candidates = locationInputs(document);
      if (!candidates.length) return blocked('SEARCH_TYPE_LOCATION', 'LOCATION_INPUT_NOT_FOUND');
      if (candidates.length !== 1) return blocked('SEARCH_TYPE_LOCATION', 'LOCATION_INPUT_NOT_FOUND', { candidateCount: candidates.length });
      const result = await runTypeahead('SEARCH_TYPE_LOCATION', candidates[0], locationQuery);
      if (result.ok === false) {
        return envelope('SEARCH_TYPE_LOCATION', 'BLOCKED', result.blockedReason, {
          locationQuery: locationQuery ?? '',
          ...result.data
        });
      }
      return envelope('SEARCH_TYPE_LOCATION', 'OK', null, {
        locationQuery,
        suggestions: result.suggestions
      });
    }

    async function selectLocation(input) {
      const locationQuery = clean(input?.location);
      const stop = safetyStop('SEARCH_SELECT_LOCATION');
      if (stop) return stop;
      const pageStop = ensureSearchResults('SEARCH_SELECT_LOCATION');
      if (pageStop) return pageStop;
      const locationInput = locationInputs(document);
      if (locationInput.length !== 1) return blocked('SEARCH_SELECT_LOCATION', 'TYPEAHEAD_EMPTY', { suggestions: [] });
      const suggestions = typeaheadSuggestions(locationInput[0], document);
      const result = await chooseTypeahead('SEARCH_SELECT_LOCATION', locationQuery, {
        input: locationInput[0],
        suggestions: suggestions.length ? suggestions : (Array.isArray(input?.suggestions) ? input.suggestions.map(clean).filter(Boolean) : [])
      });
      if (result.ok === false) return result;
      return envelope('SEARCH_SELECT_LOCATION', 'OK', null, {
        selectedLocation: result.selected,
        selectionBasis: result.selectionBasis
      });
    }

    async function openAllFilters() {
      const step = 'SEARCH_OPEN_ALL_FILTERS';
      const stop = safetyStop(step);
      if (stop) return stop;
      const pageStop = ensureSearchResults(step);
      if (pageStop) return pageStop;
      const existing = allFiltersDialogs(document);
      if (existing.length === 1) return envelope(step, 'OK', null, { opened: true });
      if (existing.length > 1) return blocked(step, 'ANCHOR_NOT_UNIQUE', { candidateCount: existing.length });
      const candidates = uniqueVisible([...(document?.querySelectorAll?.('[role="button"], button') ?? [])])
        .filter((node) => /^(?:all\s+filters|所有筛选条件|所有篩選條件)$/iu.test(accessibleName(node, document))
          && isFilterBarControl(node)
          && !node.hasAttribute('href')
          && !navigationAnchor(node));
      if (!candidates.length) return blocked(step, 'ALL_FILTERS_NOT_FOUND');
      if (candidates.length !== 1) return blocked(step, 'ANCHOR_NOT_UNIQUE', { candidateCount: candidates.length });
      await pace();
      const clickResult = await clickGuarded(candidates[0], (node) => !node.hasAttribute('href') && !navigationAnchor(node), { expectNavigation: false });
      if (clickResult?.blockedReason) return guardFailure(step, clickResult);
      const opened = await waitFor(() => allFiltersDialogs(document).length === 1, 3000);
      if (!opened) return blocked(step, 'ALL_FILTERS_NOT_FOUND');
      return envelope(step, 'OK', null, { opened: true });
    }

    function filterSectionInputs(panel, label, placeholderRe) {
      const inputs = typeaheadInputs(panel, placeholderRe);
      return inputs.filter((input) => {
        let scope = input.parentElement;
        while (scope && scope !== panel) {
          const labels = [...scope.querySelectorAll('h1, h2, h3, h4, h5, h6, legend, [role="heading"], label, [aria-label], [data-testid*="label"], p, span, div')]
            .map((node) => normalize(node.getAttribute?.('aria-label') ?? node.textContent));
          if (labels.includes(normalize(label))) return true;
          scope = scope.parentElement;
        }
        return false;
      });
    }

    function findAdvancedInput(panel, label, placeholderRe) {
      const candidates = filterSectionInputs(panel, label, placeholderRe);
      if (candidates.length !== 1) return candidates;
      return candidates;
    }

    async function setAdvancedFilter(step, inputValue, label, placeholderRe, blockedReason, dataKey) {
      const stop = safetyStop(step);
      if (stop) return stop;
      const pageStop = ensureSearchResults(step);
      if (pageStop) return pageStop;
      const panel = allFiltersDialogs(document)[0];
      if (!panel) return blocked(step, blockedReason);
      const candidates = findAdvancedInput(panel, label, placeholderRe);
      if (!candidates.length) return blocked(step, blockedReason);
      if (candidates.length !== 1) return blocked(step, 'ANCHOR_NOT_UNIQUE', { candidateCount: candidates.length });
      const query = clean(inputValue);
      const typeahead = await runTypeahead(step, candidates[0], query);
      if (typeahead.ok === false) return typeahead;
      const selected = await chooseTypeahead(step, query, typeahead);
      if (selected.ok === false) return selected;
      return envelope(step, 'OK', null, {
        [dataKey]: selected.selected,
        selectionBasis: selected.selectionBasis,
        skippedOptional: []
      });
    }

    function resultSnapshot() {
      return [...(document?.querySelectorAll?.('main [data-testid="result-list"], main ul, main [role="list"], main article') ?? [])]
        .filter(nodeVisible)
        .map((node) => clean(node.textContent) ?? '')
        .join('|');
    }

    function filterChipTexts(key) {
      const keyed = [...(document?.querySelectorAll?.(`[data-filter-key="${key}"]`) ?? [])]
        .filter(nodeVisible)
        .map((node) => clean(node.textContent))
        .filter(Boolean);
      if (keyed.length) return [...new Set(keyed)];
      const selectedContainer = document?.querySelector?.('[data-testid="selected-filters"], [aria-label*="selected filters" i]');
      const candidates = selectedContainer
        ? [...selectedContainer.querySelectorAll('[role="listitem"], [role="button"], button, [data-testid="selected-filter"], [data-testid="filter-chip"], span')]
        : [...(document?.querySelectorAll?.('[data-testid="selected-filter"], [data-testid="filter-chip"], [role="listitem"], button[aria-label*="remove" i]') ?? [])];
      return candidates
        .filter(nodeVisible)
        .map((node) => clean(node.textContent))
        .filter(Boolean);
    }

    function appliedState() {
      let url;
      try { url = new URL(href()); } catch { url = null; }
      const value = (key, parameter) => ({
        chips: filterChipTexts(key),
        urlParam: url?.searchParams.get(parameter) ?? null
      });
      return {
        location: value('location', 'geoUrn'),
        industry: value('industry', 'industry'),
        company: value('company', 'currentCompany')
      };
    }

    function appliedMatches(actual, expected) {
      const entries = Object.entries(expected ?? {});
      if (!entries.length) return isPeopleResultsUrl(href())
        && Object.values(actual).some((value) => Boolean(value?.urlParam));
      return entries.every(([key, wanted]) => {
        const value = actual[key];
        const normalizedWanted = normalize(wanted);
        return Boolean(value?.urlParam)
          && value.chips.some((chip) => normalize(chip) === normalizedWanted || normalize(chip).includes(normalizedWanted));
      });
    }

    async function applyFilters(input) {
      const step = 'SEARCH_APPLY_FILTERS';
      const stop = safetyStop(step);
      if (stop) return stop;
      const pageStop = ensureSearchResults(step);
      if (pageStop) return pageStop;
      const panels = allFiltersDialogs(document);
      if (!panels.length) return blocked(step, 'ALL_FILTERS_NOT_FOUND');
      if (panels.length !== 1) return blocked(step, 'ANCHOR_NOT_UNIQUE', { candidateCount: panels.length });
      const panel = panels[0];
      const buttons = uniqueVisible([...(panel.querySelectorAll?.('[role="button"], button') ?? [])])
        .filter((node) => /^show(?:\s+[\d,]+)?\s+results|^显示结果|^顯示結果/iu.test(accessibleName(node, document)));
      if (!buttons.length) return blocked(step, 'ALL_FILTERS_NOT_FOUND');
      if (buttons.length !== 1) return blocked(step, 'ANCHOR_NOT_UNIQUE', { candidateCount: buttons.length });
      const beforeUrl = href();
      const beforeResults = resultSnapshot();
      await pace();
      const clickResult = await clickGuarded(buttons[0], (node) => !node.hasAttribute('href') && !navigationAnchor(node), { expectNavigation: true });
      if (clickResult?.blockedReason) return guardFailure(step, clickResult);
      const changed = await waitFor(() => href() !== beforeUrl || resultSnapshot() !== beforeResults, navigationTimeoutMs);
      const afterStop = safetyStop(step);
      if (afterStop) return afterStop;
      if (!changed) return blocked(step, 'NAVIGATION_TIMEOUT', { applied: appliedState() });
      if (href() !== beforeUrl && !isPeopleResultsUrl(href())) return unexpectedNavigation(step, beforeUrl);
      if (allFiltersDialogs(document).length) return blocked(step, 'FILTER_NOT_APPLIED', { applied: appliedState() });
      const applied = appliedState();
      if (!appliedMatches(applied, input?.expect)) return blocked(step, 'FILTER_NOT_APPLIED', { applied });
      return envelope(step, 'OK', null, { applied });
    }

    async function exec(step, input = {}) {
      switch (step) {
        case 'SEARCH_FOCUS_GLOBAL': return focusGlobal();
        case 'SEARCH_TYPE_QUERY': return typeQuery(input);
        case 'SEARCH_SUBMIT': return submit(input);
        case 'SEARCH_SELECT_PEOPLE': return selectPeople();
        case 'SEARCH_OPEN_LOCATIONS': return openLocations();
        case 'SEARCH_TYPE_LOCATION': return typeLocation(input);
        case 'SEARCH_SELECT_LOCATION': return selectLocation(input);
        case 'SEARCH_OPEN_ALL_FILTERS': return openAllFilters();
        case 'SEARCH_SET_INDUSTRY': return setAdvancedFilter('SEARCH_SET_INDUSTRY', input?.industry, 'Industry', INDUSTRY_INPUT_RE, 'INDUSTRY_FILTER_NOT_FOUND', 'industry');
        case 'SEARCH_SET_CURRENT_COMPANY': return setAdvancedFilter('SEARCH_SET_CURRENT_COMPANY', input?.company, 'Current company', COMPANY_INPUT_RE, 'COMPANY_FILTER_NOT_FOUND', 'company');
        case 'SEARCH_APPLY_FILTERS': return applyFilters(input);
        default: return undefined;
      }
    }

    return { exec, envelope, detectPageType };
  }

  const api = Object.freeze({
    STEPS,
    BLOCKED_REASONS,
    createExecutor,
    createSearchOperator: createExecutor,
    authGate,
    detectPageType,
    suggestionsFrom
  });
  root.AivoyaSearch = api;
  root.AivoyaSearchOperator = api;

  const runtime = typeof chrome === 'undefined' ? null : chrome?.runtime;
  if (runtime?.onMessage?.addListener && root.document) {
    const executor = createExecutor({});
    runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== 'AIVOYA_SEARCH_STEP') return undefined;
      executor.exec(message.step, message.input ?? {})
        .then(sendResponse)
        .catch(() => sendResponse({
          ok: false,
          step: message.step ?? 'UNKNOWN',
          status: 'BLOCKED',
          blockedReason: 'NAVIGATION_TIMEOUT',
          pageType: 'UNKNOWN',
          currentUrl: '',
          data: {},
          observedAt: new Date().toISOString()
        }));
      return true;
    });
  }
})(globalThis);
