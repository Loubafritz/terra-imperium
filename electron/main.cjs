// Processus principal de l'application de bureau : fenêtre, protocole app:// et mises à jour depuis GitHub Releases.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, net, protocol, shell } = require('electron');
const { autoUpdater } = require('electron-updater');

const DIST = path.join(__dirname, '..', 'dist');
const ORIGIN = 'app://game';
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

let win = null;
let lastStatus = null;

// Le schéma app:// se comporte comme un site sécurisé : modules ES, fetch et stockage fonctionnent sans serveur.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

/** Sert les fichiers du dossier dist/ ; refuse tout chemin qui en sortirait. */
function serve(request) {
  const url = new URL(request.url);
  let rel = decodeURIComponent(url.pathname);
  if (rel === '' || rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(DIST, rel));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) {
    return new Response('Accès refusé', { status: 403 });
  }
  return net.fetch(pathToFileURL(file).toString());
}

function sendStatus(status) {
  lastStatus = status;
  if (win && !win.isDestroyed()) win.webContents.send('ti:update-status', status);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Terra Imperium',
    backgroundColor: '#15110c',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-finish-load', () => {
    if (lastStatus) win.webContents.send('ti:update-status', lastStatus);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(ORIGIN + '/')) return;
    event.preventDefault();
    if (url.startsWith('https://')) shell.openExternal(url);
  });
  win.on('closed', () => {
    win = null;
  });

  win.loadURL(`${ORIGIN}/index.html`);
}

/** Mises à jour automatiques : téléchargement depuis la dernière version publiée sur GitHub. */
function setupUpdates() {
  if (!app.isPackaged) {
    sendStatus({ state: 'none' });
    return;
  }
  if (process.platform !== 'win32') {
    sendStatus({ state: 'unsupported', message: 'Mises à jour automatiques disponibles uniquement sous Windows.' });
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendStatus({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => sendStatus({ state: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => sendStatus({ state: 'none' }));
  autoUpdater.on('download-progress', (p) => sendStatus({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => sendStatus({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => sendStatus({ state: 'error', message: err && err.message ? err.message : 'erreur inconnue' }));

  const check = () => {
    autoUpdater.checkForUpdates().catch(() => {});
  };
  check();
  setInterval(check, CHECK_EVERY_MS);
}

ipcMain.handle('ti:version', () => app.getVersion());
ipcMain.handle('ti:check-updates', () => {
  if (app.isPackaged && process.platform === 'win32') return autoUpdater.checkForUpdates().then(() => undefined);
  return undefined;
});
ipcMain.on('ti:install-update', () => autoUpdater.quitAndInstall());
ipcMain.on('ti:quit', () => app.quit());

// Identifiant Windows : notifications, groupement dans la barre des tâches et raccourcis du programme d'installation.
app.setAppUserModelId('com.terraimperium.game');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    protocol.handle('app', serve);
    createWindow();
    setupUpdates();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  app.quit();
});
