export const BROWSER_BRIDGE_IPC_CHANNELS = Object.freeze({
  beginLogin: 'aivoya:linkedin-browser-bridge:begin-login',
  focusBrowser: 'aivoya:linkedin-browser-bridge:focus-browser',
});

export function registerBrowserBridgeIpc({ ipcMain, trustedOrigin, trustedWebContents, beginLogin, focusBrowser }) {
  if (!ipcMain || typeof ipcMain.handle !== 'function' || typeof ipcMain.removeHandler !== 'function') throw new TypeError('ipcMain 无效');
  if (!/^http:\/\/127\.0\.0\.1:\d+$/u.test(trustedOrigin) || !trustedWebContents?.mainFrame) throw new TypeError('受信本地看板无效');
  if (typeof beginLogin !== 'function' || typeof focusBrowser !== 'function') throw new TypeError('浏览器桥接意图无效');
  const authorize = (handler) => async (event) => {
    if (!event || event.sender !== trustedWebContents || event.senderFrame !== trustedWebContents.mainFrame) throw ipcError('IPC_UNAUTHORIZED');
    let origin;
    try { origin = new URL(event.senderFrame.url).origin; } catch { throw ipcError('IPC_UNAUTHORIZED'); }
    if (origin !== trustedOrigin) throw ipcError('IPC_UNAUTHORIZED');
    return handler();
  };
  ipcMain.handle(BROWSER_BRIDGE_IPC_CHANNELS.beginLogin, authorize(beginLogin));
  ipcMain.handle(BROWSER_BRIDGE_IPC_CHANNELS.focusBrowser, authorize(focusBrowser));
  return () => {
    for (const channel of Object.values(BROWSER_BRIDGE_IPC_CHANNELS)) ipcMain.removeHandler(channel);
  };
}

function ipcError(code) { const error = new Error(code); error.code = code; return error; }

