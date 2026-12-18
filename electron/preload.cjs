const { contextBridge, ipcRenderer } = require('electron');

const bootstrap = ipcRenderer.sendSync('syncinvoice:get-bootstrap') || {};

contextBridge.exposeInMainWorld(
  'syncInvoiceDesktop',
  Object.freeze({
    isDesktop: true,
    localToken: typeof bootstrap.localToken === 'string' ? bootstrap.localToken : '',
    dataDir: typeof bootstrap.dataDir === 'string' ? bootstrap.dataDir : '',
    appVersion: typeof bootstrap.appVersion === 'string' ? bootstrap.appVersion : '1.0.0',
    platform: process.platform,
    openDataFolder: (subPath) => ipcRenderer.invoke('syncinvoice:open-data-folder', subPath),
    openArchiveItem: (relPath, revealOnly = false) =>
      ipcRenderer.invoke('syncinvoice:open-archive-item', relPath, Boolean(revealOnly)),
    downloadAndInstallUpdate: (payload) =>
      ipcRenderer.invoke('syncinvoice:download-and-install-update', payload),
    cancelUpdateDownload: () => ipcRenderer.invoke('syncinvoice:cancel-update-download'),
    onUpdateProgress: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, data) => cb(data);
      ipcRenderer.on('syncinvoice:update-progress', handler);
      return () => {
        ipcRenderer.removeListener('syncinvoice:update-progress', handler);
      };
    },
  })
);
