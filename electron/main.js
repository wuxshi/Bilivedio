import { app, BrowserWindow, ipcMain } from 'electron';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

let staticServer;

async function startStaticServer() {
  const root = path.resolve(__dirname, '../dist');
  staticServer = http.createServer(async (request, response) => {
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    response.setHeader('Cache-Control', 'no-cache');
    try {
      const pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
      const filePath = path.resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
      if (!filePath.startsWith(`${root}${path.sep}`)) {
        response.writeHead(403).end('Forbidden');
        return;
      }
      const content = await readFile(filePath);
      response.writeHead(200, { 'Content-Type': mimeTypes[path.extname(filePath)] || 'application/octet-stream' });
      response.end(content);
    } catch {
      response.writeHead(404).end('Not Found');
    }
  });
  await new Promise((resolve, reject) => {
    staticServer.once('error', reject);
    staticServer.listen(0, '127.0.0.1', resolve);
  });
  const { port } = staticServer.address();
  return `http://127.0.0.1:${port}`;
}

async function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 720,
    backgroundColor: '#111114',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const rendererUrl = process.env.ELECTRON_RENDERER_URL || await startStaticServer();
  await window.loadURL(rendererUrl);
}

ipcMain.handle('read-default-font', async () => {
  const fontPath = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'simhei.ttf');
  return readFile(fontPath);
});

ipcMain.handle('read-sibling-subtitle', async (event, videoPath) => {
  if (typeof videoPath !== 'string' || !videoPath) return null;
  const directory = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));
  for (const extension of ['.ass', '.ssa']) {
    const candidate = path.join(directory, base + extension);
    try {
      const content = await readFile(candidate, 'utf8');
      return { name: path.basename(candidate), path: candidate, content };
    } catch {
      continue;
    }
  }
  return null;
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', () => {
  staticServer?.close();
});
