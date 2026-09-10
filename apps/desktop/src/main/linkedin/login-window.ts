import { BrowserWindow } from 'electron'

/**
 * 领英登录窗口。
 *
 * 为什么不在内嵌的采集浏览器（WebContentsView）里登录：那个视图有严格的导航白名单 +
 * 不放行 window.open 弹窗（防止页面脚本把自动化浏览器带去第三方站点）。而领英的 Google /
 * Apple SSO 必须跳转到 accounts.google.com 并弹窗——在受限视图里必然卡住。
 *
 * 这里弹一个**独立、无特权的普通窗口**,复用同一个持久会话分区。用户用任意方式登完（密码 /
 * Google / Apple）,cookie 落进 persist:aivoya-public-search,内嵌采集浏览器与后续挖掘随之带上
 * 登录态。窗口无 preload、不接 IPC,导航自由——就是一个干净的登录浏览器。
 */
const LOGIN_PARTITION = 'persist:aivoya-public-search'
const LOGIN_URL = 'https://www.linkedin.com/login'

let loginWindow: BrowserWindow | null = null

export function openLinkedInLoginWindow(): void {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.show()
    loginWindow.focus()
    return
  }
  const win = new BrowserWindow({
    width: 520,
    height: 760,
    title: '登录领英 / LinkedIn sign-in',
    autoHideMenuBar: true,
    webPreferences: {
      partition: LOGIN_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  })
  loginWindow = win
  // SSO 走 window.open 弹窗：放行,并让弹窗沿用同一 session,OAuth 完成后 cookie 一样落进持久会话。
  win.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: {
      autoHideMenuBar: true,
      webPreferences: { partition: LOGIN_PARTITION, nodeIntegration: false, contextIsolation: true, sandbox: true },
    },
  }))
  win.on('closed', () => { loginWindow = null })
  void win.loadURL(LOGIN_URL)
}
