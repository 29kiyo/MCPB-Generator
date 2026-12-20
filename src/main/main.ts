import { app, BrowserWindow, Menu, nativeTheme, net, protocol, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readSettings, registerIpc } from './ipc';

// 起動時間の計測用: MCPBGEN_TRACE=1 (標準エラー) か MCPBGEN_TRACE_FILE=パス (ファイル) を付けて起動すると、各段階の経過時間を出す
const trace = (msg: string) => {
  const file = process.env.MCPBGEN_TRACE_FILE;
  if (!file && !process.env.MCPBGEN_TRACE) return;
  const line = `[trace] +${Math.round(process.uptime() * 1000)}ms ${msg}\n`;
  if (file) fs.appendFileSync(file, line);
  else console.error(line.trimEnd());
};
trace('main bundle loaded');

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'";
const ICON = [path.join(RENDERER_DIR, 'icon.png'), path.join(__dirname, '..', '..', 'build', 'icon.png')].find((p) => fs.existsSync(p));

let win: BrowserWindow | null = null;

function createWindow() {
  // 起動直後の画面のちらつきを避けるため、保存済みのテーマに合わせた背景色で開く
  const theme = readSettings().theme ?? 'system';
  const dark = theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors);
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    title: 'MCPB Generator',
    icon: ICON,
    backgroundColor: dark ? '#0f1330' : '#f4f5f9',
    show: false, // 画面が描けてから表示する (白いウィンドウが先に出るのを防ぐ)
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => {
    trace('ready-to-show');
    win?.show();
  });
  // 万一 ready-to-show が来なくても、ウィンドウが出ないままにならないようにする
  setTimeout(() => {
    if (win && !win.isDestroyed() && !win.isVisible()) win.show();
  }, 5000);
  win.webContents.once('did-finish-load', () => trace('did-finish-load'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://') && !(DEV_URL && url.startsWith(DEV_URL))) e.preventDefault();
  });
  const q = `?theme=${theme}`;
  if (DEV_URL) void win.loadURL(DEV_URL + q);
  else void win.loadURL('app://local/index.html' + q);
  win.on('closed', () => (win = null));
}

app.whenReady().then(() => {
  trace('app ready');
  protocol.handle('app', async (req) => {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(RENDERER_DIR, rel));
    if (!file.startsWith(RENDERER_DIR) || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(res.headers);
    headers.set('Content-Security-Policy', CSP);
    return new Response(res.body, { status: res.status, headers });
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
  registerIpc(() => win);
  createWindow();
  trace('window created');
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
