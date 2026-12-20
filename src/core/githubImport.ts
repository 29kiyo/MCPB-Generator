import { gunzipSync, unzipSync } from 'fflate';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AssetSpec, Lang, Manifest, ScanResult } from './types';
import { buildManifest, humanize, orderManifest, writeManifest } from './manifest';
import { loadConfig, saveConfig } from './project';
import { classifyAsset, scanProject } from './scanner';
import { exists, isInside, pick, rmrf, run, slugify, which, writeFileEnsured } from './util';
import { envToConfig } from './configImport';

export interface GitHubRef {
  owner: string;
  repo: string;
  ref?: string;
  subdir?: string;
}

export function parseGitHubUrl(input: string): GitHubRef | null {
  const s = input.trim().replace(/^git\+/, '').replace(/\.git$/, '');
  let m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)(?:\/tree\/([^/]+)(?:\/(.+))?)?\/?$/.exec(s);
  if (!m) m = /^([\w.-]+)\/([\w.-]+)()()$/.exec(s);
  if (!m) return null;
  return { owner: m[1], repo: m[2], ref: m[3] || undefined, subdir: m[4] || undefined };
}

const HEADERS = { 'User-Agent': 'mcpb-generator', Accept: 'application/vnd.github+json' };

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}: ${url}`);
  return res.json();
}

async function getBuffer(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { 'User-Agent': 'mcpb-generator' }, redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}: ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

export function extractZipTo(data: Uint8Array, destDir: string, opts: { stripTop?: boolean; subdir?: string } = {}): number {
  const entries = unzipSync(data);
  let n = 0;
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.endsWith('/')) continue;
    let rel = name.replace(/\\/g, '/');
    if (opts.stripTop) rel = rel.split('/').slice(1).join('/');
    if (opts.subdir) {
      const pre = opts.subdir.replace(/^\/+|\/+$/g, '') + '/';
      if (!rel.startsWith(pre)) continue;
      rel = rel.slice(pre.length);
    }
    if (!rel) continue;
    const to = path.join(destDir, rel);
    if (!isInside(destDir, to)) continue; // zip-slip 対策
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, bytes);
    n++;
  }
  return n;
}

/** モノレポのサブフォルダ取り込み時、tsconfig.json が ../../tsconfig.json などを extends していたら基底設定を .upstream/ に取得して参照を付け替える */
function fixTsconfigExtends(zipData: Uint8Array, destDir: string, subdir?: string) {
  if (!subdir) return;
  const tsPath = path.join(destDir, 'tsconfig.json');
  if (!exists(tsPath)) return;
  const text = fs.readFileSync(tsPath, 'utf8');
  const m = /("extends"\s*:\s*)"([^"]+)"/.exec(text);
  if (!m || !m[2].startsWith('.')) return;
  const sub = subdir.replace(/^\/+|\/+$/g, '');
  const target = path.posix.normalize(path.posix.join(sub, m[2]));
  if (target.startsWith(sub + '/') || target.startsWith('..')) return;
  const found = unzipSync(zipData, {
    filter: (f) => {
      const rel = f.name.split('/').slice(1).join('/');
      return rel === target || rel === target + '.json';
    },
  });
  const [name, bytes] = Object.entries(found)[0] ?? [];
  if (!name || !bytes) return;
  const base = path.posix.basename(name);
  fs.mkdirSync(path.join(destDir, '.upstream'), { recursive: true });
  fs.writeFileSync(path.join(destDir, '.upstream', base), bytes);
  fs.writeFileSync(tsPath, text.replace(m[0], `${m[1]}"./.upstream/${base}"`));
}

export async function downloadRepo(ref: GitHubRef, destDir: string, log: (s: string) => void, lang: Lang = 'ja'): Promise<{ branch: string; files: number; info: any }> {
  const L = pick(lang);
  const info = await getJson(`https://api.github.com/repos/${ref.owner}/${ref.repo}`);
  const branch = ref.ref ?? info.default_branch ?? 'main';
  log(L(`ダウンロード中: ${ref.owner}/${ref.repo}@${branch}`, `Downloading ${ref.owner}/${ref.repo}@${branch}`));
  const buf = await getBuffer(`https://codeload.github.com/${ref.owner}/${ref.repo}/zip/${branch}`);
  fs.mkdirSync(destDir, { recursive: true });
  const files = extractZipTo(buf, destDir, { stripTop: true, subdir: ref.subdir });
  try {
    fixTsconfigExtends(buf, destDir, ref.subdir);
  } catch {
    /* 取得できなくても続行 */
  }
  log(L(`${files} ファイルを展開`, `Extracted ${files} files`));
  return { branch, files, info };
}

export interface ReleaseAsset {
  name: string;
  size: number;
  url: string;
  platform: 'win32' | 'darwin' | 'linux' | null;
  arch: 'x64' | 'arm64' | 'x86' | 'universal' | null;
  /** OS ごとに 1 つだけ、最もよく使われる版 (x64 / universal) を選んだもの。画面で最初にチェックを入れる */
  recommended: boolean;
  kind: string; // exe-archive / plugin / other
}

export function guessPlatform(name: string): ReleaseAsset['platform'] {
  // "Darwin" の中に "win" が入っているので、macOS を先に判定する (win は前後が英字でないときだけ)
  if (/(darwin|macos|mac_os|apple|osx)/i.test(name)) return 'darwin';
  if (/(^|[^a-z])(win|windows|win32|win64)([^a-z]|$)|\.exe$|msvc/i.test(name)) return 'win32';
  if (/(linux|gnu|musl)/i.test(name)) return 'linux';
  return null;
}

export function guessArch(name: string): ReleaseAsset['arch'] {
  if (/universal/i.test(name)) return 'universal';
  if (/(arm64|aarch64)/i.test(name)) return 'arm64';
  if (/(x86[_-]64|amd64|x64)/i.test(name)) return 'x64';
  if (/(i[3-6]86|x86|(^|[^0-9])386([^0-9]|$)|[_-]32bit)/i.test(name)) return 'x86';
  return null;
}

const NOT_AN_APP = /\.(deb|rpm|apk|msi|dmg|pkg|sig|asc|pem|sbom|json|txt|sha256|md5|sha512)$/i;

/** OS ごとに、使う版を 1 つ選ぶ (universal > x64 > 不明 > arm64 > x86)。付属ファイル (plugin) は全部選ぶ */
export function markRecommended(assets: ReleaseAsset[]): void {
  const rank = (a: ReleaseAsset) => (a.arch === 'universal' ? 0 : a.arch === 'x64' ? 1 : a.arch === null ? 2 : a.arch === 'arm64' ? 3 : 4);
  for (const plat of ['win32', 'darwin', 'linux'] as const) {
    const cands = assets.filter((a) => a.platform === plat && a.kind !== 'plugin' && !NOT_AN_APP.test(a.name)).sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name));
    if (cands[0]) cands[0].recommended = true;
  }
  for (const a of assets) if (a.kind === 'plugin') a.recommended = true;
}

/** .tar.gz / .tgz を展開する (通常のファイルだけ。.. や絶対パスは無視する) */
export function extractTarGzTo(data: Uint8Array, destDir: string): number {
  const tar = gunzipSync(data);
  const dec = new TextDecoder();
  const str = (b: number, e: number) => dec.decode(tar.subarray(b, e)).replace(/\0[\s\S]*$/, '');
  let off = 0;
  let n = 0;
  let longName: string | null = null;
  let paxPath: string | null = null;
  while (off + 512 <= tar.length) {
    if (tar.subarray(off, off + 512).every((x) => x === 0)) break;
    let name = str(off, off + 100);
    const size = parseInt(str(off + 124, off + 136).trim() || '0', 8) || 0;
    const type = String.fromCharCode(tar[off + 156] || 48);
    if (str(off + 257, off + 263).startsWith('ustar')) {
      const prefix = str(off + 345, off + 500);
      if (prefix) name = prefix + '/' + name;
    }
    const body = tar.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') {
      longName = dec.decode(body).replace(/\0[\s\S]*$/, '');
      continue;
    }
    if (type === 'x') {
      const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(dec.decode(body));
      if (m) paxPath = m[1];
      continue;
    }
    if (type === 'g') continue;
    if (longName) {
      name = longName;
      longName = null;
    }
    if (paxPath) {
      name = paxPath;
      paxPath = null;
    }
    if (type !== '0') continue;
    const rel = name.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!rel || rel.startsWith('/') || rel.split('/').includes('..')) continue;
    writeFileEnsured(path.join(destDir, rel), Buffer.from(body));
    n++;
  }
  return n;
}

export async function listReleaseAssets(ref: GitHubRef): Promise<{ tag: string; assets: ReleaseAsset[]; suggestedArgs: string[]; suggestedEnv: string[]; description?: string; license?: string; owner: string }> {
  // "latest" がアセットを持たない目印用リリース (例: タグ名 END) のことがあるため、直近の中から実体のあるものを探す
  let rel: any = null;
  try {
    rel = await getJson(`https://api.github.com/repos/${ref.owner}/${ref.repo}/releases/latest`);
  } catch {
    /* 404 など */
  }
  if (!rel?.assets?.length) {
    const list: any[] = await getJson(`https://api.github.com/repos/${ref.owner}/${ref.repo}/releases?per_page=30`);
    rel = list.find((r) => !r.draft && r.assets?.length) ?? rel;
  }
  if (!rel) throw new Error('No releases found');
  const assets: ReleaseAsset[] = (rel.assets ?? []).map((a: any) => ({
    name: a.name,
    size: a.size,
    url: a.browser_download_url,
    platform: guessPlatform(a.name),
    arch: guessArch(a.name),
    recommended: false,
    kind: classifyAsset(a.name) ? 'plugin' : /\.(zip|exe)$/i.test(a.name) || guessPlatform(a.name) ? 'exe-archive' : 'other',
  }));
  markRecommended(assets);
  // README の記載から、起動引数 (--stdio / stdio) と、必要そうな環境変数 (…_TOKEN / …_API_KEY など) の候補を探す
  let suggestedArgs: string[] = [];
  let suggestedEnv: string[] = [];
  try {
    const res = await fetch(`https://api.github.com/repos/${ref.owner}/${ref.repo}/readme`, { headers: { ...HEADERS, Accept: 'application/vnd.github.raw+json' } });
    if (res.ok) {
      const text = await res.text();
      if (/--stdio\b/.test(text)) suggestedArgs = ['--stdio'];
      else if (/"args"\s*:\s*\[\s*"stdio"/.test(text) || /\b[\w-]*mcp[\w-]*\s+stdio\b/i.test(text)) suggestedArgs = ['stdio'];
      const SUFFIX = '(?:TOKEN|API_KEY|KEY|SECRET|PAT|PASSWORD)';
      const names = new Set<string>();
      for (const m of text.matchAll(new RegExp(`"([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_${SUFFIX})"\\s*:`, 'g'))) names.add(m[1]);
      for (const m of text.matchAll(new RegExp(`(?:^|\\s)-e\\s+([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_${SUFFIX})\\b`, 'gm'))) names.add(m[1]);
      suggestedEnv = [...names].filter((n) => !/^(YOUR|MY|EXAMPLE|SOME|SSH|GPG)_/.test(n)).slice(0, 6);
    }
  } catch {
    /* 取得できなくても続行 */
  }
  // リポジトリの説明・ライセンス・作者 (所有者) も取得して、manifest に自動で入れられるようにする
  let repoInfo: { description?: string; license?: string; owner: string } = { owner: ref.owner };
  try {
    const info = await getJson(`https://api.github.com/repos/${ref.owner}/${ref.repo}`);
    repoInfo = {
      description: info.description ?? undefined,
      license: info.license?.spdx_id && info.license.spdx_id !== 'NOASSERTION' ? info.license.spdx_id : undefined,
      owner: info.owner?.login ?? ref.owner,
    };
  } catch {
    /* 取得できなくても続行 */
  }
  return { tag: rel.tag_name, assets, suggestedArgs, suggestedEnv, ...repoInfo };
}

/** GitHub から取得したプロジェクトを mcpb 化できる状態に整える */
export async function setupImportedProject(root: string, o: { lang: Lang; log: (s: string) => void; install?: boolean; repoUrl?: string }): Promise<{ scan: ScanResult; manifest: Manifest; notes: string[] }> {
  const L = pick(o.lang);
  const notes: string[] = [];
  let scan = scanProject(root);
  const pkgPath = path.join(root, 'package.json');
  if (o.install !== false && scan.type === 'node' && exists(pkgPath)) {
    if (!which('npm')) notes.push(L('npm が無いため依存関係を取得できませんでした', 'npm not found; dependencies not installed'));
    else {
      o.log(L('npm install 実行中...', 'Running npm install ...'));
      let r = await run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: root, timeoutMs: 10 * 60_000 });
      if (r.code !== 0) notes.push(L(`npm install に失敗: ${r.stderr.slice(-300)}`, `npm install failed: ${r.stderr.slice(-300)}`));
      else {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        const entryMissing = scan.entryPoint && !exists(path.join(root, scan.entryPoint));
        if (pkg.scripts?.build && (entryMissing || !scan.entryPoint)) {
          o.log(L('npm run build 実行中...', 'Running npm run build ...'));
          r = await run('npm', ['run', 'build'], { cwd: root, timeoutMs: 10 * 60_000 });
          if (r.code !== 0) notes.push(L(`ビルドに失敗: ${r.stderr.slice(-300)}`, `Build failed: ${r.stderr.slice(-300)}`));
        }
      }
    }
    scan = scanProject(root);
  }
  const manifest = buildManifest(scan, { lang: o.lang });
  if (o.repoUrl && !manifest.repository) manifest.repository = { type: 'git', url: o.repoUrl };
  if (!manifest.homepage && o.repoUrl) manifest.homepage = o.repoUrl;
  if (!scan.hasManifest && scan.type) writeManifest(root, manifest);

  // .rbxm / .unitypackage などの付属ファイルを自動で同梱設定に追加
  if (scan.assets.length) {
    const cfg = loadConfig(root);
    for (const a of scan.assets) {
      const dest = 'assets/' + path.posix.basename(a.path);
      if (!cfg.assets.some((x) => x.dest === dest)) cfg.assets.push({ source: a.path, dest, kind: a.kind });
    }
    saveConfig(root, cfg);
    notes.push(L(`付属ファイルを ${scan.assets.length} 件検出し、同梱設定に追加しました`, `Detected ${scan.assets.length} bundled asset(s) and added them`));
  }
  if (!scan.entryPoint) notes.push(L('エントリポイントを検出できませんでした。manifest を確認してください', 'Entry point not detected; check the manifest'));
  return { scan, manifest, notes };
}

export type GitHubImportResult =
  | { needsRelease: false; root: string; scan: ScanResult; manifest: Manifest; notes: string[]; ref: GitHubRef }
  | { needsRelease: true; sourceLang: string; ref: GitHubRef; description?: string; license?: string };

export async function importFromGitHub(url: string, workspaceDir: string, o: { lang: Lang; log: (s: string) => void; install?: boolean }): Promise<GitHubImportResult> {
  const ref = parseGitHubUrl(url);
  if (!ref) throw new Error('Invalid GitHub URL');
  const L = pick(o.lang);
  const dest = path.join(workspaceDir, slugify(ref.repo + (ref.subdir ? '-' + path.basename(ref.subdir) : '')));
  if (exists(dest) && fs.readdirSync(dest).length) throw new Error(L(`フォルダが既に存在します: ${dest}`, `Folder already exists: ${dest}`));
  const { info } = await downloadRepo(ref, dest, o.log, o.lang);

  // Rust / Go などソースのままでは動かないリポジトリは、Releases のビルド済みバイナリから作る流れに回す
  const pre = scanProject(dest);
  if (!pre.type && pre.sourceLang && !pre.hasManifest) {
    rmrf(dest);
    o.log(L(`${pre.sourceLang} 製のリポジトリです。ソースではなく Releases のビルド済みバイナリから作ります`, `This is a ${pre.sourceLang} project; use prebuilt release binaries instead`));
    return { needsRelease: true, sourceLang: pre.sourceLang, ref, description: info?.description ?? undefined, license: info?.license?.spdx_id && info.license.spdx_id !== 'NOASSERTION' ? info.license.spdx_id : undefined };
  }

  const res = await setupImportedProject(dest, { ...o, repoUrl: `https://github.com/${ref.owner}/${ref.repo}` });
  if (res.scan.type && exists(path.join(dest, 'manifest.json'))) {
    if ((!res.manifest.description || res.manifest.description === 'MCP server') && info?.description) {
      res.manifest.description = info.description;
      writeManifest(dest, res.manifest);
    }
    if (info?.license?.spdx_id && info.license.spdx_id !== 'NOASSERTION' && !res.manifest.license) {
      res.manifest.license = info.license.spdx_id;
      writeManifest(dest, res.manifest);
    }
  }
  // 作者が不明なままなら、GitHub の所有者名を入れる
  if (res.scan.type && exists(path.join(dest, 'manifest.json')) && (!res.manifest.author?.name || res.manifest.author.name === 'Unknown')) {
    res.manifest.author = { name: ref.owner, url: `https://github.com/${ref.owner}` };
    writeManifest(dest, res.manifest);
  }
  return { needsRelease: false, root: dest, ...res, ref };
}

/** GitHub Releases のバイナリ(Rust/Go 製サーバーなど)から binary タイプのプロジェクトを組み立てる */
export async function assembleBinaryProject(
  outDir: string,
  assets: ReleaseAsset[],
  meta: { name: string; description?: string; version?: string; repoUrl?: string; license?: string; args?: string[]; author?: string; envNames?: string[] },
  o: { lang: Lang; log: (s: string) => void },
): Promise<{ manifest: Manifest; warnings: string[] }> {
  const L = pick(o.lang);
  const warnings: string[] = [];
  fs.mkdirSync(outDir, { recursive: true });
  const specs: AssetSpec[] = [];
  for (const a of assets) {
    o.log(L(`取得中: ${a.name}`, `Fetching ${a.name}`));
    const data = await getBuffer(a.url);
    const pluginKind = classifyAsset(a.name);
    if (pluginKind) {
      writeFileEnsured(path.join(outDir, 'assets', a.name), data);
      specs.push({ source: 'assets/' + a.name, dest: 'assets/' + a.name, kind: pluginKind });
      continue;
    }
    if (!a.platform) {
      warnings.push(L(`OS を判定できないためスキップ: ${a.name}`, `Skipped (unknown platform): ${a.name}`));
      continue;
    }
    const dir = path.join(outDir, 'server', a.platform);
    if (/\.zip$/i.test(a.name)) extractZipTo(data, dir);
    else if (/\.(tar\.gz|tgz)$/i.test(a.name)) extractTarGzTo(data, dir);
    else writeFileEnsured(path.join(dir, a.name), data);
  }
  const findExe = (plat: string): string | null => {
    const dir = path.join(outDir, 'server', plat);
    if (!exists(dir)) return null;
    const all: string[] = [];
    const walk = (d: string, rel: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(d, e.name), rel ? `${rel}/${e.name}` : e.name);
        else all.push(rel ? `${rel}/${e.name}` : e.name);
      }
    };
    walk(dir, '');
    // macOS の .app バンドルなどでも、実行ファイル(Contents/MacOS/...)を優先して選ぶ
    const score = (f: string) => {
      const base = path.posix.basename(f).toLowerCase();
      let s = 0;
      if (/\/macos\//i.test('/' + f)) s += 10;
      if (/mcp|server/.test(base)) s += 5;
      if (/_codesignature|coderesources|info\.plist/i.test(f)) s -= 20;
      return s;
    };
    const cands =
      plat === 'win32'
        ? all.filter((f) => /\.exe$/i.test(f))
        : all.filter((f) => !path.posix.extname(f) && !/^(license|readme|notice|coderesources)/i.test(path.posix.basename(f)));
    const exe = cands.sort((x, y) => score(y) - score(x))[0];
    return exe ? `server/${plat}/${exe}` : null;
  };
  const exes: Record<string, string> = {};
  for (const p of ['win32', 'darwin', 'linux']) {
    const e = findExe(p);
    if (e) exes[p] = e;
  }
  if (!Object.keys(exes).length) throw new Error(L('実行ファイルが見つかりませんでした', 'No executable found in the selected assets'));
  const first = exes.win32 ?? exes.darwin ?? exes.linux;
  const platform_overrides: Record<string, any> = {};
  for (const [p, rel] of Object.entries(exes)) platform_overrides[p] = { command: '${__dirname}/' + rel };
  const m: Manifest = {
    manifest_version: '0.2',
    name: slugify(meta.name),
    display_name: humanize(slugify(meta.name)),
    version: meta.version && /^\d+\.\d+\.\d+/.test(meta.version.replace(/^v/, '')) ? meta.version.replace(/^v/, '') : '0.1.0',
    description: meta.description || L('MCP サーバー', 'MCP server'),
    author: meta.author ? { name: meta.author, url: `https://github.com/${meta.author}` } : { name: 'Unknown' },
    server: { type: 'binary', entry_point: first, mcp_config: { command: '${__dirname}/' + first, args: meta.args ?? [], platform_overrides } },
    keywords: ['mcp'],
    compatibility: { platforms: Object.keys(exes) },
  };
  if (meta.repoUrl) {
    m.repository = { type: 'git', url: meta.repoUrl };
    m.homepage = meta.repoUrl;
  }
  if (meta.license) m.license = meta.license;
  if (meta.envNames?.length) {
    // README に書かれていたトークンなどは、インストール時に入力してもらう (値は .mcpb に入れない)
    const conf = envToConfig(Object.fromEntries(meta.envNames.map((n) => [n, ''])), o.lang);
    m.user_config = conf.user_config;
    m.server.mcp_config.env = conf.env;
    warnings.push(...conf.warnings);
  }
  const manifest = orderManifest(m);
  writeManifest(outDir, manifest);
  if (specs.length) {
    const cfg = loadConfig(outDir);
    cfg.assets.push(...specs);
    saveConfig(outDir, cfg);
  }
  if (Object.keys(exes).length < 3) warnings.push(L(`対応 OS は ${Object.keys(exes).join(', ')} のみです`, `Only these platforms are covered: ${Object.keys(exes).join(', ')}`));
  warnings.push(L('サーバーによっては起動引数が必要です (例: --stdio)。プロジェクトタブの args を確認してください', 'Some servers need launch arguments (e.g. --stdio); check args in the Project tab'));
  return { manifest, warnings };
}

export const tmpWorkspace = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mcpbgen-ws-'));
