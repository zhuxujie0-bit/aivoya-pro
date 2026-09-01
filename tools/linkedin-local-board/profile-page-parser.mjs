export function extractAccountProfileFromDocument(document, pageUrl) {
  const text = (element) => element?.textContent?.replaceAll(/\s+/gu, ' ').trim() || null;
  const page = new URL(pageUrl);
  const profileMatch = page.pathname.match(/^\/in\/[^/]+/u);
  const titleName = document.title.replace(/\s*\|\s*LinkedIn.*$/iu, '').trim();
  const fullName = text(document.querySelector('main h1'))
    ?? ([...document.querySelectorAll('main h2')]
      .map(text)
      .find((value) => value === titleName))
    ?? titleName
    ?? null;
  if (!profileMatch || !fullName) return null;

  const main = document.querySelector('main');
  const visibleLines = (main?.innerText || main?.textContent || '')
    .split(/\n+/u)
    .map((value) => value.replaceAll(/\s+/gu, ' ').trim())
    .filter(Boolean);
  const nameIndex = visibleLines.indexOf(fullName);
  let profileStart = nameIndex;
  while (profileStart >= 0 && visibleLines[profileStart + 1] === fullName) {
    profileStart += 1;
  }
  const usesNewHeading = !document.querySelector('main h1');
  const headline = text(
    document.querySelector('main .text-body-medium.break-words')
    ?? document.querySelector('main [data-generated-suggestion-target]'),
  ) ?? (profileStart >= 0 ? visibleLines[profileStart + 1] ?? null : null);
  const topCompanyName = usesNewHeading && profileStart >= 0
    ? visibleLines[profileStart + 2] ?? null
    : null;
  const location = text(
    document.querySelector('main .text-body-small.inline.t-black--light.break-words')
    ?? document.querySelector('main .pv-text-details__left-panel + span'),
  ) ?? (usesNewHeading && profileStart >= 0 ? visibleLines[profileStart + 3] ?? null : null);
  const avatar = document.querySelector(
    'main img.pv-top-card-profile-picture__image--show, '
    + 'main img.pv-top-card-profile-picture__image',
  ) ?? [...document.querySelectorAll('main img')]
    .find((image) => {
      try {
        const url = new URL(image.src);
        const allowedHost = /\.licdn\.(?:com|cn)$/u.test(url.hostname);
        return allowedHost && (
          image.alt?.trim() === fullName
          || url.pathname.includes('/profile-displayphoto-')
        );
      } catch {
        return false;
      }
    });

  const experienceSection = document.querySelector('#experience')?.closest('section');
  const experienceTexts = experienceSection
    ? [...experienceSection.querySelectorAll('li:first-of-type span[aria-hidden="true"]')]
      .map(text)
      .filter(Boolean)
      .filter((value, index, values) => values.indexOf(value) === index)
    : [];
  const currentClaimed = experienceTexts.some((value) => (
    /\bPresent\b|至今|目前|当前/iu.test(value)
  ));
  const title = currentClaimed ? experienceTexts[0] ?? null : null;
  const companyName = currentClaimed
    ? experienceTexts[1]?.split(' · ')[0]?.trim() || null
    : topCompanyName;

  return {
    profileUrl: `https://www.linkedin.com${profileMatch[0]}/`,
    fullName,
    headline,
    title,
    companyName,
    location,
    avatarUrl: avatar?.src || null,
  };
}

export function extractOwnProfileUrlFromDocument(document) {
  const candidates = [...document.querySelectorAll('a[href*="/in/"]')]
    .map((anchor) => {
      let url;
      try {
        url = new URL(anchor.href);
      } catch {
        return null;
      }
      if (url.hostname !== 'linkedin.com' && !url.hostname.endsWith('.linkedin.com')) return null;
      const match = url.pathname.match(/^\/in\/[^/]+/u);
      if (!match) return null;
      let score = 0;
      if (anchor.closest('[class*="feed-identity"]')) score += 100;
      if (anchor.closest('nav, header')) score += 80;
      if (anchor.querySelector('img[alt]')) score += 20;
      if (anchor.closest('main')) score -= 10;
      return {
        score,
        url: `https://www.linkedin.com${match[0]}/`,
      };
    })
    .filter(Boolean)
    .sort((left, right) => right.score - left.score);
  return candidates[0]?.url ?? null;
}
