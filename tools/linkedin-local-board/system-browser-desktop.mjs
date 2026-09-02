import { app, BaseWindow, ipcMain, WebContentsView } from 'electron';
import { access, copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { registerBrowserBridgeIpc } from './browser-bridge-ipc.mjs';
import { startBrowserBridgeServer } from './browser-bridge-server.mjs';
import { downloadPublicAccountAvatar, updateAccountSnapshot } from './account-profile.mjs';
import { createEdgeLauncher } from './edge-launcher.mjs';
import { projectRuntimeState } from './runtime-projection.mjs';
import { updateRuntimeSnapshot } from './runtime-store.mjs';
import { startBoardServer } from './server.mjs';
import { claimSingleInstance } from './single-instance.mjs';

let mainWindow = null;
let boardServer = null;
let bridgeServer = null;
let activeLauncher = null;

app.setName('Aivoya LinkedIn 采集');
app.setPath('userData', join(app.getPath('appData'), 'Aivoya LinkedIn 采集'));
app.setPath('sessionData', join(app.getPath('userData'), '会话数据'));
const ownsSingleInstance = claimSingleInstance(app, () => mainWindow);

async function resolveDataDir() {
  const dataDir = join(app.getPath('userData'), '看板数据');
  const destination = join(dataDir, 'runtime-snapshot.json');
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  try { await access(destination); } catch { await copyFile(fileURLToPath(new URL('./data/runtime-snapshot.json', import.meta.url)), destination); }
  return dataDir;
}

async function createWindow() {
  const dataDir = await resolveDataDir();
  const launcher = createEdgeLauncher({
    profileDir: join(app.getPath('userData'), '浏览器数据'),
    extensionDir: fileURLToPath(new URL('./edge-extension/', import.meta.url)),
  });
  activeLauncher = launcher;
  bridgeServer = await startBrowserBridgeServer({ onStatus: (status) => projectBridgeStatus(dataDir, status) });
  const localBoard = await startBoardServer({ dataDir, port: 0 });
  boardServer = localBoard.server;
  await writeBridgeProjection(dataDir, { status: 'UNPAIRED', paired: false, profileUrl: null, observedAt: null, pairingExpiresAt: null });

  const window = new BaseWindow({ title: 'LinkedIn 实时采集', width: 1400, height: 900, minWidth: 1100, minHeight: 700, backgroundColor: '#f7f5ef' });
  const boardView = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: fileURLToPath(new URL('./collector-preload.cjs', import.meta.url)) } });
  window.contentView.addChildView(boardView);
  const syncBounds = () => { const [width, height] = window.getContentSize(); boardView.setBounds({ x: 0, y: 0, width: Math.max(1, width), height: Math.max(1, height) }); };
  window.on('resize', syncBounds);
  syncBounds();
  boardView.webContents.on('will-navigate', (event, value) => { if (new URL(value).origin !== localBoard.origin) event.preventDefault(); });
  boardView.webContents.on('will-redirect', (event, value) => { if (new URL(value).origin !== localBoard.origin) event.preventDefault(); });
  boardView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const disposeBridgeIpc = registerBrowserBridgeIpc({
    ipcMain,
    trustedOrigin: localBoard.origin,
    trustedWebContents: boardView.webContents,
    beginLogin: async () => {
      const pairing = bridgeServer.createPairing();
      await writeBridgeProjection(dataDir, { status: 'PAIRING', paired: false, profileUrl: null, observedAt: new Date().toISOString(), pairingExpiresAt: pairing.expiresAt });
      await launcher.openPairing(pairing.url);
      return { status: 'PAIRING', pairingExpiresAt: pairing.expiresAt };
    },
    focusBrowser: async () => { await launcher.focus(); return { status: 'FOCUSED' }; },
  });

  window.on('closed', () => {
    disposeBridgeIpc();
    window.removeListener('resize', syncBounds);
    boardView.webContents.close();
    mainWindow = null;
  });
  mainWindow = window;
  await boardView.webContents.loadURL(localBoard.origin);
}

async function projectBridgeStatus(dataDir, observation) {
  const browser = observation.status === 'AUTHENTICATED'
    ? { status: '已登录', currentUrl: observation.profileUrl, needsHuman: false }
    : observation.status === 'SECURITY_CHECK'
      ? { status: '需要人工处理', currentUrl: null, needsHuman: true }
      : { status: '等待登录', currentUrl: null, needsHuman: false };
  await updateRuntimeSnapshot(dataDir, (runtime) => ({
    ...runtime,
    browser,
    account: observation.status === 'AUTHENTICATED' ? runtime.account ?? null : null,
    browserBridge: { status: observation.status === 'LOGIN_REQUIRED' ? 'WAITING_FOR_LOGIN' : observation.status, paired: true, profileUrl: observation.profileUrl, observedAt: observation.observedAt, pairingExpiresAt: null },
    updatedAt: observation.observedAt,
  }));
  if (observation.account) {
    const avatar = await downloadPublicAccountAvatar(observation.account.avatarUrl);
    await updateAccountSnapshot(dataDir, observation.account, avatar, () => observation.observedAt);
  }
}

async function writeBridgeProjection(dataDir, browserBridge) {
  const browser = browserBridge.status === 'SECURITY_CHECK'
    ? { status: '需要人工处理', currentUrl: null, needsHuman: true }
    : { status: '等待登录', currentUrl: null, needsHuman: false };
  const projection = projectRuntimeState({ task: null, browser, account: null, executionMode: 'BROWSER_BRIDGE', browserBridge });
  await updateRuntimeSnapshot(dataDir, () => ({ ...projection, updatedAt: new Date().toISOString() }));
}

async function closeServers() {
  const pending = [];
  if (activeLauncher) { await activeLauncher.close().catch(() => undefined); activeLauncher = null; }
  if (bridgeServer) pending.push(bridgeServer.close().catch(() => undefined));
  if (boardServer?.listening) pending.push(new Promise((resolve) => boardServer.close(resolve)));
  await Promise.all(pending);
  bridgeServer = null;
  boardServer = null;
}

if (ownsSingleInstance) app.whenReady().then(createWindow).catch((error) => { process.stderr.write(`系统浏览器桥接启动失败：${error.message}\n`); app.quit(); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { void closeServers(); });
