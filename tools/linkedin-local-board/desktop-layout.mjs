const BOARD_RATIO = 0.38;
const MIN_BOARD_WIDTH = 340;
const DIVIDER_WIDTH = 1;

export function calculateDesktopLayout(size) {
  const width = normalizeDimension(size.width);
  const height = normalizeDimension(size.height);
  const boardWidth = Math.min(
    Math.max(MIN_BOARD_WIDTH, Math.round(width * BOARD_RATIO)),
    Math.max(0, width - DIVIDER_WIDTH),
  );
  return {
    board: { x: 0, y: 0, width: boardWidth, height },
    linkedin: {
      x: boardWidth + DIVIDER_WIDTH,
      y: 0,
      width: Math.max(0, width - boardWidth - DIVIDER_WIDTH),
      height,
    },
  };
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
