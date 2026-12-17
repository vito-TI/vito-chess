import { app, BrowserWindow } from 'electron';
import { startVitoServer } from './server.js';

let vitoServer = null;
let mainWindow = null;

async function createWindow() {
  if (!vitoServer) {
    vitoServer = await startVitoServer({
      port: Number(process.env.PORT) || 0,
      host: '127.0.0.1',
    });
  }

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
