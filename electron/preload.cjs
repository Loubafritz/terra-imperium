// Pont sécurisé entre la page et le processus principal (contextIsolation activé, sans accès direct à Node).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('terraDesktop', {
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke('ti:version'),
  checkForUpdates: () => ipcRenderer.invoke('ti:check-updates'),
  installUpdate: () => ipcRenderer.send('ti:install-update'),
  quit: () => ipcRenderer.send('ti:quit'),
  onUpdateStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('ti:update-status', listener);
    return () => ipcRenderer.removeListener('ti:update-status', listener);
  },
});
