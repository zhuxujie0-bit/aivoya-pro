const NATIVE_SLOT_X = 476;
const NATIVE_SLOT_Y = 124;
const RESULT_TRAY_HEIGHT = 62;

export function calculateDesktopLayout(size) {
  const width = normalizeDimension(size.width);
  const height = normalizeDimension(size.height);
  const view = normalizeView(size.view);
  const linkedinVisible = view === 'collector';
  return {
    shell: { x: 0, y: 0, width, height },
    board: { x: 0, y: 0, width, height },
    linkedin: {
      x: NATIVE_SLOT_X,
      y: NATIVE_SLOT_Y,
      width: linkedinVisible ? Math.max(0, width - NATIVE_SLOT_X) : 0,
      height: linkedinVisible ? Math.max(0, height - NATIVE_SLOT_Y - RESULT_TRAY_HEIGHT) : 0,
    },
  };
}

export function viewFromHash(hash) {
  return hash === '#results' ? 'results' : 'collector';
}

export function viewFromBoardUrl(value) {
  try {
    return viewFromHash(new URL(value).hash);
  } catch {
    return 'collector';
  }
}

export function isLinkedInViewVisible(view) {
  return normalizeView(view) === 'collector';
}

export function isAllowedLinkedInUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && (url.hostname === 'linkedin.com' || url.hostname.endsWith('.linkedin.com'));
  } catch {
    return false;
  }
}

export function isAllowedBoardUrl(value) {
  try {
    return new URL(value).origin === 'http://127.0.0.1:3377';
  } catch {
    return false;
  }
}

export function isAllowedLoginPopupUrl(value) {
  if (value === 'about:blank') return true;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return false;
    return url.hostname === 'accounts.google.com'
      || url.hostname === 'linkedin.com'
      || url.hostname.endsWith('.linkedin.com');
  } catch {
    return false;
  }
}

function normalizeDimension(value) {
  return Math.max(1, Math.round(Number.isFinite(value) ? value : 1));
}

function normalizeView(value) {
  return value === 'results' ? 'results' : 'collector';
}
