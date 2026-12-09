const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let embeddedServer = null;
let boundOrigin = '';
let localToken = '';
let localDataDir = '';

function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'tel:'
    );
  } catch {
    return false;
  }
}

function isTrustedSender(event) {
  const url = event?.senderFrame?.url || '';
  return Boolean(boundOrigin) && url.startsWith(boundOrigin);
}

function resolveAppIcon() {
  const candidates = [
    path.join(__dirname, '..', 'desktop', 'icon.png'),
    path.join(__dirname, '..', 'public', 'favicon.ico'),
    path.join(__dirname, '..', 'dist', 'favicon.ico'),
    path.join(__dirname, '..', 'favicon.ico'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

async function bootLocalServer() {
  process.env.SYNCINVOICE_EMBEDDED = '1';
  process.env.SYNCINVOICE_DESKTOP_MODE = '1';
  process.env.NODE_ENV = 'production';

  localToken = crypto.randomBytes(32).toString('hex');
  localDataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(localDataDir, { recursive: true });

  const staticDir = path.join(__dirname, '..', 'dist');
  const serverModulePath = path.join(__dirname, '..', 'dist-server', 'server.cjs');
  const { startServer } = require(serverModulePath);

  const started = await startServer({
    port: 0,
    host: '127.0.0.1',
    desktopMode: true,
    localToken,
    dataDir: localDataDir,
    staticDir,
  });

  embeddedServer = started.server;
  boundOrigin = `http://127.0.0.1:${started.port}`;
  return boundOrigin;
}

function createMainWindow(appUrl) {
  const iconPath = resolveAppIcon();
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'SyncInvoice — Quản lý & Đồng bộ Hóa đơn Đa Doanh nghiệp',
    icon: iconPath,
    autoHideMenuBar: true,
    backgroundColor: '#F8FAFC',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Open external links (Zalo, service banners, websites) in Windows default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url) && !url.startsWith(boundOrigin)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(boundOrigin)) return;
    event.preventDefault();
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  void mainWindow.loadURL(appUrl);
}

ipcMain.on('syncinvoice:get-bootstrap', (event) => {
  if (!isTrustedSender(event)) {
    event.returnValue = null;
    return;
  }
  event.returnValue = {
    localToken,
    dataDir: localDataDir,
    appVersion: app.getVersion(),
  };
});

ipcMain.handle('syncinvoice:open-data-folder', async (event) => {
  if (!isTrustedSender(event) || !localDataDir) return false;
  const errMsg = await shell.openPath(localDataDir);
  return errMsg === '';
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  try {
    const appUrl = await bootLocalServer();
    createMainWindow(appUrl);
  } catch (err) {
    dialog.showErrorBox(
      'SyncInvoice — Lỗi khởi động',
      `Không thể khởi động kho dữ liệu cục bộ:\n${err instanceof Error ? err.message : String(err)}`
    );
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (embeddedServer) {
    embeddedServer.close();
    embeddedServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
