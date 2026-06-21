import { app, BrowserWindow, dialog, shell } from 'electron';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import dotenv from 'dotenv';
import { IpcChannels, type AppInitEvent } from '@shared/ipc-types';
import { registerIpcHandlers } from './ipc/handlers';
import { readMarkdownFile } from './services/file';
import { TranslationOrchestrator } from './services/translation';
import { CloudflareGatewayProvider } from './services/providers/cloudflare-gateway';

dotenv.config();

if (!app.isPackaged) {
  app.commandLine.appendSwitch('remote-debugging-port', '9222');
}

const __dirname = dirname(fileURLToPath(import.meta.url));

interface EnvConfig {
  gatewayUrl: string;
  apiKey: string;
  aigToken: string | undefined;
  model: string;
  testFile: string | null;
}

function loadEnv(): EnvConfig {
  const gatewayUrl = process.env.CF_GATEWAY_URL ?? '';
  const apiKey = process.env.GOOGLE_API_KEY ?? '';
  const aigTokenRaw = process.env.CF_AIG_TOKEN ?? '';
  const aigToken = aigTokenRaw.trim().length > 0 ? aigTokenRaw : undefined;
  const model = process.env.MODEL ?? 'gemini-2.5-flash';
  const testFile = process.env.TEST_FILE && process.env.TEST_FILE.trim().length > 0
    ? process.env.TEST_FILE
    : null;
  if (!gatewayUrl) throw new Error('CF_GATEWAY_URL is not set in .env');
  if (!apiKey) throw new Error('GOOGLE_API_KEY is not set in .env');
  return { gatewayUrl, apiKey, aigToken, model, testFile };
}

let mainWindow: BrowserWindow | null = null;

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#1a1a1a',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.on('ready-to-show', () => {
    win.show();
    if (!app.isPackaged) win.webContents.openDevTools({ mode: 'detach' });
  });

  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url);
    return { action: 'deny' };
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return win;
}

function bootstrap(): void {
  const env = loadEnv();
  const provider = new CloudflareGatewayProvider({
    gatewayUrl: env.gatewayUrl,
    apiKey: env.apiKey,
    aigToken: env.aigToken,
    model: env.model
  });
  const orchestrator = new TranslationOrchestrator({ concurrency: 3 });

  registerIpcHandlers({
    readFile: readMarkdownFile,
    translateDocument: async (req, event) => {
      const sender = event.sender;
      await orchestrator.translateDocument(
        req.docId,
        req.blocks,
        req.targetLang,
        provider,
        (evt) => {
          if (!sender.isDestroyed()) sender.send(IpcChannels.translateDone, evt);
        },
        (evt) => {
          if (!sender.isDestroyed()) sender.send(IpcChannels.translateError, evt);
        }
      );
      return { ok: true };
    }
  });

  mainWindow = createWindow();
  mainWindow.webContents.on('did-finish-load', () => {
    const payload: AppInitEvent = { testFilePath: env.testFile };
    mainWindow?.webContents.send(IpcChannels.appInit, payload);
  });
}

void app.whenReady().then(() => {
  try {
    bootstrap();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    dialog.showErrorBox('docvi — Khởi động thất bại', message);
    app.quit();
    return;
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
