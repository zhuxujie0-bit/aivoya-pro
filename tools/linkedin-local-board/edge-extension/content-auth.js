(function installAuthObserver(root) {
  const ownProfileSelectors = [
    'a[data-aivoya-own-profile][href*="/in/"]',
    'nav a[data-test-global-nav-link="me"][href*="/in/"]',
    'header a[data-test-global-nav-link="me"][href*="/in/"]',
    'a[data-control-name="identity_profile_photo"][href*="/in/"]',
    '[aria-label="Sidebar"] a[href*="/in/"]',
    'aside a[href*="/in/"]'
  ];
  function canonicalProfile(value) {
    try {
      const url = new URL(value, 'https://www.linkedin.com/');
      const match = /^\/in\/([^/%\\]+)\/?$/u.exec(url.pathname);
      if (url.protocol !== 'https:' || url.hostname !== 'www.linkedin.com' || !match || /%2f|%5c/iu.test(url.pathname)) return null;
      return `https://www.linkedin.com/in/${match[1]}/`;
    } catch { return null; }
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
    return { status: 'AUTHENTICATED', profileUrl: null };
  }
  root.AivoyaAuthState = Object.freeze({ observe });
})(globalThis);
