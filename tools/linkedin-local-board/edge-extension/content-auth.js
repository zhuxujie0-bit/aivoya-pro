(function installAuthObserver(root) {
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
  function observe(document, href) {
    let url;
    try { url = new URL(href); } catch { return { status: 'UNKNOWN', profileUrl: null }; }
    const path = url.pathname.toLowerCase();
    if (path.includes('/checkpoint/') || path.includes('/challenge/') || document.querySelector('[data-captcha],[data-checkpoint],[data-security-challenge]')) return { status: 'SECURITY_CHECK', profileUrl: null };
    const authenticated = Boolean(document.querySelector('nav.global-nav, header.global-nav, a[href^="/feed/"], a[href^="/mynetwork/"]'));
    if (!authenticated || path.startsWith('/login') || path.startsWith('/signup') || path.startsWith('/authwall')) return { status: 'LOGIN_REQUIRED', profileUrl: null };
    for (const selector of ownProfileSelectors) {
      const profileUrl = canonicalProfile(document.querySelector(selector)?.href);
      if (profileUrl) return { status: 'AUTHENTICATED', profileUrl };
    }
    return { status: 'UNKNOWN', profileUrl: null };
  }
  root.AivoyaAuthState = Object.freeze({ observe });
})(globalThis);

