/*
 * Aivoya LinkedIn search operator execution layer.
 *
 * blockedReason union:
 * LOGIN_REQUIRED | ANCHOR_NOT_FOUND | ANCHOR_NOT_UNIQUE |
 * INPUT_NOT_EDITABLE | VALUE_NOT_REFLECTED | SUBMIT_NOT_CONFIRMED |
 * NAVIGATION_TIMEOUT | RATE_LIMITED | SECURITY_CHECK |
 * PEOPLE_FILTER_NOT_FOUND | PAGE_TYPE_MISMATCH |
 * LOCATIONS_FILTER_NOT_FOUND | LOCATION_INPUT_NOT_FOUND |
 * TYPEAHEAD_EMPTY | TYPEAHEAD_AMBIGUOUS | SELECTION_NOT_REFLECTED
 *
 * This file intentionally does not import collector-content.js.  It owns only
 * the seven search steps and answers only AIVOYA_SEARCH_STEP messages.
 */
(function installSearchOperator(root) {
  if (root.__aivoyaSearchOperatorInstalled) return;
  root.__aivoyaSearchOperatorInstalled = true;

  const PACE_MIN_MS = 1500;
  const PACE_MAX_MS = 4000;
  const TYPEAHEAD_MIN_MS = 800;
  const TYPEAHEAD_MAX_MS = 1500;
  const NAVIGATION_TIMEOUT_MS = 15000;
  const POLL_INTERVAL_MS = 120;

  const STEPS = Object.freeze([
    'SEARCH_FOCUS_GLOBAL',
    'SEARCH_TYPE_QUERY',
    'SEARCH_SUBMIT',
    'SEARCH_SELECT_PEOPLE',
    'SEARCH_OPEN_LOCATIONS',
    'SEARCH_TYPE_LOCATION',
    'SEARCH_SELECT_LOCATION'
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
    'PEOPLE_FILTER_NOT_FOUND',
    'PAGE_TYPE_MISMATCH',
    'LOCATIONS_FILTER_NOT_FOUND',
    'LOCATION_INPUT_NOT_FOUND',
    'TYPEAHEAD_EMPTY',
    'TYPEAHEAD_AMBIGUOUS',
    'SELECTION_NOT_REFLECTED'
  ]);

  const RATE_LIMIT_RE = /(commercial\s+use\s+limit|you'?ve\s+reached\s+(?:the\s+)?(?:monthly|weekly|daily)?\s*limit|too\s+many\s+requests|try\s+again\s+later|访问过于频繁|操作过于频繁|请稍后再试)/iu;
  const CAPTCHA_RE = /(captcha|verify\s+(?:you'?re|that\s+you\s+are)\s+human|security\s+check|challenge)/iu;
  const SEARCH_NAME_RE = /search|搜索|搜尋|検索|검색/iu;
  const LOCATION_INPUT_RE = /^(?:add\s+(?:a\s+)?location|add\s+a\s+country\/?region|filter\s+by\s+location|添加地点|新增地點)/iu;
  const SEE_ALL_RE = /^(?:see\s+all|view\s+all|查看全部|查看全部结果|顯示全部)$/iu;
  const NO_RESULTS_RE = /^(?:no\s+results?|没有结果|沒有結果|无结果)$/iu;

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
    if (document?.querySelector?.('[data-captcha], [data-sitekey], [data-checkpoint], [data-security-challenge], iframe[src*="captcha" i]')) return true;
    const scope = document?.querySelector?.('main') ?? document?.body;
    return CAPTCHA_RE.test(clean(scope?.textContent)?.slice(0, 5000) ?? '');
  }

  function isRateLimited(document) {
    const scope = document?.querySelector?.('main') ?? document?.body;
    return RATE_LIMIT_RE.test(clean(scope?.textContent)?.slice(0, 5000) ?? '');
  }

  function isAuthenticated(document) {
    // 结果页/资料页的非导航 href 可能被 LinkedIn 改写为当前 URL；身份只看
    // 导航语义，不把任意 a[href] 当作登录或页面类型证据。
    return Boolean(document?.querySelector?.(
      'nav.global-nav, header.global-nav, [role="navigation"], [data-test-global-nav-link]'
    ));
  }

  function hasPeopleRadio(document) {
    return [...(document?.querySelectorAll?.('[role="radio"]') ?? [])]
      .some((node) => nodeVisible(node) && normalize(accessibleName(node, document)) === 'people');
  }

  function detectPageType(document, href) {
    let url;
    try { url = new URL(href); } catch { return 'UNKNOWN'; }
    const path = url.pathname.toLowerCase();
    if (hasSecurityCheck(document, path)) return 'CHECKPOINT';
    if (path.startsWith('/login') || path.startsWith('/uas/login') || path.startsWith('/signup') || path.startsWith('/authwall') || path.startsWith('/m/logout')) return 'LOGIN';
    if (!isAuthenticated(document)) return 'LOGIN';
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

  function locationInputs(document) {
    const dialogs = locationDialogs(document);
    const scopes = dialogs.length ? dialogs : [];
    const found = [];
    for (const scope of scopes) {
      for (const input of scope.querySelectorAll('input[placeholder]')) {
        const placeholder = clean(input.getAttribute('placeholder')) ?? '';
        if (LOCATION_INPUT_RE.test(placeholder)) found.push(input);
      }
    }
    return uniqueVisible(found);
  }

  function resultBodyLoaded(document) {
    const main = document?.querySelector?.('main');
    if (!main || !nodeVisible(main)) return false;
    return Boolean(main.querySelector('[role="radiogroup"], [role="radio"], ul, article, [role="list"]'));
  }

  function suggestionsFrom(document) {
    const dialogs = locationDialogs(document);
    const scopes = dialogs.length ? dialogs : [];
    const entries = [];
    for (const scope of scopes) {
      entries.push(...scope.querySelectorAll('[role="option"], [role="checkbox"], input[type="checkbox"], label'));
    }
    const output = [];
    const seen = new Set();
    for (const node of uniqueVisible(entries)) {
      if (node.matches?.('label') && node.querySelector?.('input:not([type="checkbox"])')) continue;
      let text = accessibleName(node, document);
      if (node.matches?.('input[type="checkbox"]')) {
        const label = node.labels?.[0] ?? node.closest?.('label');
        text = accessibleName(label, document);
      }
      text = clean(text);
      if (!text || SEE_ALL_RE.test(text) || NO_RESULTS_RE.test(text)) continue;
      const key = normalize(text);
      if (seen.has(key)) continue;
      seen.add(key);
      output.push(text);
    }
    return output;
  }

  function suggestionTargets(document, wanted) {
    const dialogs = locationDialogs(document);
    const scopes = dialogs.length ? dialogs : [];
    const found = [];
    for (const scope of scopes) {
      for (const node of scope.querySelectorAll('[role="option"], [role="checkbox"], input[type="checkbox"], label')) {
        if (!nodeVisible(node)) continue;
        let text = accessibleName(node, document);
        let target = node;
        if (node.matches?.('input[type="checkbox"]')) {
          const label = node.labels?.[0] ?? node.closest?.('label');
          text = accessibleName(label, document);
          target = label ?? node;
        }
        if (normalize(text) === normalize(wanted)) found.push(target);
      }
    }
    return [...new Set(found)];
  }

  function selectionReflected(document, selected) {
    const wanted = normalize(selected);
    for (const node of uniqueVisible([
      ...(document?.querySelectorAll?.('[role="dialog"] [role="option"], [role="dialog"] [role="checkbox"], [role="dialog"] input[type="checkbox"], [role="dialog"] [aria-label]') ?? [])
    ])) {
      const name = normalize(accessibleName(node, document));
      const selectedState = node.getAttribute?.('aria-selected') === 'true'
        || node.getAttribute?.('aria-checked') === 'true'
        || node.checked === true;
      if (selectedState && name.includes(wanted)) return true;
      if (name.includes(wanted) && /(selected|remove|included|已选择|已選取)/iu.test(name)) return true;
    }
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
    let focusedInput = null;

    const href = () => currentUrl(location, document);
    const envelope = (step, status, blockedReason, data = {}) => ({
      ok: status !== 'BLOCKED',
      step,
      status,
      blockedReason: blockedReason ?? null,
      pageType: detectPageType(document, href()),
      currentUrl: href(),
      data,
      observedAt: stamp()
    });
    const blocked = (step, reason, data = {}) => envelope(step, 'BLOCKED', reason, data);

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

    async function focusGlobal() {
      const stop = safetyStop('SEARCH_FOCUS_GLOBAL');
      if (stop) return stop;
      const input = findUniqueGlobal('SEARCH_FOCUS_GLOBAL');
      if (input?.ok === false) return input;
      if (input.disabled || input.readOnly || input.getAttribute('aria-disabled') === 'true') return blocked('SEARCH_FOCUS_GLOBAL', 'ANCHOR_NOT_FOUND');
      await pace();
      input.focus();
      focusedInput = input;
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
      const typed = typeWithRealEvents(target, query, document);
      await pace(TYPEAHEAD_MIN_MS, TYPEAHEAD_MAX_MS);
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
      const arrived = await waitFor(() => {
        const next = href();
        const nextPage = detectPageType(document, next);
        if (nextPage === 'CHECKPOINT' || hasSecurityCheck(document, next)) return true;
        if (isRateLimited(document)) return true;
        const path = (() => { try { return new URL(next).pathname; } catch { return ''; } })();
        const syntheticSearch = path.endsWith('/search.html') && resultBodyLoaded(document);
        return (path.startsWith('/search/results/') || syntheticSearch) && next !== before && resultBodyLoaded(document);
      });
      const afterStop = safetyStop('SEARCH_SUBMIT');
      if (afterStop) return afterStop;
      if (!arrived) return blocked('SEARCH_SUBMIT', 'NAVIGATION_TIMEOUT', { submittedQuery: query });
      const nextPage = detectPageType(document, href());
      const path = (() => { try { return new URL(href()).pathname; } catch { return ''; } })();
      const syntheticSearch = path.endsWith('/search.html') && resultBodyLoaded(document);
      if (nextPage !== 'SEARCH_RESULTS' || (!path.startsWith('/search/results/') && !syntheticSearch)) return blocked('SEARCH_SUBMIT', 'SUBMIT_NOT_CONFIRMED', { submittedQuery: query });
      return envelope('SEARCH_SUBMIT', 'OK', null, { submittedQuery: query });
    }

    async function selectPeople() {
      const stop = safetyStop('SEARCH_SELECT_PEOPLE');
      if (stop) return stop;
      if (detectPageType(document, href()) !== 'SEARCH_RESULTS') return blocked('SEARCH_SELECT_PEOPLE', 'PAGE_TYPE_MISMATCH');
      const candidates = uniqueVisible([...(document?.querySelectorAll?.('[role="radio"]') ?? [])])
        .filter((node) => normalize(accessibleName(node, document)) === 'people');
      if (!candidates.length) return blocked('SEARCH_SELECT_PEOPLE', 'PEOPLE_FILTER_NOT_FOUND');
      if (candidates.length !== 1) return blocked('SEARCH_SELECT_PEOPLE', 'ANCHOR_NOT_UNIQUE', { candidateCount: candidates.length });
      await pace();
      candidates[0].click();
      const selected = await waitFor(() => candidates[0].getAttribute('aria-checked') === 'true'
        || candidates[0].getAttribute('aria-pressed') === 'true'
        || (() => { try { return new URL(href()).pathname.includes('/search/results/people/'); } catch { return false; } })(), 3000);
      if (!selected) return blocked('SEARCH_SELECT_PEOPLE', 'PEOPLE_FILTER_NOT_FOUND');
      return envelope('SEARCH_SELECT_PEOPLE', 'OK', null, { selected: 'People' });
    }

    async function openLocations() {
      const stop = safetyStop('SEARCH_OPEN_LOCATIONS');
      if (stop) return stop;
      if (detectPageType(document, href()) !== 'SEARCH_RESULTS') return blocked('SEARCH_OPEN_LOCATIONS', 'LOCATIONS_FILTER_NOT_FOUND');
      const candidates = uniqueVisible([
        ...(document?.querySelectorAll?.('button[aria-label], button') ?? [])
      ]).filter((node) => {
        const name = normalize(accessibleName(node, document));
        return /^locations(?:\s+filter)?$/iu.test(name) || /locations\s+filter/iu.test(name);
      });
      if (!candidates.length) return blocked('SEARCH_OPEN_LOCATIONS', 'LOCATIONS_FILTER_NOT_FOUND');
      if (candidates.length !== 1) return blocked('SEARCH_OPEN_LOCATIONS', 'ANCHOR_NOT_UNIQUE', { candidateCount: candidates.length });
      await pace();
      candidates[0].click();
      const opened = await waitFor(() => locationInputs(document).length > 0, 3000);
      if (!opened) return blocked('SEARCH_OPEN_LOCATIONS', 'LOCATIONS_FILTER_NOT_FOUND');
      return envelope('SEARCH_OPEN_LOCATIONS', 'OK', null, { filter: 'Locations', opened: true });
    }

    async function typeLocation(input) {
      const locationQuery = clean(input?.location);
      const stop = safetyStop('SEARCH_TYPE_LOCATION');
      if (stop) return stop;
      if (detectPageType(document, href()) !== 'SEARCH_RESULTS') return blocked('SEARCH_TYPE_LOCATION', 'LOCATION_INPUT_NOT_FOUND');
      const candidates = locationInputs(document);
      if (!candidates.length) return blocked('SEARCH_TYPE_LOCATION', 'LOCATION_INPUT_NOT_FOUND');
      if (candidates.length !== 1) return blocked('SEARCH_TYPE_LOCATION', 'LOCATION_INPUT_NOT_FOUND', { candidateCount: candidates.length });
      if (!locationQuery || !typeWithRealEvents(candidates[0], locationQuery, document)) return blocked('SEARCH_TYPE_LOCATION', 'TYPEAHEAD_EMPTY', { locationQuery: locationQuery ?? '', suggestions: [] });
      await pace(TYPEAHEAD_MIN_MS, TYPEAHEAD_MAX_MS);
      if (candidates[0].value !== locationQuery) return blocked('SEARCH_TYPE_LOCATION', 'TYPEAHEAD_EMPTY', { locationQuery, suggestions: suggestionsFrom(document) });
      const suggestions = suggestionsFrom(document);
      if (!suggestions.length) return blocked('SEARCH_TYPE_LOCATION', 'TYPEAHEAD_EMPTY', { locationQuery, suggestions });
      return envelope('SEARCH_TYPE_LOCATION', 'OK', null, { locationQuery, suggestions });
    }

    async function selectLocation(input) {
      const locationQuery = clean(input?.location);
      const provided = Array.isArray(input?.suggestions) ? input.suggestions.map(clean).filter(Boolean) : [];
      const suggestions = provided.length ? provided : suggestionsFrom(document);
      const uniqueSuggestions = [...new Set(suggestions)];
      if (!uniqueSuggestions.length) return blocked('SEARCH_SELECT_LOCATION', 'TYPEAHEAD_EMPTY', { suggestions: uniqueSuggestions });
      const exact = uniqueSuggestions.filter((suggestion) => normalize(suggestion) === normalize(locationQuery));
      let selected = null;
      let selectionBasis = null;
      if (exact.length === 1) {
        selected = exact[0];
        selectionBasis = 'ONE_EXACT_MATCH';
      } else if (uniqueSuggestions.length === 1) {
        selected = uniqueSuggestions[0];
        selectionBasis = 'ONE_CANDIDATE';
      } else {
        return blocked('SEARCH_SELECT_LOCATION', 'TYPEAHEAD_AMBIGUOUS', { suggestions: uniqueSuggestions });
      }
      const targets = suggestionTargets(document, selected);
      if (targets.length !== 1) return blocked('SEARCH_SELECT_LOCATION', 'SELECTION_NOT_REFLECTED', { suggestions: uniqueSuggestions });
      await pace();
      targets[0].click();
      const reflected = await waitFor(() => selectionReflected(document, selected), 3000);
      if (!reflected) return blocked('SEARCH_SELECT_LOCATION', 'SELECTION_NOT_REFLECTED', { suggestions: uniqueSuggestions });
      return envelope('SEARCH_SELECT_LOCATION', 'OK', null, { selectedLocation: selected, selectionBasis });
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
