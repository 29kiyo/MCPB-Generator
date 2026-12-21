/** 元の設定 (uvx / アプリ付属の実行ファイルなど) をそのまま起動するランチャー (生成される server/launcher.js の中身) */
export const LAUNCHER_SOURCE = String.raw`'use strict';
// 元の設定 (uvx / アプリ付属の実行ファイルなど) をそのまま起動するランチャー。
// 配布先の PC に、そのコマンドやアプリが入っている必要があります。
// %NAME% 形式の環境変数と、先頭の ~ (ホームフォルダ) は、起動時に展開します。
// 標準入出力は、ファイルの引き継ぎではなく、パイプでつなぎ直します。
// (実行環境によっては、引き継いだ標準入力がすぐ閉じてしまい、サーバーが何も言わずに終了してしまうため)
const { spawn, spawnSync } = require('child_process');
const os = require('os');
const expand = (s) =>
  String(s)
    .replace(/%([^%\s]+)%/g, (m, k) => (process.env[k] !== undefined ? process.env[k] : m))
    .replace(/^~(?=$|[\\/])/, os.homedir());
const argv = process.argv.slice(2).map(expand);
const cmd = argv[0];
const rest = argv.slice(1);
if (!cmd) { console.error('launcher: no command'); process.exit(2); }
const win = process.platform === 'win32';
const q = (a) => (/[\s"&|<>^]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a);
// Electron を Node として動かす印は、子プロセスに引き継がない
const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
delete env.ELECTRON_NO_ATTACH_CONSOLE;
const opts = { stdio: ['pipe', 'pipe', 'pipe'], env: env, windowsHide: true };
const child = win ? spawn([q(cmd)].concat(rest.map(q)).join(' '), [], Object.assign({ shell: true }, opts)) : spawn(cmd, rest, opts);
process.stdin.pipe(child.stdin);
child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);
child.stdin.on('error', () => {});
process.stdin.on('end', () => { try { child.stdin.end(); } catch (e) {} });
const killTree = () => {
  if (child.exitCode !== null || child.signalCode) return;
  try {
    if (win && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else child.kill();
  } catch (e) {}
};
process.on('exit', killTree);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0));
child.on('close', (c) => process.exit(c == null ? 0 : c));
child.on('error', (e) => { console.error('launcher: ' + e.message); process.exit(1); });
`;
