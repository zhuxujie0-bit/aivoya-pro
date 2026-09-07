/* Aivoya LinkedIn 页面执行层：只读 DOM、只点资料链接/分页按钮/展开控件/Contact info 入口，只用后退导航。 */
/**
 * blockedReason 联合类型：null | SECURITY_CHECK | LOGIN_REQUIRED | RATE_LIMITED |
 * PAGE_TYPE_MISMATCH | ANCHOR_NOT_FOUND | ANCHOR_NOT_UNIQUE | NAVIGATION_TIMEOUT |
 * UNEXPECTED_NAVIGATION | CONTENT_NOT_READY | TAB_NOT_VISIBLE | SCROLL_CONTAINER_DETACHED |
 * SCROLL_INEFFECTIVE | PARSE_FAILED | NO_ACCESSIBLE_PROFILES | NOT_READY
 */
(function installCollector(root) {
  if (root.__aivoyaCollectorInstalled) return;
  root.__aivoyaCollectorInstalled = true;

  const PACE_MIN_MS = 1500;
  const PACE_MAX_MS = 4000;
  const SCROLL_PACE_MIN_MS = 350;
  const SCROLL_PACE_MAX_MS = 900;
  const SCROLL_FRAME_MIN_PX = 80;
  const SCROLL_FRAME_MAX_PX = 140;
  const SCROLL_FRAME_MIN_MS = 16;
  const SCROLL_FRAME_MAX_MS = 40;
  const PAGE_LANDING_WAIT_MIN_MS = 1200;
  const PAGE_LANDING_WAIT_MAX_MS = 3500;
  const READY_GATE_TIMEOUT_MS = 15000;
  const READY_GATE_SAMPLE_INTERVAL_MS = 600;
  /** 结果页就绪的保守阈值；骨架屏未有真机测量，取明显低于已取证页 2688 字符的 20。 */
  const RESULTS_READY_TEXT_THRESHOLD = 20;
  const NAVIGATION_TIMEOUT_MS = 15000;
  const OVERLAY_TIMEOUT_MS = 8000;
  const POLL_INTERVAL_MS = 120;
  /** 窗口从最小化恢复后，页面变成 visible 的确认窗口。真机实测约 435 毫秒，这里留四倍余量。 */
  const VISIBILITY_SETTLE_TIMEOUT_MS = 2000;
  const MAX_SCROLL_STEPS = 14;
  const LAZY_LOAD_BUDGET_MS = 30000;
  const SCROLL_STABLE_LIMIT = 2;
  const BOTTOM_DWELL_INTERVAL_MS = 800;
  const BOTTOM_DWELL_STABLE_ROUNDS = 3;
  const MAX_DWELL_ROUNDS = 12;
  /** 搜索结果页懒加载预滚：一页 10 人通常 2-3 步就够，8 步是硬上限，不是期望值。 */
  const MAX_SEARCH_SCROLL_STEPS = 8;
  const MAX_EXPERIENCE_ENTRIES = 15;
  const MAX_EDUCATION_ENTRIES = 10;
  const MAX_SKILLS = 50;
  const MAX_TOP_SKILLS = 15;
  const MAX_SECTION_LINES = 30;
  const MAX_ACTIVITY_POSTS = 5;
  const MAX_SEE_MORE_PER_ACTIVITY_POST = 1;
  const ABOUT_TEXT_MAX_CHARS = 600;
  const CONTACT_ROWS_TIMEOUT_MS = 8000;
  const STEP_TIMEOUT_MS = 45000;
  const BUSY_WAIT_MAX_MS = 800;
  const LONG_WAIT_POLL_MS = 250;
  const HEARTBEAT_INTERVAL_MS = 5000;

  const STEPS = Object.freeze(['DETECT_PAGE', 'READ_RESULT_CARDS', 'OPEN_PROFILE', 'READ_PROFILE', 'NEXT_RESULTS_PAGE', 'GO_BACK']);

  const NEXT_LABEL_RE = /^(?:next(?:\s+page)?|下一页|下一頁|次へ|다음)$/iu;
  const PROMO_HEADING_RE = /(people you may know|more profiles for you|people also viewed|similar profiles|others named|you might like|recommended for you|promoted|sponsored|你可能认识|你可能認識|更多推荐|相关推荐|其他人也看了|推广|廣告|赞助)/iu;
  const PROMO_TEXT_RE = /(^|\s)(promoted|sponsored|广告|廣告|赞助|推广)(\s|$)/iu;
  /* 标题允许尾随计数后缀：真实页面的技能标题是 "Skills (12)"，严格 ^skills$ 会失配（实机踩过）。 */
  const EXPERIENCE_HEADING_RE = /^(experience|experiences|工作经历|工作經歷|经历|經歷|職務経歴|职业经历|경력)\s*(?:\(\d+\))?$/iu;
  const EDUCATION_HEADING_RE = /^(education|教育经历|教育經歷|学历|學歷)\s*(?:\(\d+\))?$/iu;
  const SKILLS_HEADING_RE = /^(skills|技能)\s*(?:\(\d+\))?$/iu;
  const ABOUT_HEADING_RE = /^(about|关于|關於|概要|소개)$/iu;
  const ACTIVITY_HEADING_RE = /^(activity|动态|動態|アクティビティ|활동)$/iu;
  const CONTACT_HEADING_RE = /^(contact info|联系方式|聯絡資訊|連絡先|연락처)$/iu;
  const TOPSKILLS_LABEL_RE = /^(top skills|热门技能|熱門技能)$/iu;
  const WEBSITE_LABEL_RE = /^(?:website|websites|website\(s\)|个人网站|網站|网站)$/iu;
  const EMAIL_LABEL_RE = /^(?:email|电子邮件|電子郵件)$/iu;
  const PHONE_LABEL_RE = /^(?:phone|电话|電話)$/iu;
  const PROFILE_LABEL_RE = /^(?:your\s+profile|.+[’']s\s+profile|profile|个人资料|个人档案|个人檔案)$/iu;
  const BIRTHDAY_LABEL_RE = /^(?:birthday|生日)$/iu;
  const CONNECTED_LABEL_RE = /^(?:connected|connected\s+on|已连接|已連接|已连接于|已連接於)$/iu;
  const IM_LABEL_RE = /^(?:instant\s+messenger|im|即时通讯|即時通訊|即时通讯工具|即時通訊工具)$/iu;
  const SOCIAL_LABEL_RE = /^(?:twitter|x|facebook|instagram|github|youtube|tiktok)$/iu;
  const CONTACT_ROW_LABEL_RE = new RegExp(`^(?:${WEBSITE_LABEL_RE.source.slice(1, -1)}|${EMAIL_LABEL_RE.source.slice(1, -1)}|${PHONE_LABEL_RE.source.slice(1, -1)}|${PROFILE_LABEL_RE.source.slice(1, -1)}|${BIRTHDAY_LABEL_RE.source.slice(1, -1)}|${CONNECTED_LABEL_RE.source.slice(1, -1)}|${IM_LABEL_RE.source.slice(1, -1)}|${SOCIAL_LABEL_RE.source.slice(1, -1)})$`, 'iu');
  const SEE_MORE_RE = /^(?:…\s*more|see more|show more|查看更多|显示更多|展开|更多|もっと見る|더\s*보기)$/iu;
  const CLOSE_LABEL_RE = /^(?:dismiss|close|关闭|關閉)/iu;
  const PRESENT_RE = /(?:\bpresent\b|至今|现在|現在|目前|재직\s*중)/iu;
  const DEGREE_RE = /(?:^|[^\p{L}\p{N}])(1st|2nd|3rd\+|3rd)(?![\p{L}\p{N}])/iu;
  const DEGREE_CJK_RE = /(?:^|[^0-9])([123])\s*度(?:人脉|人脈)?/u;
  const DEGREE_ONLY_RE = /^[·•\s]*(?:•\s*)?(?:1st|2nd|3rd\+?|[123]\s*度(?:人脉|人脈)?)[·•\s]*$/iu;
  const DEGREE_SUFFIX_RE = /[\s·•,，]*(?:1st|2nd|3rd\+?|[123]\s*度(?:人脉|人脈)?)(?:\s*(?:degree|connections?|人脉|人脈))*[\s·•]*$/iu;
  const NOISE_LINE_RE = /^(?:view\s+.*profile|status is (?:offline|online|reachable)|connect|follow|following|message|invite|save|saved|apply|more|…\s*more|…see more|see more|关注|已关注|发消息|建立联系|保存|申请|更多)$/iu;
  const COUNT_LINE_RE = /^(?:\d[\d,.]*\+?\s*(?:mutual\s+)?(?:connections?|followers?|位共同|个共同)|.*\bmutual connections?\b.*|共\s*\d+.*|.*位共同(?:关注|好友).*)$/iu;
  const RATE_LIMIT_RE = /(commercial use limit|you'?ve reached the (?:monthly|weekly|daily) limit|too many requests|try again later|请稍后再试|访问过于频繁|操作过于频繁)/iu;
  const DATE_LINE_RE = /(?:\d{4}|\d+\s*年)/u;
  const EMPLOYMENT_TYPE_RE = /^(?:full-time|part-time|contract|internship|freelance|self-employed|apprenticeship|seasonal|全职|兼职|合同工|实习|自由职业|季节工)$/iu;
  const FOLLOWERS_RE = /([\d][\d,.]*\+?)\s*(?:followers?|位关注者|名关注者|人关注|位粉丝|粉丝)/iu;
  const CONNECTIONS_RE = /([\d][\d,.]*\+?)\s*(?:connections?|位好友|个人脉|个联系人|位联系人|位人脉|人脉)/iu;
  const VERIFIED_LABEL_RE = /verified|已验证|已認證/iu;
  const OPEN_TO_WORK_RE = /#?\s*open[_\s]*to[_\s]*work|寻找新机会/iu;
  const RELATIVE_TIME_RE = /^(?:\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)|just now|刚刚|\d+\s*(?:秒|分钟|小时|天|周|个月|年)(?:前)?)$/iu;
  const RELATIVE_TIME_LINE_RE = /^(?:\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)|just now|刚刚|\d+\s*(?:秒|分钟|小时|天|周|个月|年)(?:前)?)(?:\s*[·•].*)?$/iu;
  const INTERACTION_COUNT_RE = /^\d[\d,.]*\+?\s*(?:likes?|comments?|reactions?|reposts?|次赞|条评论|次转发|人点赞)$/iu;

  function clean(value) {
    if (typeof value !== 'string') return null;
    const text = value.replaceAll(/[​-‍﻿]/gu, '').replaceAll(/\s+/gu, ' ').trim();
    return text || null;
  }

  /** 新版 LinkedIn 把 body 锁住，资料页/结果页各自把滚动交给内部容器。 */
  function findScrollContainer(document) {
    if (!document) return null;
    const view = document.defaultView;
    const isScrollable = (node) => {
      if (!node || node === document.body) return false;
      const style = view?.getComputedStyle?.(node);
      const overflowY = style?.overflowY ?? node.style?.overflowY ?? '';
      return /^(?:auto|scroll)$/iu.test(overflowY)
        && Number(node.scrollHeight) > Number(node.clientHeight) + 50;
    };
    const main = document.querySelector('main');
    if (isScrollable(main)) return main;
    const nested = [...document.querySelectorAll('*')].find(isScrollable);
    return nested ?? document.scrollingElement ?? document.documentElement ?? document.body;
  }

  function canonicalProfile(value) {
    try {
      const url = new URL(value, 'https://www.linkedin.com/');
      const match = /^\/in\/([^/%\\]+)\/?$/u.exec(url.pathname);
      if (url.protocol !== 'https:' || !/(^|\.)linkedin\.(?:com|cn)$/u.test(url.hostname) || !match || /%2f|%5c/iu.test(url.pathname)) return null;
      return `https://www.linkedin.com/in/${match[1]}/`;
    } catch { return null; }
  }

  function canonicalNavigationProfile(value) {
    const profile = canonicalProfile(value);
    if (profile) return profile;
    try {
      const url = new URL(value, 'https://www.linkedin.com/');
      const match = /^\/in\/([^/%\\]+)\/overlay\/contact-info\/?$/u.exec(url.pathname);
      if (!match) return null;
      return canonicalProfile(`https://www.linkedin.com/in/${match[1]}/`);
    } catch { return null; }
  }

  function hasSecurityCheck(document, path) {
    if (/(?:^|\/)(?:checkpoint|challenge)(?:\/|$)/iu.test(path)) return true;

    // 正常内容必须使用该页面类型特有的信号；资料页只接受姓名锚点，不用通用文本长度兜底。
    if (profileIdentityHeading(document)) return false;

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
    if (document?.querySelector?.('[data-captcha],[data-checkpoint],[data-security-challenge],#captcha-internal,[id*="challenge"][data-challenge]')) return true;
    const scope = document?.querySelector?.('main') ?? document?.body;
    return /(?:captcha|verify\s+(?:you'?re|that\s+you\s+are)\s+human|security\s+check|challenge)/iu.test(clean(scope?.textContent)?.slice(0, 5000) ?? '');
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

  /**
   * 叶子文本行：只保留没有带文本的子元素的节点，天然去掉包裹层的重复长串。
   * container 自身也纳入候选——像 <li>Strategic Sourcing</li> 这种文本直接挂在容器上、
   * 没有再包一层子元素的结构，只查 querySelectorAll(后代) 会漏掉它。
   */
  function collectTextLines(container, skip, skipSubtree) {
    if (!container) return [];
    const lines = [];
    const seen = new Set();
    // 搜索卡的 skip 是姓名锚点。只排除锚点自己的文本和锚点内重复出现的姓名，
    // 不能再把整棵锚点子树一起跳过：新版 SDUI 会把整张卡正文包进同一个 <a>。
    const excludedTexts = skip && !skipSubtree
      ? new Set([clean([...skip.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join(' ')), nameFromAnchor(skip)].filter(Boolean))
      : null;
    const candidates = [container, ...container.querySelectorAll('span, p, div, h1, h2, h3, h4, li, a, time, strong, em')];
    for (const node of candidates) {
      if (skip && (node === skip || (skipSubtree && skip.contains(node)))) continue;
      if (node.closest('nav, aside, footer, [role="navigation"], [role="complementary"], [role="banner"], [aria-hidden="true"][hidden]')) continue;
      if ([...node.children].some((child) => clean(child.textContent))) continue;
      const text = clean(node.textContent);
      if (!text || text.length > 400 || seen.has(text) || excludedTexts?.has(text)) continue;
      seen.add(text);
      lines.push(text);
    }
    return lines;
  }

  function textLines(container, skip) {
    return collectTextLines(container, skip, false);
  }

  // 资料页通用 sections 的 skip 意图是排除标题整棵子树，和搜索卡的姓名 skip 不同。
  function textLinesSkippingSubtree(container, skip) {
    return collectTextLines(container, skip, true);
  }

  const SECTION_HEADING_LINE_RE = /^(experience|experiences|education|skills|about|activity|工作经历|教育经历|技能|简介|动态)\s*(?:\(\d+\))?$/iu;

  function meaningfulLines(lines, fullName) {
    return lines.filter((line) => line !== fullName
      && !DEGREE_ONLY_RE.test(line)
      && !NOISE_LINE_RE.test(line)
      && !COUNT_LINE_RE.test(line)
      && !SECTION_HEADING_LINE_RE.test(line)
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

  function readResultCards(document, skipOverreachDiagnostics = null) {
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
      const linesWithSkip = textLines(entry.container, nameAnchor);
      if (Array.isArray(skipOverreachDiagnostics)) {
        const skipTextLen = clean(nameAnchor?.textContent)?.length ?? 0;
        const containerTextLen = clean(entry.container?.textContent)?.length ?? 0;
        skipOverreachDiagnostics.push({
          skipTextLen,
          containerTextLen,
          ratio: containerTextLen ? skipTextLen / containerTextLen : 0,
          linesWithSkip: linesWithSkip.length,
          linesWithoutSkip: rawLines.length
        });
      }
      const lines = meaningfulLines(linesWithSkip, fullName);
      const currentLine = lines.find((line) => /^current\s*:/iu.test(line)) ?? null;
      const currentMatch = currentLine?.match(/^current\s*:\s*(.*?)\s+at\s+(.+)$/iu) ?? null;
      const contentLines = lines.filter((line) => line !== currentLine);
      const card = {
        profileUrl: entry.profileUrl,
        fullName,
        headline: contentLines[0] ?? null,
        location: contentLines[1] ?? null,
        connectionDegree: connectionDegree(rawLines)
      };
      // 保持旧结果卡的可序列化形状；SDUI 卡片显式返回新增字段，缺失时为 null。
      const isSdui = entry.container.matches?.('[componentkey], [id*="com.linkedin.sdui.profile.card" i]')
        || Boolean(entry.container.querySelector?.('[componentkey], [id*="com.linkedin.sdui.profile.card" i]'));
      if (isSdui) {
        card.currentTitle = currentMatch?.[1] ? clean(currentMatch[1]) : null;
        card.currentCompany = currentMatch?.[2] ? clean(currentMatch[2]) : null;
      }
      cards.push(card);
    }
    return cards;
  }

  function findSectionByHeading(main, re) {
    if (!main) return null;
    for (const heading of main.querySelectorAll('h1, h2, h3, [role="heading"]')) {
      const text = clean(heading.textContent) ?? clean(heading.getAttribute?.('aria-label'));
      if (!text || !re.test(text)) continue;
      const container = heading.closest('section') ?? heading.parentElement;
      if (!container) continue;
      return container;
    }
    return null;
  }

  function sectionsSeen(main) {
    return [
      ['about', ABOUT_HEADING_RE],
      ['experience', EXPERIENCE_HEADING_RE],
      ['education', EDUCATION_HEADING_RE],
      ['skills', SKILLS_HEADING_RE],
      ['activity', ACTIVITY_HEADING_RE],
    ].filter(([, re]) => Boolean(findSectionByHeading(main, re))).map(([name]) => name);
  }

  function experienceSection(main) {
    const detail = main.querySelector('a[href*="/details/experience"]');
    const fromDetail = detail?.closest('section, [data-view-name], div[id]') ?? null;
    if (fromDetail && topLevelEntryBlocks(fromDetail).length) return fromDetail;
    for (const heading of main.querySelectorAll('h2, h3, [role="heading"], #experience')) {
      const text = clean(heading.textContent) ?? clean(heading.getAttribute?.('aria-label'));
      if (!text || !EXPERIENCE_HEADING_RE.test(text)) continue;
      let node = heading;
      let hops = 0;
      while (node && hops < 6) {
        if (topLevelEntryBlocks(node).length) return node;
        node = node.parentElement;
        hops += 1;
      }
    }
    const anchor = main.querySelector('#experience, [id="experience"], section[data-section="experience"]');
    if (anchor) {
      let node = anchor;
      let hops = 0;
      while (node && hops < 6) {
        if (topLevelEntryBlocks(node).length) return node;
        node = node.parentElement;
        hops += 1;
      }
    }
    return fromDetail;
  }

  /** 区块内「顶层」条目：排除已经被别的 li 包裹的嵌套条目，用于 Experience / Education / Skills。 */
  function topLevelListItems(section) {
    if (!section) return [];
    return [...section.querySelectorAll('li')].filter((item) => !item.parentElement?.closest('li'));
  }

  /**
   * 经历/教育的顶层条目切分。2026-09 真实页面实机结论：
   * 顶层条目不是 <li>——公司/学校层是普通 div，只有「同一公司多段职位」的
   * 职位子列表才是 ul>li。按 li 切分会把职位 li 当独立条目，行序变成
   * [职位, 日期]，公司位被日期占（Andreas Feng 实锤案例）。
   *
   * 稳定锚点：每个顶层条目恰好有一个 logo（figure/img），嵌套职位 li 没有。
   * 所以「每个 logo 的最高独占祖先」= 一个顶层条目；同公司分组天然归成一块。
   * 区块里没有 logo 时回退旧的 li 切分（兼容仿真页与旧版布局）。
   */
  function entryLogosWithin(root) {
    // figure 算一个 logo；不在 figure 里的裸 img 也算（教育条目有时不用 figure 包）。
    return [...root.querySelectorAll('figure, img')].filter((node) => node.tagName === 'FIGURE' || !node.closest('figure'));
  }

  function topLevelEntryBlocks(section) {
    if (!section) return [];
    const logos = entryLogosWithin(section);
    if (!logos.length) return topLevelListItems(section);
    const blocks = [];
    for (const logo of logos) {
      let node = logo;
      let candidate = logo.parentElement;
      while (node.parentElement && node.parentElement !== section) {
        const parent = node.parentElement;
        if (entryLogosWithin(parent).length > 1) break;
        candidate = parent;
        node = parent;
      }
      if (candidate && !blocks.includes(candidate)) blocks.push(candidate);
    }
    return blocks.length ? blocks : topLevelListItems(section);
  }

  function isDateOrEmploymentLine(line) {
    return DATE_LINE_RE.test(line) || EMPLOYMENT_TYPE_RE.test(line.trim());
  }

  function splitCompanyLine(line) {
    return line ? clean(line.split(/\s*[·•]\s*/u)[0]) : null;
  }

  /**
   * 解析一个 Experience 顶层条目，可能返回 1~N 段任职：
   * - 单段任职（无嵌套 <li>）：条目本身就是 [职位, 公司, 日期...]。
   * - 同公司多段任职（LinkedIn 把公司名放外层、各段职位放嵌套 <ul><li> 里）：
   *   之前的实现直接取「顶层条目前两行」，遇到这种结构会把嵌套层的日期行错当成公司名。
   *   这里改成：先剔除嵌套 <ul> 得到外层专属文本作为公司名来源，再逐个嵌套 <li> 单独解析职位与日期。
   */
  function parseExperienceEntry(entry, fullName) {
    if (!entry) return [];
    const nestedList = entry.querySelector('ul');
    const nestedItems = nestedList ? [...nestedList.querySelectorAll(':scope > li')] : [];
    if (!nestedItems.length) {
      const paragraphLines = [...entry.querySelectorAll('p')].map((node) => clean(node.textContent)).filter(Boolean);
      if (paragraphLines.length >= 3) {
        const title = paragraphLines[0];
        const companyLine = paragraphLines[1];
        const dateLine = paragraphLines.find((line) => DATE_LINE_RE.test(line)) ?? null;
        return [{ title, company: splitCompanyLine(companyLine), companyLine, dateLine, present: dateLine ? PRESENT_RE.test(dateLine) : false }];
      }
      const lines = meaningfulLines(textLines(entry), fullName);
      const title = lines[0] ?? null;
      const companyLine = lines[1] ?? null;
      const dateLine = lines.find((line) => DATE_LINE_RE.test(line)) ?? null;
      return [{ title, company: splitCompanyLine(companyLine), companyLine, dateLine, present: dateLine ? PRESENT_RE.test(dateLine) : false }];
    }
    const outerLines = meaningfulLines(textLinesSkippingSubtree(entry, nestedList), fullName);
    const companyLine = outerLines.find((line) => !isDateOrEmploymentLine(line)) ?? null;
    const company = splitCompanyLine(companyLine);
    return nestedItems.map((item) => {
      const lines = meaningfulLines(textLines(item), fullName);
      const title = lines.find((line) => !isDateOrEmploymentLine(line)) ?? null;
      const dateLine = lines.find((line) => DATE_LINE_RE.test(line)) ?? null;
      return { title, company, companyLine, dateLine, present: dateLine ? PRESENT_RE.test(dateLine) : false };
    });
  }

  function readExperience(section, fullName) {
    if (!section) return [];
    const experiences = [];
    for (const entry of topLevelEntryBlocks(section)) {
      for (const parsed of parseExperienceEntry(entry, fullName)) {
        experiences.push({ title: parsed.title, company: parsed.company, dateLine: parsed.dateLine, present: parsed.present });
        if (experiences.length >= MAX_EXPERIENCE_ENTRIES) return experiences;
      }
    }
    return experiences;
  }

  function splitDateRange(line) {
    if (!line) return [null, null];
    const parts = line.split(/\s*[-–—]\s*/u);
    if (parts.length < 2) return [clean(line), null];
    return [clean(parts[0]), clean(parts.slice(1).join('-'))];
  }

  function splitDegreeField(text) {
    if (!text) return [null, null];
    const parts = text.split(/\s*[,，]\s*/u).filter(Boolean);
    return [parts[0] ?? null, parts.slice(1).join(', ') || null];
  }

  function readEducation(main, fullName) {
    const section = findSectionByHeading(main, EDUCATION_HEADING_RE);
    const items = topLevelEntryBlocks(section).slice(0, MAX_EDUCATION_ENTRIES);
    return items.map((item) => {
      const lines = meaningfulLines(textLines(item), fullName);
      const school = lines[0] ?? null;
      const rest = lines.slice(1);
      const dateLine = rest.find((line) => DATE_LINE_RE.test(line)) ?? null;
      const descriptor = rest.filter((line) => line !== dateLine).join(', ');
      const [degree, fieldOfStudy] = splitDegreeField(descriptor);
      const [startDate, endDate] = splitDateRange(dateLine);
      return { school, degree, fieldOfStudy, startDate, endDate };
    }).filter((entry) => entry.school);
  }

  function readSkills(main, fullName) {
    const section = findSectionByHeading(main, SKILLS_HEADING_RE);
    if (!section) return [];
    const items = topLevelListItems(section);
    const SKILL_NOISE_RE = /endorse|endorsement|背书/iu;
    if (items.length) {
      return items.slice(0, MAX_SKILLS).map((item) => {
        const lines = meaningfulLines(textLines(item), fullName).filter((line) => !SKILL_NOISE_RE.test(line));
        return { name: lines[0] ?? null, category: null };
      }).filter((entry) => entry.name);
    }
    // 没有 <li> 结构时退化为纯文本行；技能分类标签（All／Industry Knowledge…）只是筛选 tab，
    // 不与具体技能强绑定，保持 category = null，避免臆造关联（对应地图 skillCategory 为 E2）。
    // 真机结构（2026-09-03）：每个技能名下面挂一行「职位 at 公司」的关联来源，
    // 末尾还有 "Show all" 入口——都不是技能名，过滤掉。
    const SKILL_ACTION_RE = /^(show all|see all|查看全部|显示全部)/iu;
    const SKILL_ASSOC_RE = /\s(?:at|@|于|在)\s\S/u;
    const lines = meaningfulLines(textLines(section), fullName)
      .filter((line) => !SKILLS_HEADING_RE.test(line) && !TOPSKILLS_LABEL_RE.test(line) && !SKILL_ACTION_RE.test(line) && !SKILL_NOISE_RE.test(line) && !SKILL_ASSOC_RE.test(line));
    return lines.slice(0, MAX_SKILLS).map((name) => ({ name, category: null }));
  }

  function readSkillsTotal(main) {
    const section = findSectionByHeading(main, SKILLS_HEADING_RE);
    const heading = section?.querySelector('h1, h2, h3, [role="heading"]');
    const match = /\((\d+)\)/u.exec(clean(heading?.textContent) ?? '');
    return match ? Number.parseInt(match[1], 10) : null;
  }

  function readAbout(main, fullName) {
    const section = findSectionByHeading(main, ABOUT_HEADING_RE);
    if (!section) return { aboutText: null, topSkills: [] };
    const lines = meaningfulLines(textLines(section), fullName).filter((line) => !ABOUT_HEADING_RE.test(line));
    const topSkillsIndex = lines.findIndex((line) => TOPSKILLS_LABEL_RE.test(line));
    const bodyLines = topSkillsIndex >= 0 ? lines.slice(0, topSkillsIndex) : lines;
    const directBodyParts = [];
    let afterTopSkills = false;
    const collectTextNodes = (node) => {
      for (const child of node.childNodes ?? []) {
        if (child.nodeType === 3) {
          const text = clean(child.textContent);
          if (!text) continue;
          if (TOPSKILLS_LABEL_RE.test(text)) { afterTopSkills = true; continue; }
          if (!afterTopSkills) directBodyParts.push(text);
          continue;
        }
        if (child.nodeType !== 1 || child.matches('h1, h2, h3, button') || afterTopSkills) continue;
        const text = clean(child.textContent);
        if (TOPSKILLS_LABEL_RE.test(text ?? '')) { afterTopSkills = true; continue; }
        if (child.matches('ul')) continue;
        collectTextNodes(child);
      }
    };
    collectTextNodes(section);
    const aboutText = [...directBodyParts, ...bodyLines]
      .filter((line, index, all) => all.indexOf(line) === index)
      .filter((line) => !SEE_MORE_RE.test(line) && !TOPSKILLS_LABEL_RE.test(line))
      .join(' ').slice(0, ABOUT_TEXT_MAX_CHARS) || null;
    let topSkills = [];
    if (topSkillsIndex >= 0) {
      topSkills = lines.slice(topSkillsIndex + 1).filter((line) => !DATE_LINE_RE.test(line)).slice(0, MAX_TOP_SKILLS);
    }
    return { aboutText, topSkills };
  }

  function activityCards(section) {
    if (!section) return [];
    const permalinks = [...section.querySelectorAll('a[href*="/feed/update/urn:li:"]')];
    if (permalinks.length) {
      const cards = [];
      const permalinkCount = (node) => new Set([
        ...(node.matches?.('a[href*="/feed/update/urn:li:"]') ? [node.href] : []),
        ...[...node.querySelectorAll('a[href*="/feed/update/urn:li:"]')].map((link) => link.href)
      ]).size;
      for (const permalink of permalinks) {
        let node = permalink;
        let candidate = permalink.parentElement;
        while (node.parentElement && node.parentElement !== section) {
          const parent = node.parentElement;
          if (permalinkCount(parent) > 1) break;
          candidate = parent;
          node = parent;
        }
        if (candidate && !cards.includes(candidate)) cards.push(candidate);
      }
      return cards;
    }
    return [...section.querySelectorAll('li, article, [data-urn]')].filter((node) => !node.parentElement?.closest('li, article, [data-urn]'));
  }

  const ACTIVITY_BLOCK_TAGS = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DIV', 'DL', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'UL']);
  const ACTIVITY_REPOSTED_RE = /^reposted\s+this$/iu;
  const ACTIVITY_BARE_COUNT_RE = /^\d[\d,.]*\+?$/u;

  function activityNoiseLine(value) {
    const line = clean(value);
    return !line
      || ACTIVITY_REPOSTED_RE.test(line)
      || DEGREE_ONLY_RE.test(line)
      || SEE_MORE_RE.test(line)
      || ACTIVITY_BARE_COUNT_RE.test(line)
      || INTERACTION_COUNT_RE.test(line)
      || RELATIVE_TIME_RE.test(line)
      || RELATIVE_TIME_LINE_RE.test(line)
      || ACTIVITY_HEADING_RE.test(line);
  }

  function activityTextFromNode(node, excludedLines = new Set()) {
    if (!node) return '';
    const visit = (current) => {
      let output = '';
      for (const child of current.childNodes ?? []) {
        if (child.nodeType === 3) {
          const raw = child.textContent?.replaceAll(/[​-‍﻿]/gu, '') ?? '';
          const line = clean(raw);
          if (!raw || (line && (excludedLines.has(line) || activityNoiseLine(line)))) continue;
          output += raw;
          continue;
        }
        if (child.nodeType !== 1) continue;
        if (child.matches('button, time, a[href*="/in/"]')) continue;
        if (child.matches('a[href*="/feed/update/urn:li:"]') && activityNoiseLine(child.textContent)) continue;
        if (child.matches('br')) {
          output += '\n';
          continue;
        }
        const childText = visit(child);
        if (!childText) continue;
        if (ACTIVITY_BLOCK_TAGS.has(child.tagName)) output += `\n${childText}\n`;
        else output += childText;
      }
      return output;
    };
    return visit(node)
      .replaceAll(/\r\n?/gu, '\n')
      .replaceAll(/[^\S\n]+/gu, ' ')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .join('\n');
  }

  function isAfterActivityNode(anchor, node) {
    return anchor === node || Boolean(anchor?.compareDocumentPosition?.(node) & 4);
  }

  function activityBodyBlock(card, permalink, excludedLines) {
    if (!card) return null;
    const explicit = [...card.querySelectorAll('[data-testid="expandable-text-box"], [class*="activity-body" i], [class*="feed-shared-text" i]')]
      .filter((node) => !permalink || isAfterActivityNode(permalink, node))
      .filter((node) => (clean(node.textContent)?.length ?? 0) > 20 || node.querySelector('p, div, br'))
      .map((node) => ({ node, text: activityTextFromNode(node, excludedLines), score: 100 }));
    const candidates = [...card.querySelectorAll('p, div')]
      .filter((node) => !permalink || isAfterActivityNode(permalink, node))
      .filter((node) => !node.matches('button, time'))
      .filter((node) => ![...node.querySelectorAll('a[href*="/feed/update/urn:li:"]')].some((link) => activityNoiseLine(link.textContent)))
      .map((node) => {
        const text = activityTextFromNode(node, excludedLines);
        const blockChildren = [...node.children].filter((child) => ACTIVITY_BLOCK_TAGS.has(child.tagName));
        const hasDirectText = [...node.childNodes].some((child) => child.nodeType === 3 && !activityNoiseLine(child.textContent));
        const score = (node.tagName === 'P' ? 40 : 0) + (hasDirectText ? 30 : 0) + (blockChildren.length > 1 ? 20 : 0);
        return { node, text, score };
      })
      .filter(({ text, score }) => text && score > 0);
    return [...explicit, ...candidates]
      .sort((left, right) => right.score - left.score)[0]?.node ?? null;
  }

  function readActivity(main, fullName, headline = null) {
    const section = findSectionByHeading(main, ACTIVITY_HEADING_RE);
    if (!section) return [];
    const cards = activityCards(section).slice(0, MAX_ACTIVITY_POSTS);
    return cards.map((card) => {
      const expandableLines = [...card.querySelectorAll('[data-testid="expandable-text-box"]')]
        .map((node) => clean(node.textContent)).filter(Boolean);
      const lines = [...new Set([...meaningfulLines(textLines(card), fullName), ...expandableLines])];
      const permalinkLinks = [...card.querySelectorAll('a[href*="/feed/update/urn:li:"]')];
      const permalink = permalinkLinks[0] ?? null;
      const timeNode = card.querySelector('time[datetime]');
      const time = clean(timeNode?.textContent) ?? clean(timeNode?.getAttribute('datetime')) ?? lines.find((line) => RELATIVE_TIME_RE.test(line.trim()) || RELATIVE_TIME_LINE_RE.test(line.trim())) ?? null;
      const profileLinkTexts = [...card.querySelectorAll('a[href*="/in/"]')].map((link) => clean(link.textContent)).filter(Boolean);
      const authorLines = new Set(profileLinkTexts.flatMap((line) => [line, stripDegreeSuffix(line)]).filter(Boolean));
      [fullName, headline].filter(Boolean).forEach((line) => authorLines.add(line));
      const bodyBlock = activityBodyBlock(card, permalink, authorLines);
      const bodyFromBlock = bodyBlock ? activityTextFromNode(bodyBlock, authorLines) : '';
      const labeledCounts = lines.filter((line) => INTERACTION_COUNT_RE.test(line.trim()) || /^(?:\d[\d,.]*\+?)\s*(?:likes?|comments?|reactions?|reposts?)/iu.test(line.trim()));
      const ariaCounts = [];
      for (const node of card.querySelectorAll('button, a')) {
        const label = clean(node.getAttribute('aria-label')) ?? '';
        const value = clean(node.textContent);
        if (!value || !/^\d[\d,.]*\+?$/u.test(value)) continue;
        const type = /reaction/iu.test(label) ? 'reactions' : /comment/iu.test(label) ? 'comments' : /repost/iu.test(label) ? 'reposts' : null;
        if (type) ariaCounts.push(`${value} ${type}`);
      }
      const labeledCountValues = [...new Set([...labeledCounts, ...ariaCounts])];
      const bareCountValues = lines.filter((line) => ACTIVITY_BARE_COUNT_RE.test(line.trim())).slice(0, 3);
      const positionalLabels = ['reactions', 'comments', 'reposts'];
      const countValues = labeledCountValues.length
        ? labeledCountValues
        : bareCountValues.map((value, index) => `${value} ${positionalLabels[index]}`);
      const countsSource = labeledCountValues.length || !bareCountValues.length ? 'LABELED' : 'POSITIONAL';
      const headerLines = new Set();
      const timeIndex = lines.findIndex((line) => line === time || RELATIVE_TIME_LINE_RE.test(line.trim()));
      const hasExternalAuthor = profileLinkTexts.some((line) => stripDegreeSuffix(line) !== fullName && line !== fullName);
      if (hasExternalAuthor && timeIndex >= 0) lines.slice(0, timeIndex + 1).forEach((line) => headerLines.add(line));
      const bodyCandidates = lines.filter((line) => line !== time && line !== headline && !authorLines.has(line) && !headerLines.has(line) && !activityNoiseLine(line));
      const body = bodyFromBlock || bodyCandidates.sort((a, b) => b.length - a.length)[0] || null;
      const truncated = Boolean(body && body.length > 2000);
      const post = {
        body: body ? body.slice(0, 2000) : null,
        time,
        interactionCounts: countValues,
        countsSource,
        ...(truncated ? { bodyTruncated: true } : {})
      };
      // 供快照合并使用，但不改变现有 Activity 对外序列化形状。
      Object.defineProperty(post, 'permalink', { value: clean(permalink?.href), enumerable: false });
      return post;
    }).filter((post) => post.body || post.time || post.interactionCounts.length);
  }

  function isLicdnImage(src) {
    try {
      const url = new URL(src, 'https://www.linkedin.com/');
      return url.protocol === 'https:' && /(^|\.)licdn\.com$/u.test(url.hostname);
    } catch { return false; }
  }

  function parseCount(raw) {
    if (!raw) return null;
    const digits = raw.replace(/[^\d]/gu, '');
    if (!digits) return null;
    const num = Number.parseInt(digits, 10);
    return Number.isFinite(num) ? num : null;
  }

  function countValue(raw, matcher) {
    const match = matcher.exec(raw ?? '');
    if (!match) return null;
    const lowerBound = parseCount(match[1]);
    if (lowerBound === null) return null;
    const rawValue = clean(match[0]);
    return rawValue ? { rawValue, lowerBound, isCapped: /\+/u.test(match[1]) } : null;
  }

  /** 顶部卡是姓名标题最近的、只含这一张卡标题的 section。 */
  function profileTopCard(main, heading, targetProfileUrl) {
    if (!main || !heading) return null;
    const section = heading.closest('section');
    if (section && section.querySelectorAll('h2').length === 1) return section;

    // 无 section 的旧变体：向上走到即将混入第二个 h2 的边界，返回此前一层。
    let candidate = heading.parentElement;
    while (candidate && candidate !== main && candidate !== main.ownerDocument?.body) {
      const headings = candidate.querySelectorAll('h2');
      if (headings.length > 1) return candidate.parentElement ?? candidate;
      if (candidate.parentElement === main) return candidate;
      candidate = candidate.parentElement;
    }
    return null;
  }

  function accessibleAndLeafTexts(scope) {
    if (!scope) return [];
    const texts = [...textLines(scope)];
    for (const node of [scope, ...scope.querySelectorAll('*')]) {
      for (const attr of ['aria-label', 'title', 'alt']) {
        const value = clean(node.getAttribute?.(attr));
        if (value) texts.push(value);
      }
    }
    const combined = clean(scope.textContent);
    if (combined) texts.push(combined);
    return [...new Set(texts)].filter(Boolean);
  }

  function parseOpenToWorkBanner(scope) {
    if (!scope) return null;
    const signal = (node) => accessibleAndLeafTexts(node).some((line) => OPEN_TO_WORK_RE.test(line));
    const candidates = [...scope.querySelectorAll('[role="banner"], [data-test-open-to-work], section, article, [role="region"]')]
      .filter((node) => signal(node))
      .filter((node) => !node.querySelector('h1'));
    const banner = candidates.find((node) => node.matches('[role="banner"], [data-test-open-to-work]'))
      ?? candidates.find((node) => accessibleAndLeafTexts(node).some((line) => /(?:job title|job titles|职位|location type|地点类型|employment type|雇佣类型)/iu.test(line)))
      ?? null;
    if (!banner) return null;
    const lines = accessibleAndLeafTexts(banner);
    const valuesAfter = (labelRe) => {
      const index = lines.findIndex((line) => labelRe.test(line));
      if (index < 0) return [];
      const values = [];
      for (const line of lines.slice(index + 1)) {
        if (/(?:job title|job titles|职位|location type|地点类型|location|地点|start date|开始日期|employment type|雇佣类型)/iu.test(line)) break;
        if (line && !OPEN_TO_WORK_RE.test(line)) values.push(line);
        if (values.length >= 20) break;
      }
      return values;
    };
    const firstAfter = (labelRe) => valuesAfter(labelRe)[0] ?? null;
    return {
      titles: valuesAfter(/(?:job titles?|职位|目标职位)/iu),
      locationTypes: valuesAfter(/(?:location types?|地点类型)/iu),
      locations: valuesAfter(/(?:locations?|地点)/iu),
      startDate: firstAfter(/(?:start date|开始日期)/iu),
      employmentTypes: valuesAfter(/(?:employment types?|雇佣类型|雇傭類型)/iu),
    };
  }

  function wechatFromText(value, sourceKind) {
    const text = clean(value);
    if (!text || !/(?:we\s*chat|weixin|微信号?|微\s*信|\bwx\b)/iu.test(text)) return null;
    const sentences = text.split(/(?<=[。！？.!?\n])/u).map((line) => clean(line)).filter(Boolean);
    for (const sentence of sentences.length ? sentences : [text]) {
      const keyword = /(?:we\s*chat|weixin|微信号?|微\s*信|\bwx\b)/iu.exec(sentence);
      if (!keyword) continue;
      const windowText = sentence.slice(Math.max(0, keyword.index - 40), keyword.index + keyword[0].length + 40);
      const candidates = [...windowText.matchAll(/\b[A-Za-z][A-Za-z0-9_-]{5,19}\b/gu)]
        .map((match) => match[0])
        .filter((candidate) => !/(?:wechat|weixin)/iu.test(candidate));
      if (candidates.length) return { id: candidates[0], sourceKind, excerpt: sentence.slice(0, 120) };
      return { id: null, sourceKind, excerpt: sentence.slice(0, 120) };
    }
    return null;
  }

  /** 生成不预设清单的通用区块 RAW dump：main 内每个能识别出标题的 <section>，各自的有界文本行。 */
  function readGenericSections(main, document, fullName) {
    if (!main) return [];
    const sections = [];
    const seen = new Set();
    for (const container of main.querySelectorAll('section')) {
      if (isExcludedCard(container, document)) continue;
      const headingNode = container.querySelector('h1, h2, h3, [role="heading"]');
      const heading = clean(headingNode?.textContent);
      if (!heading || seen.has(heading)) continue;
      seen.add(heading);
      const rawLines = meaningfulLines(textLinesSkippingSubtree(container, headingNode), fullName);
      const truncated = rawLines.length > MAX_SECTION_LINES;
      sections.push({ heading, lines: rawLines.slice(0, MAX_SECTION_LINES), truncated });
    }
    return sections;
  }

  /**
   * 虚拟滚动期间的轻量快照：只读可能从 DOM 卸载的区块，不扫描顶部卡、证据或 Contact。
   * 最终的 readProfile 仍负责完整资料读取；这里的结果只用于跨滚动步合并。
   */
  function readSectionsSnapshot(document) {
    const main = document?.querySelector('main') ?? document?.body;
    if (!main) return { experience: [], education: [], skills: [], activity: [], aboutText: null, topSkills: [] };
    const titleName = clean(document.title?.replace(/\s*[|｜]\s*LinkedIn.*$/iu, ''));
    // 同 profileIdentityHeading：比对时去掉括号昵称，但姓名本身照页面原样记录，不改写。
    const heading = [...main.querySelectorAll('h1, h2')].find((node) => nameKey(node.textContent) === nameKey(titleName)) ?? main.querySelector('h1, h2');
    const fullName = clean(heading?.textContent) ?? titleName;
    const { aboutText, topSkills } = readAbout(main, fullName);
    const snapshot = {
      experience: readExperience(experienceSection(main), fullName),
      education: readEducation(main, fullName),
      skills: readSkills(main, fullName),
      activity: readActivity(main, fullName),
      aboutText,
      topSkills,
    };
    // skillsTotal 只用于跨虚拟滚动快照合并，不改变轻量快照的公开六字段形状。
    Object.defineProperty(snapshot, 'skillsTotal', { value: readSkillsTotal(main), enumerable: false });
    return snapshot;
  }

  /**
   * 比对姓名时去掉括号里的昵称并收拢空白。真机取证（2026-09-07）：文档标题是
   * 「Lucena Z. | LinkedIn」，页面上的姓名标题却是「Lucena (Lucie) Z.」——
   * 领英的标题不带昵称。原来要求两者完全相等，于是一整页加载完好的资料页
   * （姓名、简介、地区、About、Services 全在）被判成身份锚点缺失，
   * 白等 15 秒就绪门后报 CONTENT_NOT_READY。
   */
  function nameKey(text) {
    return clean(String(text ?? '').replace(/[（(][^）)]*[）)]/gu, ' '))?.toLocaleLowerCase('en') ?? null;
  }

  function profileIdentityHeading(document) {
    const main = document?.querySelector('main') ?? document?.body;
    if (!main) return null;
    const titleName = clean(document.title?.replace(/\s*[|｜]\s*LinkedIn.*$/iu, ''));
    const headings = [...main.querySelectorAll('h1, h2')];
    if (titleName && !/^linkedin$/iu.test(titleName)) {
      const wanted = nameKey(titleName);
      return headings.find((node) => nameKey(node.textContent) === wanted) ?? null;
    }
    return headings.find((node) => node.tagName === 'H1') ?? null;
  }

  function readProfile(document, href) {
    const main = document.querySelector('main') ?? document.body;
    const evidence = [];
    const sourceUrl = canonicalProfile(href) ?? href;
    const record = (field, excerpt) => { if (excerpt) evidence.push({ field, excerpt: excerpt.slice(0, 120), sourceUrl }); };

    const titleName = clean(document.title?.replace(/\s*[|｜]\s*LinkedIn.*$/iu, ''));
    // 同 profileIdentityHeading：比对时去掉括号昵称，但姓名本身照页面原样记录，不改写。
    const heading = [...main.querySelectorAll('h1, h2')].find((node) => nameKey(node.textContent) === nameKey(titleName)) ?? main.querySelector('h1, h2');
    const fullName = clean(heading?.textContent) ?? titleName;

    let nameBlock = heading;
    while (nameBlock?.parentElement && clean(nameBlock.parentElement.textContent) === fullName) nameBlock = nameBlock.parentElement;
    const infoRoot = nameBlock?.parentElement ?? null;
    const directParagraphs = [...(infoRoot?.children ?? [])].filter((node) => node.tagName === 'P');
    const identityScope = infoRoot ?? main;

    const headline = clean(main.querySelector('.text-body-medium.break-words, [data-generated-suggestion-target]')?.textContent)
      ?? clean(directParagraphs[0]?.textContent);

    // Contact 触发器必须同时满足「精确文本 + overlay href」；不要只按 href 认领
    // 浮层污染过的 Send/Show all 等普通链接。
    const contactLink = [...(infoRoot?.querySelectorAll('a') ?? [])]
      .find((node) => isOwnContactInfoLink(node, sourceUrl)) ?? null;
    const locationContainer = contactLink?.closest('div') ?? null;
    const nearContact = locationContainer
      ? clean(locationContainer.textContent?.replace(contactLink.textContent ?? '', '')?.replace(/[\s·]+$/gu, ''))
      : null;
    const location = clean(main.querySelector('.text-body-small.inline.t-black--light.break-words')?.textContent) ?? nearContact;

    const section = experienceSection(main);
    const experience = readExperience(section, fullName);
    // 顶层快捷字段直接取修好的 experience 数组：第一个明确 Present 的条目优先。
    const currentEntry = experience.find((item) => item.present) ?? experience[0] ?? null;
    const currentTitle = currentEntry?.title ?? null;
    const currentCompany = currentEntry?.company ?? null;
    const presentConfirmed = Boolean(currentEntry?.present);

    // 顶部卡实机结论（2026-09-03）：infoRoot 只是姓名的小文字容器，头像与
    // 关注者/人脉行可能在其外面；先用姓名 + Contact/profile URL 锁定最小卡片，
    // 再只在该范围内扫描，避免把 aside/推荐卡算进来。
    const topCard = profileTopCard(main, heading, sourceUrl);
    const topTexts = accessibleAndLeafTexts(topCard);
    // 真实 DOM 将 500+ 与 connections 拆成两个相邻 <p> 叶子；只拼接顶部卡
    // 自身的叶子，不能从 main 全局搜索，否则会误读 Activity/推荐区的 followers。
    const topLeafText = textLines(topCard).join(' ');
    const avatarImg = [...(topCard?.querySelectorAll('img[src]') ?? [])].find((img) => isLicdnImage(img.src) && /profile-displayphoto|profile-framedphoto/u.test(img.src))
      ?? [...(topCard?.querySelectorAll('img[src]') ?? [])].find((img) => isLicdnImage(img.src));
    const avatar = avatarImg ? avatarImg.src : null;
    const followersLine = FOLLOWERS_RE.exec(topLeafText)?.[0] ?? null;
    const followerCount = countValue(topLeafText, FOLLOWERS_RE);
    const followers = followerCount?.lowerBound ?? null;
    const connectionsLine = CONNECTIONS_RE.exec(topLeafText)?.[0] ?? null;
    const connections = countValue(topLeafText, CONNECTIONS_RE);
    const verifiedBadge = topCard && (
      topTexts.some((line) => /verif/iu.test(line))
      || Boolean(topCard.querySelector('[data-test-icon*="verified" i], svg[id*="verified" i], use[href*="verified" i], use[xlink\\:href*="verified" i]'))
    ) ? true : null;
    const openToWorkVisible = topCard && topTexts.some((line) => OPEN_TO_WORK_RE.test(line)) ? true : null;
    const openToWork = parseOpenToWorkBanner(topCard);

    const { aboutText, topSkills } = readAbout(main, fullName);
    const education = readEducation(main, fullName);
    const skills = readSkills(main, fullName);
    const skillsTotal = readSkillsTotal(main);
    const activity = readActivity(main, fullName, headline);
    const sections = readGenericSections(main, document, fullName);

    record('fullName', fullName);
    record('headline', headline);
    record('location', location);
    record('currentTitle', currentTitle);
    record('currentCompany', currentEntry ? [currentEntry.company, currentEntry.dateLine].filter(Boolean).join(' · ') : null);
    record('presentConfirmed', currentEntry?.present ? currentEntry.dateLine : null);
    record('avatar', avatar);
    record('followers', followersLine);
    record('connections', connectionsLine);
    if (verifiedBadge === true) record('verifiedBadge', 'verified badge present');
    if (openToWorkVisible === true) record('openToWorkVisible', topTexts.find((line) => OPEN_TO_WORK_RE.test(line)) ?? 'open to work present');
    if (openToWork) record('openToWork', topTexts.find((line) => OPEN_TO_WORK_RE.test(line)) ?? 'open to work banner present');
    record('aboutText', aboutText);
    if (topSkills.length) record('topSkills', topSkills.join(', '));
    experience.forEach((item, index) => record(`experience[${index}].title`, item.title));
    education.forEach((item, index) => record(`education[${index}].school`, item.school));
    skills.forEach((item, index) => record(`skills[${index}].name`, item.name));
    activity.forEach((item, index) => record(`activity[${index}].body`, item.body));
    sections.forEach((item) => record(`section:${item.heading}`, item.lines[0] ?? null));

    return {
      profileUrl: sourceUrl,
      fullName: fullName ?? null,
      headline: headline ?? null,
      currentTitle,
      currentCompany,
      location: location ?? null,
      presentConfirmed,
      avatar,
      followers,
      connections,
      verifiedBadge,
      openToWorkVisible,
      openToWork,
      aboutText,
      topSkills,
      experience,
      education,
      skills,
      skillsTotal,
      skillsShownCount: skills.length,
      activity,
      website: null,
      email: null,
      phone: null,
      contact: emptyContact(sourceUrl),
      wechat: wechatFromText(aboutText, 'ABOUT_TEXT') ?? wechatFromText(headline, 'HEADLINE_TEXT') ?? emptyWechat(),
      sections,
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

  function isOwnContactInfoLink(node, targetProfileUrl) {
    if (!node || node.tagName !== 'A') return false;
    const label = clean(node.textContent);
    if (!label || !CONTACT_HEADING_RE.test(label)) return false;
    let url;
    try { url = new URL(node.href, 'https://www.linkedin.com/'); } catch { return false; }
    if (!/\/overlay\/contact-info\/?$/u.test(url.pathname)) return false;
    const ownerPath = url.pathname.replace(/overlay\/contact-info\/?$/u, '');
    const owner = canonicalProfile(new URL(ownerPath, url).href);
    return Boolean(owner) && owner === targetProfileUrl;
  }

  /**
   * 找 Contact info 浮层。实机教训（2026-09-03）：
   * 1. 真实浮层是原生 <dialog> 元素，旧选择器只认 [role="dialog"] 等，整个找不到；
   * 2. 页面同时挂着 8 个隐藏 dialog（video.js 组件、预创建的空 dialog），
   *    必须按可见尺寸过滤，否则命中隐藏组件后在里面永远找不到关闭按钮。
   */
  function isHiddenOverlay(node) {
    if (node.tagName === 'DIALOG' && !node.open) return true;           // 原生 dialog 未打开即不可见
    if (node.matches?.('.vjs-hidden, .vjs-modal-dialog')) return true;  // video.js 的隐藏组件
    if (node.closest?.('[hidden], [aria-hidden="true"]')) return true;
    const rect = node.getBoundingClientRect?.();
    return Boolean(rect && rect.width > 0 && rect.width < 100);         // 有布局但尺寸不像浮层
  }

  function findContactOverlay(document) {
    for (const node of document.querySelectorAll('dialog, [role="dialog"], [aria-modal="true"], .artdeco-modal, [data-test-modal]')) {
      if (isHiddenOverlay(node)) continue;
      const found = [...node.querySelectorAll('h1, h2, h3, [role="heading"]')].some((h) => CONTACT_HEADING_RE.test(clean(h.textContent) ?? ''));
      if (found) return node;
    }
    return null;
  }

  function isContactDataLabel(node) {
    const label = clean(node?.textContent);
    return Boolean(label) && node?.tagName === 'P' && CONTACT_ROW_LABEL_RE.test(label);
  }

  function emptyWechat() {
    return { id: null, sourceKind: null, excerpt: null };
  }

  function emptyContact(profileUrl = null) {
    return {
      profileUrl: canonicalProfile(profileUrl),
      websites: [], emails: [], phones: [], connectedOn: null,
      instantMessengers: [], socialLinks: [], rawLines: [],
    };
  }

  function normalizedHttpUrl(value) {
    const raw = clean(value);
    if (!raw || !/^https?:\/\//iu.test(raw)) return null;
    try {
      const url = new URL(raw, 'https://www.linkedin.com/');
      return url.protocol === 'http:' || url.protocol === 'https:' ? raw : null;
    } catch { return null; }
  }

  function contactLabelNodes(overlay) {
    return [...overlay.querySelectorAll('p')]
      .filter(isContactDataLabel);
  }

  /**
   * 真实浮层的行是同一容器里的「标签 p + 值 p」；值 p 可能包含链接、纯文本、
   * 多个 span，或者多个嵌套 p。只收集标签 p 后的值 p，避免把下一行或 dialog
   * 其它文本带进当前字段。
   */
  function contactRowAtoms(labelNode) {
    const parent = labelNode.parentElement;
    if (!parent) return [];
    const paragraphs = [...parent.children].filter((node) => node.tagName === 'P');
    const labelIndex = paragraphs.indexOf(labelNode);
    if (labelIndex < 0) return [];
    const valueParagraphs = [];
    for (const paragraph of paragraphs.slice(labelIndex + 1)) {
      if (isContactDataLabel(paragraph)) break;
      const nested = [...paragraph.children].filter((node) => node.tagName === 'P');
      valueParagraphs.push(...(nested.length ? nested : [paragraph]));
    }
    const atoms = [];
    for (const paragraph of valueParagraphs) {
      const nodes = [paragraph, ...paragraph.querySelectorAll('*')];
      for (const node of nodes) {
        const link = node.matches?.('a[href]') ? node : null;
        if (link) {
          atoms.push({ node: link, text: clean(link.textContent) ?? clean(link.getAttribute('aria-label')), href: link.getAttribute('href') });
          continue;
        }
        if (node.querySelector?.('a[href]')) continue;
        if ([...node.children].some((child) => clean(child.textContent))) continue;
        const text = clean(node.textContent);
        if (text) atoms.push({ node, text, href: null });
      }
    }
    const seen = new Set();
    return atoms.filter((atom) => {
      const key = `${atom.href ?? ''}|${atom.text ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function renderedContactRowCount(overlay) {
    return contactLabelNodes(overlay).reduce((count, labelNode) => (
      contactRowAtoms(labelNode).length ? count + 1 : count
    ), 0);
  }

  function websiteLabel(rawLabel) {
    const label = clean(rawLabel);
    if (!label) return null;
    if (/^company$/iu.test(label)) return 'Company';
    if (/^personal$/iu.test(label)) return 'Personal';
    if (/^blog$/iu.test(label)) return 'Blog';
    if (/^portfolio$/iu.test(label)) return 'Portfolio';
    if (/^other$/iu.test(label)) return 'Other';
    return null;
  }

  function socialPlatform(value) {
    const raw = clean(value);
    if (!raw) return null;
    try {
      const host = new URL(raw).hostname.toLowerCase().replace(/^www\./u, '');
      if (host === 'x.com' || host === 'twitter.com') return 'X';
      if (host === 'facebook.com' || host === 'fb.me' || host === 'fb.com') return 'FACEBOOK';
      if (host === 'instagram.com') return 'INSTAGRAM';
      if (host === 'github.com') return 'GITHUB';
      if (host === 'youtube.com' || host === 'youtu.be') return 'YOUTUBE';
      if (host === 'tiktok.com') return 'TIKTOK';
    } catch { /* unknown/short URL stays WEBSITE_OTHER */ }
    return 'WEBSITE_OTHER';
  }

  function socialHandle(url, texts, platform) {
    const textHandle = texts.map((text) => /@[A-Za-z0-9._-]{2,64}/u.exec(text)?.[0]).find(Boolean);
    if (textHandle) return textHandle;
    if (platform !== 'X' || !url) return null;
    try {
      const part = new URL(url).pathname.split('/').filter(Boolean)[0];
      return part ? `@${part.replace(/^@/u, '')}` : null;
    } catch { return null; }
  }

  function contactPhoneType(texts) {
    const line = texts.join(' ');
    if (/\bmobile\b|手机|行動電話/iu.test(line)) return 'Mobile';
    if (/\bwork\b|办公|工作/iu.test(line)) return 'Work';
    if (/\bhome\b|住宅|家庭/iu.test(line)) return 'Home';
    return null;
  }

  function canonicalMessengerType(value) {
    if (/wechat|weixin|微信/iu.test(value)) return 'WeChat';
    if (/whatsapp/iu.test(value)) return 'WhatsApp';
    if (/skype/iu.test(value)) return 'Skype';
    if (/\bqq\b/iu.test(value)) return 'QQ';
    return null;
  }

  function parseContactOverlay(overlay, sourceUrl) {
    const contact = emptyContact(sourceUrl);
    const contactEvidence = [];
    if (!overlay) return { contact, website: null, email: null, phone: null, contactEvidence };
    const labels = contactLabelNodes(overlay);
    const push = (field, value) => {
      const excerpt = clean(value)?.slice(0, 120);
      if (excerpt) contactEvidence.push({ field, excerpt, sourceUrl });
    };
    const addUnique = (list, value, key = JSON.stringify(value)) => {
      if (!list.some((item) => JSON.stringify(item) === key)) list.push(value);
    };
    labels.forEach((labelNode) => {
      const label = clean(labelNode.textContent);
      const atoms = contactRowAtoms(labelNode);
      const texts = atoms.map((atom) => atom.text).filter(Boolean);
      const rawValues = texts.length ? texts : atoms.map((atom) => atom.href).filter(Boolean).map(clean).filter(Boolean);
      const withheld = BIRTHDAY_LABEL_RE.test(label);
      contact.rawLines.push({ label, values: (withheld ? ['[withheld]'] : rawValues).slice(0, 20) });
      push(`contact.rawLines.${label}`, withheld ? '[withheld]' : rawValues.join(' · '));
      if (withheld) return;

      const httpLinks = atoms.map((atom) => ({ ...atom, url: normalizedHttpUrl(atom.href) })).filter((atom) => atom.url);
      if (PROFILE_LABEL_RE.test(label)) {
        const profileLink = httpLinks.map((atom) => canonicalProfile(atom.url)).find(Boolean);
        if (profileLink) contact.profileUrl = profileLink;
        push('contact.profileUrl', contact.profileUrl);
      }
      if (WEBSITE_LABEL_RE.test(label)) {
        for (const atom of httpLinks) {
          if (canonicalProfile(atom.url)) continue;
          const atomIndex = atoms.findIndex((item) => item.node === atom.node);
          const rawLabel = atoms.slice(0, atomIndex).reverse().map((item) => websiteLabel(item.text)).find(Boolean) ?? null;
          const platform = socialPlatform(atom.url);
          addUnique(contact.websites, { url: atom.url, label: websiteLabel(rawLabel), rawLabel, rawText: atom.text ?? atom.url });
          if (platform !== 'WEBSITE_OTHER') {
            addUnique(contact.socialLinks, { platform, url: atom.url, handle: socialHandle(atom.url, texts, platform), rawLabel: rawLabel ?? label });
          } else if (!rawLabel) {
            addUnique(contact.socialLinks, { platform, url: atom.url, handle: null, rawLabel: label });
          }
          push('contact.websites', atom.text ?? atom.url);
        }
        for (const text of texts) {
          const url = normalizedHttpUrl(text);
          if (url && !canonicalProfile(url) && !httpLinks.some((atom) => atom.url === url)) {
            addUnique(contact.websites, { url, label: null, rawLabel: null, rawText: text });
            push('contact.websites', text);
          }
        }
      }
      if (EMAIL_LABEL_RE.test(label)) {
        for (const atom of atoms) {
          const mail = atom.href?.match(/^mailto:([^?]+)/iu)?.[1];
          if (mail) addUnique(contact.emails, { value: decodeURIComponent(mail), source: 'MAILTO' }, `${decodeURIComponent(mail)}|MAILTO`);
          for (const match of (atom.text ?? '').matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu)) {
            const value = match[0];
            if (!contact.emails.some((item) => item.value.toLowerCase() === value.toLowerCase())) addUnique(contact.emails, { value, source: 'TEXT' }, `${value}|TEXT`);
          }
        }
        contact.emails.forEach((item) => push('contact.emails', item.value));
      }
      if (PHONE_LABEL_RE.test(label)) {
        const type = contactPhoneType(texts);
        const phoneKey = (value) => value.replace(/\D/gu, '');
        for (const atom of atoms) {
          const atomIndex = atoms.findIndex((item) => item.node === atom.node);
          const atomType = contactPhoneType(atoms.slice(0, atomIndex + 1).map((item) => item.text).filter(Boolean).slice(-3)) ?? type;
          const tel = atom.href?.match(/^tel:(.+)$/iu)?.[1];
          if (tel) addUnique(contact.phones, { value: clean(decodeURIComponent(tel)), type: atomType, source: 'TEL' }, `${phoneKey(tel)}|TEL`);
          const textMatches = (atom.text ?? '').matchAll(/(?:^|\s)(\+?[\d][\d\s().-]{5,}\d)(?=\s|$)/gu);
          for (const match of textMatches) {
            const value = clean(match[1]);
            if (!contact.phones.some((item) => phoneKey(item.value) === phoneKey(value))) addUnique(contact.phones, { value, type: atomType, source: 'TEXT' }, `${phoneKey(value)}|TEXT`);
          }
        }
        contact.phones.forEach((item) => push('contact.phones', item.value));
      }
      if (CONNECTED_LABEL_RE.test(label)) {
        contact.connectedOn = rawValues[0] ?? null;
        push('contact.connectedOn', contact.connectedOn);
      }
      if (IM_LABEL_RE.test(label) || canonicalMessengerType(label)) {
        const combined = [label, ...texts].join(' ');
        const inferredType = texts.length > 1 ? texts[0] : clean(texts[0]?.split(/[:：]/u)[0]);
        const type = canonicalMessengerType(combined) ?? (inferredType && !IM_LABEL_RE.test(inferredType) ? inferredType : null);
        if (type) {
          const afterTypeIndex = combined.toLocaleLowerCase().indexOf(type.toLocaleLowerCase());
          const tail = afterTypeIndex >= 0 ? combined.slice(afterTypeIndex + type.length) : '';
          const id = /(?:^|[:：\s])([A-Za-z][A-Za-z0-9_-]{5,19})\b/u.exec(tail)?.[1]
            ?? texts.map((text) => /\b[A-Za-z][A-Za-z0-9_-]{5,19}\b/u.exec(text)?.[0]).find(Boolean)
            ?? null;
          addUnique(contact.instantMessengers, { type, id });
          push('contact.instantMessengers', [type, id].filter(Boolean).join(': '));
        }
      }
      if (SOCIAL_LABEL_RE.test(label)) {
        const platformFromLabel = /^x$|twitter/iu.test(label) ? 'X' : label.toUpperCase();
        for (const atom of httpLinks) {
          if (canonicalProfile(atom.url)) continue;
          const platform = socialPlatform(atom.url) === 'WEBSITE_OTHER' ? 'WEBSITE_OTHER' : platformFromLabel;
          addUnique(contact.socialLinks, { platform, url: atom.url, handle: socialHandle(atom.url, texts, platform), rawLabel: label });
        }
        if (!httpLinks.length && (platformFromLabel === 'X')) {
          const handle = texts.map((text) => /@[A-Za-z0-9._-]{2,64}/u.exec(text)?.[0]).find(Boolean) ?? null;
          if (handle) addUnique(contact.socialLinks, { platform: 'X', url: null, handle, rawLabel: label });
        }
      }
    });
    contact.rawLines = contact.rawLines.slice(0, 40);
    if (contact.websites[0]?.url) push('website', contact.websites[0].url);
    if (contact.emails[0]?.value) push('email', contact.emails[0].value);
    if (contact.phones[0]?.value) push('phone', contact.phones[0].value);
    return {
      contact,
      website: contact.websites[0]?.url ?? null,
      email: contact.emails[0]?.value ?? null,
      phone: contact.phones[0]?.value ?? null,
      contactEvidence,
    };
  }

  function createCollector(env = {}) {
    const document = env.document ?? root.document;
    const location = env.location ?? root.location;
    const history = env.history ?? root.history;
    const random = env.random ?? Math.random;
    const now = env.now ?? env.clock ?? (() => Date.now());
    const stamp = env.stamp ?? (() => new Date().toISOString());
    const injectedSleep = env.sleep;
    const navigationTimeoutMs = env.navigationTimeoutMs ?? NAVIGATION_TIMEOUT_MS;
    const overlayTimeoutMs = env.overlayTimeoutMs ?? OVERLAY_TIMEOUT_MS;
    const stepTimeoutMs = Math.max(0, Number(env.stepTimeoutMs ?? STEP_TIMEOUT_MS) || 0);
    const scrollStep = env.scrollStep ?? defaultScrollStep;
    const scrollToTop = env.scrollToTop ?? defaultScrollToTop;
    let activeStepState = null;

    function makeNativeTick(ms) {
      const delay = Math.max(0, Number(ms) || 0);
      const started = now();
      let settled = false;
      let timerId;
      let pollTimerId;
      let frameId;
      let channel;
      let resolveTick;

      const cleanup = () => {
        if (timerId !== undefined) root.clearTimeout?.(timerId);
        if (pollTimerId !== undefined) root.clearTimeout?.(pollTimerId);
        if (frameId !== undefined) root.cancelAnimationFrame?.(frameId);
        try { channel?.port1?.close?.(); } catch { /* 已关闭 */ }
        try { channel?.port2?.close?.(); } catch { /* 已关闭 */ }
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolveTick();
      };
      const elapsed = () => {
        try { return Number(now()) - Number(started); } catch { return delay; }
      };
      const scheduleLongPoll = () => {
        if (settled) return;
        if (typeof root.setTimeout !== 'function') return;
        // 轮询始终使用固定下限，避免最后一段剩余时间又退化成高频回调。
        pollTimerId = root.setTimeout(() => {
          pollTimerId = undefined;
          if (elapsed() >= delay) finish();
          else scheduleLongPoll();
        }, LONG_WAIT_POLL_MS);
      };
      const check = () => {
        if (settled) return;
        if (elapsed() >= delay) {
          finish();
          return;
        }
        if (typeof root.requestAnimationFrame === 'function') frameId = root.requestAnimationFrame(check);
        if (channel) {
          try { channel.port2.postMessage(0); } catch { /* 通道已不可用，交给 timer 兜底 */ }
        }
      };
      const tick = new Promise((resolve) => { resolveTick = resolve; });

      if (delay < BUSY_WAIT_MAX_MS) {
        // 短等待保留三路竞速：它专门应对后台标签页对短 setTimeout 的限速。
        if (typeof root.setTimeout === 'function') timerId = root.setTimeout(finish, delay);
        if (typeof root.requestAnimationFrame === 'function') frameId = root.requestAnimationFrame(check);
        if (typeof root.MessageChannel === 'function') {
          try {
            channel = new root.MessageChannel();
            channel.port1.onmessage = check;
            channel.port2.postMessage(0);
          } catch { channel = null; }
        }
      } else {
        // 长等待只挂一条主 timer。MessageChannel 只探测一次；只有探测回来时已经
        // 越过预期时间点，才说明主 timer 可能被限速，此时启用固定 250ms 的嵌套
        // timer 轮询，绝不占用逐帧 rAF 队列。
        if (typeof root.setTimeout === 'function') timerId = root.setTimeout(finish, delay);
        if (typeof root.MessageChannel === 'function') {
          try {
            channel = new root.MessageChannel();
            channel.port1.onmessage = () => {
              if (settled) return;
              if (elapsed() >= delay) scheduleLongPoll();
            };
            channel.port2.postMessage(0);
          } catch { channel = null; }
        }
      }
      if (delay === 0 && !channel && typeof root.requestAnimationFrame !== 'function' && timerId === undefined) finish();

      return {
        promise: tick,
        cancel() {
          if (settled) return;
          settled = true;
          cleanup();
        },
      };
    }

    function makeTick(ms, useInjectedSleep = true) {
      if (useInjectedSleep && typeof injectedSleep === 'function') {
        return { promise: Promise.resolve().then(() => injectedSleep(ms)), cancel() {} };
      }
      return makeNativeTick(ms);
    }

    const nextTick = (ms) => makeTick(ms).promise;

    const yieldToRenderer = () => new Promise((resolve) => {
      if (typeof root.setTimeout === 'function') root.setTimeout(resolve, 0);
      else resolve();
    });

    function setPhase(phase) {
      if (activeStepState) activeStepState.phase = phase;
    }

    function recordPartial(data) {
      if (activeStepState && data && typeof data === 'object') activeStepState.data = { ...activeStepState.data, ...data };
    }

    function throwIfStepTimedOut() {
      if (activeStepState?.timedOut) throw new Error('AIVOYA_STEP_TIMEOUT');
    }

    const href = () => { try { return location.href; } catch { return ''; } };

    function frameRandom(min, max) {
      const unit = Math.min(1, Math.max(0, Number(random()) || 0));
      return Math.round(min + unit * (max - min));
    }

    function dispatchScroll(scrollTarget, view) {
      try { scrollTarget?.dispatchEvent?.(new (view.Event ?? Event)('scroll')); } catch { /* 忽略 */ }
      try { view.dispatchEvent?.(new (view.Event ?? Event)('scroll')); } catch { /* 忽略 */ }
    }

    async function scrollByFrames(scrollTarget, distance, view) {
      let moved = 0;
      const total = Math.max(1, Number(distance) || 1);
      while (moved < total) {
        const frameDistance = frameRandom(SCROLL_FRAME_MIN_PX, SCROLL_FRAME_MAX_PX);
        try { scrollTarget.scrollTop += frameDistance; } catch { /* 部分环境不支持，忽略 */ }
        dispatchScroll(scrollTarget, view);
        moved += frameDistance;
        if (moved < total) await nextTick(frameRandom(SCROLL_FRAME_MIN_MS, SCROLL_FRAME_MAX_MS));
      }
    }

    async function scrollToTopByFrames(scrollTarget, view) {
      let current = Math.max(0, Number(scrollTarget?.scrollTop) || 0);
      while (current > 0) {
        const frameDistance = Math.min(current, frameRandom(SCROLL_FRAME_MIN_PX, SCROLL_FRAME_MAX_PX));
        try { scrollTarget.scrollTop = Math.max(0, current - frameDistance); } catch { /* 部分环境不支持，忽略 */ }
        dispatchScroll(scrollTarget, view);
        current = Math.max(0, Number(scrollTarget?.scrollTop) || 0);
        if (current > 0) await nextTick(frameRandom(SCROLL_FRAME_MIN_MS, SCROLL_FRAME_MAX_MS));
      }
    }

    async function defaultScrollStep(_document, suppliedTarget = null) {
      const view = document.defaultView ?? root;
      const scrollTarget = suppliedTarget ?? findScrollContainer(document);
      if (scrollTarget) {
        const amount = Math.max(1, Number(scrollTarget.clientHeight) * 0.8 || 1);
        await scrollByFrames(scrollTarget, amount, view);
      }
    }

    /** 读完结果卡滚回顶部：后续 OPEN_PROFILE 靠「在结果卡上真实点击」，卡片要在可见区域内才点得到。 */
    async function defaultScrollToTop() {
      const view = document.defaultView ?? root;
      const scrollTarget = findScrollContainer(document);
      if (scrollTarget?.isConnected === true) await scrollToTopByFrames(scrollTarget, view);
    }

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

    function isCheckpointNow() {
      return detectPageType(document, href()) === 'CHECKPOINT';
    }

    async function pace() {
      const span = PACE_MAX_MS - PACE_MIN_MS;
      await nextTick(Math.round(PACE_MIN_MS + (random() * span)));
    }

    async function scrollPace() {
      const span = SCROLL_PACE_MAX_MS - SCROLL_PACE_MIN_MS;
      await nextTick(Math.round(SCROLL_PACE_MIN_MS + (random() * span)));
    }

    async function waitFor(predicate, timeoutMs = navigationTimeoutMs) {
      const started = now();
      for (;;) {
        try { if (predicate()) return true; } catch { /* 页面切换中 */ }
        if (now() - started >= timeoutMs) return false;
        await nextTick(POLL_INTERVAL_MS);
        throwIfStepTimedOut();
      }
    }

    async function waitForScrollHeightStable() {
      const initial = findScrollContainer(document);
      if (!initial || initial.isConnected !== true) return false;
      let previous = Number(initial.scrollHeight) || 0;
      await waitFor(() => {
        const currentContainer = findScrollContainer(document);
        if (!currentContainer || currentContainer.isConnected !== true) return false;
        const current = Number(currentContainer.scrollHeight) || 0;
        if (current !== previous) { previous = current; return false; }
        return true;
      }, Math.min(navigationTimeoutMs, 1000));
      return true;
    }

    function readyGateState() {
      const main = document.querySelector('main') ?? document.body;
      const container = findScrollContainer(document);
      const seen = sectionsSeen(main);
      return {
        identity: Boolean(profileIdentityHeading(document)),
        bodySection: seen.some((name) => ['about', 'experience', 'education', 'skills'].includes(name)),
        sections: seen,
        height: Number(container?.scrollHeight) || 0,
      };
    }

    /**
     * 资料页主体是虚拟渲染的：姓名很早出现，但 About 等区块和高度可能还在增长。
     * 先用 nextTick 观察身份、主体区块和高度，满足三者后才允许进入滚动采集。
     * 超时只留下诊断并放行；身份锚点完全缺失时仍保留旧的 CONTENT_NOT_READY 保护。
     */
    async function waitForProfileReady() {
      const started = now();
      const heightSamples = [];
      let previousHeight = null;
      let stableSamples = 0;
      let current = readyGateState();

      for (;;) {
        heightSamples.push(current.height);
        if (previousHeight !== null) {
          if (current.height === previousHeight) stableSamples += 1;
          else stableSamples = 0;
        }
        const satisfied = current.identity && current.bodySection && stableSamples >= 2;
        const waitedMs = Math.max(0, Number(now()) - Number(started));
        if (satisfied || waitedMs >= READY_GATE_TIMEOUT_MS) {
          const missingAtStart = [];
          if (!current.identity) missingAtStart.push('identity');
          if (!current.bodySection) missingAtStart.push('about', 'experience', 'education', 'skills');
          if (stableSamples < 2) missingAtStart.push('heightStable');
          return {
            waitedMs,
            satisfied,
            startedBeforeReady: !satisfied,
            missingAtStart: satisfied ? [] : missingAtStart,
            heightAtStart: current.height,
            heightSamples,
          };
        }
        previousHeight = current.height;
        await nextTick(READY_GATE_SAMPLE_INTERVAL_MS);
        throwIfStepTimedOut();
        current = readyGateState();
      }
    }

    function profileContentSignature() {
      const main = document.querySelector('main') ?? document.body;
      const container = findScrollContainer(document);
      return [
        Number(container?.scrollHeight) || 0,
        sectionsSeen(main).join('|'),
        main?.textContent ?? '',
      ].join('\u0000');
    }

    async function waitForProfileContentStable() {
      const started = now();
      let previous = profileContentSignature();
      let stableSamples = 0;
      const timeoutMs = Math.min(navigationTimeoutMs, READY_GATE_TIMEOUT_MS);
      for (;;) {
        await nextTick(READY_GATE_SAMPLE_INTERVAL_MS);
        throwIfStepTimedOut();
        const current = profileContentSignature();
        if (current === previous) stableSamples += 1;
        else stableSamples = 0;
        if (stableSamples >= 2) return true;
        previous = current;
        if (Math.max(0, Number(now()) - Number(started)) >= timeoutMs) return false;
      }
    }

    async function scrollWithinContainer() {
      const view = document.defaultView ?? root;
      const scrollTarget = findScrollContainer(document);
      if (!scrollTarget || scrollTarget.isConnected !== true) return;
      const amount = Math.max(1, Number(scrollTarget.clientHeight) * 0.8 || 1);
      await scrollByFrames(scrollTarget, amount, view);
    }

    function scrollMetrics() {
      const container = findScrollContainer(document);
      if (!container || container.isConnected !== true) return { scrollTop: 0, scrollHeight: 0, clientHeight: 0, measurable: false };
      const scrollTop = Number(container.scrollTop) || 0;
      const scrollHeight = Number(container.scrollHeight) || 0;
      const clientHeight = Number(container.clientHeight) || 0;
      return {
        scrollTop,
        scrollHeight,
        clientHeight,
        measurable: clientHeight > 0 && scrollHeight > clientHeight,
      };
    }

    function pinToBottom() {
      const view = document.defaultView ?? root;
      const scrollTarget = findScrollContainer(document);
      if (!scrollTarget || scrollTarget.isConnected !== true) return;
      const scrollHeight = Number(scrollTarget.scrollHeight) || 0;
      const clientHeight = Number(scrollTarget.clientHeight) || 0;
      try { scrollTarget.scrollTop = Math.max(0, scrollHeight - clientHeight); } catch { /* 部分环境不支持，忽略 */ }
      try { scrollTarget.dispatchEvent?.(new (view.Event ?? Event)('scroll')); } catch { /* 忽略 */ }
    }

    function isMenuButton(node) {
      const hasPopup = clean(node?.getAttribute?.('aria-haspopup'))?.toLowerCase();
      if (hasPopup === 'true' || hasPopup === 'menu') return true;
      if (!node?.hasAttribute?.('aria-expanded')) return false;
      const role = clean(node.getAttribute('role'))?.toLowerCase();
      const controls = clean(node.getAttribute('aria-controls'));
      const controlledMenu = controls ? document.getElementById(controls)?.matches?.('[role="menu"], [role="menubar"]') : false;
      return ['menuitem', 'combobox', 'listbox', 'treeitem'].includes(role)
        || Boolean(node.closest?.('[role="menu"], [role="menubar"]'))
        || Boolean(controlledMenu);
    }

    function isExpandButton(node) {
      if (node?.tagName !== 'BUTTON' || isDisabled(node) || isMenuButton(node)) return false;
      const label = clean(node.getAttribute('aria-label')) ?? clean(node.textContent);
      return Boolean(label) && SEE_MORE_RE.test(label);
    }

    function hasUnsafeNavigationAncestor(node) {
      const targetProfileUrl = canonicalNavigationProfile(href());
      let current = node;
      for (let depth = 0; current && depth < 12; depth += 1, current = current.parentElement) {
        if (current.tagName !== 'A' || !current.hasAttribute('href')) continue;
        const ancestorProfileUrl = canonicalNavigationProfile(current.getAttribute('href'));
        if (ancestorProfileUrl !== targetProfileUrl) return true;
      }
      return false;
    }

    function sameGuardedAddress(beforeHref, beforeProfile, beforeIdentity, afterHref) {
      const afterProfile = canonicalProfile(afterHref);
      const afterIdentity = canonicalNavigationProfile(afterHref);
      if (beforeProfile || afterProfile || beforeIdentity || afterIdentity) return afterIdentity === beforeIdentity;
      return afterHref === beforeHref;
    }

    function unexpectedNavigationResult(navigatedTo, recovered) {
      return {
        blockedReason: 'UNEXPECTED_NAVIGATION',
        data: {
          ...(activeStepState?.data ?? {}),
          navigatedTo,
          recovered,
        },
      };
    }

    /**
     * 所有 safeClick 都经过统一地址守卫。预期导航只保留原有落点校验，
     * 页内点击则在最短稳定间隔后确认仍是同一地址/同一资料身份。
     */
    function clickGuarded(node, isAllowed, { expectNavigation = false } = {}) {
      if (!node || !isAllowed(node)) throw new Error('AIVOYA_UNSAFE_CLICK');
      const beforeHref = href();
      const beforeProfile = canonicalProfile(beforeHref);
      const beforeIdentity = canonicalNavigationProfile(beforeHref);
      node.click();
      if (expectNavigation) return Promise.resolve({ ok: true });
      return nextTick(POLL_INTERVAL_MS).then(async () => {
        const navigatedTo = href();
        if (sameGuardedAddress(beforeHref, beforeProfile, beforeIdentity, navigatedTo)) return { ok: true };

        let recovered = false;
        try {
          if (typeof history?.back === 'function') {
            history.back();
            recovered = await waitFor(() => href() === beforeHref, 5000);
          }
        } catch { /* 页面切换或步骤超时，仍需返回阻断结果 */ }
        return unexpectedNavigationResult(navigatedTo, recovered);
      });
    }

    /* 唯一的真实点击入口：所有动作都由 clickGuarded 执行。 */
    function safeClick(node, isAllowed, options) {
      return clickGuarded(node, isAllowed, options);
    }

    function clickProfileAnchor(anchor) {
      return safeClick(anchor, (node) => node.tagName === 'A' && Boolean(canonicalProfile(node.href)), { expectNavigation: true });
    }

    function clickPagerButton(button) {
      return safeClick(button, (node) => {
        const label = clean(node.getAttribute('aria-label')) ?? clean(node.textContent);
        return Boolean(label) && NEXT_LABEL_RE.test(label) && !isDisabled(node);
      }, { expectNavigation: true });
    }

    /* 内容展开：只接受「see more/展开」这类按钮，不接受任何导航或写操作按钮。 */
    function clickExpandButton(button) {
      if (isExpandButton(button) && hasUnsafeNavigationAncestor(button)) return false;
      return safeClick(button, isExpandButton);
    }

    /* Contact info 入口：只接受属于当前目标资料自己的 /overlay/contact-info/ 链接。 */
    function clickContactInfoLink(anchor, targetProfileUrl) {
      return safeClick(anchor, (node) => isOwnContactInfoLink(node, targetProfileUrl));
    }

    /* 关闭浮层：只接受明确标注 Dismiss/Close 的按钮。 */
    function clickOverlayClose(button) {
      return safeClick(button, (node) => node.tagName === 'BUTTON' && CLOSE_LABEL_RE.test(clean(node.getAttribute('aria-label')) ?? ''));
    }

    function findSeeMoreButtons(container, limit) {
      if (!container) return [];
      const found = [];
      for (const node of container.querySelectorAll('button')) {
        if (isDisabled(node)) continue;
        if (isExpandButton(node) && !hasUnsafeNavigationAncestor(node)) found.push(node);
        if (found.length >= limit) break;
      }
      return found;
    }

    async function expandSeeMoreIn(container, limit) {
      if (!container) return null;
      for (const button of findSeeMoreButtons(container, limit)) {
        if (isCheckpointNow()) return null;
        await pace();
        throwIfStepTimedOut();
        const clickResult = await clickExpandButton(button);
        if (clickResult?.blockedReason) return clickResult;
        await nextTick(POLL_INTERVAL_MS);
        throwIfStepTimedOut();
      }
      return null;
    }

    /** Experience/Education/Skills 等区块在真实页面上懒加载：滚动触发渲染，真正到底才停止。 */
    /**
     * 实机结论（2026-09-03）：新版资料页是虚拟滚动——滚过去的区块会被从 DOM 卸载。
     * 滚到底再读，About/Skills 早就不在了（只剩 Experience 和顶部卡）。
     * 所以必须边滚边读：每一步都对当前 DOM 快照一次，最后按区块合并。
     * 返回快照数组，由 readProfileStep 与最终读取合并。
    */
    async function scrollToLoadLazyContent(snapshot = null) {
      const snapshots = [];
      const scrollSteps = [];
      const containerDiagnostics = {
        relocations: 0,
        detachedDetected: 0,
        ineffectiveScrolls: 0,
        finalTag: null,
        mainScrollTopAtEnd: 0,
      };
      let lastContainer = null;
      let validateScrollEffect = null;
      let consecutiveIneffective = 0;
      let lastObservedMainScrollTop = 0;
      let blockedReason = null;
      let blockedData = null;
      const take = async () => {
        if (!snapshot) return;
        try { snapshots.push(snapshot()); } catch { /* 单次快照失败不影响滚动 */ }
        await yieldToRenderer();
      };
      const started = now();
      let budgetExhausted = false;
      let reachedBottom = false;
      const dwell = {
        rounds: 0,
        scrollsIssued: 0,
        topAtDwellStart: null,
        topAtDwellEnd: null,
        topAdvanced: false,
        heightAtFirstBottom: null,
        heightAtEnd: null,
        grewDuringDwell: false,
        exitReason: null,
      };
      const labelContainer = (container) => container?.tagName
        ? `${container.tagName}${container.id ? `#${container.id}` : ''}`
        : null;
      const readMainScrollTop = () => Number(document.querySelector('main')?.scrollTop) || 0;
      const locateLiveContainer = () => {
        let container = findScrollContainer(document);
        if (!container || container.isConnected !== true) {
          if (container) containerDiagnostics.detachedDetected += 1;
          container = findScrollContainer(document);
        }
        if (!container || container.isConnected !== true) {
          if (container) containerDiagnostics.detachedDetected += 1;
          return null;
        }
        if (validateScrollEffect === null) {
          validateScrollEffect = Number(container.clientHeight) > 0
            && Number(container.scrollHeight) > Number(container.clientHeight);
        }
        if (lastContainer && lastContainer !== container) containerDiagnostics.relocations += 1;
        lastContainer = container;
        containerDiagnostics.finalTag = labelContainer(container);
        return container;
      };
      const forceRelocate = () => {
        const container = findScrollContainer(document);
        if (!container || container.isConnected !== true) {
          containerDiagnostics.detachedDetected += 1;
          return null;
        }
        containerDiagnostics.relocations += 1;
        lastContainer = container;
        containerDiagnostics.finalTag = labelContainer(container);
        return container;
      };
      const failureData = () => ({
        scrollSteps: scrollSteps.slice(),
        container: { ...containerDiagnostics, mainScrollTopAtEnd: readMainScrollTop() },
      });
      const result = () => {
        containerDiagnostics.mainScrollTopAtEnd = lastObservedMainScrollTop || readMainScrollTop();
        if (!containerDiagnostics.finalTag) containerDiagnostics.finalTag = labelContainer(lastContainer);
        dwell.topAdvanced = Number(dwell.topAtDwellEnd) > Number(dwell.topAtDwellStart);
        return { snapshots, budgetExhausted, reachedBottom, scrollSteps, dwell, container: containerDiagnostics, blockedReason, blockedData };
      };
      const performScroll = async () => {
        const container = locateLiveContainer();
        if (!container) {
          blockedReason = 'SCROLL_CONTAINER_DETACHED';
          blockedData = failureData();
          return { issued: false, effective: false, attemptedScrollTop: null, readbackScrollTop: null, mainTop: readMainScrollTop(), containerTag: null, containerId: null, containerConnected: false };
        }
        const before = Number(container.scrollTop) || 0;
        const scrollHeight = Number(container.scrollHeight) || 0;
        const clientHeight = Number(container.clientHeight) || 0;
        const measurable = clientHeight > 0 && scrollHeight > clientHeight;
        const amount = Math.max(1, clientHeight * 0.8 || 1);
        const attemptedScrollTop = before + amount;
        const mainBefore = readMainScrollTop();
        try { await scrollStep(document, container); } catch { /* 回读仍会把无效滚动暴露出来 */ }
        const readbackScrollTop = Number(container.scrollTop) || 0;
        const containerConnected = container.isConnected === true;
        const mainTop = readMainScrollTop();
        const alreadyAtBottom = clientHeight > 0 && scrollHeight > clientHeight
          && before + clientHeight >= scrollHeight - 24;
        const mainCrossCheckFailed = validateScrollEffect && measurable && readbackScrollTop !== before
          && mainBefore === 0
          && mainTop === 0
          && container !== document.querySelector('main');
        const effective = !validateScrollEffect || (containerConnected && measurable
          && (readbackScrollTop !== before || alreadyAtBottom)
          && !mainCrossCheckFailed);
        if (!effective) {
          containerDiagnostics.ineffectiveScrolls += 1;
          consecutiveIneffective += 1;
          if (!containerConnected) {
            containerDiagnostics.detachedDetected += 1;
            forceRelocate();
          } else if (consecutiveIneffective >= 2) {
            const relocated = forceRelocate();
            if (!relocated || relocated === container) {
              blockedReason = 'SCROLL_INEFFECTIVE';
              blockedData = {
                ...failureData(), attemptedScrollTop, readbackScrollTop,
                containerTag: container.tagName ?? null,
                containerId: container.id ?? null,
                containerConnected,
              };
            } else {
              consecutiveIneffective = 0;
            }
          }
        } else {
          consecutiveIneffective = 0;
        }
        return {
          issued: true,
          effective, attemptedScrollTop, readbackScrollTop, mainTop,
          containerTag: container.tagName ?? null,
          containerId: container.id ?? null,
          containerConnected,
        };
      };
      const overBudget = () => now() - started >= LAZY_LOAD_BUDGET_MS;
      await take();
      recordPartial({ snapshots: snapshots.slice(), dwell, container: containerDiagnostics });
      if (overBudget()) return result();
      for (let step = 0; step < MAX_SCROLL_STEPS; step += 1) {
        if (isCheckpointNow()) return result();
        if (overBudget()) { budgetExhausted = true; break; }
        const scrollObservation = await performScroll();
        if (blockedReason) {
          scrollSteps.push({ step: step + 1, phase: 'SCROLL', scrollTop: 0, scrollHeight: 0, clientHeight: 0, atBottom: false, ...scrollObservation, sectionsSeen: sectionsSeen(document.querySelector('main') ?? document.body) });
          blockedData = { ...failureData(), ...(blockedData ?? {}) };
          recordPartial({ snapshots: snapshots.slice(), scrollSteps: scrollSteps.slice(), container: containerDiagnostics });
          return result();
        }
        await waitForScrollHeightStable();
        throwIfStepTimedOut();
        await scrollPace();
        throwIfStepTimedOut();
        await take();
        recordPartial({ snapshots: snapshots.slice(), container: containerDiagnostics });
        const metrics = scrollMetrics();
        const atBottom = metrics.measurable
          && metrics.scrollTop + metrics.clientHeight >= metrics.scrollHeight - 24;
        const main = document.querySelector('main') ?? document.body;
        scrollSteps.push({
          step: step + 1,
          phase: 'SCROLL',
          scrollTop: metrics.scrollTop,
          scrollHeight: metrics.scrollHeight,
          clientHeight: metrics.clientHeight,
          atBottom,
          ...scrollObservation,
          sectionsSeen: sectionsSeen(main),
        });
        lastObservedMainScrollTop = scrollObservation.mainTop;
        if (atBottom) {
          dwell.heightAtFirstBottom = metrics.scrollHeight;
          dwell.heightAtEnd = metrics.scrollHeight;
          dwell.topAtDwellStart = metrics.scrollTop;
          dwell.topAtDwellEnd = metrics.scrollTop;
          let previousHeight = metrics.scrollHeight;
          let previousTop = metrics.scrollTop;
          let stableRounds = 0;
          for (let dwellRound = 0; dwellRound < MAX_DWELL_ROUNDS; dwellRound += 1) {
            if (overBudget()) {
              budgetExhausted = true;
              dwell.exitReason = 'BUDGET';
              break;
            }
            const dwellObservation = await performScroll();
            if (dwellObservation.issued) dwell.scrollsIssued += 1;
            if (blockedReason) {
              dwell.exitReason = 'SCROLL_BLOCKED';
              const blockedMetrics = scrollMetrics();
              dwell.topAtDwellEnd = blockedMetrics.scrollTop;
              scrollSteps.push({
                step: step + 1,
                phase: 'DWELL',
                dwellRound: dwell.rounds + 1,
                scrollTop: blockedMetrics.scrollTop,
                scrollHeight: blockedMetrics.scrollHeight,
                clientHeight: blockedMetrics.clientHeight,
                atBottom: blockedMetrics.measurable
                  && blockedMetrics.scrollTop + blockedMetrics.clientHeight >= blockedMetrics.scrollHeight - 24,
                ...dwellObservation,
                sectionsSeen: sectionsSeen(document.querySelector('main') ?? document.body),
              });
              blockedData = { ...failureData(), ...(blockedData ?? {}) };
              recordPartial({ snapshots: snapshots.slice(), scrollSteps: scrollSteps.slice(), dwell, container: containerDiagnostics });
              return result();
            }
            await nextTick(BOTTOM_DWELL_INTERVAL_MS);
            throwIfStepTimedOut();
            dwell.rounds += 1;
            const dwellMetrics = scrollMetrics();
            dwell.heightAtEnd = dwellMetrics.scrollHeight;
            await take();
            recordPartial({ snapshots: snapshots.slice(), dwell, container: containerDiagnostics });
            const dwellMain = document.querySelector('main') ?? document.body;
            scrollSteps.push({
              step: step + 1,
              phase: 'DWELL',
              dwellRound: dwell.rounds,
              scrollTop: dwellMetrics.scrollTop,
              scrollHeight: dwellMetrics.scrollHeight,
              clientHeight: dwellMetrics.clientHeight,
              atBottom: dwellMetrics.measurable
                && dwellMetrics.scrollTop + dwellMetrics.clientHeight >= dwellMetrics.scrollHeight - 24,
              ...dwellObservation,
              sectionsSeen: sectionsSeen(dwellMain),
            });
            lastObservedMainScrollTop = readMainScrollTop();
            dwell.topAtDwellEnd = dwellMetrics.scrollTop;
            if (overBudget()) {
              budgetExhausted = true;
              dwell.exitReason = 'BUDGET';
              break;
            }
            if (dwellMetrics.scrollHeight !== previousHeight || dwellMetrics.scrollTop !== previousTop) {
              stableRounds = 0;
              previousHeight = dwellMetrics.scrollHeight;
              previousTop = dwellMetrics.scrollTop;
            } else {
              stableRounds += 1;
              if (stableRounds >= BOTTOM_DWELL_STABLE_ROUNDS) {
                reachedBottom = true;
                dwell.exitReason = 'STABLE';
                break;
              }
            }
            if (dwellRound + 1 >= MAX_DWELL_ROUNDS) dwell.exitReason = 'MAX_ROUNDS';
          }
          dwell.grewDuringDwell = Number(dwell.heightAtEnd) > Number(dwell.heightAtFirstBottom);
          if (dwell.exitReason === 'MAX_ROUNDS') reachedBottom = false;
          if (dwell.exitReason === 'BUDGET') reachedBottom = false;
          if (dwell.exitReason) break;
        }
        if (overBudget()) { budgetExhausted = true; break; }
      }
      dwell.grewDuringDwell = Number(dwell.heightAtEnd) > Number(dwell.heightAtFirstBottom);
      dwell.topAdvanced = Number(dwell.topAtDwellEnd) > Number(dwell.topAtDwellStart);
      if (reachedBottom) {
        await scrollToTop();
        await waitForProfileContentStable();
        await take();
        recordPartial({ snapshots: snapshots.slice(), dwell, container: containerDiagnostics });
      }
      if (blockedReason) blockedData = blockedData ?? failureData();
      return result();
    }

    function mainTextLength() {
      const main = document.querySelector('main') ?? document.body;
      const value = typeof main?.innerText === 'string' ? main.innerText : main?.textContent;
      return typeof value === 'string' ? value.trim().length : 0;
    }

    function resultScrollSignal() {
      const main = document.querySelector('main');
      const view = document.defaultView;
      const mainOverflow = view?.getComputedStyle?.(main)?.overflowY ?? main?.style?.overflowY ?? '';
      const found = findScrollContainer(document);
      const rootScroller = document.scrollingElement ?? document.documentElement;
      const candidate = /^(?:auto|scroll)$/iu.test(mainOverflow) && main
        ? main
        : found;
      // 只读取实际的 LinkedIn 内层滚动容器；document.scrollingElement 在真机上恒定，
      // 落回它会重新制造一个不会增长的停止信号，因此这里改用内容长度兜底。
      const isInnerContainer = candidate
        && candidate !== rootScroller
        && candidate !== document.documentElement
        && candidate !== document.body;
      if (isInnerContainer) {
        const height = Number(candidate.scrollHeight);
        if (Number.isFinite(height)) return Math.max(0, height);
      }
      return mainTextLength();
    }

    /**
     * 结果页的内容门与资料页 waitForProfileReady() 对齐：只观察页面内容，
     * 不等待 /in/ 锚点。锚点为零可能是正常的 LinkedIn Member 匿名结果。
     */
    async function waitForResultReady() {
      const started = now();
      const textSamples = [];
      let previousLength = null;
      let stableSamples = 0;
      let currentLength = mainTextLength();

      for (;;) {
        textSamples.push(currentLength);
        if (previousLength !== null) {
          if (currentLength === previousLength && currentLength > RESULTS_READY_TEXT_THRESHOLD) stableSamples += 1;
          else stableSamples = 0;
        }
        const satisfied = currentLength > RESULTS_READY_TEXT_THRESHOLD && stableSamples >= 2;
        const waitedMs = Math.max(0, Number(now()) - Number(started));
        if (satisfied || waitedMs >= READY_GATE_TIMEOUT_MS) {
          return {
            waitedMs,
            satisfied,
            mainTextLength: currentLength,
            stableSamples,
            textSamples,
          };
        }
        previousLength = currentLength;
        await nextTick(READY_GATE_SAMPLE_INTERVAL_MS);
        throwIfStepTimedOut();
        currentLength = mainTextLength();
      }
    }

    /**
     * 搜索结果页同样懒加载：首屏外的内容没滚到就不会渲染，READ_RESULT_CARDS
     * 执行前先滚到底把当前页内容全部触发出来。停止信号只读内层滚动容器的高度，
     * 找不到内层容器时读 main 文本长度；两者都与 readResultCards 的解析结果无关。
     */
    async function scrollToLoadResultCards() {
      const signal = resultScrollSignal;
      let previous = signal();
      let stable = 0;
      for (let step = 0; step < MAX_SEARCH_SCROLL_STEPS; step += 1) {
        if (isCheckpointNow()) break;
        await scrollStep(document);
        await waitForScrollHeightStable(findScrollContainer(document));
        await scrollPace();
        throwIfStepTimedOut();
        const current = signal();
        // 起点为 0 只表示尚未观察到可比较的内容，不能把「一直是 0」当成稳定。
        if (previous > 0 && current <= previous) {
          stable += 1;
          if (stable >= SCROLL_STABLE_LIMIT) break;
        } else {
          stable = 0;
        }
        previous = current;
      }
      await scrollToTop();
    }

    async function expandActivitySeeMore() {
      const main = document.querySelector('main') ?? document.body;
      const section = findSectionByHeading(main, ACTIVITY_HEADING_RE);
      if (!section) return null;
      for (const card of activityCards(section).slice(0, MAX_ACTIVITY_POSTS)) {
        if (isCheckpointNow()) return null;
        const result = await expandSeeMoreIn(card, MAX_SEE_MORE_PER_ACTIVITY_POST);
        if (result?.blockedReason) return result;
      }
      return null;
    }

    function readContactInfoEmpty(targetProfileUrl) {
      return {
        contact: emptyContact(targetProfileUrl), website: null, email: null, phone: null,
        contactEvidence: [], contactSkippedReason: null,
      };
    }

    function isContactTriggerVisible(node) {
      if (!node) return false;
      const style = document.defaultView?.getComputedStyle?.(node);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
      const rect = node.getBoundingClientRect?.();
      if (!rect || (rect.width === 0 && rect.height === 0)) return true;
      const view = document.defaultView ?? root;
      const viewportHeight = Number(view.innerHeight) || Number(document.documentElement?.clientHeight) || Infinity;
      const viewportWidth = Number(view.innerWidth) || Number(document.documentElement?.clientWidth) || Infinity;
      return rect.bottom >= 0 && rect.right >= 0 && rect.top <= viewportHeight && rect.left <= viewportWidth;
    }

    /** 点开 Contact info 浮层读取网站／邮箱／电话，读完立即关闭；找不到入口时留下诊断原因。 */
    async function readContactInfo(targetProfileUrl) {
      const empty = {
        contact: emptyContact(targetProfileUrl), website: null, email: null, phone: null,
        contactEvidence: [], contactSkippedReason: null,
      };
      await scrollToTop();
      const main = document.querySelector('main') ?? document.body;
      // 只在点击前找一次真正的触发器：精确文本 + 自己资料的 overlay href。
      // 浮层打开后不再用 overlay href 选择器扫描页面，避免 LinkedIn 的 href 污染。
      const findContactLink = () => [...(main?.querySelectorAll('a') ?? [])]
        .find((node) => isOwnContactInfoLink(node, targetProfileUrl) && isContactTriggerVisible(node));
      let link = findContactLink();
      if (!link && scrollMetrics().measurable) {
        await waitFor(() => {
          link = findContactLink();
          return Boolean(link);
        }, Math.min(overlayTimeoutMs, 1000));
      }
      if (isCheckpointNow()) return { ...empty, contactSkippedReason: 'CHECKPOINT_BEFORE_CONTACT' };
      if (!link) return { ...empty, contactSkippedReason: 'CONTACT_TRIGGER_NOT_FOUND_AFTER_SCROLL_TO_TOP' };
      await pace();
      throwIfStepTimedOut();
      let clickResult;
      try { clickResult = await clickContactInfoLink(link, targetProfileUrl); } catch {
        return { ...empty, contactSkippedReason: 'CONTACT_TRIGGER_CLICK_FAILED' };
      }
      if (clickResult?.blockedReason) return { ...empty, navigationBlock: clickResult };
      const appeared = await waitFor(() => Boolean(findContactOverlay(document)), overlayTimeoutMs);
      throwIfStepTimedOut();
      if (isCheckpointNow()) return { ...empty, contactSkippedReason: 'CHECKPOINT_AFTER_CONTACT_CLICK' };
      const overlay = appeared ? findContactOverlay(document) : null;
      if (!overlay) {
        const closeResult = await closeContactOverlay(null, targetProfileUrl);
        if (closeResult?.blockedReason) return { ...empty, navigationBlock: closeResult };
        return { ...empty, contactSkippedReason: 'CONTACT_OVERLAY_TIMEOUT' };
      }
      let result = empty;
      if (overlay) {
        let previousRows = 0;
        let stableRows = 0;
        const rowsReady = await waitFor(() => {
          const rows = renderedContactRowCount(overlay);
          if (rows > previousRows) stableRows = 0;
          else if (rows > 0) stableRows += 1;
          previousRows = rows;
          return rows > 0 && stableRows >= 2;
        }, CONTACT_ROWS_TIMEOUT_MS);
        throwIfStepTimedOut();
        result = parseContactOverlay(overlay, targetProfileUrl);
        recordPartial(result);
        const renderedRows = renderedContactRowCount(overlay);
        if (!rowsReady) result.contactSkippedReason = renderedRows > 0
          ? 'CONTACT_ROWS_TIMEOUT_WHILE_GROWING'
          : 'CONTACT_ROWS_NEVER_RENDERED';
      }
      const closeResult = await closeContactOverlay(overlay, targetProfileUrl);
      if (closeResult?.blockedReason) return { ...empty, navigationBlock: closeResult };
      if (result.contactSkippedReason === null || result.contactSkippedReason === undefined) {
        result.contactSkippedReason = result.contact.rawLines.length ? null : 'CONTACT_ROWS_NEVER_RENDERED';
      }
      return result;
    }

    /**
     * 关闭浮层并确保 URL 回到规范资料页。三重兜底，实机验证过：
     * Dismiss 按钮 → 原生 dialog.close() → history.back()（overlay 是路由，后退即还原）。
     * 这一步失败会让任务卡死（后续落点判定全部失败），所以无论浮层找没找到，
     * 只要 URL 还挂在 /overlay/ 下就必须还原——这是防卡死保险，不是可选清理。
     */
    async function closeContactOverlay(overlay, targetProfileUrl) {
      if (isCheckpointNow()) return;
      const dismiss = [...(overlay?.querySelectorAll('button') ?? [])].find((btn) => CLOSE_LABEL_RE.test(clean(btn.getAttribute('aria-label')) ?? ''));
      if (dismiss) {
        await pace();
        try {
          const clickResult = await clickOverlayClose(dismiss);
          if (clickResult?.blockedReason) return clickResult;
        } catch { /* 继续走兜底 */ }
      } else if (overlay && typeof overlay.close === 'function') {
        await pace();
        try { overlay.close(); } catch { /* 继续走兜底 */ }
      }
      const overlayGone = await waitFor(() => !findContactOverlay(document) && !/\/overlay\//u.test(href()), 4000);
      throwIfStepTimedOut();
      if (!overlayGone && /\/overlay\//u.test(href())) {
        try { history.back(); } catch { /* 已尽力，交给上层落点判定 */ }
        await waitFor(() => canonicalProfile(href()) === targetProfileUrl, 5000);
      }
      return null;
    }

    async function enrichProfilePage(targetProfileUrl) {
      setPhase('LAZY_LOAD');
      const lazyLoad = await scrollToLoadLazyContent(() => readSectionsSnapshot(document));
      throwIfStepTimedOut();
      const { snapshots, budgetExhausted, reachedBottom, scrollSteps, dwell, container } = lazyLoad;
      recordPartial({ snapshots: snapshots.slice(), budgetExhausted, reachedBottom, scrollSteps, dwell, container });
      if (lazyLoad.blockedReason) {
        return {
          navigationBlock: {
            blockedReason: lazyLoad.blockedReason,
            data: {
              ...(lazyLoad.blockedData ?? {}),
              scrollSteps,
              container,
              collectionDiagnostics: { scrollSteps, container },
            },
          },
          snapshots, budgetExhausted, reachedBottom, scrollSteps, dwell, container,
        };
      }
      if (isCheckpointNow()) return { ...readContactInfoEmpty(targetProfileUrl), snapshots, budgetExhausted, dwell, container };
      const main = document.querySelector('main') ?? document.body;
      setPhase('EXPAND_ABOUT');
      const aboutExpansion = await expandSeeMoreIn(findSectionByHeading(main, ABOUT_HEADING_RE), 1);
      if (aboutExpansion?.blockedReason) return { navigationBlock: aboutExpansion, snapshots, budgetExhausted };
      throwIfStepTimedOut();
      if (isCheckpointNow()) return { ...readContactInfoEmpty(targetProfileUrl), snapshots, budgetExhausted, dwell, container };
      setPhase('EXPAND_ACTIVITY');
      const activityExpansion = await expandActivitySeeMore();
      if (activityExpansion?.blockedReason) return { navigationBlock: activityExpansion, snapshots, budgetExhausted };
      throwIfStepTimedOut();
      if (isCheckpointNow()) return { ...readContactInfoEmpty(targetProfileUrl), snapshots, budgetExhausted, dwell, container };
      setPhase('CONTACT');
      return {
        ...(await readContactInfo(targetProfileUrl)), snapshots, budgetExhausted, reachedBottom, scrollSteps, dwell, container,
      };
    }

    async function detectPage(input = {}) {
      // 调度器用同一个 DETECT_PAGE 入口轮询页面可见性；只在显式探针请求时读取
      // hidden，避免把临时窗口状态混进普通页面识别和导航落点判定。
      if (input?.visibilityProbe === true && document?.visibilityState === 'hidden') {
        return blocked('DETECT_PAGE', 'TAB_NOT_VISIBLE', { visibilityState: document?.visibilityState ?? null });
      }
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
      const readyGate = await waitForResultReady();
      const notReadyDiagnostics = {
        anchorCount: (document.querySelector('main') ?? document.body)?.querySelectorAll('a[href*="/in/"]').length ?? 0,
        parsedCardCount: 0,
        mainTextLength: readyGate.mainTextLength,
        currentUrl: href(),
        readyGate,
      };
      if (!readyGate.satisfied) {
        recordPartial({ resultDiagnostics: notReadyDiagnostics });
        return blocked('READ_RESULT_CARDS', 'NOT_READY', {
          resultState: 'NOT_READY',
          resultDiagnostics: notReadyDiagnostics,
          collectionDiagnostics: notReadyDiagnostics,
        });
      }
      await scrollToLoadResultCards();
      if (isCheckpointNow()) return blocked('READ_RESULT_CARDS', 'SECURITY_CHECK', {});
      const skipOverreach = [];
      const cards = readResultCards(document, skipOverreach);
      const main = document.querySelector('main') ?? document.body;
      const anchorCount = main?.querySelectorAll('a[href*="/in/"]').length ?? 0;
      const resultDiagnostics = {
        anchorCount,
        parsedCardCount: cards.length,
        mainTextLength: mainTextLength(),
        currentUrl: href(),
        readyGate,
      };
      const collectionDiagnostics = { ...resultDiagnostics, skipOverreach };
      if (cards.length > 0) {
        return envelope('READ_RESULT_CARDS', 'OK', null, {
          cards,
          resultState: 'CARDS_FOUND',
          resultDiagnostics,
          collectionDiagnostics,
        });
      }
      if (anchorCount > 0) {
        return blocked('READ_RESULT_CARDS', 'PARSE_FAILED', {
          resultState: 'PARSE_FAILED',
          resultDiagnostics,
          collectionDiagnostics,
        });
      }
      return envelope('READ_RESULT_CARDS', 'OK', null, {
        cards: [],
        resultState: 'NO_ACCESSIBLE_PROFILES',
        resultDiagnostics,
        collectionDiagnostics,
      });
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
      recordPartial({ profileUrl: target });

      await scrollWithinContainer();
      await pace();
      throwIfStepTimedOut();
      await clickProfileAnchor(anchor);

      const arrived = await waitFor(() => {
        const current = href();
        if (hasSecurityCheck(document, new URL(current, 'https://www.linkedin.com/').pathname.toLowerCase())) return true;
        return canonicalProfile(current) === target && Boolean((document.querySelector('main') ?? document.body)?.querySelector('h1, h2'));
      });
      if (!arrived) return blocked('OPEN_PROFILE', 'NAVIGATION_TIMEOUT', { profileUrl: target });
      if (detectPageType(document, href()) === 'CHECKPOINT') return blocked('OPEN_PROFILE', 'SECURITY_CHECK', { profileUrl: target });
      return envelope('OPEN_PROFILE', 'OK', null, { profileUrl: target });
    }

    function mergeValueScore(value) {
      if (value === null || value === undefined) return 0;
      if (typeof value === 'string') return clean(value) ? 1 : 0;
      if (Array.isArray(value)) return value.length ? 1 : 0;
      if (typeof value === 'object') return Object.values(value).reduce((score, item) => score + mergeValueScore(item), 0);
      return 1;
    }

    function mergeLengthScore(value) {
      if (value === null || value === undefined) return 0;
      if (typeof value === 'string') return clean(value)?.length ?? 0;
      return JSON.stringify(value)?.length ?? 0;
    }

    function mergeKeyPart(value) {
      return clean(value == null ? '' : String(value))?.toLocaleLowerCase() ?? '';
    }

    function snapshotListKey(key, item, index) {
      if (!item || typeof item !== 'object') return `__invalid__${index}`;
      if (key === 'experience') return [item.title, item.company, item.dateLine].map(mergeKeyPart).join('|');
      if (key === 'education') {
        const dateLine = item.dateLine ?? [item.startDate, item.endDate].filter(Boolean).join(' - ');
        return [item.school, item.degree, dateLine].map(mergeKeyPart).join('|');
      }
      if (key === 'skills') return mergeKeyPart(item.name);
      if (key === 'activity') return mergeKeyPart(item.permalink ?? item.body?.slice(0, 80));
      return mergeKeyPart(JSON.stringify(item));
    }

    function sameActivityWithoutPermalink(left, right) {
      if (!left || !right || left.permalink || right.permalink) return false;
      const leftBody = clean(left.body);
      const rightBody = clean(right.body);
      if (!leftBody || !rightBody) return false;
      if (left.time && right.time && mergeKeyPart(left.time) !== mergeKeyPart(right.time)) return false;
      return leftBody.startsWith(rightBody) || rightBody.startsWith(leftBody)
        || leftBody.slice(0, 80) === rightBody.slice(0, 80);
    }

    function mergeSnapshotList(valid, key, limit) {
      const entries = new Map();
      for (const snapshot of valid) {
        const items = Array.isArray(snapshot[key]) ? snapshot[key] : [];
        items.forEach((item, index) => {
          const itemKey = snapshotListKey(key, item, index);
          const matchedKey = key === 'activity' && !entries.has(itemKey)
            ? [...entries.entries()].find(([, entry]) => sameActivityWithoutPermalink(entry.item, item))?.[0]
            : itemKey;
          const existing = entries.get(matchedKey ?? itemKey);
          if (!existing) {
            entries.set(itemKey, { item, valueScore: mergeValueScore(item), lengthScore: mergeLengthScore(item) });
            return;
          }
          const valueScore = mergeValueScore(item);
          const lengthScore = mergeLengthScore(item);
          if (valueScore > existing.valueScore || (valueScore === existing.valueScore && lengthScore > existing.lengthScore)) {
            existing.item = item;
            existing.valueScore = valueScore;
            existing.lengthScore = lengthScore;
          }
        });
      }
      return [...entries.values()].map(({ item }) => item).slice(0, limit);
    }

    function mergedContributionCounts(valid) {
      const limits = {
        experience: MAX_EXPERIENCE_ENTRIES,
        education: MAX_EDUCATION_ENTRIES,
        skills: MAX_SKILLS,
        activity: MAX_ACTIVITY_POSTS,
      };
      return Object.keys(limits).reduce((counts, key) => {
        counts[key] = mergeSnapshotList(valid, key, limits[key]).length;
        return counts;
      }, {});
    }

    function snapshotContributionCounts(valid) {
      return ['experience', 'education', 'skills', 'activity'].reduce((counts, key) => {
        counts[key] = valid.map((snapshot) => Array.isArray(snapshot[key]) ? snapshot[key].length : 0);
        return counts;
      }, {});
    }

    /** 多份快照按字段合并：列表逐项并集，文本保留非空且较完整值，布尔取或。 */
    function mergeProfileSnapshots(snapshots) {
      const valid = snapshots.filter((item) => item && typeof item === 'object');
      if (!valid.length) return readProfile(document, href());
      const base = { ...valid[valid.length - 1] };
      const listKeys = ['topSkills', 'sections'];
      const textKeys = ['aboutText', 'headline', 'location', 'currentTitle', 'currentCompany', 'avatar'];
      const weight = (list) => list.length * 1e6 + JSON.stringify(list).length;
      base.experience = mergeSnapshotList(valid, 'experience', MAX_EXPERIENCE_ENTRIES);
      base.education = mergeSnapshotList(valid, 'education', MAX_EDUCATION_ENTRIES);
      base.skills = mergeSnapshotList(valid, 'skills', MAX_SKILLS);
      base.activity = mergeSnapshotList(valid, 'activity', MAX_ACTIVITY_POSTS);
      for (const key of listKeys) {
        const candidates = valid.map((item) => item[key]).filter(Array.isArray);
        base[key] = candidates.sort((a, b) => weight(b) - weight(a))[0] ?? base[key] ?? [];
      }
      for (const key of textKeys) {
        const best = valid.map((item) => item[key]).filter((value) => typeof value === 'string' && clean(value)).sort((a, b) => b.length - a.length)[0];
        if (best) base[key] = best;
      }
      const numeric = valid.map((item) => item.followers).filter((value) => typeof value === 'number');
      if (numeric.length) base.followers = Math.max(...numeric);
      const skillsTotals = valid.map((item) => item.skillsTotal).filter((value) => typeof value === 'number');
      if (skillsTotals.length) base.skillsTotal = Math.max(...skillsTotals);
      base.skillsShownCount = base.skills.length;
      base.presentConfirmed = valid.some((item) => item.presentConfirmed === true);
      base.verifiedBadge = valid.some((item) => item.verifiedBadge === true) ? true : null;
      base.openToWorkVisible = valid.some((item) => item.openToWorkVisible === true) ? true : null;
      const connections = valid.map((item) => item.connections).filter((item) => item && typeof item === 'object' && Number.isFinite(item.lowerBound));
      if (connections.length) base.connections = connections.sort((a, b) => b.lowerBound - a.lowerBound)[0];
      const openToWork = valid.find((item) => item.openToWork && typeof item.openToWork === 'object');
      if (openToWork) base.openToWork = openToWork.openToWork;
      const seen = new Set();
      base.evidence = valid.flatMap((item) => Array.isArray(item.evidence) ? item.evidence : []).filter((ev) => { const k = ev.field + '|' + ev.excerpt; if (seen.has(k)) return false; seen.add(k); return true; });
      return base;
    }

    async function readProfileStep() {
      const stop = guard('READ_PROFILE', ['PROFILE']);
      if (stop) return stop;
      const targetProfileUrl = canonicalProfile(href());
      // 页面被判为不可见时（窗口最小化，或在另一个 macOS 桌面 / 未显示的显示器上），
      // Chromium 会节流渲染与定时器，领英的资料头部根本不会渲染出来。真机取证：
      // 正文 3923 字符全在、标题已是这个人的名字，h1 却始终为空。
      // 不先判这一条的话，会白等满 15 秒就绪门，再报成 CONTENT_NOT_READY——
      // 那个原因会把人引去查解析逻辑和页面改版，方向完全错。
      // 只认明确的 hidden，不写成「不等于 visible」：真实浏览器这个值只有
      // visible / hidden 两种，两种写法在真机上等价，但后者会把没实现该属性的
      // 环境一并判成不可见。
      if (document?.visibilityState === 'hidden') {
        // 调度器在窗口最小化时会无声恢复它，但恢复调用返回后页面还要约 435 毫秒
        // 才变成 visible（真机三轮 443/433/436），而下一步是紧接着下发的。
        // 在这里直接判死，等于把「最小化时自动恢复」那条兜底作废掉：窗口回来了，
        // 任务却被打断。所以先给一个确认窗口，等满仍然 hidden 才算真的看不见。
        const becameVisible = await waitFor(() => document?.visibilityState !== 'hidden', VISIBILITY_SETTLE_TIMEOUT_MS);
        if (!becameVisible) {
          return blocked('READ_PROFILE', 'TAB_NOT_VISIBLE', {
            profileUrl: targetProfileUrl,
            visibilityState: document?.visibilityState ?? null,
          });
        }
      }
      try { recordPartial({ snapshots: [readSectionsSnapshot(document)] }); } catch { /* 初始快照失败不阻断就绪等待 */ }
      const readyGate = await waitForProfileReady();
      recordPartial({ readyGate });
      if (!readyGate.satisfied && readyGate.missingAtStart.includes('identity')) {
        return blocked('READ_PROFILE', 'CONTENT_NOT_READY', {
          ...(activeStepState?.data ?? {}),
          profileUrl: targetProfileUrl,
        });
      }
      const contact = await enrichProfilePage(targetProfileUrl);
      throwIfStepTimedOut();
      if (contact.navigationBlock?.blockedReason) {
        return blocked('READ_PROFILE', contact.navigationBlock.blockedReason, contact.navigationBlock.data);
      }
      if (detectPageType(document, href()) === 'CHECKPOINT') return blocked('READ_PROFILE', 'SECURITY_CHECK', {});
      if (canonicalProfile(href()) !== targetProfileUrl) {
        return blocked('READ_PROFILE', 'UNEXPECTED_NAVIGATION', {
          ...(activeStepState?.data ?? {}),
          navigatedTo: href(),
          recovered: false,
        });
      }
      setPhase('FINAL_READ');
      const finalRead = readProfile(document, href());
      recordPartial(finalRead);
      const sourceSnapshots = [...(contact.snapshots ?? []), finalRead];
      const data = mergeProfileSnapshots(sourceSnapshots);
      const merged = {
        ...data,
        // 身份锁定在进入时的规范主页：Contact info 浮层会把 href 变成
        // /in/<id>/overlay/contact-info/，用浮层后的 href 会让去重失效（实机踩过）。
        profileUrl: targetProfileUrl ?? data.profileUrl,
        website: contact.website,
        email: contact.email,
        phone: contact.phone,
        contact: contact.contact ?? emptyContact(targetProfileUrl),
        budgetExhausted: contact.budgetExhausted === true,
          collectionDiagnostics: {
            scrollSteps: contact.scrollSteps ?? [],
            container: contact.container ?? {
              relocations: 0,
              detachedDetected: 0,
              ineffectiveScrolls: 0,
              finalTag: null,
              mainScrollTopAtEnd: Number(document.querySelector('main')?.scrollTop) || 0,
            },
            budgetExhausted: contact.budgetExhausted === true,
          reachedBottom: contact.reachedBottom === true,
          dwell: contact.dwell ?? {
            rounds: 0,
            scrollsIssued: 0,
            topAtDwellStart: null,
            topAtDwellEnd: null,
            topAdvanced: false,
            heightAtFirstBottom: null,
            heightAtEnd: null,
            grewDuringDwell: false,
            exitReason: null,
          },
          snapshotCount: sourceSnapshots.length,
          mergedFrom: mergedContributionCounts(sourceSnapshots),
          contributions: snapshotContributionCounts(sourceSnapshots),
          readyGate: contact.readyGate ?? activeStepState?.data?.readyGate ?? null,
          contactSkippedReason: contact.contactSkippedReason ?? null,
        },
        wechat: (() => {
          const structured = contact.contact?.instantMessengers?.find((item) => /wechat|微信|weixin/iu.test(item.type ?? '') && item.id);
          return structured
            ? { id: structured.id, sourceKind: 'STRUCTURED_CONTACT', excerpt: contact.contact.rawLines.find((line) => /instant messenger|im|即时通讯|即時通訊/iu.test(line.label))?.values?.join(' · ').slice(0, 120) ?? null }
            : (wechatFromText(data.aboutText, 'ABOUT_TEXT') ?? wechatFromText(data.headline, 'HEADLINE_TEXT') ?? emptyWechat());
        })(),
        evidence: [...data.evidence, ...contact.contactEvidence]
      };
      recordPartial(merged);
      return envelope('READ_PROFILE', 'OK', null, merged);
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
      await clickPagerButton(usable[0]);
      const advanced = await waitFor(() => {
        if (href() !== urlBefore) return true;
        const after = readResultCards(document).map((card) => card.profileUrl).join('|');
        return Boolean(after) && after !== before;
      });
      if (!advanced) return blocked('NEXT_RESULTS_PAGE', 'NAVIGATION_TIMEOUT', { hasNext: true });
      if (detectPageType(document, href()) === 'CHECKPOINT') return blocked('NEXT_RESULTS_PAGE', 'SECURITY_CHECK', { hasNext: true });
      const landingSpan = PAGE_LANDING_WAIT_MAX_MS - PAGE_LANDING_WAIT_MIN_MS;
      await nextTick(Math.round(PAGE_LANDING_WAIT_MIN_MS + (random() * landingSpan)));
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
      const stepName = step ?? 'UNKNOWN';
      const state = { phase: stepName === 'READ_PROFILE' || stepName === 'READ_RESULT_CARDS' ? 'LAZY_LOAD' : 'FINAL_READ', data: {} };
      activeStepState = state;
      const timeout = makeTick(stepTimeoutMs, false);
      const operation = Promise.resolve().then(() => {
        switch (step) {
          case 'DETECT_PAGE': return detectPage(input);
          case 'READ_RESULT_CARDS': return readCards();
          case 'OPEN_PROFILE': return openProfile(input);
          case 'READ_PROFILE': return readProfileStep();
          case 'NEXT_RESULTS_PAGE': return nextResultsPage();
          case 'GO_BACK': return goBack();
          default: return blocked(stepName, 'PAGE_TYPE_MISMATCH', {});
        }
      });
      try {
        const result = await Promise.race([operation, timeout.promise.then(() => ({ __aivoyaStepTimeout: true }))]);
        if (result?.__aivoyaStepTimeout) {
          state.timedOut = true;
          return envelope(stepName, 'BLOCKED', 'NAVIGATION_TIMEOUT', { ...state.data, timeoutAt: state.phase });
        }
        return result;
      } catch (error) {
        if (state.timedOut || String(error?.message ?? '') === 'AIVOYA_STEP_TIMEOUT') {
          state.timedOut = true;
          return envelope(stepName, 'BLOCKED', 'NAVIGATION_TIMEOUT', { ...state.data, timeoutAt: state.phase });
        }
        throw error;
      } finally {
        timeout.cancel();
        if (activeStepState === state) activeStepState = null;
      }
    }

    return { exec, nextTick, envelope, mergeProfileSnapshots, clickProfileAnchor, clickPagerButton, clickExpandButton, clickContactInfoLink, clickOverlayClose };
  }

  root.AivoyaCollector = Object.freeze({ STEPS, STEP_TIMEOUT_MS, READY_GATE_TIMEOUT_MS, createCollector, canonicalProfile, detectPageType, findScrollContainer, textLines, readResultCards, readSectionsSnapshot, readProfile });

  const runtime = typeof chrome === 'undefined' ? null : chrome?.runtime;
  const collector = root.document ? createCollector({}) : null;
  if (runtime?.onMessage?.addListener && collector) {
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
  if (runtime?.onConnect?.addListener && collector) {
    runtime.onConnect.addListener((port) => {
      if (!port || port.name !== 'aivoya-step') return;
      let disconnected = false;
      port.onDisconnect?.addListener?.(() => { disconnected = true; });
      port.onMessage?.addListener?.((message) => {
        if (disconnected || !message || typeof message.stepId !== 'string') return;
        let completed = false;
        const heartbeat = () => {
          if (!disconnected) {
            try { port.postMessage({ stepId: message.stepId, heartbeat: true }); } catch { disconnected = true; }
          }
        };
        const heartbeatLoop = async () => {
          while (!disconnected && !completed) {
            await collector.nextTick(HEARTBEAT_INTERVAL_MS);
            if (!disconnected && !completed) heartbeat();
          }
        };
        void heartbeatLoop().catch(() => { disconnected = true; });
        Promise.resolve()
          .then(() => collector.exec(message.step, message.input ?? {}))
          .then((response) => {
            if (!disconnected) {
              try { port.postMessage({ stepId: message.stepId, response }); } catch { disconnected = true; }
            }
          })
          .catch((error) => {
            if (!disconnected) {
              try { port.postMessage({ stepId: message.stepId, response: {
                ok: false,
                step: message.step ?? 'UNKNOWN',
                status: 'BLOCKED',
                blockedReason: String(error?.message ?? '').includes('AIVOYA_UNSAFE_CLICK') ? 'ANCHOR_NOT_FOUND' : 'NAVIGATION_TIMEOUT',
                pageType: 'UNKNOWN',
                currentUrl: '',
                data: {},
                observedAt: new Date().toISOString()
              } }); } catch { disconnected = true; }
            }
          })
          .finally(() => { completed = true; });
      });
    });
  }
})(globalThis);
