import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AssetCandidate, ConfigFieldType, DetectedEnv, DetectedPort, ScanResult, ServerType } from './types';
import { exists, readJson, readText, walkFiles } from './util';

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.venv', 'venv', 'env', '__pycache__', '.mcpbgen', 'dist-mcpb', '.idea', '.vscode',
  'site-packages', '.mypy_cache', '.pytest_cache', 'coverage', '.next', 'target', '.tox',
]);

const IGNORED_ENV = new Set([
  'PATH', 'HOME', 'USER', 'USERNAME', 'PWD', 'SHELL', 'TERM', 'LANG', 'LC_ALL', 'TEMP', 'TMP', 'TMPDIR', 'NODE_ENV',
  'CI', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOMEPATH', 'HOMEDRIVE', 'SYSTEMROOT', 'NODE_OPTIONS', 'PYTHONPATH',
  'PYTHONUNBUFFERED', 'PYTHONIOENCODING', 'FORCE_COLOR', 'NO_COLOR', 'EDITOR', 'LOGNAME', 'HOSTNAME', 'OS', 'COMSPEC',
  'PATHEXT', 'DEBUG', 'NODE_TLS_REJECT_UNAUTHORIZED', 'VIRTUAL_ENV', 'PROGRAMFILES', 'WINDIR', 'DISPLAY', 'COLORTERM',
  'TERM_PROGRAM', 'NODE_PATH', 'ELECTRON_RUN_AS_NODE', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'DOCKER_HOST',
]);

export function inferEnvKind(name: string, def?: string): ConfigFieldType {
  const n = name.toUpperCase();
  if (def === 'true' || def === 'false' || /^(ENABLE|DISABLE|USE|VERBOSE|ALLOW)_/.test(n) || /_(ENABLED|DISABLED|VERBOSE)$/.test(n)) return 'boolean';
  if (/(^|_)PORT$/.test(n) || /(TIMEOUT|LIMIT|MAX|MIN|COUNT|RETRIES|INTERVAL)/.test(n) && (def === undefined || /^\d+(\.\d+)?$/.test(def))) return 'number';
  if (/(DIR|FOLDER|ROOT|WORKSPACE)(_PATH)?$/.test(n) || /_(DIR|DIRECTORY|FOLDER)(_|$)/.test(n)) return 'directory';
  if (/(FILE|CONFIG_PATH|CREDENTIALS_PATH)$/.test(n) || /_FILE(_|$)/.test(n)) return 'file';
  return 'string';
}

export function isSensitiveName(name: string): boolean {
  return /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|PRIVATE|SIGNATURE)/i.test(name) && !/(KEY_?(ID|NAME)|_URL$)/i.test(name);
}

interface EnvAcc {
  name: string;
  sources: Set<string>;
  required: boolean;
  default?: string;
  description?: string;
}

function addEnv(acc: Map<string, EnvAcc>, name: string, source: string, patch: { required?: boolean; default?: string; description?: string } = {}) {
  if (!/^[A-Z][A-Z0-9_]*$/.test(name) || IGNORED_ENV.has(name) || name.startsWith('XDG_') || name.length < 2) return;
  let e = acc.get(name);
  if (!e) {
    e = { name, sources: new Set(), required: patch.required ?? true };
    acc.set(name, e);
  }
  e.sources.add(source);
  if (patch.required === false) e.required = false;
  if (patch.default !== undefined && e.default === undefined) {
    e.default = patch.default;
    e.required = false;
  }
  if (patch.description && !e.description) e.description = patch.description;
}

function literal(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const t = s.trim();
  const m = /^(['"`])(.*)\1$/.exec(t);
  if (m) return m[2];
  if (/^-?\d+(\.\d+)?$/.test(t)) return t;
  if (/^(true|false)$/i.test(t)) return t.toLowerCase();
  if (t === 'True' || t === 'False') return t.toLowerCase();
  return undefined;
}

function scanSource(rel: string, text: string, acc: Map<string, EnvAcc>, ports: DetectedPort[]) {
  const isPy = rel.endsWith('.py');
  if (!isPy) {
    for (const m of text.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)\s*(?:(\|\||\?\?)\s*([^\n;,)]+))?/g)) {
      const def = m[2] ? literal(m[3]) : undefined;
      addEnv(acc, m[1], rel, { default: def, required: m[2] ? false : undefined });
    }
    for (const m of text.matchAll(/process\.env\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\]\s*(?:(\|\||\?\?)\s*([^\n;,)]+))?/g)) {
      const def = m[2] ? literal(m[3]) : undefined;
      addEnv(acc, m[1], rel, { default: def, required: m[2] ? false : undefined });
    }
    for (const m of text.matchAll(/(?:const|let|var)\s*\{([^}]+)\}\s*=\s*process\.env/g)) {
      for (const part of m[1].split(',')) {
        const mm = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*[A-Za-z_][A-Za-z0-9_]*)?\s*(?:=\s*(.+?))?\s*$/.exec(part);
        if (mm) addEnv(acc, mm[1], rel, { default: literal(mm[2]) });
      }
    }
    for (const m of text.matchAll(/Deno\.env\.get\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\)/g)) addEnv(acc, m[1], rel);
    for (const m of text.matchAll(/\.listen\(\s*(\d{4,5})\b/g)) ports.push({ value: Number(m[1]), source: rel });
    for (const m of text.matchAll(/\bport\s*[:=]\s*(\d{4,5})\b/gi)) ports.push({ value: Number(m[1]), source: rel });
  } else {
    for (const m of text.matchAll(/os\.environ\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\]/g)) addEnv(acc, m[1], rel);
    for (const m of text.matchAll(/os\.(?:environ\.get|getenv)\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*(?:,\s*([^)\n]+))?\)/g)) {
      const def = literal(m[2]);
      addEnv(acc, m[1], rel, { default: def, required: m[2] ? false : undefined });
    }
    for (const m of text.matchAll(/\bport\s*[:=]\s*(\d{4,5})\b/gi)) ports.push({ value: Number(m[1]), source: rel });
  }
}

function scanDotEnv(rel: string, text: string, acc: Map<string, EnvAcc>) {
  let comment = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      comment = '';
      continue;
    }
    if (line.startsWith('#')) {
      comment = line.replace(/^#+\s*/, '');
      continue;
    }
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let val = m[2].trim();
    val = val.replace(/^['"]|['"]$/g, '');
    const isPlaceholder = val === '' || /^(your|xxx|<|changeme|example|todo)/i.test(val) || /(your[_-]|xxxx|<.+>)/i.test(val);
    addEnv(acc, m[1], rel, { default: isPlaceholder ? undefined : val, description: comment || undefined, required: isPlaceholder ? true : undefined });
    comment = '';
  }
}

function scanReadme(rel: string, text: string, acc: Map<string, EnvAcc>) {
  for (const line of text.split(/\r?\n/)) {
    for (const m of line.matchAll(/(?:^|[\s"'`])(?:export\s+|set\s+)?([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)=/g)) addEnv(acc, m[1], rel);
    if (/env|環境変数|variable|token|secret|api|key/i.test(line)) {
      for (const m of line.matchAll(/`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)`/g)) {
        let desc: string | undefined;
        const cells = line.split('|').map((s) => s.trim()).filter(Boolean);
        if (cells.length >= 2) desc = cells.find((c) => !c.includes('`') && c.length > 3);
        addEnv(acc, m[1], rel, { description: desc });
      }
    }
  }
}

function parseAuthor(a: any): { name?: string; email?: string; url?: string } {
  if (!a) return {};
  if (typeof a === 'object') return { name: a.name, email: a.email, url: a.url };
  const m = /^\s*([^<(]+?)\s*(?:<([^>]+)>)?\s*(?:\(([^)]+)\))?\s*$/.exec(String(a));
  return m ? { name: m[1], email: m[2], url: m[3] } : { name: String(a) };
}

function normRepo(r: any): string | undefined {
  const u = typeof r === 'string' ? r : r?.url;
  if (!u) return undefined;
  const s = String(u).replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://').replace(/^github:/, 'https://github.com/');
  if (/^[\w.-]+\/[\w.-]+$/.test(s)) return `https://github.com/${s}`;
  return s;
}

function tomlField(text: string, key: string): string | undefined {
  const m = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']*)["']`, 'm').exec(text);
  return m?.[1];
}

const ASSET_RULES: { re: RegExp; kind: string }[] = [
  { re: /\.(rbxm|rbxmx)$/i, kind: 'roblox-plugin' },
  { re: /\.unitypackage$/i, kind: 'unity-package' },
  { re: /\.vsix$/i, kind: 'vscode-extension' },
  { re: /(blender|bpy).*\.(zip|py)$/i, kind: 'blender-addon' },
];

export function classifyAsset(name: string): string | null {
  for (const r of ASSET_RULES) if (r.re.test(name)) return r.kind;
  return null;
}

const LICENSE_RULES: [RegExp, string][] = [
  [/GNU AFFERO GENERAL PUBLIC LICENSE/i, 'AGPL-3.0'],
  [/GNU LESSER GENERAL PUBLIC LICENSE[\s\S]{0,200}Version 3/i, 'LGPL-3.0'],
  [/GNU LESSER GENERAL PUBLIC LICENSE[\s\S]{0,200}Version 2\.1/i, 'LGPL-2.1'],
  [/GNU GENERAL PUBLIC LICENSE[\s\S]{0,200}Version 3/i, 'GPL-3.0'],
  [/GNU GENERAL PUBLIC LICENSE[\s\S]{0,200}Version 2/i, 'GPL-2.0'],
  [/Mozilla Public License,? (?:Version |v\. ?)2\.0/i, 'MPL-2.0'],
  [/Apache License[\s\S]{0,100}Version 2\.0/i, 'Apache-2.0'],
  [/Permission is hereby granted, free of charge, to any person obtaining a copy/i, 'MIT'],
  [/Permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee/i, 'ISC'],
  [/Redistribution and use in source and binary forms[\s\S]{0,1500}Neither the name/i, 'BSD-3-Clause'],
  [/Redistribution and use in source and binary forms/i, 'BSD-2-Clause'],
  [/free and unencumbered software released into the public domain/i, 'Unlicense'],
  [/CC0 1\.0 Universal|Creative Commons Zero/i, 'CC0-1.0'],
];

/** package.json / pyproject に license が無いとき、ルートの LICENSE ファイルの本文から SPDX 識別子を推定する */
export function detectLicenseFile(root: string, files: { rel: string; abs: string }[]): string | undefined {
  const f = files.find((x) => !x.rel.includes('/') && /^(licen[sc]e|copying|unlicense)(\.(md|txt|markdown))?$/i.test(x.rel));
  if (!f) return undefined;
  const text = readText(f.abs, 200_000);
  if (!text) return undefined;
  for (const [re, id] of LICENSE_RULES) if (re.test(text)) return id;
  return undefined;
}

/** テスト・サンプル・ドキュメントなど、サーバー本体ではないファイルか */
function isTestLike(rel: string): boolean {
  return /(^|\/)(tests?|__tests__|testing|docs?|examples?|samples?|benchmarks?|scripts?|venv|\.venv)\//i.test(rel) || /(^|\/)(test_[^/]*|[^/]*_test|conftest|setup)\.py$/i.test(rel);
}

/** src/<pkg>/__main__.py または <pkg>/__main__.py があるパッケージ形式のプロジェクトか調べる (pyproject のスクリプト名に合うものを優先) */
function findPythonModule(files: { rel: string }[], pyproject: string | null | undefined): { name: string; srcDir: string } | undefined {
  const set = new Set(files.map((f) => f.rel));
  const found: { name: string; srcDir: string }[] = [];
  for (const rel of set) {
    const m = /^(?:(src)\/)?([A-Za-z_][A-Za-z0-9_]*)\/__main__\.py$/.exec(rel);
    if (!m || isTestLike(rel)) continue;
    if (!set.has(`${m[1] ? 'src/' : ''}${m[2]}/__init__.py`)) continue;
    found.push({ name: m[2], srcDir: m[1] ?? '' });
  }
  if (!found.length) return undefined;
  const hints: string[] = [];
  if (pyproject) {
    for (const m of pyproject.matchAll(/^\s*[\w.-]+\s*=\s*["']([A-Za-z_][\w.]*)(?::[\w.]+)?["']\s*$/gm)) hints.push(m[1].split('.')[0]);
    const nm = tomlField(pyproject, 'name');
    if (nm) hints.push(nm.replace(/[-.]/g, '_'));
  }
  return found.find((f) => hints.includes(f.name)) ?? found[0];
}

/** license = "MIT" / license = { text = "MIT" } / license-expression = "MIT" のどれでも読む */
function pyprojectLicense(t: string): string | undefined {
  return tomlField(t, 'license') ?? /^\s*license\s*=\s*\{[^}]*\btext\s*=\s*["']([^"']+)["']/m.exec(t)?.[1] ?? tomlField(t, 'license-expression');
}

function sanitizeLicense(l?: string): string | undefined {
  if (!l) return undefined;
  const s = l.trim();
  if (/^see\s+license/i.test(s) || /^unlicensed$/i.test(s) || s.length > 60 || !/^[A-Za-z0-9.+\-() ]+$/.test(s)) return undefined;
  return s;
}

export function scanProject(rootIn: string): ScanResult {
  const root = path.resolve(rootIn);
  const warnings: string[] = [];
  const pkg = readJson<any>(path.join(root, 'package.json'));
  const hasPackageJson = !!pkg;
  const pyproject = readText(path.join(root, 'pyproject.toml'));
  const hasPyproject = pyproject !== null;
  const hasRequirements = exists(path.join(root, 'requirements.txt'));

  const files = walkFiles(root, {
    maxFiles: 20000,
    skip: (_rel, name, isDir) => isDir && (SKIP_DIRS.has(name) || name.endsWith('.egg-info')),
  });

  // --- type / entry ---
  const cands: string[] = [];
  const push = (p?: string) => {
    if (!p) return;
    const n = p.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!cands.includes(n)) cands.push(n);
  };
  let type: ServerType | null = null;
  let pythonModule: { name: string; srcDir: string } | undefined;
  const exeFiles = files.filter((f) => /\.exe$/i.test(f.rel) && !/node_modules/.test(f.rel));
  if (hasPackageJson) {
    type = 'node';
    if (pkg.bin) push(typeof pkg.bin === 'string' ? pkg.bin : (Object.values(pkg.bin)[0] as string));
    push(pkg.main);
    for (const c of ['server/index.js', 'server/index.mjs', 'server/main.js', 'dist/index.js', 'build/index.js', 'index.js', 'src/index.js', 'lib/index.js', 'server.js', 'dist/server.js', 'dist/main.js']) {
      if (exists(path.join(root, c))) push(c);
    }
  } else if (hasPyproject || hasRequirements || files.some((f) => f.rel.endsWith('.py'))) {
    type = 'python';
    // パッケージ形式 (src/<pkg>/__main__.py など) は、python -m <pkg> で起動する
    pythonModule = findPythonModule(files, pyproject);
    if (pythonModule) push(`${pythonModule.srcDir ? pythonModule.srcDir + '/' : ''}${pythonModule.name}/__main__.py`);
    for (const c of ['server/main.py', 'server/server.py', 'server/__main__.py', 'main.py', 'server.py', 'app.py', 'src/server.py', 'src/main.py', '__main__.py']) {
      if (exists(path.join(root, c))) push(c);
    }
    for (const f of files) {
      if (!f.rel.endsWith('.py') || f.rel.split('/').length > 3 || isTestLike(f.rel)) continue;
      const t = readText(f.abs, 300_000);
      if (t && /if\s+__name__\s*==\s*['"]__main__['"]/.test(t)) push(f.rel);
    }
  } else if (exeFiles.length) {
    type = 'binary';
    for (const e of exeFiles.slice(0, 5)) push(e.rel);
  }
  // JS / Python 以外 (Rust / Go など) はソースからは .mcpb にできないため、ビルド済みバイナリを使う案内に回す
  let sourceLang: string | undefined;
  if (!type) {
    if (exists(path.join(root, 'Cargo.toml'))) sourceLang = 'rust';
    else if (exists(path.join(root, 'go.mod'))) sourceLang = 'go';
    else if (files.some((f) => /\.(csproj|sln)$/.test(f.rel))) sourceLang = 'dotnet';
    else if (exists(path.join(root, 'pom.xml')) || exists(path.join(root, 'build.gradle')) || exists(path.join(root, 'build.gradle.kts'))) sourceLang = 'java';
    if (sourceLang) warnings.push(`needs-binary:${sourceLang}`);
  }
  const entryPoint = cands[0] ?? null;
  if (type && !entryPoint) warnings.push('entry:none');
  if (entryPoint && !exists(path.join(root, entryPoint))) warnings.push(`entry:missing:${entryPoint}`);
  if (type === 'node' && pkg?.scripts?.build && entryPoint && !exists(path.join(root, entryPoint))) warnings.push('build:needed');

  // --- meta ---
  const author = parseAuthor(pkg?.author);
  const meta: ScanResult['meta'] = {
    name: pkg?.name ?? (pyproject ? tomlField(pyproject, 'name') : undefined) ?? path.basename(root),
    version: pkg?.version ?? (pyproject ? tomlField(pyproject, 'version') : undefined),
    description: pkg?.description ?? (pyproject ? tomlField(pyproject, 'description') : undefined),
    author: author.name,
    authorEmail: author.email,
    authorUrl: author.url,
    license: sanitizeLicense(typeof pkg?.license === 'string' ? pkg.license : pyproject ? pyprojectLicense(pyproject) : undefined) ?? detectLicenseFile(root, files),
    repository: normRepo(pkg?.repository),
    homepage: pkg?.homepage,
  };
  if (!meta.author && pyproject) {
    // name = "Mariusz 'maledorak' Korzekwa" のように、引用符の中に別の引用符があっても読む
    const m = /authors\s*=\s*\[\s*\{\s*name\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')/.exec(pyproject);
    if (m) meta.author = (m[1] ?? m[2]).trim();
  }
  const readmeFile = files.find((f) => /^readme(\.md|\.txt|\.markdown)?$/i.test(f.rel));
  const readmeText = readmeFile ? readText(readmeFile.abs, 500_000) : null;
  if (!meta.description && readmeText) {
    const para = readmeText.split(/\r?\n\r?\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('#') && !p.startsWith('![') && !p.startsWith('[!') && !p.startsWith('<'));
    if (para) meta.description = para.replace(/\s+/g, ' ').slice(0, 200);
  }

  // --- env / ports ---
  const acc = new Map<string, EnvAcc>();
  const ports: DetectedPort[] = [];
  let scanned = 0;
  for (const f of files) {
    const base = path.posix.basename(f.rel);
    if (/^\.env(\.(example|sample|template|dist))$/i.test(base) || /^env\.(example|sample)$/i.test(base)) {
      const t = readText(f.abs, 200_000);
      if (t) scanDotEnv(f.rel, t, acc);
    } else if (/\.(js|mjs|cjs|ts|mts|cts|py)$/.test(base) && !/\.(min\.js|d\.ts)$/.test(base) && f.size < 1_000_000 && scanned < 2500) {
      if (/(^|\/)(test|tests|__tests__|spec)(\/|$)/.test(f.rel) || /\.(test|spec)\./.test(base)) continue;
      const t = readText(f.abs, 1_000_000);
      if (t) {
        scanSource(f.rel, t, acc, ports);
        scanned++;
      }
    }
  }
  if (readmeText && readmeFile) scanReadme(readmeFile.rel, readmeText, acc);

  const envVars: DetectedEnv[] = [...acc.values()]
    .map((e) => ({
      name: e.name,
      sources: [...e.sources],
      required: e.required,
      default: e.default,
      description: e.description,
      sensitive: isSensitiveName(e.name),
      kind: inferEnvKind(e.name, e.default),
    }))
    .sort((a, b) => Number(b.required) - Number(a.required) || a.name.localeCompare(b.name));
  for (const e of envVars) if (e.sensitive) e.default = undefined;

  const uniquePorts = ports.filter((p, i) => p.value >= 1024 && p.value <= 65535 && ports.findIndex((q) => q.value === p.value) === i);
  const portEnv = envVars.find((e) => /(^|_)PORT$/.test(e.name) && e.default && /^\d+$/.test(e.default));
  if (portEnv && !uniquePorts.some((p) => String(p.value) === portEnv.default)) uniquePorts.push({ value: Number(portEnv.default), source: `env:${portEnv.name}` });

  // --- assets ---
  const assets: AssetCandidate[] = [];
  for (const f of files) {
    const kind = classifyAsset(path.posix.basename(f.rel));
    if (kind) assets.push({ path: f.rel, kind });
  }

  return {
    root,
    type,
    sourceLang,
    entryPoint,
    entryCandidates: cands,
    pythonModule,
    meta,
    envVars,
    ports: uniquePorts,
    assets,
    hasManifest: exists(path.join(root, 'manifest.json')),
    hasPackageJson,
    hasNodeModules: exists(path.join(root, 'node_modules')),
    hasLockfile: exists(path.join(root, 'package-lock.json')),
    hasRequirements,
    hasPyproject,
    fileCount: files.length,
    warnings,
  };
}

export function listDirShallow(dir: string): { name: string; isDir: boolean; size: number }[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .map((e) => {
        let size = 0;
        try {
          if (e.isFile()) size = fs.statSync(path.join(dir, e.name)).size;
        } catch {
          /* ignore */
        }
        return { name: e.name, isDir: e.isDirectory(), size };
      })
      .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}
