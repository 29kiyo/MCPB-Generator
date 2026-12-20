// 起動時間の計測 (npm run bench -- "<exe のパス>" 4 --keep)
//   node scripts/bench-startup.mjs <exe> <回数> [--keep] [--cwd=DIR] [--arg=X]... [--env=K=V]...
// --keep: ユーザーデータ用フォルダを回をまたいで使い回す (実際の利用に近い。V8 のコンパイルキャッシュも効く)
// 起動 (エクスプローラー経由) から、画面の上部バーが描画されるまでの時間と、メイン側の各段階の時間を出す
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const args = process.argv.slice(2);
const exe = args[0];
const runs = Number(args[1] ?? 3);
const keep = args.includes('--keep');
const cwd = args.find((a) => a.startsWith('--cwd='))?.slice(6);
const extra = args.filter((a) => a.startsWith('--arg=')).map((a) => a.slice(6));
const envs = args.filter((a) => a.startsWith('--env=')).map((a) => a.slice(6));
const port = 9351;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const killAll = () => spawnSync('powershell', ['-NoProfile', '-Command', "Get-Process | Where-Object { $_.ProcessName -like 'MCPB*' -or $_.ProcessName -eq 'electron' } | Stop-Process -Force -ErrorAction SilentlyContinue"]);
const sharedUd = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpbgen-bench-ud-'));

async function once() {
  killAll();
  await sleep(1500);
  const ud = keep ? sharedUd : fs.mkdtempSync(path.join(os.tmpdir(), 'mcpbgen-bench-'));
  const traceFile = path.join(os.tmpdir(), 'mcpbgen-trace.txt');
  try { fs.rmSync(traceFile); } catch {}
  const bat = path.join(os.tmpdir(), 'mcpbgen-bench.bat');
  const lines = ['@echo off', ...envs.map((e) => `set ${e}`), `set MCPBGEN_TRACE_FILE=${traceFile}`];
  if (cwd) lines.push(`cd /d "${cwd}"`);
  lines.push(`start "" "${exe}" ${extra.join(' ')} --remote-debugging-port=${port} --user-data-dir="${ud}"`);
  fs.writeFileSync(bat, lines.join('\r\n') + '\r\n');
  const t0 = Date.now();
  spawnSync('explorer.exe', [bat]);
  let tPage = null, tUi = null, ws = null;
  while (Date.now() - t0 < 90000) {
    await sleep(40);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (!page) continue;
      tPage ??= Date.now() - t0;
      ws ??= new WebSocket(page.webSocketDebuggerUrl);
      if (ws.readyState !== 1) continue;
      const res = await new Promise((resolve) => {
        const id = Math.floor(Math.random() * 1e9);
        const h = (ev) => { const m = JSON.parse(ev.data); if (m.id === id) { ws.removeEventListener('message', h); resolve(m.result?.result?.value); } };
        ws.addEventListener('message', h);
        ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: "!!document.querySelector('.topbar')", returnByValue: true } }));
      });
      if (res === true) { tUi = Date.now() - t0; break; }
    } catch {}
  }
  await sleep(300);
  let trace = '';
  try { trace = fs.readFileSync(traceFile, 'utf8').trim().split('\n').map((l) => l.replace('[trace] ', '')).join(' | '); } catch {}
  try { ws?.close(); } catch {}
  killAll();
  if (!keep) try { fs.rmSync(ud, { recursive: true, force: true }); } catch {}
  return { tPage, tUi, trace };
}

const results = [];
for (let i = 0; i < runs; i++) {
  const r = await once();
  results.push(r);
  console.log(`  run ${i + 1}: window ${r.tPage} ms / UI ${r.tUi} ms   ${r.trace}`);
}
try { fs.rmSync(sharedUd, { recursive: true, force: true }); } catch {}
const med = (a) => a.filter((x) => x != null).sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log(`  -> median: window ${med(results.map((r) => r.tPage))} ms / UI ${med(results.map((r) => r.tUi))} ms`);
