import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Lang, Manifest, UserConfigField } from './types';
import { collectFiles, makeIgnore } from './files';
import { applyPlatformDefaults, humanize, orderManifest, writeManifest } from './manifest';
import { isSensitiveName } from './scanner';
import { LAUNCHER_SOURCE } from './launcherSource';
import { canRunDirect } from './webImport';
import { exists, pick, readJson, run, slugify, which, writeFileEnsured } from './util';

export type ServerKind = 'local-node' | 'local-python' | 'npx' | 'other';

export interface ClaudeServerEntry {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  kind: ServerKind;
  localScript?: string;
  npmPackage?: string;
}

export function parseClaudeConfig(jsonText: string): { servers: ClaudeServerEntry[]; error?: string } {
  let j: any;
  try {
    j = JSON.parse(jsonText.replace(/^\uFEFF/, ''));
  } catch (e: any) {
    return { servers: [], error: String(e?.message ?? e) };
  }
  // { mcpServers: {...} } でも、{ name: {command,...} } でも、単体 { command, args } でも受け付ける
  let map: Record<string, any> | null = null;
  if (j?.mcpServers && typeof j.mcpServers === 'object') map = j.mcpServers;
  else if (j?.command && typeof j.command === 'string') map = { server: j };
  else if (j && typeof j === 'object' && Object.values(j).every((v: any) => v && typeof v === 'object' && 'command' in v)) map = j;
  if (!map) return { servers: [], error: 'mcpServers not found' };
  const servers: ClaudeServerEntry[] = [];
  for (const [name, v] of Object.entries<any>(map)) {
    if (!v || typeof v.command !== 'string') continue;
    const args: string[] = Array.isArray(v.args) ? v.args.map(String) : [];
    const env: Record<string, string> = {};
    for (const [k, val] of Object.entries<any>(v.env ?? {})) env[k] = String(val);
    const entry: ClaudeServerEntry = { name, command: v.command, args, env, kind: 'other' };
    classify(entry);
    servers.push(entry);
  }
  return { servers };
}

const baseCmd = (c: string) => path.basename(c).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');

function classify(e: ClaudeServerEntry) {
  const b = baseCmd(e.command);
  if (b === 'node') {
    const script = e.args.find((a) => !a.startsWith('-'));
    if (script && path.isAbsolute(script) && exists(script)) {
      e.kind = 'local-node';
      e.localScript = script;
    }
  } else if (b === 'python' || b === 'python3' || b === 'py') {
    const script = e.args.find((a) => /\.py$/i.test(a));
    if (script && path.isAbsolute(script) && exists(script)) {
      e.kind = 'local-python';
      e.localScript = script;
    }
  } else if (b === 'npx') {
    const pkg = e.args.find((a) => !a.startsWith('-'));
    if (pkg) {
      e.kind = 'npx';
      e.npmPackage = pkg;
    }
  }
}

function findProjectRoot(script: string, markers: string[]): string {
  let dir = path.dirname(script);
  for (let i = 0; i < 6; i++) {
    if (markers.some((m) => exists(path.join(dir, m)))) return dir;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return path.dirname(script);
}

function splitPkg(spec: string): { name: string; version: string } {
  const at = spec.lastIndexOf('@');
  if (at > 0) return { name: spec.slice(0, at), version: spec.slice(at + 1) || 'latest' };
  return { name: spec, version: 'latest' };
}

export interface ConvertResult {
  outDir: string;
  manifest: Manifest;
  notes: string[];
  warnings: string[];
}

export function envToConfig(env: Record<string, string>, lang: Lang) {
  const L = pick(lang);
  const user_config: Record<string, UserConfigField> = {};
  const envOut: Record<string, string> = {};
  const warnings: string[] = [];
  for (const [k, v] of Object.entries(env)) {
    const key = k.toLowerCase();
    const isPath = path.isAbsolute(v) && exists(v);
    const sensitive = isSensitiveName(k) || /^(sk-|ghp_|gho_|xox[abprs]-|secret_|ntn_|AIza)/.test(v);
    const f: UserConfigField = {
      type: isPath ? (fs.statSync(v).isDirectory() ? 'directory' : 'file') : /(^|_)PORT$/i.test(k) && /^\d+$/.test(v) ? 'number' : /^(true|false)$/.test(v) ? 'boolean' : 'string',
      title: humanize(k),
      description: L(`環境変数 ${k} の値`, `Value for ${k}`),
    };
    if (sensitive) {
      f.sensitive = true;
      f.required = true;
      warnings.push(L(`${k}: 機密値は含めず、インストール時に入力する項目にしました`, `${k}: secret value not bundled; asked at install time`));
    } else if (isPath) {
      f.required = true;
      warnings.push(L(`${k}: このPC固有のパスのため、インストール時に選ぶ項目にしました`, `${k}: machine-specific path; asked at install time`));
    } else {
      f.default = f.type === 'number' ? Number(v) : f.type === 'boolean' ? v === 'true' : v;
    }
    user_config[key] = f;
    envOut[k] = '${user_config.' + key + '}';
  }
  return { user_config, env: envOut, warnings };
}

export function argsToConfig(args: string[], user_config: Record<string, UserConfigField>, lang: Lang, skipIdx: Set<number>) {
  const L = pick(lang);
  const out: string[] = [];
  let n = 1;
  args.forEach((a, i) => {
    if (skipIdx.has(i)) return;
    if (path.isAbsolute(a) && exists(a)) {
      const key = `path_${n++}`;
      user_config[key] = {
        type: fs.statSync(a).isDirectory() ? 'directory' : 'file',
        title: L(`パス ${n - 1}`, `Path ${n - 1}`),
        description: L('サーバーに渡すパス (元の設定にあった引数)', 'Path passed to the server (from the original config)'),
        required: true,
      };
      out.push('${user_config.' + key + '}');
    } else out.push(a);
  });
  return out;
}

export async function convertServer(entry: ClaudeServerEntry, outDir: string, o: { lang: Lang; log?: (s: string) => void }): Promise<ConvertResult> {
  const L = pick(o.lang);
  const log = o.log ?? (() => undefined);
  const notes: string[] = [];
  const warnings: string[] = [];
  fs.mkdirSync(outDir, { recursive: true });
  const name = slugify(entry.name);
  const envConf = envToConfig(entry.env, o.lang);
  warnings.push(...envConf.warnings);
  const user_config = envConf.user_config;
  const m: Manifest = {
    manifest_version: '0.2',
    name,
    display_name: humanize(name),
    version: '0.1.0',
    description: L(`Claude Desktop 設定 "${entry.name}" から変換した MCP サーバー`, `MCP server converted from Claude Desktop config "${entry.name}"`),
    author: { name: 'Unknown' },
    server: { type: 'node', entry_point: '', mcp_config: { command: 'node', args: [] } },
    keywords: ['mcp'],
    compatibility: { platforms: ['darwin', 'win32', 'linux'] },
  };

  if (entry.kind === 'local-node' || entry.kind === 'local-python') {
    const script = entry.localScript!;
    const py = entry.kind === 'local-python';
    const root = findProjectRoot(script, py ? ['pyproject.toml', 'requirements.txt', 'setup.py'] : ['package.json']);
    log(L(`プロジェクトをコピー中: ${root}`, `Copying project: ${root}`));
    const ig = makeIgnore(root, { optimize: false, noDefaults: true });
    const { files } = collectFiles(root, ig);
    for (const f of files) {
      const to = path.join(outDir, f.path);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(f.abs, to);
    }
    const rel = path.relative(root, script).split(path.sep).join('/');
    const scriptIdx = entry.args.findIndex((a) => path.resolve(a) === path.resolve(script));
    const rest = argsToConfig(entry.args, user_config, o.lang, new Set(scriptIdx >= 0 ? [scriptIdx] : []));
    // node の場合、script より前にあるフラグ (--experimental-xxx 等) は残す
    const pre = entry.args.slice(0, Math.max(scriptIdx, 0)).filter((a) => a.startsWith('-'));
    m.server = {
      type: py ? 'python' : 'node',
      entry_point: rel,
      mcp_config: { command: py ? 'python' : 'node', args: [...pre, '${__dirname}/' + rel, ...rest.filter((a) => !pre.includes(a))] },
    };
    m.compatibility.runtimes = py ? { python: '>=3.10' } : { node: '>=18.0.0' };
    if (py) notes.push(L('Python の依存関係は未同梱です。ビルド時に「依存関係を同梱」を選んでください', 'Python dependencies are not bundled; choose "bundle deps" when building'));
    else if (!exists(path.join(outDir, 'node_modules')) && exists(path.join(outDir, 'package.json'))) notes.push(L('node_modules がありません。ビルド時に「依存関係を同梱」を選んでください', 'node_modules missing; choose "bundle deps" when building'));
    const pkg = readJson<any>(path.join(outDir, 'package.json'));
    if (pkg?.description) m.description = pkg.description;
    if (pkg?.version && /^\d+\.\d+\.\d+/.test(pkg.version)) m.version = pkg.version;
  } else if (entry.kind === 'npx') {
    const { name: pkgName, version } = splitPkg(entry.npmPackage!);
    const pkgIdx = entry.args.indexOf(entry.npmPackage!);
    fs.writeFileSync(path.join(outDir, 'package.json'), JSON.stringify({ name: slugify(pkgName) + '-bundle', version: '0.1.0', private: true, dependencies: { [pkgName]: version } }, null, 2));
    if (!which('npm')) throw new Error(L('npm が見つかりません', 'npm not found'));
    log(L(`npm install ${pkgName}@${version} ...`, `npm install ${pkgName}@${version} ...`));
    const r = await run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: outDir, timeoutMs: 10 * 60_000 });
    if (r.code !== 0) throw new Error(`npm install failed: ${(r.stderr || r.error || '').slice(-600)}`);
    const installed = readJson<any>(path.join(outDir, 'node_modules', ...pkgName.split('/'), 'package.json'));
    if (!installed) throw new Error(L('インストール後に package.json が見つかりません', 'package.json not found after install'));
    let bin: string | undefined = typeof installed.bin === 'string' ? installed.bin : installed.bin ? (Object.values(installed.bin)[0] as string) : installed.main;
    if (!bin) throw new Error(L('実行ファイル (bin/main) を特定できませんでした', 'Could not determine executable (bin/main)'));
    bin = bin.replace(/^\.\//, '');
    const rel = ['node_modules', ...pkgName.split('/'), bin].join('/');
    const rest = argsToConfig(entry.args, user_config, o.lang, new Set(entry.args.map((_, i) => i).filter((i) => i <= pkgIdx)));
    m.server = { type: 'node', entry_point: rel, mcp_config: { command: 'node', args: ['${__dirname}/' + rel, ...rest] } };
    m.compatibility.runtimes = { node: '>=18.0.0' };
    m.version = /^\d+\.\d+\.\d+/.test(installed.version ?? '') ? installed.version : '0.1.0';
    if (installed.description) m.description = installed.description;
    if (installed.license) m.license = installed.license;
    if (typeof installed.author === 'string') m.author = { name: installed.author.replace(/\s*[<(].*$/, '') || 'Unknown' };
    else if (installed.author?.name) m.author = { name: installed.author.name };
    notes.push(L(`${pkgName}@${installed.version} を同梱しました (起動時のダウンロードが不要になります)`, `Bundled ${pkgName}@${installed.version} (no download at startup)`));
  } else {
    writeFileEnsured(path.join(outDir, 'server', 'launcher.js'), LAUNCHER_SOURCE);
    const rest = argsToConfig(entry.args, user_config, o.lang, new Set());
    m.server = { type: 'node', entry_point: 'server/launcher.js', mcp_config: { command: 'node', args: ['${__dirname}/server/launcher.js', entry.command, ...rest] } };
    // cmd.exe や絶対パスの実行ファイルは、ランチャーを挟まず直接起動する
    const direct = canRunDirect(entry) && /(^|[\\/])cmd(\.exe)?$|^([A-Za-z]:[\\/]|\/)/i.test(entry.command);
    if (direct) m.server.mcp_config = { command: entry.command, args: rest };
    else m.compatibility.runtimes = { node: '>=18.0.0' };
    warnings.push(direct ? L(`"${entry.command}" を直接起動します。配布先の PC にも必要です`, `"${entry.command}" is launched directly; the target machine needs it`) : L(`"${entry.command}" は同梱できないため、起動用ランチャーを作りました。配布先の PC にも "${entry.command}" が必要です`, `"${entry.command}" cannot be bundled; a launcher was generated. The target machine needs "${entry.command}" installed`));
  }

  if (Object.keys(user_config).length) {
    m.user_config = user_config;
    m.server.mcp_config.env = envConf.env;
  }
  applyPlatformDefaults(m);
  const manifest = orderManifest(m);
  writeManifest(outDir, manifest);
  return { outDir, manifest, notes, warnings };
}
