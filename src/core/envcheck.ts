import { findPython } from './bundler';
import type { Lang } from './types';
import { pick, run, which } from './util';

export interface ToolStatus {
  id: 'npm' | 'python' | 'uv';
  ok: boolean;
  version?: string;
  path?: string;
  /** 補足 (見つからない理由、使えない部分など。表示用の文章) */
  note?: string;
}
export interface EnvCheck {
  platform: string;
  tools: ToolStatus[];
}

async function version(cmd: string, args: string[]): Promise<string | undefined> {
  const r = await run(cmd, args, { timeoutMs: 15_000 });
  if (r.code !== 0) return undefined;
  return (r.stdout || r.stderr).trim().split(/\r?\n/)[0];
}

/**
 * このアプリの機能を十分に使うために、PC に入っていると便利なもの (npm / Python / uv) を調べる。
 * Node.js の実行環境そのものは、このアプリ (Electron) に内蔵されているので、調べない。
 */
export async function checkEnvironment(lang: Lang = 'ja'): Promise<EnvCheck> {
  const L = pick(lang);
  const [npm, py, uv] = await Promise.all([
    (async (): Promise<ToolStatus> => {
      const p = which('npm');
      const v = p ? await version('npm', ['--version']) : undefined;
      return { id: 'npm', ok: !!v, version: v, path: p ?? undefined, note: p && !v ? L('npm は見つかりましたが、実行できませんでした', 'npm was found but could not be run') : undefined };
    })(),
    (async (): Promise<ToolStatus> => {
      const cmd = await findPython();
      if (!cmd) {
        const stub = process.platform === 'win32' && (which('python') ?? '').includes('WindowsApps');
        return {
          id: 'python',
          ok: false,
          note: stub ? L('Windows の「python」は、Microsoft Store を開くだけのダミーです。下の方法で本物を入れてください', 'The "python" on Windows is only a stub that opens the Microsoft Store. Install the real one as shown below') : undefined,
        };
      }
      const v = await version(cmd[0], [...cmd.slice(1), '--version']);
      const pip = await run(cmd[0], [...cmd.slice(1), '-m', 'pip', '--version'], { timeoutMs: 20_000 });
      return {
        id: 'python',
        ok: true,
        version: v?.replace(/^Python\s+/i, ''),
        path: cmd.join(' '),
        note: pip.code !== 0 ? L('pip が使えません (uv が入っていれば、自動で uv を使います)', 'pip is unusable (uv is used automatically if it is installed)') : undefined,
      };
    })(),
    (async (): Promise<ToolStatus> => {
      const p = which('uv');
      const v = p ? await version('uv', ['--version']) : undefined;
      return { id: 'uv', ok: !!v, version: v?.replace(/^uv\s+/i, ''), path: p ?? undefined };
    })(),
  ]);
  return { platform: process.platform, tools: [npm, py, uv] };
}
