// Inno Setup でインストーラーとポータブル版を作る (ローカル用)。事前に `npm run dist` で release/win-unpacked を作っておく。
// 使い方: npm run installer   /  ISCC_PATH 環境変数で ISCC.exe の場所を指定することもできる
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
// "Inno Setup 6" / "Inno Setup 7" など、バージョンに依らず探す
const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
const found = roots.flatMap((r) => {
  try {
    return fs.readdirSync(r).filter((n) => /^Inno Setup/i.test(n)).map((n) => path.join(r, n, 'ISCC.exe'));
  } catch {
    return [];
  }
});
const candidates = [process.env.ISCC_PATH, ...found.sort().reverse()].filter(Boolean);
const iscc = candidates.find((p) => fs.existsSync(p));
if (!iscc) {
  console.error('ISCC.exe (Inno Setup) が見つかりません。Inno Setup をインストールするか、ISCC_PATH を設定してください。');
  process.exit(1);
}
if (!fs.existsSync(path.join(root, 'release', 'win-unpacked'))) {
  console.error('release\\win-unpacked がありません。先に npm run dist を実行してください。');
  process.exit(1);
}
for (const script of ['mcpb-generator.iss', 'mcpb-generator-portable.iss']) {
  console.log(`\n=== ${script} ===`);
  const r = spawnSync(iscc, [`/DMyAppVersion=${pkg.version}`, path.join(root, 'installer', script)], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
