const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, dialog, ipcMain, net, screen, shell } = require('electron');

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

// Use Electron Chromium's native Windows network stack (respects Windows System Certificates,
// corporate/antivirus CA roots, Windows Proxy/PAC, IPv4/IPv6 Happy Eyeballs, and HTTP/2)
// with automatic fallback to Node fetch.
async function desktopUpstreamFetch(url, init) {
  try {
    return await net.fetch(url, init);
  } catch (netErr) {
    try {
      return await globalThis.fetch(url, init);
    } catch {
      throw netErr;
    }
  }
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
    fetchImpl: desktopUpstreamFetch,
  });

  embeddedServer = started.server;
  boundOrigin = `http://127.0.0.1:${started.port}`;
  return boundOrigin;
}

function computeInitialZoomFactor(workW, workH) {
  if (workW <= 1200 || workH <= 650) return 0.85;
  if (workW <= 1366 || workH <= 768) return 0.9;
  return 1.0;
}

function createMainWindow(appUrl) {
  const iconPath = resolveAppIcon();
  const primaryWorkArea = screen.getPrimaryDisplay().workAreaSize;
  const workW = primaryWorkArea.width || 1366;
  const workH = primaryWorkArea.height || 768;

  const initialWidth = Math.min(1360, workW);
  const initialHeight = Math.min(860, workH);
  const shouldMaximize = workW <= 1480 || workH <= 900;
  const initialZoom = computeInitialZoomFactor(workW, workH);

  mainWindow = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: Math.min(960, workW),
    minHeight: Math.min(560, workH),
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
    if (!mainWindow) return;
    mainWindow.webContents.setZoomFactor(initialZoom);
    if (shouldMaximize) {
      mainWindow.maximize();
    } else {
      mainWindow.center();
    }
    mainWindow.show();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    if (mainWindow && initialZoom !== 1.0) {
      mainWindow.webContents.setZoomFactor(initialZoom);
    }
  });

  // Allow Ctrl + (+ / - / 0) to adjust UI scale comfortably on any laptop/monitor
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (!mainWindow || !(input.control || input.meta) || input.type !== 'keyDown') return;
    const current = mainWindow.webContents.getZoomFactor();
    if (input.key === '+' || input.key === '=' || input.code === 'NumpadAdd') {
      event.preventDefault();
      mainWindow.webContents.setZoomFactor(Math.min(1.3, Number((current + 0.05).toFixed(2))));
    } else if (input.key === '-' || input.key === '_' || input.code === 'NumpadSubtract') {
      event.preventDefault();
      mainWindow.webContents.setZoomFactor(Math.max(0.7, Number((current - 0.05).toFixed(2))));
    } else if (input.key === '0' || input.code === 'Numpad0') {
      event.preventDefault();
      mainWindow.webContents.setZoomFactor(initialZoom);
    }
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
