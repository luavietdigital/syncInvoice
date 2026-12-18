const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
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
let activeUpdateDownloadController = null;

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

function ensureDirectoryWritable(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.syncinvoice-write-test-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function migrateLegacyAppDataIfNeeded(targetDataDir) {
  try {
    const legacyDir = path.join(app.getPath('userData'), 'data');
    if (path.resolve(legacyDir).toLowerCase() === path.resolve(targetDataDir).toLowerCase()) {
      return;
    }
    const targetDb = path.join(targetDataDir, 'syncinvoice-db.json');
    const legacyDb = path.join(legacyDir, 'syncinvoice-db.json');
    if (fs.existsSync(targetDb) || !fs.existsSync(legacyDb)) {
      return;
    }
    for (const fileName of ['syncinvoice-db.json', 'syncinvoice-db.bak.json', '.machine-key']) {
      const src = path.join(legacyDir, fileName);
      const dst = path.join(targetDataDir, fileName);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        fs.copyFileSync(src, dst);
      }
    }
  } catch {
    // Non-fatal: continue with fresh or existing target directory
  }
}

function resolveLocalDataDir() {
  if (!app.isPackaged) {
    const devDir = path.join(__dirname, '..', '.local-data');
    fs.mkdirSync(devDir, { recursive: true });
    return devDir;
  }

  // Prefer <Installation Folder>\data (e.g. D:\SyncInvoice\data) so user data lives with the installed app
  const installDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
  const preferredDir = path.join(installDir, 'data');
  if (ensureDirectoryWritable(preferredDir)) {
    migrateLegacyAppDataIfNeeded(preferredDir);
    return preferredDir;
  }

  // Safe fallback if installed to a read-only system directory (e.g. C:\Program Files without admin)
  const fallbackDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(fallbackDir, { recursive: true });
  return fallbackDir;
}

function resolveConfinedLocalPath(relativeSubPath) {
  if (!localDataDir) return null;
  const baseResolved = path.resolve(localDataDir);
  const basePrefix = baseResolved.endsWith(path.sep) ? baseResolved : baseResolved + path.sep;
  if (typeof relativeSubPath !== 'string' || !relativeSubPath.trim()) {
    return baseResolved;
  }
  const cleanRel = relativeSubPath.trim().replace(/^[/\\]+/, '');
  if (cleanRel.includes('\0')) return null;
  const target = path.resolve(baseResolved, cleanRel);
  if (target !== baseResolved && !target.startsWith(basePrefix)) {
    return null;
  }
  return target;
}

async function bootLocalServer() {
  process.env.SYNCINVOICE_EMBEDDED = '1';
  process.env.SYNCINVOICE_DESKTOP_MODE = '1';
  process.env.NODE_ENV = 'production';

  localToken = crypto.randomBytes(32).toString('hex');
  localDataDir = resolveLocalDataDir();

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

ipcMain.handle('syncinvoice:open-data-folder', async (event, subPath) => {
  if (!isTrustedSender(event) || !localDataDir) return false;
  const target = resolveConfinedLocalPath(typeof subPath === 'string' ? subPath : '');
  if (!target) return false;
  try {
    if (
      typeof subPath === 'string' &&
      subPath.trim() === 'HoSo_HoaDon' &&
      !fs.existsSync(target)
    ) {
      fs.mkdirSync(target, { recursive: true });
    }
    if (!fs.existsSync(target)) return false;
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
    const errMsg = await shell.openPath(target);
    return errMsg === '';
  } catch {
    return false;
  }
});

const SAFE_OPEN_ARCHIVE_EXTS = new Set(['.xml', '.html', '.pdf', '.zip']);

ipcMain.handle('syncinvoice:open-archive-item', async (event, relPath, revealOnly) => {
  if (!isTrustedSender(event) || !localDataDir || typeof relPath !== 'string' || !relPath.trim()) {
    return false;
  }
  const target = resolveConfinedLocalPath(relPath);
  if (!target || target === path.resolve(localDataDir)) return false;
  try {
    if (!fs.existsSync(target)) return false;
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink()) return false;
    if (revealOnly) {
      shell.showItemInFolder(target);
      return true;
    }
    if (stat.isDirectory()) {
      const errMsg = await shell.openPath(target);
      return errMsg === '';
    }
    if (stat.isFile()) {
      const ext = path.extname(target).toLowerCase();
      if (!SAFE_OPEN_ARCHIVE_EXTS.has(ext)) return false;
      const errMsg = await shell.openPath(target);
      return errMsg === '';
    }
    return false;
  } catch {
    return false;
  }
});

const ALLOWED_UPDATE_GITHUB_PREFIX = '/luavietdigital/syncinvoice/releases/';
const ALLOWED_UPDATE_CDN_HOSTS = new Set([
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'codeload.github.com',
]);
const MAX_INSTALLER_DOWNLOAD_BYTES = 250 * 1024 * 1024;
const MIN_INSTALLER_DOWNLOAD_BYTES = 512 * 1024;

function isPrivateOrLocalHostname(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h || h === 'localhost' || h === '::1' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function isAllowedUpdateDownloadUrl(rawUrl, allowRedirectCdn) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (isPrivateOrLocalHostname(host)) return false;
    if (host === 'github.com' || host === 'www.github.com') {
      return parsed.pathname.toLowerCase().startsWith(ALLOWED_UPDATE_GITHUB_PREFIX);
    }
    if (allowRedirectCdn && ALLOWED_UPDATE_CDN_HOSTS.has(host)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function emitUpdateProgress(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('syncinvoice:update-progress', payload);
  }
}

ipcMain.handle('syncinvoice:cancel-update-download', async (event) => {
  if (!isTrustedSender(event)) return false;
  if (activeUpdateDownloadController) {
    activeUpdateDownloadController.abort();
    activeUpdateDownloadController = null;
    return true;
  }
  return false;
});

ipcMain.handle('syncinvoice:download-and-install-update', async (event, payload) => {
  if (!isTrustedSender(event)) {
    return { ok: false, error: 'Nguồn gọi không hợp lệ.' };
  }
  const downloadUrl = typeof payload?.downloadUrl === 'string' ? payload.downloadUrl.trim() : '';
  const rawVersion = typeof payload?.version === 'string' ? payload.version.trim() : 'latest';
  const expectedSha256 =
    typeof payload?.sha256 === 'string' ? payload.sha256.trim().toLowerCase() : '';

  if (!isAllowedUpdateDownloadUrl(downloadUrl, false)) {
    return {
      ok: false,
      error:
        'Chỉ cho phép tự động tải bộ cài từ GitHub Releases chính thức của SyncInvoice (https://github.com/luavietdigital/syncInvoice/releases/...).',
    };
  }
  if (expectedSha256 && !/^[a-f0-9]{64}$/.test(expectedSha256)) {
    return { ok: false, error: 'Mã kiểm tra SHA-256 không đúng định dạng.' };
  }

  if (activeUpdateDownloadController) {
    return { ok: false, error: 'Đang có tiến trình tải bản cập nhật khác đang chạy.' };
  }

  const safeVersion = rawVersion.replace(/[^0-9A-Za-z._-]/g, '_').slice(0, 24) || 'latest';
  const updateDir = path.resolve(app.getPath('temp'), 'SyncInvoice-Updates');
  fs.mkdirSync(updateDir, { recursive: true });
  const updatePrefix = updateDir.endsWith(path.sep) ? updateDir : updateDir + path.sep;

  const finalExePath = path.resolve(updateDir, `SyncInvoice-Setup-${safeVersion}.exe`);
  const partExePath = path.resolve(updateDir, `SyncInvoice-Setup-${safeVersion}.exe.part`);
  if (!finalExePath.startsWith(updatePrefix) || !partExePath.startsWith(updatePrefix)) {
    return { ok: false, error: 'Đường dẫn tệp cài đặt không hợp lệ.' };
  }

  const controller = new AbortController();
  activeUpdateDownloadController = controller;

  let writeStream = null;
  const cleanupPart = () => {
    try {
      if (writeStream && !writeStream.destroyed) writeStream.destroy();
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(partExePath)) fs.unlinkSync(partExePath);
    } catch {
      // ignore
    }
  };

  try {
    emitUpdateProgress({
      status: 'downloading',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
    });

    // Follow redirects manually so every intermediate CDN hop is strictly verified
    let currentUrl = downloadUrl;
    let response = null;
    for (let hop = 0; hop < 6; hop += 1) {
      if (!isAllowedUpdateDownloadUrl(currentUrl, hop > 0)) {
        throw new Error('Máy chủ chuyển hướng tải tệp không nằm trong danh sách tin cậy.');
      }
      const res = await net.fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': `SyncInvoice-Updater/${app.getVersion()}`,
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const nextLoc = res.headers.get('location');
        if (!nextLoc) {
          throw new Error('Liên kết tải bộ cài chuyển hướng không hợp lệ.');
        }
        currentUrl = new URL(nextLoc, currentUrl).toString();
        continue;
      }
      response = res;
      break;
    }

    if (!response || !response.ok || !response.body) {
      throw new Error(
        `Không tải được bộ cài từ máy chủ phát hành (HTTP ${response ? response.status : 'N/A'}).`
      );
    }

    const totalBytes = Number.parseInt(response.headers.get('content-length') || '0', 10) || 0;
    if (totalBytes > MAX_INSTALLER_DOWNLOAD_BYTES) {
      throw new Error('Tệp cài đặt vượt quá dung lượng tối đa cho phép (250 MB).');
    }

    cleanupPart();
    writeStream = fs.createWriteStream(partExePath);
    const hash = crypto.createHash('sha256');
    const reader = response.body.getReader();

    let downloadedBytes = 0;
    let firstTwoBytes = null;
    let lastEmitAt = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const chunk = Buffer.from(value);
      if (!firstTwoBytes && chunk.length >= 2) {
        firstTwoBytes = chunk.subarray(0, 2);
      }
      downloadedBytes += chunk.length;
      if (downloadedBytes > MAX_INSTALLER_DOWNLOAD_BYTES) {
        throw new Error('Dung lượng tải về vượt quá giới hạn an toàn (250 MB).');
      }

      hash.update(chunk);
      await new Promise((resolve, reject) => {
        const ok = writeStream.write(chunk, (err) => (err ? reject(err) : resolve()));
        if (!ok) {
          writeStream.once('drain', resolve);
        }
      });

      const now = Date.now();
      if (now - lastEmitAt >= 120 || (totalBytes > 0 && downloadedBytes >= totalBytes)) {
        lastEmitAt = now;
        const percent =
          totalBytes > 0
            ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100))
            : 0;
        emitUpdateProgress({
          status: 'downloading',
          percent,
          downloadedBytes,
          totalBytes,
        });
      }
    }

    await new Promise((resolve, reject) => {
      writeStream.end((err) => (err ? reject(err) : resolve()));
    });
    writeStream = null;

    emitUpdateProgress({
      status: 'verifying',
      percent: 99,
      downloadedBytes,
      totalBytes: totalBytes || downloadedBytes,
    });

    if (downloadedBytes < MIN_INSTALLER_DOWNLOAD_BYTES) {
      throw new Error('Tệp tải về quá nhỏ, không phải bộ cài đặt SyncInvoice hoàn chỉnh.');
    }
    if (!firstTwoBytes || firstTwoBytes[0] !== 0x4d || firstTwoBytes[1] !== 0x5a) {
      throw new Error('Tệp tải về không đúng định dạng tệp cài đặt Windows (.exe).');
    }

    const actualHash = hash.digest('hex').toLowerCase();
    if (expectedSha256 && actualHash !== expectedSha256) {
      throw new Error('Mã kiểm tra toàn vẹn SHA-256 không khớp. Vui lòng thử tải lại.');
    }

    if (fs.existsSync(finalExePath)) {
      fs.unlinkSync(finalExePath);
    }
    fs.renameSync(partExePath, finalExePath);

    emitUpdateProgress({
      status: 'launching',
      percent: 100,
      downloadedBytes,
      totalBytes: totalBytes || downloadedBytes,
    });

    setTimeout(() => {
      try {
        const child = spawn(finalExePath, [], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
      } catch {
        // Fallback if spawn fails
        void shell.openPath(finalExePath);
      }
      if (embeddedServer) {
        embeddedServer.close();
        embeddedServer = null;
      }
      app.quit();
    }, 350);

    return { ok: true, filePath: finalExePath, sha256: actualHash };
  } catch (err) {
    cleanupPart();
    const isAborted = controller.signal.aborted;
    const msg = isAborted
      ? 'Đã hủy tải bản cập nhật.'
      : err instanceof Error
      ? err.message
      : 'Không thể tải bản cập nhật lúc này.';
    emitUpdateProgress({
      status: isAborted ? 'cancelled' : 'error',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      error: msg,
    });
    return { ok: false, error: msg };
  } finally {
    if (activeUpdateDownloadController === controller) {
      activeUpdateDownloadController = null;
    }
  }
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
