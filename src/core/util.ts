import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import type { Lang } from './types';

/** 言語切替ヘルパー: const L = pick(lang); L('日本語', 'English') */
export const pick = (lang: Lang) => (ja: string, en: string) => (lang === 'ja' ? ja : en);

export const toPosix = (p: string) => p.split(path.sep).join('/');
export const exists = (p: string) => fs.existsSync(p);

export function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

export function readJson<T = any>(p: string): T | null {
  try {
    return JSON.parse(stripBom(fs.readFileSync(p, 'utf8'))) as T;
  } catch {
    return null;
  }
}

export function readText(p: string, maxBytes = 2 * 1024 * 1024): string | null {
  try {
    const st = fs.statSync(p);
    if (st.size > maxBytes) return null;
    return stripBom(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

export function writeFileEnsured(p: string, data: string | Uint8Array) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
}

export function humanSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function slugify(s: string): string {
  const out = s
    .toLowerCase()
    .replace(/^@[^/]+\//, '')
    .replace(/[^a-z0-9_.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return out || 'my-mcp-server';
}

export function looksBinary(buf: Uint8Array): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

export function sha256(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** target が root の内側にあるか（パストラバーサル対策） */
export function isInside(root: string, target: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export interface WalkEntry {
  abs: string;
  rel: string; // posix
  size: number;
}

export interface WalkOptions {
  /** true を返したディレクトリ/ファイルはスキップ */
  skip?: (rel: string, name: string, isDir: boolean) => boolean;
  maxFiles?: number;
}

export function walkFiles(root: string, opts: WalkOptions = {}): WalkEntry[] {
  const out: WalkEntry[] = [];
  const max = opts.maxFiles ?? 200000;
  const stack: string[] = [''];
  while (stack.length) {
    const relDir = stack.pop() as string;
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(path.join(root, relDir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of ents) {
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (opts.skip?.(rel, e.name, true)) continue;
        stack.push(rel);
      } else if (e.isFile()) {
        if (opts.skip?.(rel, e.name, false)) continue;
        try {
          const abs = path.join(root, rel);
          out.push({ abs, rel, size: fs.statSync(abs).size });
        } catch {
          /* ignore */
        }
        if (out.length >= max) return out;
      }
    }
  }
  return out;
}

export function killTree(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } catch {
      /* ignore */
    }
  } else {
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignore */
    }
  }
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  error?: string;
  timedOut?: boolean;
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  onData?: (chunk: string) => void;
}

const quoteArg = (a: string) => (/[\s"&|<>^%]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

/** .cmd ラッパー(npm など)は Windows でシェル経由が必要。引数は自前でクオートする */
export function run(command: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const needsShell = isWin && /^(npm|npx|yarn|pnpm|uv|uvx|corepack)$/i.test(command);
    let child: ChildProcess;
    try {
      child = needsShell
        ? spawn([command, ...args.map(quoteArg)].join(' '), [], {
            cwd: opts.cwd,
            env: opts.env ?? process.env,
            shell: true,
            windowsHide: true,
          })
        : spawn(command, args, { cwd: opts.cwd, env: opts.env ?? process.env, windowsHide: true });
    } catch (e: any) {
      resolve({ code: null, stdout: '', stderr: '', error: String(e?.message ?? e) });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let done = false;
    const finish = (r: RunResult) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve({ ...r, timedOut });
    };
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          killTree(child);
        }, opts.timeoutMs)
      : null;
    child.stdout?.on('data', (d) => {
      const s = d.toString();
      stdout += s;
      opts.onData?.(s);
    });
    child.stderr?.on('data', (d) => {
      const s = d.toString();
      stderr += s;
      opts.onData?.(s);
    });
    child.on('error', (e: any) => finish({ code: null, stdout, stderr, error: String(e?.message ?? e) }));
    child.on('close', (code) => finish({ code, stdout, stderr }));
  });
}

/** PATH 上のコマンドを探す */
export function which(cmd: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (path.isAbsolute(cmd)) return fs.existsSync(cmd) ? cmd : null;
  const isWin = process.platform === 'win32';
  const exts = isWin ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';') : [''];
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    for (const ext of exts) {
      const p = path.join(d, cmd + (isWin && !path.extname(cmd) ? ext : ''));
      try {
        if (fs.statSync(p).isFile()) return p;
      } catch {
        /* next */
      }
    }
  }
  return null;
}

export function copyDirFiltered(src: string, dest: string, skip: (rel: string, name: string, isDir: boolean) => boolean) {
  const files = walkFiles(src, { skip });
  for (const f of files) {
    const to = path.join(dest, f.rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(f.abs, to);
  }
  return files.length;
}

export function rmrf(p: string) {
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    /* ignore */
  }
}

export function deepMerge<T extends Record<string, any>>(base: T, patch: Record<string, any>): T {
  const out: Record<string, any> = Array.isArray(base) ? [...(base as any)] : { ...base };
  for (const [k, v] of Object.entries(patch ?? {})) {
    const cur = out[k];
    if (Array.isArray(v) && Array.isArray(cur)) {
      out[k] = Array.from(new Set([...cur, ...v].map((x) => JSON.stringify(x)))).map((x) => JSON.parse(x));
    } else if (v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur)) {
      out[k] = deepMerge(cur, v);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}
