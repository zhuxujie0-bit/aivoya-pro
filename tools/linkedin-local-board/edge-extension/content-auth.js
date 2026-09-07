(function installAuthObserver(root) {
  // 实机教训（2026-09-03）：'aside a[href*="/in/"]' 在新版资料页抓到的是
  // 右栏「More profiles for you」推荐卡——把第三方当成了本人身份（Chris Hao 实锤）。
  // 身份宁缺勿错：只保留明确指向本人的语义选择器，缺失时走 Me 控件兜底。
  const ownProfileSelectors = [
    'a[data-aivoya-own-profile][href*="/in/"]',
    'nav a[data-test-global-nav-link="me"][href*="/in/"]',
    'header a[data-test-global-nav-link="me"][href*="/in/"]',
    'a[data-control-name="identity_profile_photo"][href*="/in/"]'
  ];
  function canonicalProfile(value) {
    try {
      const url = new URL(value, 'https://www.linkedin.com/');
      const match = /^\/in\/([^/%\\]+)\/?$/u.exec(url.pathname);
      if (url.protocol !== 'https:' || url.hostname !== 'www.linkedin.com' || !match || /%2f|%5c/iu.test(url.pathname)) return null;
      return `https://www.linkedin.com/in/${match[1]}/`;
    } catch { return null; }
  }
  /**
   * 顶栏「Me」控件的兜底定位（任务四）：新版领英导航常常不再包含本人 /in/ 链接，
   * 这时唯一稳定可读的身份信号是顶栏右侧那颗带头像的按钮/链接本身。
   * 语义特征识别（data-test-global-nav-link 属性、导航区域内含头像 img 的可点元素），
   * 不用哈希 class——那些随时因改版失配。只读 DOM 现有内容，绝不点击展开菜单。
   */
  function findMeControl(document) {
    const withDataAttr = [...document.querySelectorAll('nav [data-test-global-nav-link], header [data-test-global-nav-link]')]
      .find((el) => /me/iu.test(el.getAttribute('data-test-global-nav-link') ?? ''));
    if (withDataAttr) return withDataAttr;
    const controls = [...document.querySelectorAll('nav button, nav a, header button, header a')];
    return controls.find((control) => {
      const img = control.querySelector('img');
      if (!img) return false;
      try {
        const url = new URL(img.src, 'https://www.linkedin.com/');
        return url.protocol === 'https:' && /(^|\.)licdn\.(?:com|cn)$/u.test(url.hostname);
      } catch { return false; }
    }) ?? null;
  }
  /** 顶栏 Me 控件的可访问名称常带「查看/View ... profile」词缀，剥离后才是姓名本身。 */
  function meLabelToName(clean, rawLabel) {
    const label = clean(rawLabel);
    if (!label) return null;
    const stripped = label
      .replace(/^(view|查看)\s+/iu, '')
      .replace(/(&#39;s|'s)?\s*(profile|个人资料|主页)\s*$/iu, '')
      .trim();
    if (!stripped || /^(me|我|you)$/iu.test(stripped)) return null; // 控件文本不是姓名
    return stripped;
  }
  /**
   * 从顶栏 Me 控件读取部分账号信息：只要求头像可信，headline/公司/地点没有就是 null——
   * 这些字段只有本人主页才读得到，兜底路径不猜测。状态仍是 AUTHENTICATED，
   * 因为登录信号（authenticated）已经成立，只是身份链接找不到而已。
   *
   * 真机验证过（2026-09）：img.alt 常常是空字符串（licdn 头像图不保证带 alt），
   * 控件自身的 aria-label 也可能没有——姓名读不到不代表账号信息整体不可用，
   * 只要头像可信就该先把账号亮出来（姓名 null，由载体决定怎么措辞），
   * 不能因为一个字段拿不到就把整条兜底路径判定为失败。
   * 姓名来源按顺序尽力而为：img alt → 控件自身 aria-label/title/文本 →
   * 父级容器的 aria-label/title（Me 按钮外面常包一层带无障碍标签的容器）。
   */
  function accountFromMeMenu(document) {
    const clean = (value) => typeof value === 'string' && value.replaceAll(/\s+/gu, ' ').trim() || null;
    const control = findMeControl(document);
    if (!control) return null;
    const img = control.querySelector('img');
    if (!img) return null;
    let avatarUrl = null;
    try {
      const url = new URL(img.src, 'https://www.linkedin.com/');
      if (url.protocol === 'https:' && /(^|\.)licdn\.(?:com|cn)$/u.test(url.hostname)) avatarUrl = url.href;
    } catch { /* 不是可信 CDN 地址，视为没有头像 */ }
    if (!avatarUrl) return null;
    const parent = control.parentElement;
    const fullName = meLabelToName(clean, img.alt)
      ?? meLabelToName(clean, control.getAttribute('aria-label'))
      ?? meLabelToName(clean, control.getAttribute('title'))
      ?? meLabelToName(clean, control.textContent)
      ?? meLabelToName(clean, parent?.getAttribute('aria-label'))
      ?? meLabelToName(clean, parent?.getAttribute('title'));
    const menuRoot = control.getAttribute('aria-controls') ? document.getElementById(control.getAttribute('aria-controls')) : null;
    const profileLink = (control.matches('a[href*="/in/"]') ? control : null)
      ?? control.querySelector('a[href*="/in/"]')
      ?? menuRoot?.querySelector('a[href*="/in/"]')
      ?? parent?.querySelector('a[href*="/in/"]')
      ?? document.querySelector('[role="menu"] a[href*="/in/"]');
    const profileUrl = canonicalProfile(profileLink?.href);
    return {
      ...(profileUrl ? { profileUrl } : {}),
      fullName, headline: null, title: null, companyName: null, location: null, avatarUrl
    };
  }
  function accountFromOwnProfile(document, profileUrl) {
    const clean = (value) => typeof value === 'string' && value.replaceAll(/\s+/gu, ' ').trim() || null;
    const titleName = clean(document.title.replace(/\s*\|\s*LinkedIn.*$/iu, ''));
    const heading = [...document.querySelectorAll('main h1, main h2')].find((node) => clean(node.textContent) === titleName) ?? document.querySelector('main h1');
    const fullName = clean(heading?.textContent);
    if (!fullName) return null;
    let nameBlock = heading;
    while (nameBlock?.parentElement && clean(nameBlock.parentElement.textContent) === fullName) nameBlock = nameBlock.parentElement;
    const infoRoot = nameBlock?.parentElement ?? null;
    const directParagraphs = [...(infoRoot?.children ?? [])].filter((node) => node.tagName === 'P');
    const headline = clean(document.querySelector('main .text-body-medium.break-words, main [data-generated-suggestion-target]')?.textContent) ?? clean(directParagraphs[0]?.textContent);
    const companyName = clean(directParagraphs[1]?.textContent);
    const contactLink = infoRoot?.querySelector('a[href*="/overlay/contact-info/"]') ?? null;
    const locationContainer = contactLink?.closest('div') ?? null;
    const modernLocation = locationContainer ? clean(locationContainer.textContent?.replace(contactLink.textContent ?? '', '')?.replace(/[\s·]+$/gu, '')) : null;
    const location = clean(document.querySelector('main .text-body-small.inline.t-black--light.break-words, main .pv-text-details__left-panel + span')?.textContent) ?? modernLocation;
    const avatar = [...document.querySelectorAll('main img')].find((image) => {
      try { const url = new URL(image.src); return /\.licdn\.(?:com|cn)$/u.test(url.hostname) && (clean(image.alt) === fullName || url.pathname.includes('/profile-displayphoto-') || url.pathname.includes('/dms/image/')); } catch { return false; }
    });
    return { profileUrl, fullName, headline, title: null, companyName, location, avatarUrl: avatar?.src ?? null };
  }
  function observe(document, href, expectedProfileUrl = null) {
    let url;
    try { url = new URL(href); } catch { return { status: 'UNKNOWN', profileUrl: null }; }
    const path = url.pathname.toLowerCase();
    if (path.includes('/checkpoint/') || path.includes('/challenge/') || document.querySelector('[data-captcha],[data-checkpoint],[data-security-challenge]')) return { status: 'SECURITY_CHECK', profileUrl: null };
    const authenticated = Boolean(document.querySelector('nav.global-nav, header.global-nav, a[href*="/feed/"], a[href*="/mynetwork/"], a[href*="/messaging/"]'));
    if (!authenticated || path.startsWith('/login') || path.startsWith('/signup') || path.startsWith('/authwall')) return { status: 'LOGIN_REQUIRED', profileUrl: null };
    let profileUrl = null;
    for (const selector of ownProfileSelectors) { profileUrl = canonicalProfile(document.querySelector(selector)?.href); if (profileUrl) break; }
    const expected = canonicalProfile(expectedProfileUrl);
    const current = canonicalProfile(href);
    if (!profileUrl && current && document.querySelector('main a[href*="/edit/intro/"]')) profileUrl = current;
    if (!profileUrl && expected && current === expected) profileUrl = current;
    if (profileUrl) {
      const account = current === profileUrl ? accountFromOwnProfile(document, profileUrl) : null;
      return account ? { status: 'AUTHENTICATED', profileUrl, account } : { status: 'AUTHENTICATED', profileUrl };
    }
    // 走到这里说明登录信号成立（上方 authenticated 已通过），只是找不到本人主页链接。
    // 2026-09 新版搜索页导航不再包含本人 /in/ 链接（实机确认），此时应报告
    // 「已登录、身份待读取」而不是整体 UNKNOWN——后者会让面板在登录状态下拒绝显示工作台。
    // 兜底：从顶栏「Me」控件及其展开菜单里找本人资料链接，找到就连同姓名头像一起上报。
    // 这里必须拿到地址才能带 account——账号信息是挂在资料页地址上的，桥接服务要求
    // account.profileUrl 与顶层地址一致。以前这里会返回一个没有地址的账号对象，
    // 结果是每一次上报都被服务端拒成 400，登录状态投影从配对起就没更新过。
    // 拿不到地址时只报「已登录、身份待读取」，不带账号——宁可少报，不编无法归属的字段。
    const meAccount = accountFromMeMenu(document);
    if (meAccount?.profileUrl) return { status: 'AUTHENTICATED', profileUrl: meAccount.profileUrl, account: meAccount };
    return { status: 'AUTHENTICATED', profileUrl: null };
  }
  root.AivoyaAuthState = Object.freeze({ observe });
})(globalThis);
