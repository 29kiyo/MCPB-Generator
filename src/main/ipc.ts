import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  analyzePack, applyEnvToManifest, assessDeletion, checkEnvironment, convertWebGroup, discoverFromUrl, loadOpenApiSpec, applyPreset, assembleBinaryProject, assignDefaultPorts, auditDependencies, autoFix, buildManifest,
  buildMcpb, builtinPresets, bumpVersion, checkPorts, convertServer, deleteUserPreset, findFreePort, generateApiProject,
  generateSelfSignedCert, importFromGitHub, isInside, licenseReport, lintManifest, listDirShallow, listReleaseAssets, loadConfig,
  loadHistory, loadUserPresets, looksBinary, parseClaudeConfig, parseGitHubUrl, presetFromProject, readManifest, runMcpTest,
  runProjectBuild, saveConfig, saveUserPreset, scanProject, sha256, unpackMcpb, verifyFile, writeManifest,
} from '../core';
import type { Lang, LogEntry, Manifest, ProjectConfig } from '../core';

interface Settings {
  lang: Lang;
  workspace: string;
  recent: string[];
  theme?: 'dark' | 'light' | 'system';
  setupDone?: boolean;
  sign?: { cert: string; key: string };
}

/** OS ごとの「アプリのデータ置き場 (ローカル)」。どの PC にも必ず存在する場所を使う */
function localDataDir(): string {
  if (process.platform === 'win32') return process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local');
  if (process.platform === 'darwin') return app.getPath('appData');
  return process.env.XDG_DATA_HOME || path.join(app.getPath('home'), '.local', 'share');
}
const defaultWorkspace = () => path.join(localDataDir(), 'MCPB Generator', 'workspace');

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const presetsFile = () => path.join(app.getPath('userData'), 'presets.json');
const portsFile = () => path.join(app.getPath('userData'), 'ports.json');

export function readSettings(): Settings {
  return loadSettings();
}

function loadSettings(): Settings {
  // 既定の作業フォルダは、AppData\Local 配下 (Windows)。ドキュメントのように無い人がいる場所は使わない
  const def: Settings = { lang: app.getLocale().startsWith('ja') ? 'ja' : 'en', workspace: defaultWorkspace(), recent: [], theme: 'system', setupDone: false };
  try {
    const s: Settings = { ...def, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
    // 初回設定を終えるまでは、保存されている古い既定値 (ドキュメント配下など) は使わない
    if (!s.setupDone) s.workspace = def.workspace;
    return s;
  } catch {
    return def;
  }
}
function saveSettings(s: Settings) {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}

function within(root: string, rel: string): string {
  const abs = path.resolve(root, rel);
  if (!isInside(root, abs)) throw new Error('path escapes project root');
  return abs;
}

/** Claude Desktop の設定ファイル (claude_desktop_config.json) がありそうな場所を探す */
function findClaudeConfigs(): string[] {
  const out: string[] = [];
  const add = (p?: string) => {
    if (p && fs.existsSync(p) && !out.includes(p)) out.push(p);
  };
  const home = app.getPath('home');
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
    add(path.join(app.getPath('appData'), 'Claude', 'claude_desktop_config.json'));
    // ストア版 (MSIX) の Claude Desktop は、データを Claude-Data\<パッケージ名> に置く
    try {
      const data = path.join(local, 'Claude-Data');
      for (const d of fs.readdirSync(data)) add(path.join(data, d, 'claude_desktop_config.json'));
    } catch {
      /* なければ無視 */
    }
    try {
      const pk = path.join(local, 'Packages');
      for (const d of fs.readdirSync(pk)) if (/^Claude_/i.test(d)) add(path.join(pk, d, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'));
    } catch {
      /* なければ無視 */
    }
  } else if (process.platform === 'darwin') add(path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'));
  else add(path.join(home, '.config', 'Claude', 'claude_desktop_config.json'));
  return out;
}

/** LICENSE と THIRD-PARTY-NOTICES.txt を読む (配布版では resources フォルダ、開発中はリポジトリ直下にある) */
function readLicenseTexts() {
  const dirs = [process.resourcesPath, app.getAppPath(), path.resolve(__dirname, '..', '..')].filter(Boolean);
  const read = (name: string) => {
    for (const d of dirs) {
      const p = path.join(d, name);
      if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
    }
    return '';
  };
  return { license: read('LICENSE'), notices: read('THIRD-PARTY-NOTICES.txt'), version: app.getVersion() };
}

function uniqueDir(base: string, name: string): string {
  let dir = path.join(base, name);
  for (let i = 2; fs.existsSync(dir) && fs.readdirSync(dir).length > 0 && i < 100; i++) dir = path.join(base, `${name}-${i}`);
  return dir;
}

export function registerIpc(getWin: () => BrowserWindow | null) {
  const send = (channel: string, payload: unknown) => getWin()?.webContents.send(channel, payload);
  const jobLog = (job: string) => (line: string) => send('job:log', { job, line });

  const h = (name: string, fn: (e: IpcMainInvokeEvent, ...args: any[]) => any) => {
    ipcMain.handle(name, async (e, ...args) => {
      try {
        return { ok: true, data: await fn(e, ...args) };
      } catch (err: any) {
        return { ok: false, error: String(err?.message ?? err) };
      }
    });
  };

  // ---- app / settings / dialogs ----
  h('app:info', () => ({ version: app.getVersion(), userData: app.getPath('userData'), platform: process.platform, settings: loadSettings() }));
  h('app:paths', () => ({
    local: defaultWorkspace(),
    roaming: path.join(app.getPath('appData'), 'MCPB Generator', 'workspace'),
    home: path.join(app.getPath('home'), 'MCPB Generator'),
    platform: process.platform,
  }));
  h('fs:ensureDir', (_e, dir: string) => {
    if (!dir || !path.isAbsolute(dir)) throw new Error('フォルダは絶対パスで指定してください / Use an absolute path');
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return dir;
  });
  h('settings:set', (_e, patch: Partial<Settings>) => {
    const s = { ...loadSettings(), ...patch };
    saveSettings(s);
    return s;
  });
  h('settings:addRecent', (_e, root: string) => {
    const s = loadSettings();
    s.recent = [root, ...s.recent.filter((r) => r !== root)].slice(0, 12);
    saveSettings(s);
    return s;
  });
  h('dialog:folder', async (_e, title?: string, defaultPath?: string) => {
    const r = await dialog.showOpenDialog({ title, defaultPath, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  h('dialog:file', async (_e, title?: string, filters?: { name: string; extensions: string[] }[]) => {
    const r = await dialog.showOpenDialog({ title, filters, properties: ['openFile'] });
    return r.canceled ? null : r.filePaths[0];
  });
  h('dialog:files', async (_e, title?: string, filters?: { name: string; extensions: string[] }[]) => {
    const r = await dialog.showOpenDialog({ title, filters, properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
  });
  h('fs:isDir', (_e, p: string) => {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  });
  h('config:find', () => findClaudeConfigs());
  h('recent:status', (_e, paths: string[]) => paths.map((p) => ({ path: p, exists: fs.existsSync(p), hasManifest: fs.existsSync(path.join(p, 'manifest.json')) })));
  h('recent:remove', (_e, p: string) => {
    const s = loadSettings();
    s.recent = s.recent.filter((r) => r !== p);
    saveSettings(s);
    return s;
  });
  // プロジェクトのフォルダを、確認のうえ「ごみ箱」へ移動する (完全に削除はしない)
  h('project:trash', async (_e, root: string, lang: Lang) => {
    const L = (ja: string, en: string) => (lang === 'ja' ? ja : en);
    const abs = path.resolve(root);
    const forget = () => {
      const s = loadSettings();
      s.recent = s.recent.filter((r) => r !== root && path.resolve(r) !== abs);
      saveSettings(s);
    };
    const settings = loadSettings();
    const protectedDirs = [app.getPath('home'), app.getPath('desktop'), app.getPath('documents'), app.getPath('downloads'), app.getPath('appData'), app.getPath('userData'), localDataDir(), path.dirname(defaultWorkspace()), settings.workspace];
    const verdict = assessDeletion(abs, protectedDirs, [app.getAppPath(), process.execPath]);
    if (!verdict.ok) throw new Error(L('この場所は安全のため、アプリからは削除できません: ', 'For safety, this location cannot be deleted from the app: ') + abs);
    if (!fs.existsSync(abs)) {
      forget();
      return { removed: true };
    }
    const detail = [abs, '', L('ごみ箱に移動します。あとから「元に戻す」で復元できます。', 'It will be moved to the Recycle Bin, so you can restore it later.')];
    if (!isInside(settings.workspace, abs)) detail.push(L('注意: 作業フォルダの外にあるフォルダです。元から持っていたソースコードかもしれません。', 'Note: this folder is outside the workspace; it may be your own source code.'));
    if (fs.existsSync(path.join(abs, '.git'))) detail.push(L('注意: Git リポジトリ (.git) を含んでいます。', 'Note: it contains a Git repository (.git).'));
    const opts = {
      type: 'warning' as const,
      buttons: [L('キャンセル', 'Cancel'), L('ごみ箱へ移動', 'Move to Recycle Bin')],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: L('フォルダの削除', 'Delete folder'),
      message: L('このプロジェクトのフォルダを削除しますか？', 'Delete this project folder?'),
      detail: detail.join('\n'),
    };
    const win = getWin();
    const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    if (res.response !== 1) return { cancelled: true };
    await shell.trashItem(abs);
    forget();
    return { trashed: true };
  });
  h('env:check', (_e, lang: Lang) => checkEnvironment(lang));
  h('app:license', () => readLicenseTexts());
  h('fs:existsMany', (_e, paths: string[]) => paths.map((p) => fs.existsSync(p)));
  h('guide:read', (_e, p: string) => {
    if (!/\.md$/i.test(p)) throw new Error('Markdown (.md) のファイルだけ表示できます');
    if (fs.statSync(p).size > 2 * 1024 * 1024) throw new Error('ファイルが大きすぎます');
    return fs.readFileSync(p, 'utf8');
  });
  h('web:discover', (_e, url: string, lang: Lang) => discoverFromUrl(url, lang));
  h('web:openapi', (_e, specUrl: string, lang: Lang) => loadOpenApiSpec(specUrl, lang));
  h('web:convert', async (_e, group: any, workspace: string, sourceUrl: string, title: string | undefined, job: string, lang: Lang) => {
    const dir = uniqueDir(workspace, String(group.name).toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || 'web-server');
    const r = await convertWebGroup(group, dir, { lang, sourceUrl, pageTitle: title, log: jobLog(job) });
    return { ...r, root: dir };
  });
  h('shell:show', async (_e, p: string) => {
    if (!fs.existsSync(p)) {
      // ファイルが無くても、フォルダがあればそのフォルダを開く
      const dir = path.dirname(p);
      if (!fs.existsSync(dir)) throw new Error(`見つかりません / Not found: ${p}`);
      const err = await shell.openPath(dir);
      if (err) throw new Error(err);
      return { method: 'open-folder' };
    }
    if (process.platform === 'win32') {
      // エクスプローラーを直接起動する (ファイルを選んだ状態で、前面に出る)
      try {
        const child = spawn('explorer.exe', [`/select,"${path.normalize(p)}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' });
        child.on('error', () => shell.showItemInFolder(p));
        child.unref();
        return { method: 'explorer' };
      } catch {
        /* 下の方法に切り替える */
      }
    }
    shell.showItemInFolder(p);
    return { method: 'shell' };
  });
  h('shell:open', async (_e, p: string) => {
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
  });
  h('shell:external', (_e, url: string) => {
    if (/^https?:\/\//.test(url)) return shell.openExternal(url);
  });

  // ---- project ----
  h('project:scan', (_e, root: string) => scanProject(root));
  h('project:readManifest', (_e, root: string) => readManifest(root));
  h('project:writeManifest', (_e, root: string, m: Manifest) => writeManifest(root, m));
  h('project:generate', (_e, root: string, o: { lang: Lang; manifestVersion?: string; author?: string }) => buildManifest(scanProject(root), o));
  h('project:lint', (_e, root: string, m: Manifest, lang: Lang) => lintManifest(root, m, lang));
  h('project:autofix', (_e, root: string, m: Manifest) => autoFix(root, m));
  h('project:applyEnv', (_e, m: Manifest, envs: any[], lang: Lang) => applyEnvToManifest(m, envs, lang));
  h('project:bump', (_e, v: string, kind: 'patch' | 'minor' | 'major') => bumpVersion(v, kind));
  h('project:getConfig', (_e, root: string) => loadConfig(root));
  h('project:setConfig', (_e, root: string, cfg: ProjectConfig) => saveConfig(root, cfg));
  h('project:history', (_e, root: string) => loadHistory(root));
  h('project:build', async (_e, root: string, job: string, lang: Lang) => runProjectBuild(root, jobLog(job), lang));
  h('project:create', (_e, parent: string, name: string) => {
    const dir = path.join(parent, name);
    if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`Folder already exists: ${dir}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  });

  // ---- file operations (project root 内に限定) ----
  h('fs:list', (_e, root: string, rel: string) => listDirShallow(within(root, rel)));
  h('fs:read', (_e, root: string, rel: string) => {
    const abs = within(root, rel);
    const st = fs.statSync(abs);
    if (st.size > 3 * 1024 * 1024) return { tooLarge: true, binary: false, size: st.size, content: '' };
    const buf = fs.readFileSync(abs);
    if (looksBinary(buf)) return { binary: true, tooLarge: false, size: st.size, content: '' };
    return { binary: false, tooLarge: false, size: st.size, content: buf.toString('utf8').replace(/^\uFEFF/, '') };
  });
  h('fs:write', (_e, root: string, rel: string, content: string) => {
    const abs = within(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  });
  h('fs:create', (_e, root: string, rel: string, isDir: boolean) => {
    const abs = within(root, rel);
    if (fs.existsSync(abs)) throw new Error('already exists');
    if (isDir) fs.mkdirSync(abs, { recursive: true });
    else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, '');
    }
  });
  h('fs:delete', (_e, root: string, rel: string) => {
    const abs = within(root, rel);
    if (abs === path.resolve(root)) throw new Error('cannot delete root');
    fs.rmSync(abs, { recursive: true, force: true });
  });
  h('fs:rename', (_e, root: string, from: string, to: string) => fs.renameSync(within(root, from), within(root, to)));
  h('fs:copyIn', (_e, root: string, srcAbs: string, destRel: string) => {
    const to = within(root, destRel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(srcAbs, to);
    return destRel;
  });
  h('icon:set', (_e, root: string, base64Png: string) => {
    fs.writeFileSync(path.join(root, 'icon.png'), Buffer.from(base64Png, 'base64'));
    return 'icon.png';
  });
  h('shot:add', (_e, root: string, srcAbs: string) => {
    const name = path.basename(srcAbs);
    const rel = `screenshots/${name}`;
    const to = within(root, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(srcAbs, to);
    return rel;
  });
  h('fs:readDataUrl', (_e, root: string, rel: string) => {
    const abs = within(root, rel);
    if (!fs.existsSync(abs)) return null;
    const ext = path.extname(abs).slice(1).toLowerCase();
    const mime = ext === 'jpg' ? 'jpeg' : ext === 'svg' ? 'svg+xml' : ext;
    return `data:image/${mime};base64,${fs.readFileSync(abs).toString('base64')}`;
  });

  // ---- test ----
  h('test:run', (_e, root: string, m: Manifest, values: Record<string, any>, strictEnv: boolean, lang: Lang) =>
    runMcpTest({ root, manifest: m, values, strictEnv, lang, onLog: (e: LogEntry) => send('test:log', e) }),
  );

  // ---- ports ----
  h('port:check', (_e, ports: number[]) => checkPorts(ports));
  h('port:free', (_e, start: number) => findFreePort(start));
  h('port:assign', (_e, m: Manifest, root: string, start: number) => assignDefaultPorts(m, sha256(root).slice(0, 10), portsFile(), start));

  // ---- build / analysis ----
  h('build:analyze', (_e, o: any) => analyzePack(o));
  h('build:run', (_e, o: any, job: string) => buildMcpb(o, jobLog(job)));
  h('audit:run', (_e, root: string, lang: Lang) => auditDependencies(root, lang));
  h('license:report', (_e, root: string) => licenseReport(root));
  h('sign:generate', (_e, commonName: string) => generateSelfSignedCert(path.join(app.getPath('userData'), 'signing'), commonName));
  h('sign:verify', (_e, file: string) => verifyFile(file));

  // ---- creators ----
  h('api:generate', (_e, spec: any, outDir: string, lang: Lang) => generateApiProject(spec, outDir, lang));
  h('config:parse', (_e, text: string) => parseClaudeConfig(text));
  h('config:convert', (_e, entry: any, outDir: string, job: string, lang: Lang) => convertServer(entry, outDir, { lang, log: jobLog(job) }));
  h('github:import', (_e, url: string, workspace: string, job: string, lang: Lang, install: boolean) => importFromGitHub(url, workspace, { lang, install, log: jobLog(job) }));
  h('github:releases', async (_e, url: string) => {
    const ref = parseGitHubUrl(url);
    if (!ref) throw new Error('Invalid GitHub URL');
    return { ref, ...(await listReleaseAssets(ref)) };
  });
  h('github:assemble', (_e, outDir: string, assets: any[], meta: any, job: string, lang: Lang) => assembleBinaryProject(outDir, assets, meta, { lang, log: jobLog(job) }));
  h('mcpb:open', (_e, file: string, destDir: string) => unpackMcpb(file, destDir));

  // ---- presets ----
  h('preset:list', (_e, lang: Lang) => [...builtinPresets(lang), ...loadUserPresets(presetsFile())]);
  h('preset:save', (_e, name: string, desc: string, m: Manifest, cfg: ProjectConfig) => {
    const p = presetFromProject(m, cfg, name, desc);
    saveUserPreset(presetsFile(), p);
    return p;
  });
  h('preset:delete', (_e, id: string) => deleteUserPreset(presetsFile(), id));
  h('preset:apply', (_e, id: string, m: Manifest, cfg: ProjectConfig, lang: Lang) => {
    const p = [...builtinPresets(lang), ...loadUserPresets(presetsFile())].find((x) => x.id === id);
    if (!p) throw new Error('preset not found');
    return applyPreset(m, cfg, p.data);
  });
}
