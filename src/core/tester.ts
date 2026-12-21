import { spawn, type ChildProcess } from 'node:child_process';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Lang, LogEntry, Manifest, TestResult, ToolInfo } from './types';
import { findPython } from './bundler';
import { killTree, pick, run, which } from './util';

export interface ResolvedLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
  missingRequired: string[];
}

function builtinVars(root: string): Record<string, string> {
  const home = os.homedir();
  return {
    __dirname: root,
    HOME: home,
    DESKTOP: path.join(home, 'Desktop'),
    DOCUMENTS: path.join(home, 'Documents'),
    DOWNLOADS: path.join(home, 'Downloads'),
    pathSeparator: path.sep,
    '/': path.sep,
  };
}

function configValue(manifest: Manifest, values: Record<string, any>, key: string): any {
  const f = manifest.user_config?.[key];
  const v = values[key];
  if (v !== undefined && v !== null && v !== '') return v;
  return f?.default;
}

function toStr(v: any): string {
  if (Array.isArray(v)) return v.join(',');
  return String(v);
}

/** manifest の mcp_config を実行可能な形に展開する (Claude Desktop と同じ置換規則の近似) */
export function resolveLaunch(root: string, manifest: Manifest, values: Record<string, any>, platform: NodeJS.Platform = process.platform): ResolvedLaunch {
  const mc = manifest.server?.mcp_config ?? {};
  const ov = mc.platform_overrides?.[platform] ?? {};
  const bi = builtinVars(root);
  const missing: string[] = [];

  const subst = (s: string): { text: string; unresolved: boolean } => {
    let unresolved = false;
    const text = s.replace(/\$\{([^}]+)\}/g, (_m, name: string) => {
      if (name.startsWith('user_config.')) {
        const key = name.slice('user_config.'.length);
        const v = configValue(manifest, values, key);
        if (v === undefined || v === null || v === '') {
          unresolved = true;
          if (manifest.user_config?.[key]?.required && !missing.includes(key)) missing.push(key);
          return '';
        }
        return toStr(v);
      }
      return bi[name] ?? '';
    });
    return { text, unresolved };
  };

  const command = subst(String(ov.command ?? mc.command ?? '')).text;
  const rawArgs: string[] = ov.args ?? mc.args ?? [];
  const args: string[] = [];
  for (const a of rawArgs) {
    const m = /^\$\{user_config\.([^}]+)\}$/.exec(a);
    if (m) {
      const v = configValue(manifest, values, m[1]);
      if (Array.isArray(v)) {
        args.push(...v.map(String));
        continue;
      }
    }
    const r = subst(a);
    if (r.unresolved && /\$\{user_config\./.test(a) && r.text === '') continue;
    args.push(r.text);
  }
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries<string>({ ...(mc.env ?? {}), ...(ov.env ?? {}) })) {
    const r = subst(String(v));
    if (r.unresolved && r.text === '') continue;
    env[k] = r.text;
  }
  return { command, args, env, missingRequired: missing };
}

const CLEAN_KEYS = [
  'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMDRIVE', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA',
  'COMSPEC', 'WINDIR', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'USERNAME', 'USER', 'LANG', 'SHELL', 'HOMEDRIVE', 'HOMEPATH',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
];

export interface TestOptions {
  root: string;
  manifest: Manifest;
  values: Record<string, any>;
  timeoutMs?: number;
  strictEnv?: boolean;
  lang?: Lang;
  onLog?: (e: LogEntry) => void;
}

const modernMeta = () => ({
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'mcpb-generator', version: '0.1.0' },
  'io.modelcontextprotocol/clientCapabilities': {},
});

interface Probe { era: 'modern' | 'legacy'; detail: string; died?: boolean; result?: any }

function probeEra(start: () => ChildProcess, log: (dir: LogEntry['dir'], text: string) => void, ms = 8000): Promise<Probe> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = start();
    } catch (e: any) {
      resolve({ era: 'legacy', detail: String(e?.message ?? e), died: true });
      return;
    }
    let buf = '';
    let done = false;
    const finish = (p: Probe) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // cmd.exe などの孫プロセスも残さず止める
      if (child.exitCode === null && child.pid) {
        if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('close', () => resolve(p)).on('error', () => resolve(p));
        else {
          child.kill();
          resolve(p);
        }
      } else resolve(p);
    };
    const timer = setTimeout(() => finish({ era: 'legacy', detail: 'timeout' }), ms);
    child.on('error', (e) => finish({ era: 'legacy', detail: e.message, died: true }));
    child.on('close', (code) => finish({ era: 'legacy', detail: `sibling exited (code=${code})`, died: true }));
    child.stdin?.on('error', () => {});
    child.stderr?.on('data', () => {});
    child.stdout?.on('data', (d) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg?.id !== 1 || msg.method) continue;
        log('in', `[probe] ${line}`);
        if (msg.result?.supportedVersions) finish({ era: 'modern', detail: 'server/discover OK', result: msg.result });
        else if ([-32020, -32021, -32022].includes(msg.error?.code)) finish({ era: 'modern', detail: `modern error ${msg.error.code}` });
        else finish({ era: 'legacy', detail: msg.error ? `error ${msg.error.code}` : 'unexpected reply' });
      }
    });
    const req = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: modernMeta() } });
    log('out', `[probe] ${req}`);
    child.stdin?.write(req + '\n');
  });
}

export async function runMcpTest(o: TestOptions): Promise<TestResult> {
  const lang = o.lang ?? 'ja';
  const L = pick(lang);
  const started = Date.now();
  const logs: LogEntry[] = [];
  const log = (dir: LogEntry['dir'], text: string) => {
    const e = { t: Date.now() - started, dir, text };
    logs.push(e);
    o.onLog?.(e);
  };
  const hints: string[] = [];
  const result: TestResult = { ok: false, durationMs: 0, command: '', tools: [], promptCount: 0, resourceCount: 0, stderrTail: '', hints, logs };

  const launch = resolveLaunch(o.root, o.manifest, o.values);
  if (launch.missingRequired.length) {
    hints.push(L(`必須の設定が未入力です: ${launch.missingRequired.join(', ')}`, `Required config missing: ${launch.missingRequired.join(', ')}`));
  }
  let { command } = launch;
  const baseEnv: NodeJS.ProcessEnv = {};
  if (o.strictEnv ?? true) {
    for (const k of CLEAN_KEYS) if (process.env[k] !== undefined) baseEnv[k] = process.env[k];
  } else {
    Object.assign(baseEnv, process.env);
    delete baseEnv.ELECTRON_RUN_AS_NODE;
  }
  const env: NodeJS.ProcessEnv = { ...baseEnv, ...launch.env };
  if (command === 'node' && !which('node', env)) {
    command = process.execPath;
    env.ELECTRON_RUN_AS_NODE = '1';
    hints.push(L('PATH に node が無いため、このアプリ内蔵の Node で代替して実行しました (Claude Desktop は独自の Node を使います)', 'node not on PATH; used the built-in runtime (Claude Desktop ships its own Node)'));
  }
  let args = launch.args;
  if (/^python3?(\.exe)?$/i.test(path.basename(command))) {
    // Windows の "python" は Microsoft Store のスタブ (終了コード 9009) のことがある。実体を探して代替する
    const probe = await run(command, ['--version'], { env, timeoutMs: 8000 });
    if (probe.code !== 0 || !/Python 3/.test(probe.stdout + probe.stderr)) {
      const py = await findPython();
      if (py) {
        hints.push(L(`"${command}" は使える Python ではありませんでした (Windows の Store スタブなど)。${py.join(' ')} で代替して実行しました。配布先でも python が通るか確認してください`, `"${command}" is not a usable Python (Windows Store stub?). Ran with ${py.join(' ')} instead; make sure python works on target machines`));
        command = py[0];
        args = [...py.slice(1), ...args];
      }
    }
  }
  result.command = [command, ...args].join(' ');
  log('sys', `$ ${result.command}`);
  log('sys', `cwd=${o.root}`);
  const shown = Object.keys(launch.env);
  if (shown.length) log('sys', `env: ${shown.join(', ')}`);

  const spawnServer = (): ChildProcess => {
    const needsShell = process.platform === 'win32' && /^(npx|npm|uvx|uv|pnpm|yarn)$/i.test(command);
    return needsShell
      ? spawn([command, ...args.map((a) => (/\s/.test(a) ? `"${a}"` : a))].join(' '), [], { cwd: o.root, env, shell: true, windowsHide: true })
      : spawn(command, args, { cwd: o.root, env, windowsHide: true });
  };

  // Era probe: 本番とは別の短命プロセス (sibling) に server/discover を送る
  const probe = await probeEra(spawnServer, log);
  result.era = probe.era;
  result.eraDetail = probe.detail;
  log('sys', `era probe: ${probe.era} (${probe.detail})`);
  if (probe.died) hints.push(L('確認用の別プロセス (sibling) が応答前に終了しました。同時に1つしか動けないサーバーや、起動直後に落ちる設定の可能性があります', 'The sibling probe process exited before replying (single-instance server or crashing launch)'));

  let child: ChildProcess;
  try {
    child = spawnServer();
  } catch (e: any) {
    result.error = String(e?.message ?? e);
    result.era = 'failed';
    result.durationMs = Date.now() - started;
    return result;
  }

  let exited: { code: number | null } | null = null;
  let spawnError: string | null = null;
  let stdoutNoise = 0;
  let stderrBuf = '';
  let buf = '';
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  let nextId = 1;

  const failAll = (reason: string) => {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    pending.clear();
  };

  child.on('error', (e: any) => {
    spawnError = String(e?.message ?? e);
    log('err', `spawn error: ${spawnError}`);
    failAll(spawnError ?? 'spawn error');
  });
  child.on('close', (code) => {
    exited = { code };
    log('sys', `process exited (code=${code})`);
    failAll(`process exited with code ${code}`);
  });
  child.stderr?.on('data', (d) => {
    const s = d.toString();
    stderrBuf = (stderrBuf + s).slice(-6000);
    for (const line of s.split(/\r?\n/)) if (line.trim()) log('err', line);
  });
  child.stdout?.on('data', (d) => {
    buf += d.toString();
    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (!line.trim()) continue;
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        stdoutNoise++;
        log('err', `[non-JSON stdout] ${line}`);
        continue;
      }
      log('in', line);
      if (msg && msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id)!;
        clearTimeout(p.timer);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else p.resolve(msg.result);
      } else if (msg && msg.method && msg.id !== undefined) {
        // サーバーからのリクエストには最低限の空応答を返す
        const reply = JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: msg.method === 'ping' ? {} : { roots: [] } });
        child.stdin?.write(reply + '\n');
        log('out', reply);
      }
    }
  });

  const send = (obj: any) => {
    const line = JSON.stringify(obj);
    log('out', line);
    child.stdin?.write(line + '\n');
  };
  const request = (method: string, params?: any, ms = 12000) =>
    new Promise<any>((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout waiting for ${method}`));
      }, ms);
      pending.set(id, { resolve, reject, timer });
      send({ jsonrpc: '2.0', id, method, params });
    });

  const overall = o.timeoutMs ?? 25000;
  try {
    let init: any = null;
    try {
      init = await Promise.race([
      request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcpb-generator', version: '0.1.0' } }, Math.min(overall, 15000)),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('overall timeout')), overall)),
      ]);
    } catch (e) {
      if (probe.era !== 'modern') throw e;
    }
    const meta = init ? {} : { _meta: modernMeta() };
    result.serverInfo = init?.serverInfo ?? probe.result?._meta?.['io.modelcontextprotocol/serverInfo'];
    result.protocolVersion = init?.protocolVersion;
    if (init) send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const caps = init?.capabilities ?? probe.result?.capabilities ?? {};
    if (caps.tools !== undefined || true) {
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await request('tools/list', cursor ? { cursor, ...meta } : { ...meta });
        for (const t of (r?.tools ?? []) as ToolInfo[]) result.tools.push({ name: t.name, description: t.description, inputSchema: t.inputSchema });
        cursor = r?.nextCursor;
        if (!cursor) break;
      }
    }
    if (caps.prompts) {
      try {
        const r = await request('prompts/list', { ...meta });
        result.promptCount = (r?.prompts ?? []).length;
      } catch {
        /* optional */
      }
    }
    if (caps.resources) {
      try {
        const r = await request('resources/list', { ...meta });
        result.resourceCount = (r?.resources ?? []).length;
      } catch {
        /* optional */
      }
    }
    result.ok = true;
  } catch (e: any) {
    result.error = String(e?.message ?? e);
    result.era = 'failed';
  } finally {
    try {
      child.stdin?.end();
    } catch {
      /* ignore */
    }
    setTimeout(() => killTree(child), 300);
  }

  result.durationMs = Date.now() - started;
  result.stderrTail = stderrBuf.slice(-2500);

  const all = `${result.error ?? ''}\n${stderrBuf}\n${spawnError ?? ''}`;
  if (/ENOENT/.test(all)) {
    const base = path.basename(command).toLowerCase();
    if (/^python3?(\.exe)?$/.test(base)) hints.push(L('Python が見つかりません。PATH を確認するか、manifest の command / platform_overrides を見直してください (Windows は python、mac/Linux は python3)', 'Python not found; check PATH or command/platform_overrides'));
    else hints.push(L(`コマンドが見つかりません: ${command}`, `Command not found: ${command}`));
  }
  if (/Cannot find (module|package)|ERR_MODULE_NOT_FOUND/.test(all)) hints.push(L('Node の依存関係が見つかりません。ビルドタブで「依存関係を同梱」を選ぶか、npm install --omit=dev を実行してください', 'Node dependencies missing; bundle deps in the Build tab or run npm install --omit=dev'));
  if (/PackageNotFoundError|No package metadata was found/.test(all)) hints.push(L('このサーバーは、自分自身のパッケージ情報 (importlib.metadata) を読みます。ビルドタブで「依存関係を同梱」を選ぶと自動で用意されます。開発中のフォルダでテストするときは、そのフォルダで pip install -e . を実行してください', 'This server reads its own package metadata (importlib.metadata). Building with "bundle deps" prepares it automatically; to test the source folder, run pip install -e . there'));
    if (/ModuleNotFoundError|No module named/.test(all)) hints.push(L('Python の依存関係が見つかりません。ビルドタブで「依存関係を同梱」を選ぶと server/lib に pip でまとめます', 'Python deps missing; use "bundle deps" to pip-install into server/lib'));
  if (/EADDRINUSE/.test(all)) hints.push(L('ポートが使用中です。user_config の既定ポートを変更してください (環境変数タブ → ポート確認)', 'Port in use; change the default port'));
  if (/EACCES|permission denied/i.test(all)) hints.push(L('実行権限エラーです。バイナリの実行ビットや配置を確認してください', 'Permission error executing the server'));
  if (stdoutNoise > 0) hints.push(L(`stdout に JSON 以外の出力が ${stdoutNoise} 行ありました。MCP の stdio では stdout は JSON-RPC 専用です。ログは stderr に出してください`, `${stdoutNoise} non-JSON lines on stdout; MCP stdio reserves stdout for JSON-RPC`));
  if (!result.ok && /timeout/.test(result.error ?? '') && !exited) hints.push(L('応答がありません。サーバーが stdio で MCP を話していない (HTTP サーバーなど) か、起動に時間がかかっている可能性があります', 'No response; the server may not speak MCP over stdio or is slow to start'));
  if (!result.ok && exited && !hints.length) hints.push(L('起動直後に終了しました。stderr のログを確認してください', 'Process exited right after start; check stderr'));
  return result;
}
