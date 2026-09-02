import {
  app,
  BaseWindow,
  dialog,
  ipcMain,
  Menu,
  WebContentsView,
  session,
} from 'electron';
import {
  access,
  copyFile,
  mkdir,
} from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApplicationMenuTemplate } from './desktop-menu.mjs';
import { shouldSyncAccountProfile } from './account-sync-policy.mjs';
import {
  clearAccountSnapshot,
  updateAccountSnapshot,
} from './account-profile.mjs';
import {
  createDesktopLayoutController,
  isAllowedBoardUrl,
  isAllowedLoginPopupUrl,
  isAllowedLinkedInUrl,
} from './desktop-layout.mjs';
import { startBoardServer } from './server.mjs';
import { updateBrowserSnapshot, updateRuntimeSnapshot } from './runtime-store.mjs';
import {
  extractAccountProfileFromDocument,
  extractOwnProfileUrlFromDocument,
} from './profile-page-parser.mjs';
import { claimSingleInstance } from './single-instance.mjs';
import { createCollectorEventStore } from './collector-event-store.mjs';
import { createCollectorTaskStore } from './collector-task-store.mjs';
import { createCollectionController } from './collection-controller.mjs';
import { createContinuousCollectionWorkflow } from './continuous-collection-workflow.mjs';
import { OPERATOR_REGISTRY } from './operator-registry.mjs';
import { createNativePageDriver } from './native-page-driver.mjs';
import { registerCollectorIpc } from './collector-ipc-contract.mjs';

const LINKEDIN_URL = 'https://www.linkedin.com/';
const LINKEDIN_PARTITION = 'persist:aivoya-linkedin-local-board';

let ownedServer = null;
let mainWindow = null;
let activeController = null;
let shutdownInFlight = null;

app.setName('Aivoya LinkedIn 采集');
app.setPath('userData', join(app.getPath('appData'), 'Aivoya LinkedIn 采集'));
app.setPath('sessionData', join(app.getPath('userData'), '会话数据'));
const ownsSingleInstance = claimSingleInstance(app, () => mainWindow);

async function resolveDataDir() {
  const dataDir = join(app.getPath('userData'), '看板数据');
  const destination = join(dataDir, 'runtime-snapshot.json');
  await mkdir(dataDir, { recursive: true });
  try {
    await access(destination);
  } catch {
    const template = fileURLToPath(new URL('./data/runtime-snapshot.json', import.meta.url));
    await copyFile(template, destination);
  }
  return dataDir;
}

async function createWindow() {
  const configuredDataDir = await resolveDataDir();
  const runtimeDataDir = configuredDataDir
    ?? fileURLToPath(new URL('./data', import.meta.url));
  const boardServer = await startBoardServer({ dataDir: configuredDataDir, port: 0 });
  ownedServer = boardServer.server;
  const boardOrigin = boardServer.origin;

  const window = new BaseWindow({
    title: 'LinkedIn 实时采集',
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#101513',
  });
  const boardView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: fileURLToPath(new URL('./collector-preload.cjs', import.meta.url)),
    },
  });

  const linkedinSession = session.fromPartition(LINKEDIN_PARTITION);
  linkedinSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  linkedinSession.setPermissionCheckHandler(() => false);
  const linkedinView = new WebContentsView({
    webPreferences: {
      session: linkedinSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const eventStore = createCollectorEventStore(runtimeDataDir);
  const taskStore = createCollectorTaskStore(runtimeDataDir, eventStore);
  await taskStore.pauseIncompleteTasks();
  const projectTask = async (task) => {
    const projection = await taskStore.deriveRuntimeSnapshot(task.taskId);
    await updateRuntimeSnapshot(runtimeDataDir, (runtime) => ({
      ...projection,
      browser: runtime.browser,
      account: runtime.account,
      updatedAt: new Date().toISOString(),
    }));
  };
  const driver = createNativePageDriver({
    webContents: linkedinView.webContents,
    viewId: String(linkedinView.webContents.id ?? 'linkedin-view'),
    sessionPartition: LINKEDIN_PARTITION,
    expectedSession: linkedinSession,
    taskStore,
    eventStore,
    registry: OPERATOR_REGISTRY,
  });
  const workflow = createContinuousCollectionWorkflow({
    taskStore,
    eventStore,
    driver,
    registry: OPERATOR_REGISTRY,
    onProjection: projectTask,
  });
  const controller = createCollectionController({
    taskStore,
    registry: OPERATOR_REGISTRY,
    driver,
    workflow,
    onProjection: projectTask,
  });
  activeController = controller;
  const disposeCollectorIpc = registerCollectorIpc({
    ipcMain,
    controller,
    trustedOrigin: boardOrigin,
    trustedWebContents: boardView.webContents,
  });
  let accountSyncInFlight = null;
  let accountClearedForLogin = false;
  let lastSyncedProfileUrl = null;
  let lastAccountSyncAt = Number.NaN;

  const syncAccountProfile = () => {
    if (accountSyncInFlight) return accountSyncInFlight;
    accountSyncInFlight = (async () => {
      let profileContents = null;
      try {
        const profileLocator = `(${extractOwnProfileUrlFromDocument.toString()})(document)`;
        const profileUrl = await linkedinView.webContents
          .executeJavaScript(profileLocator)
          .catch(() => null);
        if (!profileUrl) throw new Error('当前页面没有提供本人资料链接。');
        const syncStartedAt = Date.now();
        if (!shouldSyncAccountProfile({
          profileUrl,
          lastProfileUrl: lastSyncedProfileUrl,
          lastSyncedAt: lastAccountSyncAt,
          now: syncStartedAt,
        })) return;
        profileContents = linkedinView.webContents.clone();
        profileContents.on('will-navigate', (event, url) => {
          if (!isAllowedLinkedInUrl(url)) event.preventDefault();
        });
        profileContents.on('will-redirect', (event, url) => {
          if (!isAllowedLinkedInUrl(url)) event.preventDefault();
        });
        profileContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        await profileContents.loadURL(profileUrl);
        const profile = await waitForAccountProfile(profileContents);
        const avatar = await downloadAccountAvatar(linkedinSession, profile.avatarUrl);
        await updateAccountSnapshot(runtimeDataDir, profile, avatar);
        lastSyncedProfileUrl = profileUrl;
        lastAccountSyncAt = syncStartedAt;
      } catch (error) {
        process.stderr.write(`账号资料同步失败：${error.message}\n`);
      } finally {
        profileContents?.close({ waitForBeforeUnload: false });
        accountSyncInFlight = null;
      }
    })();
    return accountSyncInFlight;
  };

  Menu.setApplicationMenu(Menu.buildFromTemplate(createApplicationMenuTemplate({
    onClearSession: async () => {
        const result = await dialog.showMessageBox({
          type: 'warning',
          title: '清除 LinkedIn 登录会话',
          message: '这会删除本机窗口保存的 LinkedIn 登录状态。',
          detail: '采集记录不会删除。下次使用时需要重新登录。',
          buttons: ['取消', '确认清除'],
          defaultId: 0,
          cancelId: 0,
        });
        if (result.response !== 1) return;
        lastSyncedProfileUrl = null;
        lastAccountSyncAt = Number.NaN;
        accountClearedForLogin = true;
        await linkedinSession.clearStorageData();
        await linkedinSession.clearCache();
        await clearAccountSnapshot(runtimeDataDir);
        await linkedinView.webContents.loadURL(LINKEDIN_URL);
    },
  })));

  window.contentView.addChildView(boardView);
  window.contentView.addChildView(linkedinView);
  const layoutController = createDesktopLayoutController({ window, boardView, linkedinView });

  boardView.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedBoardUrl(url, boardOrigin)) event.preventDefault();
  });
  boardView.webContents.on('will-redirect', (event, url) => {
    if (!isAllowedBoardUrl(url, boardOrigin)) event.preventDefault();
  });
  boardView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  linkedinView.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedLinkedInUrl(url)) event.preventDefault();
  });
  linkedinView.webContents.on('will-redirect', (event, url) => {
    if (!isAllowedLinkedInUrl(url)) event.preventDefault();
  });
  linkedinView.webContents.setWindowOpenHandler(({ url }) => loginPopupDecision(url, linkedinSession, 0));
  linkedinView.webContents.on('did-create-window', (loginWindow) => {
    const contents = loginWindow.webContents;
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedLoginPopupUrl(url)) event.preventDefault();
    });
    contents.on('will-redirect', (event, url) => {
      if (!isAllowedLoginPopupUrl(url)) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => loginPopupDecision(url, linkedinSession, 1));
    contents.on('did-create-window', (nestedWindow) => {
      const nested = nestedWindow.webContents;
      nested.on('will-navigate', (event, nestedUrl) => { if (!isAllowedLoginPopupUrl(nestedUrl)) event.preventDefault(); });
      nested.on('will-redirect', (event, nestedUrl) => { if (!isAllowedLoginPopupUrl(nestedUrl)) event.preventDefault(); });
      nested.setWindowOpenHandler(({ url: nestedUrl }) => loginPopupDecision(nestedUrl, linkedinSession, 2));
    });
  });

  let observationQueue = Promise.resolve();
  const observeBrowser = () => {
    observationQueue = observationQueue.then(async () => {
      const navigationState = await linkedinView.webContents
        .executeJavaScript(`(() => {
          const authenticated = Boolean(document.querySelector('nav.global-nav, header.global-nav, a[href*="/feed/"], a[href*="/mynetwork/"]'));
          const signedOut = !authenticated && Boolean(document.querySelector('a[href*="/login"], a[href*="/signup"], button[data-test-id*="sign-in" i], [data-tracking-control-name*="sign_in" i]'));
          return { authenticated, signedOut };
        })()`)
        .catch(() => ({ authenticated: false, signedOut: false }));
      const state = await updateBrowserSnapshot(runtimeDataDir, {
        url: linkedinView.webContents.getURL(),
        hasAuthenticatedNavigation: navigationState?.authenticated === true,
        hasSignedOutSurface: navigationState?.signedOut === true,
      });
      if (state.browser.status === '已登录') {
        accountClearedForLogin = false;
        void syncAccountProfile();
      }
      if (state.browser.status === '等待登录' && !accountClearedForLogin) {
        lastSyncedProfileUrl = null;
        lastAccountSyncAt = Number.NaN;
        accountClearedForLogin = true;
        await clearAccountSnapshot(runtimeDataDir);
      }
    }).catch((error) => {
      process.stderr.write(`浏览器状态同步失败：${error.message}\n`);
    });
  };
  linkedinView.webContents.on('did-navigate', observeBrowser);
  linkedinView.webContents.on('did-navigate-in-page', observeBrowser);
  linkedinView.webContents.on('did-finish-load', observeBrowser);

  window.on('closed', () => {
    disposeCollectorIpc();
    layoutController.dispose();
    boardView.webContents.close();
    linkedinView.webContents.close();
    mainWindow = null;
    activeController = null;
  });

  await Promise.all([
    boardView.webContents.loadURL(boardOrigin),
    linkedinView.webContents.loadURL(LINKEDIN_URL),
  ]);
  observeBrowser();
  mainWindow = window;
}

async function waitForAccountProfile(contents) {
  const extractor = `(${extractAccountProfileFromDocument.toString()})(document, location.href)`;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const profile = await contents.executeJavaScript(extractor).catch(() => null);
    if (profile?.fullName && profile?.profileUrl) return profile;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('资料页在限定时间内没有返回基础账号信息。');
}

async function downloadAccountAvatar(linkedinSession, value) {
  if (!value) return null;
  let url = new URL(value);
  for (let redirect = 0; redirect < 4; redirect += 1) {
    if (!isAllowedAvatarUrl(url)) return null;
    const response = await linkedinSession.fetch(url.href, { redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return null;
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) return null;
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    const declaredSize = Number(response.headers.get('content-length') ?? 0);
    if (declaredSize > 5 * 1024 * 1024) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength > 5 * 1024 * 1024) return null;
    return { bytes, contentType };
  }
  return null;
}

function isAllowedAvatarUrl(url) {
  if (url.protocol !== 'https:') return false;
  return url.hostname === 'licdn.com'
    || url.hostname.endsWith('.licdn.com')
    || url.hostname === 'licdn.cn'
    || url.hostname.endsWith('.licdn.cn');
}

function configureWebAuthnForLogin() {
  if (typeof app.configureWebAuthn === 'function') {
    app.configureWebAuthn({ touchID: { keychainAccessGroup: 'KSVAY65C4W.com.aivoya.linkedincollector.personal.webauthn', promptReason: '登录 $1' } });
  }
  app.on('select-webauthn-account', (event, details, callback) => {
    event.preventDefault();
    const count = Array.isArray(details?.accounts) ? details.accounts.length : 0;
    callback(count === 1 ? 0 : -1);
  });
}

function loginPopupDecision(url, linkedinSession, depth) {
  if (depth > 1 || !isAllowedLoginPopupUrl(url)) return { action: 'deny' };
  return { action: 'allow', overrideBrowserWindowOptions: { title: 'LinkedIn 登录', width: 520, height: 720, minWidth: 420, minHeight: 560, backgroundColor: '#ffffff', autoHideMenuBar: true, webPreferences: { session: linkedinSession, sandbox: true, contextIsolation: true, nodeIntegration: false, additionalArguments: [`--aivoya-popup-depth=${depth}`] } } };
}

if (ownsSingleInstance) {
  app.whenReady()
    .then(() => { configureWebAuthnForLogin(); return createWindow(); })
    .catch((error) => {
      process.stderr.write(`桌面窗口启动失败：${error.message}\n`);
      app.quit();
    });
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
  if (shutdownInFlight) return;
  if (activeController) {
    event.preventDefault();
    shutdownInFlight = activeController.pauseForShutdown()
      .then(() => { shutdownInFlight = null; app.quit(); })
      .catch((error) => { shutdownInFlight = null; process.stderr.write(`关闭前暂停任务失败：${error.message}\n`); });
    return;
  }
  if (ownedServer?.listening) ownedServer.close();
});
