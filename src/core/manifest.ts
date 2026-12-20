import * as fs from 'node:fs';
import * as path from 'node:path';
// zod のスキーマ群は重いため、検証を最初に使うときまで読み込まない (アプリの起動を速くするため)
const manifestSchemas = (): Record<string, any> => (require('@anthropic-ai/mcpb/node') as typeof import('@anthropic-ai/mcpb/node')).MANIFEST_SCHEMAS as Record<string, any>;
import type { DetectedEnv, Issue, Lang, Manifest, ScanResult, UserConfigField } from './types';
import { exists, pick, readJson, slugify, stripBom } from './util';

export const MANIFEST_VERSIONS = ['0.2', '0.3', '0.4'] as const;
export const DEFAULT_MANIFEST_VERSION = '0.2';

const KEY_ORDER = [
  '$schema', 'manifest_version', 'dxt_version', 'name', 'display_name', 'version', 'description', 'long_description',
  'author', 'repository', 'homepage', 'documentation', 'support', 'icon', 'icons', 'screenshots', 'localization',
  'server', 'tools', 'tools_generated', 'prompts', 'prompts_generated', 'keywords', 'license', 'privacy_policies',
  'compatibility', 'user_config', '_meta',
];

export function orderManifest(m: Manifest): Manifest {
  const out: Manifest = {};
  for (const k of KEY_ORDER) if (m[k] !== undefined) out[k] = m[k];
  for (const k of Object.keys(m)) if (!(k in out) && m[k] !== undefined) out[k] = m[k];
  return out;
}

export function readManifest(root: string): Manifest | null {
  return readJson<Manifest>(path.join(root, 'manifest.json'));
}

export function writeManifest(root: string, manifest: Manifest) {
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(orderManifest(manifest), null, 2) + '\n', 'utf8');
}

export function parseManifestText(text: string): { manifest?: Manifest; error?: string } {
  try {
    return { manifest: JSON.parse(stripBom(text)) };
  } catch (e: any) {
    return { error: String(e?.message ?? e) };
  }
}

export function bumpVersion(v: string, kind: 'patch' | 'minor' | 'major'): string {
  const m = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(v.trim());
  if (!m) return v;
  let [maj, min, pat] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (kind === 'major') {
    maj++;
    min = 0;
    pat = 0;
  } else if (kind === 'minor') {
    min++;
    pat = 0;
  } else pat++;
  return `${maj}.${min}.${pat}`;
}

export function humanize(s: string): string {
  return s
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export function envKey(name: string): string {
  return name.toLowerCase();
}

/** 検出した環境変数から user_config と mcp_config.env を作る */
export function envToUserConfig(envs: DetectedEnv[], lang: Lang = 'ja') {
  const L = pick(lang);
  const user_config: Record<string, UserConfigField> = {};
  const env: Record<string, string> = {};
  for (const e of envs) {
    const key = envKey(e.name);
    const f: UserConfigField = {
      type: e.kind,
      title: humanize(e.name),
      description: e.description || L(`環境変数 ${e.name} の値`, `Value for environment variable ${e.name}`),
    };
    if (e.required && e.default === undefined) f.required = true;
    if (e.sensitive) f.sensitive = true;
    if (e.default !== undefined && !e.sensitive) {
      if (e.kind === 'number' && /^-?\d+(\.\d+)?$/.test(e.default)) f.default = Number(e.default);
      else if (e.kind === 'boolean') f.default = e.default === 'true';
      else if (e.kind !== 'directory' && e.kind !== 'file') f.default = e.default;
    }
    user_config[key] = f;
    env[e.name] = '${user_config.' + key + '}';
  }
  return { user_config, env };
}

export function applyEnvToManifest(manifest: Manifest, envs: DetectedEnv[], lang: Lang = 'ja'): Manifest {
  const m: Manifest = structuredClone(manifest);
  const { user_config, env } = envToUserConfig(envs, lang);
  m.user_config = { ...(m.user_config ?? {}), ...user_config };
  m.server ??= {};
  m.server.mcp_config ??= { command: 'node', args: [] };
  m.server.mcp_config.env = { ...(m.server.mcp_config.env ?? {}), ...env };
  return m;
}

/** PYTHONPATH にパスを足す。OS で区切り文字が違う (Windows は ; それ以外は :) ので、複数になるときは platform_overrides.win32.env も付ける */
export function addPythonPath(m: Manifest, extra: string) {
  const mc = m.server.mcp_config;
  const env = (mc.env ??= {});
  const cur = env.PYTHONPATH ? String(env.PYTHONPATH) : '';
  if (!cur) {
    env.PYTHONPATH = extra;
    return;
  }
  if (cur.split(/[;:]/).includes(extra)) return;
  const win = mc.platform_overrides?.win32;
  const winCur = win?.env?.PYTHONPATH ? String(win.env.PYTHONPATH) : cur;
  env.PYTHONPATH = `${cur}:${extra}`;
  mc.platform_overrides = { ...(mc.platform_overrides ?? {}) };
  mc.platform_overrides.win32 = { ...(win ?? {}), env: { ...(win?.env ?? {}), PYTHONPATH: `${winCur};${extra}` } };
}

export interface BuildManifestOptions {
  lang?: Lang;
  manifestVersion?: string;
  author?: string;
  envNames?: string[]; // 指定があればその環境変数だけ user_config にする
  pythonLib?: boolean;
}

export function buildManifest(scan: ScanResult, o: BuildManifestOptions = {}): Manifest {
  const lang = o.lang ?? 'ja';
  const L = pick(lang);
  const name = slugify(scan.meta.name ?? path.basename(scan.root));
  const type = scan.type ?? 'node';
  const entry = scan.entryPoint ?? (type === 'python' ? 'server/main.py' : type === 'binary' ? 'server/server.exe' : 'server/index.js');
  const dir = '${__dirname}/' + entry;
  const m: Manifest = {
    manifest_version: o.manifestVersion ?? DEFAULT_MANIFEST_VERSION,
    name,
    display_name: humanize(name),
    version: scan.meta.version && /^\d+\.\d+\.\d+/.test(scan.meta.version) ? scan.meta.version : '0.1.0',
    description: scan.meta.description || L('MCP サーバー', 'MCP server'),
    author: { name: scan.meta.author || o.author || 'Unknown' },
    server: { type, entry_point: entry, mcp_config: { command: 'node', args: [dir] } },
    keywords: ['mcp'],
    compatibility: { platforms: ['darwin', 'win32', 'linux'] },
  };
  if (scan.meta.authorEmail && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(scan.meta.authorEmail)) m.author.email = scan.meta.authorEmail;
  if (scan.meta.authorUrl && /^https?:\/\//.test(scan.meta.authorUrl)) m.author.url = scan.meta.authorUrl;
  if (scan.meta.repository && /^https?:\/\//.test(scan.meta.repository)) m.repository = { type: 'git', url: scan.meta.repository };
  if (scan.meta.homepage && /^https?:\/\//.test(scan.meta.homepage)) m.homepage = scan.meta.homepage;
  if (scan.meta.license) m.license = scan.meta.license;
  if (type === 'node') {
    m.compatibility.runtimes = { node: '>=18.0.0' };
  } else if (type === 'python') {
    const pm = scan.pythonModule;
    m.server.mcp_config = { command: 'python', args: pm ? ['-m', pm.name] : [dir], env: {} };
    if (pm) m.server.mcp_config.env.PYTHONPATH = '${__dirname}' + (pm.srcDir ? '/' + pm.srcDir : '');
    if (o.pythonLib) addPythonPath(m, '${__dirname}/server/lib');
    m.compatibility.runtimes = { python: '>=3.10' };
  } else {
    m.server.mcp_config = { command: dir, args: [] };
  }
  applyPlatformDefaults(m);
  const envs = o.envNames ? scan.envVars.filter((e) => o.envNames!.includes(e.name)) : scan.envVars;
  if (envs.length) {
    const { user_config, env } = envToUserConfig(envs, lang);
    m.user_config = user_config;
    m.server.mcp_config.env = { ...(m.server.mcp_config.env ?? {}), ...env };
  }
  if (m.server.mcp_config.env && Object.keys(m.server.mcp_config.env).length === 0) delete m.server.mcp_config.env;
  return orderManifest(m);
}

/** OS ごとの実行コマンド差を platform_overrides で吸収する */
export function applyPlatformDefaults(m: Manifest): string[] {
  const applied: string[] = [];
  const mc = m.server?.mcp_config;
  if (!mc) return applied;
  if (m.server.type === 'python' && (mc.command === 'python' || mc.command === 'python3')) {
    mc.platform_overrides ??= {};
    for (const p of ['darwin', 'linux']) {
      if (!mc.platform_overrides[p]?.command) {
        mc.platform_overrides[p] = { ...(mc.platform_overrides[p] ?? {}), command: 'python3' };
        applied.push(`platform_overrides.${p}.command = python3`);
      }
    }
    if (!mc.platform_overrides.win32?.command) {
      mc.platform_overrides.win32 = { ...(mc.platform_overrides.win32 ?? {}), command: 'python' };
      applied.push('platform_overrides.win32.command = python');
    }
  }
  return applied;
}

const stripDirname = (s: string) => s.replace(/^\$\{__dirname\}[/\\]?/, '');

function checkExactCase(root: string, rel: string): string | null {
  const parts = rel.split('/').filter(Boolean);
  let cur = root;
  for (const part of parts) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(cur);
    } catch {
      return null;
    }
    if (names.includes(part)) {
      cur = path.join(cur, part);
      continue;
    }
    const alt = names.find((n) => n.toLowerCase() === part.toLowerCase());
    return alt ?? null;
  }
  return null;
}

export function lintManifest(root: string, manifest: Manifest, lang: Lang = 'ja'): Issue[] {
  const L = pick(lang);
  const out: Issue[] = [];
  const add = (level: Issue['level'], code: string, message: string, fixable = false) => out.push({ level, code, message, fixable });

  const ver = String(manifest.manifest_version ?? manifest.dxt_version ?? '');
  const schemas = manifestSchemas();
  const schema = schemas[ver];
  if (!schema) {
    add('error', 'version', L(`manifest_version が未対応です: "${ver}" (対応: ${Object.keys(schemas).join(', ')})`, `Unsupported manifest_version "${ver}"`));
  } else {
    const r = schema.safeParse(manifest);
    if (!r.success) {
      for (const i of r.error.issues.slice(0, 40)) add('error', 'schema', `${i.path.join('.') || '(root)'}: ${i.message}`);
    }
  }

  if (typeof manifest.name === 'string' && !/^[a-z0-9][a-z0-9._-]*$/.test(manifest.name)) {
    add('warn', 'name-format', L('name は小文字英数字とハイフン推奨です (例: my-server)', 'name should be lowercase alphanumeric with hyphens'));
  }
  if (typeof manifest.version === 'string' && !/^\d+\.\d+\.\d+/.test(manifest.version)) {
    add('warn', 'semver', L('version は semver 形式 (1.2.3) を推奨します', 'version should be semver (1.2.3)'));
  }
  if (typeof manifest.description === 'string' && manifest.description.length > 300) {
    add('info', 'desc-long', L('description が長めです。詳細は long_description へ', 'description is long; move details to long_description'));
  }

  const server = manifest.server;
  const mc = server?.mcp_config;
  if (server) {
    const ep: string = server.entry_point ?? '';
    if (/\\/.test(ep)) add('error', 'backslash', L('entry_point にバックスラッシュがあります。/ を使ってください', 'entry_point contains backslashes; use /'), true);
    if (/^\.\//.test(ep)) add('warn', 'dot-slash', L('entry_point の先頭 ./ は不要です', 'Remove leading ./ from entry_point'), true);
    if (path.isAbsolute(ep) || /^[A-Za-z]:/.test(ep)) add('error', 'abs-path', L('entry_point が絶対パスです。相対パスにしてください', 'entry_point must be relative'));
    else if (ep) {
      const abs = path.join(root, ep.replace(/^\.\//, ''));
      if (!exists(abs)) add('error', 'entry-missing', L(`entry_point が存在しません: ${ep}`, `entry_point not found: ${ep}`));
      else {
        const alt = checkExactCase(root, ep.replace(/^\.\//, ''));
        if (alt) add('warn', 'case-mismatch', L(`大文字小文字が実ファイル名と異なります (${alt})。macOS/Linux では動きません`, `Case differs from actual file (${alt}); breaks on macOS/Linux`));
      }
    }
    if (mc) {
      const argsAll: string[] = [mc.command ?? '', ...(mc.args ?? []), ...Object.values<string>(mc.env ?? {})];
      for (const a of argsAll) {
        if (/^[A-Za-z]:[\\/]/.test(a) || /^\/(Users|home)\//.test(a)) {
          add('error', 'abs-path', L(`PC 固有の絶対パスが含まれています: ${a}`, `Machine-specific absolute path: ${a}`));
        }
        if (/\\/.test(a) && a.includes('${__dirname}')) add('warn', 'backslash', L(`コマンド引数にバックスラッシュ: ${a}`, `Backslash in argument: ${a}`), true);
        if (/(&&|\|\||\s\|\s|;)/.test(a) && a.length > 3 && !/\$\{user_config/.test(a)) add('warn', 'shell-syntax', L(`シェル構文は解釈されません: ${a}`, `Shell syntax is not interpreted: ${a}`));
      }
      if (server.type === 'python' && (mc.command === 'python' || mc.command === 'python3') && !(mc.platform_overrides?.darwin?.command && mc.platform_overrides?.linux?.command)) {
        add('warn', 'python-cmd', L('python コマンド名は OS で異なります (mac/Linux は python3)。platform_overrides の追加を推奨', 'python command differs per OS; add platform_overrides'), true);
      }
      if (server.type === 'node' && mc.command && mc.command !== 'node') add('info', 'node-cmd', L(`type=node ですが command が "${mc.command}" です`, `type=node but command is "${mc.command}"`));
      if (/\.exe$/i.test(String(mc.command)) && !mc.platform_overrides) add('warn', 'exe-only', L('.exe は Windows 専用です。mac/Linux 用の platform_overrides が必要かもしれません', '.exe is Windows-only; consider platform_overrides'));

      const text = JSON.stringify(mc);
      const used = new Set([...text.matchAll(/\$\{user_config\.([A-Za-z0-9_.-]+)\}/g)].map((m) => m[1]));
      const defined = new Set(Object.keys(manifest.user_config ?? {}));
      for (const u of used) if (!defined.has(u)) add('error', 'config-undefined', L(`user_config.${u} が参照されていますが未定義です`, `user_config.${u} is referenced but not defined`));
      for (const d of defined) if (!used.has(d)) add('info', 'config-unused', L(`user_config.${d} は mcp_config から参照されていません`, `user_config.${d} is not referenced in mcp_config`));
    }
  }

  const icon = manifest.icon;
  if (typeof icon === 'string') {
    if (icon.includes('${__dirname}')) add('error', 'icon-dirname', L('icon に ${__dirname} は使えません', 'icon must not use ${__dirname}'));
    else if (!/^https?:/.test(icon)) {
      const p = path.join(root, stripDirname(icon));
      if (!exists(p)) add('error', 'icon-missing', L(`アイコンが見つかりません: ${icon}`, `Icon not found: ${icon}`));
      else if (!icon.toLowerCase().endsWith('.png')) add('error', 'icon-png', L('アイコンは PNG にしてください', 'Icon must be PNG'));
    }
  } else {
    add('info', 'icon-none', L('アイコン未設定です (512x512 PNG 推奨)', 'No icon set (512x512 PNG recommended)'));
  }
  for (const s of manifest.screenshots ?? []) {
    if (typeof s === 'string' && !/^https?:/.test(s) && !exists(path.join(root, s))) add('warn', 'shot-missing', L(`スクリーンショットが見つかりません: ${s}`, `Screenshot not found: ${s}`));
  }
  if (!manifest.tools?.length && !manifest.tools_generated) {
    add('info', 'tools-empty', L('tools が空です。テストタブで抽出して反映できます', 'tools is empty; extract from the Test tab'));
  }
  if (!manifest.license) add('info', 'license', L('license が未設定です', 'license is not set'));
  return out;
}

export function autoFix(root: string, manifest: Manifest): { manifest: Manifest; applied: string[] } {
  const m: Manifest = structuredClone(manifest);
  const applied: string[] = [];
  const s = m.server;
  if (s) {
    if (typeof s.entry_point === 'string') {
      const n = s.entry_point.replace(/\\/g, '/').replace(/^\.\//, '');
      if (n !== s.entry_point) {
        s.entry_point = n;
        applied.push('entry_point normalized');
      }
      const alt = checkExactCase(root, n);
      if (alt) {
        const parts = n.split('/');
        // 最初に食い違った階層のみ直す簡易処理: 実在パスを再構築
        let cur = root;
        const fixed: string[] = [];
        for (const part of parts) {
          const names = fs.existsSync(cur) ? fs.readdirSync(cur) : [];
          const real = names.find((x) => x === part) ?? names.find((x) => x.toLowerCase() === part.toLowerCase()) ?? part;
          fixed.push(real);
          cur = path.join(cur, real);
        }
        s.entry_point = fixed.join('/');
        applied.push('entry_point case fixed');
      }
    }
    const mc = s.mcp_config;
    if (mc) {
      if (Array.isArray(mc.args)) {
        mc.args = mc.args.map((a: string) => (typeof a === 'string' && a.includes('${__dirname}') ? a.replace(/\\/g, '/') : a));
      }
      if (typeof mc.command === 'string' && mc.command.includes('${__dirname}')) mc.command = mc.command.replace(/\\/g, '/');
      applied.push(...applyPlatformDefaults(m));
    }
  }
  if (typeof m.icon === 'string' && m.icon.includes('${__dirname}')) {
    m.icon = stripDirname(m.icon);
    applied.push('icon path fixed');
  }
  return { manifest: m, applied };
}
