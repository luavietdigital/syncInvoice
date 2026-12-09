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
    openDataFolder: () => ipcRenderer.invoke('syncinvoice:open-data-folder'),
  })
);
