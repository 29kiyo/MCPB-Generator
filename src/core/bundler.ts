import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Lang, Manifest } from './types';
import { collectFiles, makeIgnore } from './files';
import { exists, pick, readJson, readText, rmrf, run, which } from './util';
import { addPythonPath } from './manifest';

export interface StageResult {
  dir: string;
  manifest: Manifest;
  notes: string[];
  cleanup: () => void;
}

type Log = (s: string) => void;

/**
 * パッケージ化(asar)された Electron アプリでは esbuild の実行ファイルを asar 内から起動できないため、
 * asarUnpack で展開済みのパスを ESBUILD_BINARY_PATH で教える。
 */
function useUnpackedEsbuild() {
  const res = (process as any).resourcesPath as string | undefined;
  if (process.env.ESBUILD_BINARY_PATH || !res) return;
  const sub = process.platform === 'win32' ? 'esbuild.exe' : path.join('bin', 'esbuild');
  const p = path.join(res, 'app.asar.unpacked', 'node_modules', '@esbuild', `${process.platform}-${process.arch}`, sub);
  if (exists(p)) process.env.ESBUILD_BINARY_PATH = p;
}

export async function findPython(): Promise<string[] | null> {
  const cands: string[][] = process.platform === 'win32' ? [['python'], ['py', '-3'], ['python3']] : [['python3'], ['python']];
  for (const c of cands) {
    if (!which(c[0])) continue;
    const r = await run(c[0], [...c.slice(1), '--version'], { timeoutMs: 10000 });
    if (r.code === 0 && /Python 3/.test(r.stdout + r.stderr)) return c;
  }
  return null;
}

export function pyprojectDeps(text: string): string[] {
  const m = /^\s*dependencies\s*=\s*\[([\s\S]*?)\]/m.exec(text);
  if (!m) return [];
  return [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]);
}

/** ステージング用にプロジェクトをコピーする (依存フォルダは除く) */
function copyProject(root: string, dest: string, extra: string[], optimize: boolean): number {
  const ig = makeIgnore(root, { optimize, extra, skipDeps: true, noDefaults: true });
  const { files } = collectFiles(root, ig);
  for (const f of files) {
    const to = path.join(dest, f.path);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(f.abs, to);
  }
  return files.length;
}

async function npmInstall(stage: string, root: string, log: Log, lang: Lang) {
  const L = pick(lang);
  if (!which('npm')) throw new Error(L('npm が見つかりません。Node.js をインストールしてください', 'npm not found; install Node.js'));
  for (const f of ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', '.npmrc']) {
    const src = path.join(root, f);
    if (exists(src)) fs.copyFileSync(src, path.join(stage, f));
  }
  // devDependencies を入れない本番インストールで prepare(=build) 等が走って失敗しないよう、ステージ側の package.json から外す
  try {
    const pj = path.join(stage, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pj, 'utf8'));
    for (const k of ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare']) delete pkg.scripts?.[k];
    fs.writeFileSync(pj, JSON.stringify(pkg, null, 2));
  } catch {
    /* ignore */
  }
  const hasLock = exists(path.join(stage, 'package-lock.json'));
  log(L(`npm ${hasLock ? 'ci' : 'install'} --omit=dev を実行中...`, `Running npm ${hasLock ? 'ci' : 'install'} --omit=dev ...`));
  let r = await run('npm', [hasLock ? 'ci' : 'install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: stage, timeoutMs: 10 * 60_000 });
  if (r.code !== 0 && hasLock) {
    log(L('npm ci に失敗したため npm install で再試行します', 'npm ci failed; retrying with npm install'));
    r = await run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: stage, timeoutMs: 10 * 60_000 });
  }
  if (r.code !== 0) throw new Error(`npm install failed: ${(r.stderr || r.error || '').slice(-800)}`);
}

async function pipInstall(stage: string, root: string, log: Log, lang: Lang, notes: string[]) {
  const L = pick(lang);
  const py = await findPython();
  if (!py) throw new Error(L('Python 3 が見つかりません', 'Python 3 not found'));
  const reqPath = path.join(root, 'requirements.txt');
  const lib = path.join(stage, 'server', 'lib');
  fs.mkdirSync(lib, { recursive: true });
  let pkgArgs: string[] | null = null;
  if (exists(reqPath)) {
    fs.copyFileSync(reqPath, path.join(stage, 'requirements.txt'));
    pkgArgs = ['-r', path.join(stage, 'requirements.txt')];
  } else {
    const t = readText(path.join(root, 'pyproject.toml'));
    const deps = t ? pyprojectDeps(t) : [];
    if (deps.length) pkgArgs = deps;
  }
  if (!pkgArgs) {
    log(L('requirements.txt / pyproject の依存が見つかりません。pip はスキップします', 'No requirements found; skipping pip'));
    return false;
  }

  // 1) この Python の pip が動くか確認。壊れている場合は uv → 一時 venv の順で代替する
  const probe = await run(py[0], [...py.slice(1), '-m', 'pip', '--version'], { timeoutMs: 30_000 });
  const uv = which('uv');
  if (probe.code !== 0 && uv) {
    log(L('この Python の pip が使えないため、uv で依存関係を取得します...', 'pip is unusable here; installing with uv ...'));
    const exe = await run(py[0], [...py.slice(1), '-c', 'import sys;print(sys.executable)'], { timeoutMs: 15_000 });
    const pyExe = exe.stdout.trim().split(/\r?\n/).pop() || py[0];
    const r = await run(uv, ['pip', 'install', ...pkgArgs, '--target', lib, '--python', pyExe], { cwd: stage, timeoutMs: 10 * 60_000 });
    if (r.code !== 0) throw new Error(`uv pip install failed: ${(r.stderr || r.error || '').slice(-800)}`);
  } else {
    const args = ['-m', 'pip', 'install', ...pkgArgs, '--target', lib, '--no-compile', '--disable-pip-version-check', '--upgrade'];
    let pyCmd = py;
    const venvDir = path.join(os.tmpdir(), 'mcpbgen-pipvenv-' + Date.now().toString(36));
    try {
      if (probe.code !== 0) {
        log(L('この Python には pip が無いため、一時的な仮想環境で pip を用意します...', 'pip is missing in this Python; creating a temporary virtualenv ...'));
        const v = await run(py[0], [...py.slice(1), '-m', 'venv', venvDir], { timeoutMs: 5 * 60_000 });
        if (v.code !== 0) throw new Error(`venv failed: ${(v.stderr || v.error || '').slice(-500)}`);
        pyCmd = [process.platform === 'win32' ? path.join(venvDir, 'Scripts', 'python.exe') : path.join(venvDir, 'bin', 'python')];
      }
      log(L('pip で依存関係を server/lib に取得中...', 'Installing dependencies into server/lib with pip ...'));
      const r = await run(pyCmd[0], [...pyCmd.slice(1), ...args], { cwd: stage, timeoutMs: 10 * 60_000 });
      if (r.code !== 0) throw new Error(`pip install failed: ${(r.stderr || r.error || '').slice(-800)}`);
    } finally {
      rmrf(venvDir);
    }
  }
  const native = fs.readdirSync(lib).some((n) => /\.(pyd|so)$/.test(n)) || scanNative(lib);
  if (native) notes.push(L('ネイティブ拡張(.pyd/.so)を含みます。ビルドした OS 以外では動かない可能性があります', 'Contains native extensions; may not run on other OSes'));
  if (ensureSiteBoot(lib)) notes.push(L('.pth を使うパッケージ (例: pywin32) があるため、起動時にそれを読み込む sitecustomize.py を追加しました', 'Packages that rely on .pth files (e.g. pywin32) were found; added a sitecustomize.py that loads them at startup'));
  return true;
}

const SITE_BOOT = `# MCPB Generator: server/lib の中の .pth (pywin32 など) を、起動時に処理する
import os
import site

site.addsitedir(os.path.dirname(os.path.abspath(__file__)))
`;

/**
 * pip install --target で入れたパッケージのうち、.pth ファイルに頼るもの (例: pywin32 の win32 / win32\\lib) は、そのままでは読み込まれず
 * 「No module named 'pywintypes'」のようなエラーになる。起動時に .pth を処理する sitecustomize.py を server/lib に置いて解決する。
 */
export function ensureSiteBoot(lib: string): boolean {
  let names: string[] = [];
  try {
    names = fs.readdirSync(lib);
  } catch {
    return false;
  }
  if (!names.some((n) => n.toLowerCase().endsWith('.pth')) || names.some((n) => n.toLowerCase() === 'sitecustomize.py')) return false;
  fs.writeFileSync(path.join(lib, 'sitecustomize.py'), SITE_BOOT, 'utf8');
  return true;
}

/**
 * サーバーが自分自身のパッケージ情報を読む (importlib.metadata.version("自分の名前") など) ことがある。
 * pip install されていないソースのままだと「No package metadata was found」で落ちるので、server/lib に最小限の *.dist-info を置く。
 */
export function writeOwnDistInfo(stage: string, root: string): boolean {
  const t = readText(path.join(root, 'pyproject.toml'));
  if (!t) return false;
  const sect = /\[project\]([\s\S]*?)(?:\n\[|$)/.exec(t)?.[1] ?? '';
  const name = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(sect)?.[1];
  if (!name) return false;
  const version = /^\s*version\s*=\s*["']([^"']+)["']/m.exec(sect)?.[1] ?? '0.0.0';
  const lib = path.join(stage, 'server', 'lib');
  const norm = name.replace(/[-_.]+/g, '_');
  const dir = path.join(lib, `${norm}-${version}.dist-info`);
  if (fs.readdirSync(lib, { withFileTypes: true }).some((e) => e.isDirectory() && e.name.toLowerCase().startsWith(norm.toLowerCase() + '-') && e.name.endsWith('.dist-info'))) return false;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'METADATA'), `Metadata-Version: 2.1\nName: ${name}\nVersion: ${version}\n`, 'utf8');
  fs.writeFileSync(path.join(dir, 'INSTALLER'), 'mcpb-generator\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'RECORD'), '', 'utf8');
  return true;
}

function scanNative(dir: string, depth = 0): boolean {
  if (depth > 3) return false;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isFile() && /\.(pyd|so|dylib)$/.test(e.name)) return true;
      if (e.isDirectory() && scanNative(path.join(dir, e.name), depth + 1)) return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

export async function prepareStage(
  root: string,
  manifest: Manifest,
  mode: 'deps' | 'single-file',
  opts: { lang: Lang; optimize: boolean; extraIgnore?: string[]; log: Log },
): Promise<StageResult> {
  const { lang, log } = opts;
  const L = pick(lang);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpbgen-stage-'));
  const cleanup = () => rmrf(dir);
  const m: Manifest = structuredClone(manifest);
  const notes: string[] = [];
  try {
    const n = copyProject(root, dir, opts.extraIgnore ?? [], opts.optimize);
    log(L(`ステージングへ ${n} ファイルをコピー`, `Copied ${n} files to staging`));
    const type = m.server?.type;

    if (type === 'node') {
      if (!exists(path.join(root, 'package.json'))) {
        notes.push(L('package.json が無いため依存の同梱をスキップしました', 'No package.json; skipped dependency bundling'));
      } else {
        await npmInstall(dir, root, log, lang);
        if (mode === 'single-file') {
          const entryRel: string = m.server.entry_point;
          const entryAbs = path.join(dir, entryRel);
          if (!exists(entryAbs)) throw new Error(L(`エントリポイントが見つかりません: ${entryRel}`, `Entry not found: ${entryRel}`));
          const pkg = readJson<any>(path.join(root, 'package.json'));
          const esm = pkg?.type === 'module' || entryRel.endsWith('.mjs');
          const outRel = `server/bundle.${esm ? 'mjs' : 'cjs'}`;
          log(L('esbuild で単一ファイルにバンドル中...', 'Bundling into a single file with esbuild ...'));
          useUnpackedEsbuild();
          const esbuild: typeof import('esbuild') = await import('esbuild');
          await esbuild.build({
            entryPoints: [entryAbs],
            outfile: path.join(dir, outRel),
            bundle: true,
            platform: 'node',
            format: esm ? 'esm' : 'cjs',
            target: 'node18',
            logLevel: 'silent',
            banner: esm ? { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" } : undefined,
          });
          rmrf(path.join(dir, 'node_modules'));
          m.server.entry_point = outRel;
          const args: string[] = m.server.mcp_config?.args ?? [];
          const idx = args.findIndex((a) => typeof a === 'string' && a.replace(/\\/g, '/').endsWith(entryRel));
          if (idx >= 0) args[idx] = '${__dirname}/' + outRel;
          else m.server.mcp_config.args = ['${__dirname}/' + outRel, ...args];
          notes.push(L('単一ファイル化しました。動的 require やネイティブモジュールを使う場合は「テスト」で動作確認してください', 'Bundled into one file; verify with Test if you use dynamic require/native modules'));
        }
      }
    } else if (type === 'python') {
      const ok = await pipInstall(dir, root, log, lang, notes);
      const hasMeta = ok && writeOwnDistInfo(dir, root);
      if (hasMeta) notes.push(L('サーバー自身のパッケージ情報 (*.dist-info) を server/lib に追加しました', 'Added the server\'s own package metadata (*.dist-info) to server/lib'));
      if (ok) addPythonPath(m, '${__dirname}/server/lib');
      if (mode === 'single-file') notes.push(L('Python では単一ファイル化は未対応のため、依存の同梱のみ行いました', 'Single-file is not supported for Python; deps were bundled instead'));
    } else {
      notes.push(L('binary タイプは依存同梱の対象外です', 'binary type has no dependencies to bundle'));
    }
    return { dir, manifest: m, notes, cleanup };
  } catch (e) {
    cleanup();
    throw e;
  }
}

/** package.json の build スクリプトをプロジェクト側で実行する (devDependencies も入れる) */
export async function runProjectBuild(root: string, log: Log, lang: Lang = 'ja'): Promise<{ ok: boolean; message: string }> {
  const L = pick(lang);
  const pkg = readJson<any>(path.join(root, 'package.json'));
  if (!pkg?.scripts?.build) return { ok: false, message: L('package.json に build スクリプトがありません', 'No build script in package.json') };
  if (!which('npm')) return { ok: false, message: L('npm が見つかりません', 'npm not found') };
  log('npm install ...');
  let r = await run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: root, timeoutMs: 10 * 60_000, onData: (s) => log(s.trimEnd()) });
  if (r.code !== 0) return { ok: false, message: `npm install failed\n${r.stderr.slice(-600)}` };
  log('npm run build ...');
  r = await run('npm', ['run', 'build'], { cwd: root, timeoutMs: 10 * 60_000, onData: (s) => log(s.trimEnd()) });
  return r.code === 0 ? { ok: true, message: 'OK' } : { ok: false, message: `npm run build failed\n${r.stderr.slice(-600)}` };
}
