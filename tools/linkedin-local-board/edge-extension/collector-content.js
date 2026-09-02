/* Aivoya LinkedIn 页面执行层：只读 DOM、只点资料链接与分页按钮、只用后退导航。 */
(function installCollector(root) {
  if (root.__aivoyaCollectorInstalled) return;
  root.__aivoyaCollectorInstalled = true;

  const PACE_MIN_MS = 1500;
  const PACE_MAX_MS = 4000;
  const NAVIGATION_TIMEOUT_MS = 15000;
  const POLL_INTERVAL_MS = 120;

  const STEPS = Object.freeze(['DETECT_PAGE', 'READ_RESULT_CARDS', 'OPEN_PROFILE', 'READ_PROFILE', 'NEXT_RESULTS_PAGE', 'GO_BACK']);

  const NEXT_LABEL_RE = /^(?:next(?:\s+page)?|下一页|下一頁|次へ|다음)$/iu;
  const PROMO_HEADING_RE = /(people you may know|more profiles for you|people also viewed|similar profiles|others named|you might like|recommended for you|promoted|sponsored|你可能认识|你可能認識|更多推荐|相关推荐|其他人也看了|推广|廣告|赞助)/iu;
  const PROMO_TEXT_RE = /(^|\s)(promoted|sponsored|广告|廣告|赞助|推广)(\s|$)/iu;
  const EXPERIENCE_HEADING_RE = /^(experience|experiences|工作经历|工作經歷|经历|經歷|職務経歴|职业经历|경력)$/iu;
  const PRESENT_RE = /(?:\bpresent\b|至今|现在|現在|目前|재직\s*중)/iu;
  const DEGREE_RE = /(?:^|[^\p{L}\p{N}])(1st|2nd|3rd\+|3rd)(?![\p{L}\p{N}])/iu;
  const DEGREE_CJK_RE = /(?:^|[^0-9])([123])\s*度(?:人脉|人脈)?/u;
  const DEGREE_ONLY_RE = /^[·•\s]*(?:•\s*)?(?:1st|2nd|3rd\+?|[123]\s*度(?:人脉|人脈)?)[·•\s]*$/iu;
  const DEGREE_SUFFIX_RE = /[\s·•,，]*(?:1st|2nd|3rd\+?|[123]\s*度(?:人脉|人脈)?)(?:\s*(?:degree|connections?|人脉|人脈))*[\s·•]*$/iu;
  const NOISE_LINE_RE = /^(?:view\s+.*profile|status is (?:offline|online|reachable)|connect|follow|following|message|invite|save|saved|apply|more|…see more|see more|关注|已关注|发消息|建立联系|保存|申请|更多)$/iu;
  const COUNT_LINE_RE = /^(?:\d[\d,.]*\+?\s*(?:mutual\s+)?(?:connections?|followers?|位共同|个共同)|.*\bmutual connections?\b.*|共\s*\d+.*|.*位共同(?:关注|好友).*)$/iu;
  const RATE_LIMIT_RE = /(commercial use limit|you'?ve reached the (?:monthly|weekly|daily) limit|too many requests|try again later|请稍后再试|访问过于频繁|操作过于频繁)/iu;
  const DATE_LINE_RE = /(?:\d{4}|\d+\s*年)/u;

  function clean(value) {
    if (typeof value !== 'string') return null;
    const text = value.replaceAll(/[​-‍﻿]/gu, '').replaceAll(/\s+/gu, ' ').trim();
    return text || null;
  }

  function canonicalProfile(value) {
    try {
      const url = new URL(value, 'https://www.linkedin.com/');
      const match = /^\/in\/([^/%\\]+)\/?$/u.exec(url.pathname);
      if (url.protocol !== 'https:' || !/(^|\.)linkedin\.(?:com|cn)$/u.test(url.hostname) || !match || /%2f|%5c/iu.test(url.pathname)) return null;
      return `https://www.linkedin.com/in/${match[1]}/`;
    } catch { return null; }
  }

  function hasSecurityCheck(document, path) {
    if (path.includes('/checkpoint/') || path.includes('/challenge/')) return true;
    return Boolean(document.querySelector('[data-captcha],[data-checkpoint],[data-security-challenge],iframe[src*="captcha"],#captcha-internal,[id*="challenge"][data-challenge]'));
  }

  function isAuthenticated(document) {
    return Boolean(document.querySelector('nav.global-nav, header.global-nav, [data-test-global-nav-link], a[href*="/feed/"], a[href*="/mynetwork/"], a[href*="/messaging/"]'));
  }

  function detectPageType(document, href) {
    let url;
    try { url = new URL(href); } catch { return 'UNKNOWN'; }
    const path = url.pathname.toLowerCase();
    if (hasSecurityCheck(document, path)) return 'CHECKPOINT';
    if (path.startsWith('/login') || path.startsWith('/uas/login') || path.startsWith('/signup') || path.startsWith('/authwall') || path.startsWith('/m/logout')) return 'LOGIN';
    if (!isAuthenticated(document)) return 'LOGIN';
    if (path.startsWith('/search/results/')) return 'SEARCH_RESULTS';
    if (/^\/in\/[^/]+/u.test(path)) return 'PROFILE';
    if (/^\/(company|school|showcase)\/[^/]+/u.test(path)) return 'COMPANY';
    if (path.startsWith('/feed') || path === '/' || path === '') return 'FEED';
    return 'UNKNOWN';
  }

  function isRateLimited(document) {
    const scope = document.querySelector('main') ?? document.body;
    const text = clean(scope?.textContent)?.slice(0, 4000) ?? '';
    return RATE_LIMIT_RE.test(text);
  }

  /** 叶子文本行：只保留没有带文本的子元素的节点，天然去掉包裹层的重复长串。 */
  function textLines(container, skip) {
    if (!container) return [];
    const lines = [];
    const seen = new Set();
    for (const node of container.querySelectorAll('span, p, div, h1, h2, h3, h4, li, a, time, strong, em')) {
      if (skip && (node === skip || skip.contains(node))) continue;
      if (node.closest('nav, aside, footer, [role="navigation"], [role="complementary"], [role="banner"], [aria-hidden="true"][hidden]')) continue;
      if ([...node.children].some((child) => clean(child.textContent))) continue;
      const text = clean(node.textContent);
      if (!text || text.length > 400 || seen.has(text)) continue;
      seen.add(text);
      lines.push(text);
    }
    return lines;
  }

  function meaningfulLines(lines, fullName) {
    return lines.filter((line) => line !== fullName
      && !DEGREE_ONLY_RE.test(line)
      && !NOISE_LINE_RE.test(line)
      && !COUNT_LINE_RE.test(line)
      && !/^[·•\-–—\s]+$/u.test(line));
  }

  /** 只在短文本行里找人脉度，避免整卡拼接文本把 "3rd+" 截成 "3rd"。 */
  function connectionDegree(lines) {
    for (const line of lines) {
      if (line.length > 60) continue;
      const latin = DEGREE_RE.exec(line);
      if (latin) return latin[1].toLowerCase();
      const cjk = DEGREE_CJK_RE.exec(line);
      if (cjk) return `${cjk[1]}度`;
    }
    return null;
  }

  function headingTrail(element, document) {
    const trail = [];
    let node = element;
    let hops = 0;
    while (node && node !== document.body && hops < 8) {
      const parent = node.parentElement;
      if (!parent) break;
      for (const heading of parent.querySelectorAll(':scope > h1, :scope > h2, :scope > h3, :scope > header, :scope > div > h2, :scope > div > h3, :scope > [role="heading"]')) {
        const text = clean(heading.textContent);
        if (text) trail.push(text);
      }
      const label = clean(parent.getAttribute?.('aria-label'));
      if (label) trail.push(label);
      node = parent;
      hops += 1;
    }
    return trail;
  }

  function isExcludedCard(container, document) {
    if (!container) return true;
    if (container.closest('nav, aside, footer, [role="navigation"], [role="complementary"], [role="banner"]')) return true;
    if (container.closest('[data-ad], [data-is-ad], [data-ad-banner], [data-sponsored], [data-test-ad], [data-aivoya-promo]')) return true;
    const text = clean(container.textContent) ?? '';
    if (PROMO_TEXT_RE.test(text)) return true;
    return headingTrail(container, document).some((heading) => PROMO_HEADING_RE.test(heading));
  }

  function profileUrlsWithin(root) {
    const urls = new Set();
    for (const link of root.querySelectorAll('a[href*="/in/"]')) {
      const url = canonicalProfile(link.href);
      if (url) urls.add(url);
    }
    return urls;
  }

  function cardContainer(anchor) {
    // 旧版结果卡是 li；只有当该 li 确实只属于一个人时才信它。
    const quick = anchor.closest('li, [data-chameleon-result-urn], article');
    if (quick && profileUrlsWithin(quick).size === 1) return quick;
    // 2026-09 新版搜索页（实机确认）：结果卡是哈希类名的 div，无 li/urn 可依。
    // 卡片边界 = 从锚点向上走到「只包含这一个人的 /in/ 链接」的最高祖先；
    // 再往上一层就会混进别人，那一层就是结果列表本身。与标签和 class 无关。
    let node = anchor;
    let candidate = anchor.parentElement;
    while (node.parentElement) {
      const parent = node.parentElement;
      if (!parent || parent.tagName === 'MAIN' || parent.tagName === 'BODY') break;
      if (profileUrlsWithin(parent).size > 1) break;
      candidate = parent;
      node = parent;
    }
    return candidate;
  }

  function stripDegreeSuffix(value) {
    if (!value) return null;
    return clean(value.replace(DEGREE_SUFFIX_RE, ''));
  }

  /**
   * 姓名锚点里常内嵌连接度与无障碍提示（<a>Anna Becker<span>· 2nd</span></a>），
   * 直接取 textContent 会把它们拼进姓名，所以按结构逐层剥离。
   */
  function nameFromAnchor(anchor) {
    const usable = (line) => Boolean(line) && !NOISE_LINE_RE.test(line) && !DEGREE_ONLY_RE.test(line);

    const direct = clean([...anchor.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join(' '));
    if (usable(direct)) return stripDegreeSuffix(direct);

    const inner = textLines(anchor).filter(usable);
    if (inner.length) return stripDegreeSuffix(inner[0]);

    const clone = anchor.cloneNode(true);
    for (const child of [...clone.querySelectorAll('*')]) {
      const text = clean(child.textContent);
      if (text && (DEGREE_ONLY_RE.test(text) || NOISE_LINE_RE.test(text))) child.remove();
    }
    const stripped = stripDegreeSuffix(clean(clone.textContent));
    return usable(stripped) ? stripped : null;
  }

  function readResultCards(document) {
    const main = document.querySelector('main') ?? document.body;
    if (!main) return [];
    const buckets = new Map();
    const order = [];
    for (const anchor of main.querySelectorAll('a[href*="/in/"]')) {
      const profileUrl = canonicalProfile(anchor.href);
      if (!profileUrl) continue;
      const container = cardContainer(anchor);
      if (!container || isExcludedCard(container, document)) continue;
      const parent = container.parentElement ?? main;
      if (!buckets.has(parent)) { buckets.set(parent, []); order.push(parent); }
      const bucket = buckets.get(parent);
      // 同一张卡通常有头像和姓名两个锚点；全部收集，提取时选有可用姓名的那个。
      const existing = bucket.find((entry) => entry.container === container);
      if (existing) { existing.anchors.push(anchor); continue; }
      bucket.push({ container, anchors: [anchor], profileUrl });
    }
    let best = null;
    for (const parent of order) {
      const bucket = buckets.get(parent);
      if (!best || bucket.length > best.length) best = bucket;
    }
    if (!best) return [];
    const cards = [];
    const seen = new Set();
    for (const entry of best) {
      if (seen.has(entry.profileUrl)) continue;
      seen.add(entry.profileUrl);
      const nameAnchor = entry.anchors.find((item) => nameFromAnchor(item)) ?? entry.anchors[0];
      const fullName = nameFromAnchor(nameAnchor);
      const rawLines = textLines(entry.container);
      const lines = meaningfulLines(textLines(entry.container, nameAnchor), fullName);
      cards.push({
        profileUrl: entry.profileUrl,
        fullName,
        headline: lines[0] ?? null,
        location: lines[1] ?? null,
        connectionDegree: connectionDegree(rawLines)
      });
    }
    return cards;
  }

  function experienceSection(main) {
    const detail = main.querySelector('a[href*="/details/experience"]');
    const fromDetail = detail?.closest('section, [data-view-name], div[id]') ?? null;
    if (fromDetail && fromDetail.querySelector('li')) return fromDetail;
    for (const heading of main.querySelectorAll('h2, h3, [role="heading"], #experience')) {
      const text = clean(heading.textContent) ?? clean(heading.getAttribute?.('aria-label'));
      if (!text || !EXPERIENCE_HEADING_RE.test(text)) continue;
      let node = heading;
      let hops = 0;
      while (node && hops < 6) {
        if (node.querySelector?.('li')) return node;
        node = node.parentElement;
        hops += 1;
      }
    }
    const anchor = main.querySelector('#experience, [id="experience"], section[data-section="experience"]');
    if (anchor) {
      let node = anchor;
      let hops = 0;
      while (node && hops < 6) {
        if (node.querySelector?.('li')) return node;
        node = node.parentElement;
        hops += 1;
      }
    }
    return fromDetail;
  }

  function topExperienceEntry(section) {
    if (!section) return null;
    const items = [...section.querySelectorAll('li')].filter((item) => !item.parentElement?.closest('li'));
    return items[0] ?? null;
  }

  function readProfile(document, href) {
    const main = document.querySelector('main') ?? document.body;
    const evidence = [];
    const sourceUrl = canonicalProfile(href) ?? href;
    const record = (field, excerpt) => { if (excerpt) evidence.push({ field, excerpt: excerpt.slice(0, 200), sourceUrl }); };

    const titleName = clean(document.title?.replace(/\s*[|｜]\s*LinkedIn.*$/iu, ''));
    const heading = [...main.querySelectorAll('h1, h2')].find((node) => clean(node.textContent) === titleName) ?? main.querySelector('h1');
    const fullName = clean(heading?.textContent) ?? titleName;

    let nameBlock = heading;
    while (nameBlock?.parentElement && clean(nameBlock.parentElement.textContent) === fullName) nameBlock = nameBlock.parentElement;
    const infoRoot = nameBlock?.parentElement ?? null;
    const directParagraphs = [...(infoRoot?.children ?? [])].filter((node) => node.tagName === 'P');

    const headline = clean(main.querySelector('.text-body-medium.break-words, [data-generated-suggestion-target]')?.textContent)
      ?? clean(directParagraphs[0]?.textContent);

    const contactLink = infoRoot?.querySelector('a[href*="/overlay/contact-info/"]') ?? null;
    const locationContainer = contactLink?.closest('div') ?? null;
    const nearContact = locationContainer
      ? clean(locationContainer.textContent?.replace(contactLink.textContent ?? '', '')?.replace(/[\s·]+$/gu, ''))
      : null;
    const location = clean(main.querySelector('.text-body-small.inline.t-black--light.break-words')?.textContent) ?? nearContact;

    const section = experienceSection(main);
    const entry = topExperienceEntry(section);
    const entryLines = entry ? meaningfulLines(textLines(entry), fullName) : [];
    const currentTitle = entryLines[0] ?? null;
    const rawCompany = entryLines[1] ?? null;
    const currentCompany = rawCompany ? clean(rawCompany.split(/\s+[·•]\s+/u)[0]) : null;
    const dateLines = entryLines.filter((line) => DATE_LINE_RE.test(line));
    const presentLine = dateLines.find((line) => PRESENT_RE.test(line)) ?? null;
    const presentConfirmed = Boolean(presentLine);

    record('fullName', fullName);
    record('headline', headline);
    record('location', location);
    record('currentTitle', currentTitle);
    record('currentCompany', rawCompany);
    record('presentConfirmed', presentLine);

    return {
      profileUrl: sourceUrl,
      fullName: fullName ?? null,
      headline: headline ?? null,
      currentTitle,
      currentCompany,
      location: location ?? null,
      presentConfirmed,
      evidence
    };
  }

  function findNextButtons(document) {
    const main = document.querySelector('main') ?? document.body;
    if (!main) return [];
    const found = [];
    for (const node of main.querySelectorAll('button, a[role="button"]')) {
      const label = clean(node.getAttribute('aria-label')) ?? clean(node.textContent);
      if (!label || !NEXT_LABEL_RE.test(label)) continue;
      if (node.closest('nav, aside, footer, [role="complementary"]') && !node.closest('[aria-label*="Pagination" i], [class*="pagination" i]')) continue;
      found.push(node);
    }
    return found;
  }

  function isDisabled(node) {
    return Boolean(node.disabled) || node.getAttribute('aria-disabled') === 'true' || node.hasAttribute('disabled');
  }

  function createCollector(env = {}) {
    const document = env.document ?? root.document;
    const location = env.location ?? root.location;
    const history = env.history ?? root.history;
    const random = env.random ?? Math.random;
    const clock = env.clock ?? (() => Date.now());
    const stamp = env.stamp ?? (() => new Date().toISOString());
    const sleep = env.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const navigationTimeoutMs = env.navigationTimeoutMs ?? NAVIGATION_TIMEOUT_MS;

    const href = () => { try { return location.href; } catch { return ''; } };

    function envelope(step, status, blockedReason, data) {
      const currentUrl = href();
      return {
        ok: status !== 'BLOCKED',
        step,
        status,
        blockedReason: blockedReason ?? null,
        pageType: detectPageType(document, currentUrl),
        currentUrl,
        data: data ?? {},
        observedAt: stamp()
      };
    }

    const blocked = (step, reason, data) => envelope(step, 'BLOCKED', reason, data);

    function guard(step, allowed) {
      const pageType = detectPageType(document, href());
      if (pageType === 'CHECKPOINT') return blocked(step, 'SECURITY_CHECK', { pageType, loggedIn: false });
      if (pageType === 'LOGIN') return blocked(step, 'LOGIN_REQUIRED', { pageType, loggedIn: false });
      if (isRateLimited(document)) return blocked(step, 'RATE_LIMITED', { pageType, loggedIn: true });
      if (allowed && !allowed.includes(pageType)) return blocked(step, 'PAGE_TYPE_MISMATCH', { pageType, loggedIn: true });
      return null;
    }

    async function pace() {
      const span = PACE_MAX_MS - PACE_MIN_MS;
      await sleep(Math.round(PACE_MIN_MS + (random() * span)));
    }

    async function waitFor(predicate) {
      const started = clock();
      for (;;) {
        try { if (predicate()) return true; } catch { /* 页面切换中 */ }
        if (clock() - started >= navigationTimeoutMs) return false;
        await sleep(POLL_INTERVAL_MS);
      }
    }

    /* 唯一允许的点击入口：只接受 /in/ 资料锚点与分页按钮，其余一律抛错。 */
    function clickProfileAnchor(anchor) {
      if (!anchor || anchor.tagName !== 'A' || !canonicalProfile(anchor.href)) throw new Error('AIVOYA_UNSAFE_CLICK');
      anchor.click();
    }

    function clickPagerButton(button) {
      const label = clean(button.getAttribute('aria-label')) ?? clean(button.textContent);
      if (!label || !NEXT_LABEL_RE.test(label) || isDisabled(button)) throw new Error('AIVOYA_UNSAFE_CLICK');
      button.click();
    }

    async function detectPage() {
      const currentUrl = href();
      const pageType = detectPageType(document, currentUrl);
      const loggedIn = pageType !== 'LOGIN' && pageType !== 'CHECKPOINT' && isAuthenticated(document);
      if (pageType === 'CHECKPOINT') return blocked('DETECT_PAGE', 'SECURITY_CHECK', { pageType, loggedIn: false });
      if (pageType === 'LOGIN') return blocked('DETECT_PAGE', 'LOGIN_REQUIRED', { pageType, loggedIn: false });
      return envelope('DETECT_PAGE', 'OK', null, { pageType, loggedIn });
    }

    async function readCards() {
      const stop = guard('READ_RESULT_CARDS', ['SEARCH_RESULTS']);
      if (stop) return stop;
      return envelope('READ_RESULT_CARDS', 'OK', null, { cards: readResultCards(document) });
    }

    async function openProfile(input) {
      const stop = guard('OPEN_PROFILE');
      if (stop) return stop;
      const target = canonicalProfile(input?.profileUrl);
      if (!target) return blocked('OPEN_PROFILE', 'ANCHOR_NOT_FOUND', { profileUrl: null });
      if (canonicalProfile(href()) === target) return envelope('OPEN_PROFILE', 'OK', null, { profileUrl: target });

      /* 只走「在结果卡上真实点击」这一条路；没有锚点就放弃，绝不用 URL 跳转。 */
      const scope = document.querySelector('main') ?? document.body;
      const matches = [...(scope?.querySelectorAll('a[href*="/in/"]') ?? [])]
        .filter((node) => canonicalProfile(node.href) === target && !isExcludedCard(cardContainer(node), document));
      if (!matches.length) return blocked('OPEN_PROFILE', 'ANCHOR_NOT_FOUND', { profileUrl: target });
      const containers = [...new Set(matches.map((node) => cardContainer(node)))];
      if (containers.length > 1) return blocked('OPEN_PROFILE', 'ANCHOR_NOT_UNIQUE', { profileUrl: target });
      const anchor = matches.find((node) => clean(node.textContent)) ?? matches[0];

      if (typeof anchor.scrollIntoView === 'function') anchor.scrollIntoView({ block: 'center' });
      await pace();
      clickProfileAnchor(anchor);

      const arrived = await waitFor(() => {
        const current = href();
        if (hasSecurityCheck(document, new URL(current, 'https://www.linkedin.com/').pathname.toLowerCase())) return true;
        return canonicalProfile(current) === target && Boolean((document.querySelector('main') ?? document.body)?.querySelector('h1'));
      });
      if (!arrived) return blocked('OPEN_PROFILE', 'NAVIGATION_TIMEOUT', { profileUrl: target });
      if (detectPageType(document, href()) === 'CHECKPOINT') return blocked('OPEN_PROFILE', 'SECURITY_CHECK', { profileUrl: target });
      return envelope('OPEN_PROFILE', 'OK', null, { profileUrl: target });
    }

    async function readProfileStep() {
      const stop = guard('READ_PROFILE', ['PROFILE']);
      if (stop) return stop;
      return envelope('READ_PROFILE', 'OK', null, readProfile(document, href()));
    }

    async function nextResultsPage() {
      const stop = guard('NEXT_RESULTS_PAGE', ['SEARCH_RESULTS']);
      if (stop) return stop;
      const buttons = findNextButtons(document);
      const usable = buttons.filter((button) => !isDisabled(button));
      if (!buttons.length || !usable.length) return envelope('NEXT_RESULTS_PAGE', 'NO_MORE', null, { hasNext: false });
      if (usable.length > 1) return blocked('NEXT_RESULTS_PAGE', 'ANCHOR_NOT_UNIQUE', { hasNext: true });

      const before = readResultCards(document).map((card) => card.profileUrl).join('|');
      const urlBefore = href();
      await pace();
      clickPagerButton(usable[0]);
      const advanced = await waitFor(() => {
        if (href() !== urlBefore) return true;
        const after = readResultCards(document).map((card) => card.profileUrl).join('|');
        return Boolean(after) && after !== before;
      });
      if (!advanced) return blocked('NEXT_RESULTS_PAGE', 'NAVIGATION_TIMEOUT', { hasNext: true });
      if (detectPageType(document, href()) === 'CHECKPOINT') return blocked('NEXT_RESULTS_PAGE', 'SECURITY_CHECK', { hasNext: true });
      return envelope('NEXT_RESULTS_PAGE', 'OK', null, { hasNext: true });
    }

    async function goBack() {
      const stop = guard('GO_BACK');
      if (stop) return stop;
      const urlBefore = href();
      await pace();
      if (typeof history?.back !== 'function') return blocked('GO_BACK', 'NAVIGATION_TIMEOUT', { currentUrl: urlBefore });
      history.back();
      const returned = await waitFor(() => href() !== urlBefore && detectPageType(document, href()) === 'SEARCH_RESULTS');
      if (!returned) return blocked('GO_BACK', 'NAVIGATION_TIMEOUT', { currentUrl: href() });
      return envelope('GO_BACK', 'OK', null, { currentUrl: href() });
    }

    async function exec(step, input) {
      switch (step) {
        case 'DETECT_PAGE': return detectPage();
        case 'READ_RESULT_CARDS': return readCards();
        case 'OPEN_PROFILE': return openProfile(input);
        case 'READ_PROFILE': return readProfileStep();
        case 'NEXT_RESULTS_PAGE': return nextResultsPage();
        case 'GO_BACK': return goBack();
        default: return blocked(step ?? 'UNKNOWN', 'PAGE_TYPE_MISMATCH', {});
      }
    }

    return { exec, envelope, clickProfileAnchor, clickPagerButton };
  }

  root.AivoyaCollector = Object.freeze({ STEPS, createCollector, canonicalProfile, detectPageType, readResultCards, readProfile });

  const runtime = typeof chrome === 'undefined' ? null : chrome?.runtime;
  if (runtime?.onMessage?.addListener && root.document) {
    const collector = createCollector({});
    runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== 'AIVOYA_EXEC_STEP') return undefined;
      collector.exec(message.step, message.input ?? {})
        .then(sendResponse)
        .catch((error) => sendResponse({
          ok: false,
          step: message.step ?? 'UNKNOWN',
          status: 'BLOCKED',
          blockedReason: String(error?.message ?? '').includes('AIVOYA_UNSAFE_CLICK') ? 'ANCHOR_NOT_FOUND' : 'NAVIGATION_TIMEOUT',
          pageType: 'UNKNOWN',
          currentUrl: '',
          data: {},
          observedAt: new Date().toISOString()
        }));
      return true;
    });
  }
})(globalThis);
