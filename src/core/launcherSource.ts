/** 元の設定 (uvx / cmd.exe / アプリ付属の実行ファイルなど) をそのまま起動するランチャー (生成される server/launcher.js の中身) */
export const LAUNCHER_SOURCE = String.raw`'use strict';
// 元の設定 (uvx / cmd.exe / アプリ付属の実行ファイルなど) をそのまま起動するランチャー。
// 配布先の PC に、そのコマンドやアプリが入っている必要があります。
// %NAME% 形式の環境変数と、先頭の ~ (ホームフォルダ) は、起動時に展開します。
const { spawn } = require('child_process');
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
const child = win ? spawn([q(cmd)].concat(rest.map(q)).join(' '), [], { stdio: 'inherit', shell: true }) : spawn(cmd, rest, { stdio: 'inherit' });
child.on('exit', (c) => process.exit(c == null ? 0 : c));
child.on('error', (e) => { console.error('launcher: ' + e.message); process.exit(1); });
`;
