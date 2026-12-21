import { useEffect, useMemo, useRef, useState } from 'react';
import type { LogEntry, TestResult } from '../../core/types';
import { api } from '../api';
import { useApp } from '../store';
import { Icon } from '../Icons';
import { Field, HelpLink } from '../ui';
import { LogDiagCard } from './Extras';
import { setIn } from './ProjectPanel';

export default function TestPanel() {
  const { L, lang, project, setManifest, guard, toast, dirty, saveManifest, setTestStatus } = useApp();
  const m = project?.manifest ?? null;
  const [values, setValues] = useState<Record<string, any>>({});
  const [strict, setStrict] = useState(true);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [filter, setFilter] = useState<'all' | LogEntry['dir']>('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => api.onTestLog((e) => setLogs((l) => [...l, e].slice(-3000))), []);
  useEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [logs]);

  const shown = useMemo(
    () => logs.map((e, i) => ({ e, i })).filter(({ e }) => (filter === 'all' || e.dir === filter) && (!query || e.text.toLowerCase().includes(query.toLowerCase()))),
    [logs, filter, query],
  );

  if (!project) return null;
  if (!m) return <div className="panel"><div className="empty">{L('先に manifest を生成してください', 'Generate a manifest first')}</div></div>;
  const uc: Record<string, any> = m.user_config ?? {};

  const run = () =>
    guard(async () => {
      if (dirty) await saveManifest();
      setRunning(true);
      setLogs([]);
      setResult(null);
      setExpanded(new Set());
      try {
        const r = await api.test(project.root, m, values, strict, lang);
        setResult(r);
        setTestStatus(r.ok ? 'ok' : 'fail');
      } finally {
        setRunning(false);
      }
    });

  const pretty = (t: string) => {
    try {
      return JSON.stringify(JSON.parse(t), null, 2);
    } catch {
      return t;
    }
  };

  return (
    <div className="panel">
      <div className="row"><h2 className="grow">{L('事前テスト (ヘルスチェック)', 'Pre-flight test (health check)')}</h2><HelpLink topic="test" /></div>
      <p className="sub">{L('.mcpb を作る前に、Claude Desktop と同じ環境変数・パス展開でサーバーを仮起動し、MCP の initialize / tools/list が正しく返るか確認します。', 'Launches the server with the same env/path expansion as Claude Desktop and verifies initialize / tools/list before packaging.')}</p>

      {Object.keys(uc).length > 0 && (
        <div className="card">
          <h3>{L('テスト用の設定値', 'Test values')}</h3>
          <div className="dim" style={{ marginBottom: 8 }}>{L('インストール時に入力される項目の代わりです。ここでの値は保存されません。', 'Stand-ins for install-time settings. Not saved anywhere.')}</div>
          <div className="grid2">
            {Object.entries(uc).map(([k, f]) => (
              <Field key={k} label={<>{f.title ?? k} {f.required && <span style={{ color: 'var(--err)' }}>*</span>} {f.sensitive && <span className="badge"><Icon name="lock" size={11} /> {L('機密', 'secret')}</span>}</>} hint={f.description}>
                {f.type === 'boolean' ? (
                  <select value={String(values[k] ?? f.default ?? '')} onChange={(e) => setValues({ ...values, [k]: e.target.value === '' ? undefined : e.target.value === 'true' })}><option value="">—</option><option value="true">true</option><option value="false">false</option></select>
                ) : f.type === 'directory' || f.type === 'file' ? (
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <input type="text" value={values[k] ?? ''} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
                    <button className="btn small" onClick={() => guard(async () => { const p = f.type === 'directory' ? await api.pickFolder() : await api.pickFile(); if (p) setValues({ ...values, [k]: p }); })}>…</button>
                  </div>
                ) : (
                  <input type={f.sensitive ? 'password' : f.type === 'number' ? 'number' : 'text'} placeholder={f.default !== undefined ? String(f.default) : ''} value={values[k] ?? ''} onChange={(e) => setValues({ ...values, [k]: f.type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value })} />
                )}
              </Field>
            ))}
          </div>
        </div>
      )}

      <div className="row" style={{ marginBottom: 14 }}>
        <button className="btn primary" disabled={running} onClick={run}>{running ? L('テスト中…', 'Testing…') : <><Icon name="play" size={14} />{L('テスト実行', 'Run test')}</>}</button>
        <label className="check"><input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} />{L('環境を最小限にする (配布先に近い状態で試す)', 'Minimal environment (closer to a user machine)')}</label>
      </div>

      {result && (
        <div className="card">
          <div className="row">
            <span className={`badge ${result.ok ? 'ok' : 'err'}`}>{result.ok ? L('成功', 'PASS') : L('失敗', 'FAIL')}</span>
            <span>{result.serverInfo?.name} {result.serverInfo?.version}</span>
            <span className="dim">{result.durationMs} ms / protocol {result.protocolVersion ?? '-'}</span>
            <div className="grow" />
            <button className="btn small" onClick={() => {
              let t = [`${result.ok ? 'PASS' : 'FAIL'} era=${result.era} (${result.eraDetail})`, result.command, result.error ?? '', ...result.hints, ...logs.map((l) => `${l.dir} ${l.text}`)].join('\n');
              for (const [k, f] of Object.entries(uc)) { const v = String(values[k] ?? f.default ?? ''); if (f.sensitive && v) t = t.split(v).join('***').split(JSON.stringify(v).slice(1, -1)).join('***'); }
              t = t.replace(/(Bearer\s+|(?:api[_-]?key|token|secret|password)["']?\s*[=:]\s*["']?)[^\s"',&]+/gi, '$1***');
              guard(async () => { await navigator.clipboard.writeText(t); toast(L('結果をコピーしました (秘密の値は伏せています。貼る前に確認してください)', 'Copied with secrets masked; please check before sharing'), 'ok'); });
            }}>{L('結果をコピー', 'Copy result')}</button>
            {result.ok && <button className="btn small" onClick={() => { setManifest({ ...setIn(m, ['tools'], result.tools.map((t) => ({ name: t.name, ...(t.description ? { description: t.description.split('\n')[0].slice(0, 200) } : {}) }))), tools_generated: undefined } as any); toast(L('tools を manifest に反映しました (保存を忘れずに)', 'tools written to manifest (remember to save)'), 'ok'); }}>{L('ツール一覧を manifest に反映', 'Write tools to manifest')}</button>}
          </div>
          {result.error && <div style={{ color: 'var(--err)', marginTop: 8 }}>{result.error}</div>}
          {result.hints.map((h, i) => <div key={i} className="issue warn"><span className="dot" />{h}</div>)}
          {result.ok && (
            <table style={{ marginTop: 10 }}>
              <thead><tr><th>{L('ツール', 'Tool')}</th><th>{L('説明', 'Description')}</th></tr></thead>
              <tbody>{result.tools.map((t) => <tr key={t.name}><td className="mono">{t.name}</td><td className="dim">{(t.description ?? '').split('\n')[0].slice(0, 160)}</td></tr>)}</tbody>
            </table>
          )}
          {result.era && <div className="dim" style={{ marginTop: 6 }}>{L('プロトコル判定', 'Protocol era')}: {result.era === 'failed' ? L('両方失敗', 'both failed') : result.era}（{result.eraDetail}）</div>}
      {result.ok && <div className="dim" style={{ marginTop: 6 }}>{L(`${result.tools.length} ツール / ${result.promptCount} プロンプト / ${result.resourceCount} リソース`, `${result.tools.length} tools / ${result.promptCount} prompts / ${result.resourceCount} resources`)}</div>}
        </div>
      )}

      <div className="card">
        <div className="row" style={{ marginBottom: 8 }}>
          <h3 className="grow" style={{ margin: 0 }}>{L('通信ログ (JSON-RPC)', 'Traffic log (JSON-RPC)')}</h3>
          <select value={filter} onChange={(e) => setFilter(e.target.value as any)} style={{ width: 130 }}>
            <option value="all">{L('すべて', 'All')}</option><option value="out">→ {L('送信', 'sent')}</option><option value="in">← {L('受信', 'received')}</option><option value="err">stderr</option><option value="sys">system</option>
          </select>
          <input type="text" placeholder={L('検索', 'Search')} value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: 160 }} />
          <button className="btn small" onClick={() => navigator.clipboard.writeText(logs.map((l) => `${l.dir} ${l.text}`).join('\n'))}>{L('コピー', 'Copy')}</button>
        </div>
        <div className="log" ref={boxRef} style={{ height: 340 }}>
          {shown.length === 0 && <span className="dim">—</span>}
          {shown.map(({ e, i }) => (
            <div key={i} className={`l ${e.dir}`} style={{ cursor: e.dir === 'in' || e.dir === 'out' ? 'pointer' : 'default' }} onClick={() => { const n = new Set(expanded); n.has(i) ? n.delete(i) : n.add(i); setExpanded(n); }}>
              <span className="t">{(e.t / 1000).toFixed(2)}s</span>
              <b>{e.dir === 'out' ? '→' : e.dir === 'in' ? '←' : e.dir === 'err' ? '!' : '·'}</b> {expanded.has(i) ? <pre style={{ margin: '2px 0 4px 40px' }}>{pretty(e.text)}</pre> : e.text.slice(0, 400)}
            </div>
          ))}
        </div>
      </div>
      <LogDiagCard L={L} lang={lang} />
    </div>
  );
}
