const NATIVE_SLOT_X = 476;
const NATIVE_SLOT_Y = 42;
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
  if (hash === '#login') return 'login';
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
  return normalizeView(view) !== 'results';
}

export function createDesktopLayoutController({ window, boardView, linkedinView, getBoardUrl }) {
  const readBoardUrl = getBoardUrl ?? (() => boardView.webContents.getURL());
  const sync = (url = readBoardUrl()) => {
    const view = viewFromBoardUrl(url);
    const [width, height] = window.getContentSize();
    const layout = calculateDesktopLayout({ width, height, view });
    boardView.setBounds(layout.board);
    linkedinView.setBounds(layout.linkedin);
    linkedinView.setVisible(isLinkedInViewVisible(view));
  };
  const onResize = () => sync();
  const onNavigateInPage = (_event, url) => sync(url);
  const onFinishLoad = () => sync();

  window.on('resize', onResize);
  boardView.webContents.on('did-navigate-in-page', onNavigateInPage);
  boardView.webContents.on('did-finish-load', onFinishLoad);
  sync();

  return {
    sync,
    dispose() {
      window.removeListener('resize', onResize);
      boardView.webContents.removeListener('did-navigate-in-page', onNavigateInPage);
      boardView.webContents.removeListener('did-finish-load', onFinishLoad);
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

export function isAllowedBoardUrl(value, trustedOrigin = 'http://127.0.0.1:3377') {
  try {
    return new URL(value).origin === trustedOrigin;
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
      || url.hostname === 'appleid.apple.com'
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
  return value === 'results' ? 'results' : value === 'login' ? 'login' : 'collector';
}
