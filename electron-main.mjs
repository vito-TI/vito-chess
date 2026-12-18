import { app, BrowserWindow, session } from 'electron';
import { startVitoServer } from './server.js';

let vitoServer = null;
let mainWindow = null;

function isAllowedMicOrigin(originOrUrl) {
  if (!originOrUrl) return false;
  return (
    originOrUrl.startsWith('http://127.0.0.1:') ||
    originOrUrl.startsWith('http://localhost:')
  );
}

async function createWindow() {
  if (!vitoServer) {
    vitoServer = await startVitoServer({
      port: Number(process.env.PORT) || 0,
      host: '127.0.0.1',
    });
  }

  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    if ((permission === 'media' || permission === 'microphone') && isAllowedMicOrigin(requestingOrigin)) {
      return true;
    }
    return false;
  });

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents?.getURL?.() || '';
    if ((permission === 'media' || permission === 'microphone') && isAllowedMicOrigin(url)) {
      callback(true);
      return;
    }
    callback(false);
  });

  mainWindow = new BrowserWindow({
    title: 'Vito Chess',
    width: 1180,
    height: 820,
    minWidth: 860,
    minHeight: 640,
    backgroundColor: '#050505',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  await mainWindow.loadURL(`http://127.0.0.1:${vitoServer.port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow).catch((err) => {
  console.error('Erro ao iniciar Vito Chess:', err);
  app.quit();
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', async (event) => {
  if (vitoServer) {
    const srv = vitoServer;
    vitoServer = null;
    event.preventDefault();
    try {
      await srv.close();
    } finally {
      app.quit();
    }
  }
});
