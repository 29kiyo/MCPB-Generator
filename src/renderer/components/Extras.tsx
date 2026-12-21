import { useState } from 'react';
import { diagnoseLog, type LogDiag } from '../../core/logdiag';
import { fmtSize } from '../ui';

type T = (ja: string, en: string) => string;

export function LogDiagCard({ L, lang }: { L: T; lang: 'ja' | 'en' }) {
  const [d, setD] = useState<LogDiag | null>(null);
  return (
    <div className="card">
      <h3>{L('Claude Desktop のログ診断', 'Claude Desktop log check')}</h3>
      <input type="file" accept=".log,.txt" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then((t) => setD(diagnoseLog(t, lang))); }} />
      {d && (
        <div style={{ marginTop: 8 }}>
          {d.causes.length === 0 && <div className="dim">{L('既知の原因は見つかりませんでした', 'No known cause found')}</div>}
          {d.causes.map((c) => <div key={c} className="issue warn"><span className="dot" />{c}</div>)}
          <pre className="mono" style={{ whiteSpace: 'pre-wrap' }}>{[...d.commands, ...d.errors].join('\n')}</pre>
        </div>
      )}
    </div>
  );
}

export function LaunchCard({ L, manifest }: { L: T; manifest: any }) {
  const mc = manifest.server?.mcp_config ?? {};
  const list: string[] = manifest.compatibility?.platforms ?? ['win32', 'darwin', 'linux'];
  return (
    <div className="card">
      <h3>{L('起動方法', 'How it launches')}</h3>
      <table><tbody>{list.map((p) => {
        const o = mc.platform_overrides?.[p] ?? {};
        const args: string[] = o.args ?? mc.args ?? [];
        const via = args.some((a) => a.endsWith('server/launcher.js'));
        return <tr key={p}><td>{({ win32: 'Windows', darwin: 'macOS', linux: 'Linux' } as Record<string, string>)[p] ?? p} ({p})</td><td><span className="badge">{via ? L('ランチャー経由', 'via launcher') : L('直接起動', 'direct')}</span></td><td className="mono">{[o.command ?? mc.command, ...args].join(' ')}</td></tr>;
      })}</tbody></table>
    </div>
  );
}

export function FileList({ L, files, onExclude }: { L: T; files: { path: string; bytes: number }[]; onExclude: (f: string[]) => void }) {
  const [sel, setSel] = useState<string[]>([]);
  return (
    <details style={{ marginTop: 14 }}>
      <summary>{L('同梱ファイルの確認', 'Files to be packed')} ({files.length})</summary>
      <div style={{ maxHeight: 260, overflow: 'auto' }}>
        {files.map((f) => (
          <label key={f.path} className="check" style={{ display: 'flex' }}>
            <input type="checkbox" disabled={f.path === 'manifest.json'} checked={sel.includes(f.path)} onChange={(e) => setSel(e.target.checked ? [...sel, f.path] : sel.filter((x) => x !== f.path))} />
            <span className="mono">{f.path}</span><span className="dim">{fmtSize(f.bytes)}</span>
          </label>
        ))}
      </div>
      <button className="btn small" disabled={!sel.length} onClick={() => { onExclude(sel); setSel([]); }}>{L('選んだファイルを除外', 'Exclude selected')}</button>
    </details>
  );
}
