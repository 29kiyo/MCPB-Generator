import { useState } from 'react';
import type { ApiSpec } from '../../core/apiBuilder';
import type { OpenApiOp } from '../../core/openapi';
import type { WebDiscovery, WebMcpGroup, WebPlatform } from '../../core/webImport';
import { api } from '../api';
import { Icon } from '../Icons';
import { useApp } from '../store';
import { Field, newJob, TextLog, useJobLog } from '../ui';

const joinPath = (a: string, b: string) => a.replace(/[\\/]+$/, '') + (a.includes('\\') ? '\\' : '/') + b;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';


async function uniqueDir(base: string, name: string): Promise<string> {
  let dir = joinPath(base, name);
  for (let i = 2; i < 50 && (await api.isDir(dir)); i++) dir = joinPath(base, `${name}-${i}`);
  return dir;
}

/** Web ページ (ドキュメント) から、MCP サーバーの設定や API の仕様書を探して、.mcpb のプロジェクトにする */
export default function WebSub({ workspace, openProject }: { workspace: string; openProject: (r: string) => Promise<void> }) {
  const { L, lang, guard, toast } = useApp();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [disc, setDisc] = useState<WebDiscovery | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [converted, setConverted] = useState<{ name: string; root: string; notes: string[]; warnings: string[] }[]>([]);
  const job = useJobLog();

  // OpenAPI
  const [spec, setSpec] = useState<ApiSpec | null>(null);
  const [ops, setOps] = useState<OpenApiOp[]>([]);
  const [authNote, setAuthNote] = useState<string | undefined>();
  const [sel, setSel] = useState<Set<string>>(new Set());

  const platLabel = (p: WebPlatform) => ({ win32: 'Windows (win32)', darwin: 'macOS (darwin)', linux: 'Linux (linux)', unix: 'macOS (darwin) / Linux (linux)', any: L('共通', 'All') }[p]);

  const investigate = () =>
    guard(async () => {
      setBusy(true);
      setDisc(null);
      setSpec(null);
      setConverted([]);
      try {
        const d = await api.webDiscover(url, lang);
        setDisc(d);
        setPicked(new Set((d.mcp?.groups ?? []).map((g) => g.name)));
      } finally {
        setBusy(false);
      }
    });

  const convert = () =>
    guard(async () => {
      if (!disc?.mcp) return;
      setBusy(true);
      const id = newJob();
      job.start(id);
      const done: typeof converted = [];
      try {
        for (const g of disc.mcp.groups.filter((x) => picked.has(x.name))) {
          job.push(L(`${g.name} を変換しています`, `Converting ${g.name}`));
          try {
            const r = await api.webConvert(g, workspace, disc.url, disc.title, id, lang);
            done.push({ name: g.name, root: r.root, notes: r.notes, warnings: r.warnings });
            job.push(L(`${g.name} を変換しました: ${r.root}`, `Converted ${g.name}: ${r.root}`));
          } catch (e: any) {
            job.push(L(`${g.name} の変換に失敗しました: ${e.message}`, `Failed to convert ${g.name}: ${e.message}`));
          }
        }
        setConverted(done);
        if (done.length === 1 && !done[0].warnings.length) await openProject(done[0].root);
      } finally {
        job.stop();
        setBusy(false);
      }
    });

  const loadSpec = () =>
    guard(async () => {
      if (!disc?.openapi) return;
      setBusy(true);
      try {
        const r = await api.webOpenApi(disc.openapi.specUrl, lang);
        setSpec(r.spec);
        setOps(r.ops);
        setAuthNote(r.authNote);
        // 多すぎると Claude が扱いにくくなるので、最初は先頭の 30 件だけ選んでおく
        setSel(new Set(r.ops.filter((o) => o.supported).slice(0, 30).map((o) => o.toolName)));
      } finally {
        setBusy(false);
      }
    });

  const generate = () =>
    guard(async () => {
      if (!spec) return;
      const picked2 = spec.endpoints.filter((e) => sel.has(e.toolName));
      if (!picked2.length) throw new Error(L('ツールを 1 つ以上選んでください', 'Select at least one tool'));
      const final: ApiSpec = { ...spec, endpoints: picked2, name: slug(spec.name) };
      const dir = await uniqueDir(workspace, final.name);
      await api.genApi(final, dir, lang);
      toast(L(`${picked2.length} 個のツールで、プロジェクトを生成しました`, `Generated a project with ${picked2.length} tool(s)`), 'ok');
      await openProject(dir);
    });

  const reasonTitle = (r: NonNullable<WebDiscovery['unsupported']>['reason']) =>
    ({ 'invalid-url': L('URL を確認してください', 'Check the URL'), 'fetch-failed': L('ページを取得できませんでした', 'Could not fetch the page'), 'js-rendered': L('このサイトには対応していません (JavaScript で表示するページ)', 'Unsupported site (JavaScript-rendered page)'), 'not-found': L('このサイトには対応していません', 'Unsupported site') }[r]);

  return (
    <>
      <div className="card">
        <p className="sub">
          {L(
            'ドキュメントのページの URL を入れると、次の2つを自動で探します。① ページに書かれている MCP の設定 (mcpServers の JSON)。② llms.txt から辿れる OpenAPI の仕様書 (Web API 型)。見つかったものを、.mcpb のプロジェクトにします。',
            'Enter a documentation page URL. It looks for (1) an MCP configuration (mcpServers JSON) written on the page, and (2) an OpenAPI spec reachable from llms.txt (Web API type), and turns what it finds into a .mcpb project.',
          )}
        </p>
        <div className="row">
          <input className="grow" type="text" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && url.trim() && !busy && investigate()} placeholder="https://example.com/docs/mcp-server" aria-label="URL" />
          <button className="btn primary" disabled={busy || !url.trim()} onClick={investigate}>
            <Icon name="refresh" size={14} />
            {busy && !disc ? L('調べています…', 'Checking…') : L('調べる', 'Check')}
          </button>
        </div>
        <div className="dim" style={{ marginTop: 8 }}>{L('入力できるもの: ドキュメントのページの URL、または OpenAPI / Swagger の仕様書の URL (openapi.json など)', 'You can enter a documentation page URL, or the URL of an OpenAPI / Swagger spec (openapi.json etc.)')}</div>
        <div className="dim" style={{ marginTop: 8 }}>{L('JavaScript で内容を作るタイプのページや、設定が書かれていないページには対応していません。', 'Pages that build their content with JavaScript, or pages without such configuration, are not supported.')}</div>
      </div>

      {disc?.unsupported && (
        <div className="notice err">
          <div className="grow">
            <b>{reasonTitle(disc.unsupported.reason)}</b>
            <div className="dim">{disc.unsupported.detail}</div>
            {(disc.unsupported.reason === 'not-found' || disc.unsupported.reason === 'js-rendered') && (
              <div className="dim" style={{ marginTop: 6 }}>
                {L('対応しているのは次の2種類です。', 'Two kinds are supported:')}
                <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                  <li>{L('ページ内 (または、URL の末尾に .md を付けたページ) に、"mcpServers" を含む JSON が書かれているもの', 'Pages (or the same URL with .md appended) that contain JSON with "mcpServers"')}</li>
                  <li>{L('llms.txt から、openapi.json / swagger.json / .yaml などの仕様書へリンクされているもの (仕様書の URL を直接入れても構いません)', 'Sites whose llms.txt links to an openapi.json / swagger.json / .yaml spec (you can also enter the spec URL directly)')}</li>
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {disc?.mcp && (
        <div className="card">
          <h3>{L('MCP サーバーの設定が見つかりました', 'MCP server configuration found')}{disc.title ? <span className="dim" style={{ fontWeight: 400 }}> — {disc.title}</span> : null}</h3>
          {disc.mcp.groups.length > 0 && (
            <table>
              <thead><tr><th /><th>{L('サーバー名', 'Server')}</th><th>OS</th><th>{L('起動コマンド', 'Command')}</th></tr></thead>
              <tbody>
                {disc.mcp.groups.map((g: WebMcpGroup) => (
                  <tr key={g.name}>
                    <td><input type="checkbox" checked={picked.has(g.name)} onChange={(e) => { const n = new Set(picked); e.target.checked ? n.add(g.name) : n.delete(g.name); setPicked(n); }} aria-label={g.name} /></td>
                    <td><b>{g.name}</b></td>
                    <td><div className="chips">{g.variants.map((v) => <span key={v.platform} className="badge info">{platLabel(v.platform)}</span>)}</div></td>
                    <td className="mono" style={{ wordBreak: 'break-all' }}>
                      {g.variants.map((v) => (
                        <div key={v.platform}>{g.variants.length > 1 && <span className="dim">{platLabel(v.platform)}: </span>}{[v.command, ...v.args].join(' ')}{v.placeholder && <span className="badge warn" style={{ marginLeft: 6 }}>{L('要編集', 'edit needed')}</span>}</div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {disc.mcp.skipped.length > 0 && <div className="dim" style={{ marginTop: 8 }}>{disc.mcp.skipped.map((s) => `${s.name}: ${s.reason}`).join(' / ')}</div>}
          <div className="dim" style={{ marginTop: 8 }}>{L('OS ごとに起動コマンドが違う設定は、1つの .mcpb にまとめて、OS ごとに振り分けます。アプリ本体 の実行ファイルを起動する設定の場合、アプリは .mcpb に含まれません。', 'Per-OS commands are combined into one .mcpb and dispatched per OS. If the command launches an installed app, the app itself is not included.')}</div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" disabled={busy || !picked.size} onClick={convert}>{L('選んだ設定からプロジェクトを作成', 'Create projects from the selection')}</button>
          </div>
        </div>
      )}

      {(job.lines.length > 0 || converted.length > 0) && (
        <div className="card">
          <TextLog lines={job.lines} height={110} />
          {converted.map((c) => (
            <div key={c.root} style={{ marginTop: 10 }}>
              <div className="row"><b>{c.name}</b><div className="grow" /><button className="btn small primary" onClick={() => openProject(c.root)}>{L('開く', 'Open')}</button></div>
              {[...c.notes, ...c.warnings].map((n, i) => <div key={i} className="dim">• {n}</div>)}
            </div>
          ))}
        </div>
      )}

      {disc?.openapi && (
        <div className="card">
          <h3>{L('API の仕様書 (OpenAPI) が見つかりました', 'An API spec (OpenAPI) was found')}</h3>
          <div className="kv">
            <div>{L('名前', 'Name')}</div><div>{disc.openapi.title} <span className="dim">v{disc.openapi.version}</span></div>
            <div>{L('エンドポイント数', 'Operations')}</div><div>{disc.openapi.operations}</div>
            <div>{L('仕様書の場所', 'Spec URL')}</div><div className="mono" style={{ wordBreak: 'break-all' }}>{disc.openapi.specUrl}</div>
            <div>{L('見つけた方法', 'Found via')}</div><div>{disc.openapi.via === 'llms.txt' ? <>llms.txt <span className="mono dim">({disc.openapi.llmsUrl})</span></> : disc.openapi.via === 'direct' ? L('入力した URL そのもの', 'the URL you entered') : L('ページ内のリンク', 'a link on the page')}</div>
          </div>
          {!spec && <div className="row" style={{ marginTop: 10 }}><button className="btn primary" disabled={busy} onClick={loadSpec}>{L('ツールを選ぶ', 'Choose tools')}</button></div>}
        </div>
      )}

      {spec && (
        <div className="card">
          <h3>{L('ツールにするエンドポイントを選ぶ', 'Choose which endpoints become tools')}</h3>
          <div className="grid2">
            <Field label={L('ベース URL', 'Base URL')}><input type="text" value={spec.baseUrl} onChange={(e) => setSpec({ ...spec, baseUrl: e.target.value })} /></Field>
            <Field label={L('作者', 'Author')}><input type="text" value={spec.author} onChange={(e) => setSpec({ ...spec, author: e.target.value })} /></Field>
          </div>
          <div className="dim" style={{ margin: '8px 0' }}>
            {L('認証:', 'Auth:')} <b>{spec.auth.type}</b>{spec.auth.headerName ? ` (${spec.auth.headerName})` : spec.auth.queryName ? ` (${spec.auth.queryName})` : ''}
            {authNote && <> — {authNote}</>}
            {L(' トークンは、インストール時に入力する機密項目になります。', ' The token is entered at install time as a sensitive setting.')}
          </div>
          <div className="row" style={{ marginBottom: 6 }}>
            <button className="btn small" onClick={() => setSel(new Set(ops.filter((o) => o.supported).map((o) => o.toolName)))}>{L('すべて選択', 'Select all')}</button>
            <button className="btn small" onClick={() => setSel(new Set())}>{L('すべて解除', 'Select none')}</button>
            <span className="dim">{L(`${sel.size} 個を選択中`, `${sel.size} selected`)}{sel.size > 50 ? L(' (ツールが多いと、Claude が選びにくくなります)', ' (many tools make it harder for Claude to choose)') : ''}</span>
          </div>
          <div className="scroll-sm" style={{ maxHeight: 360 }}>
            <table>
              <tbody>
                {ops.map((o) => (
                  <tr key={o.toolName} style={{ opacity: o.supported ? 1 : 0.5 }}>
                    <td style={{ width: 28 }}><input type="checkbox" disabled={!o.supported} checked={sel.has(o.toolName)} onChange={(e) => { const n = new Set(sel); e.target.checked ? n.add(o.toolName) : n.delete(o.toolName); setSel(n); }} aria-label={o.toolName} /></td>
                    <td style={{ width: 70 }}><span className="badge">{o.method}</span></td>
                    <td className="mono" style={{ wordBreak: 'break-all' }}>{o.path}</td>
                    <td>{o.supported ? o.summary : <span className="dim">{o.reason}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" disabled={!sel.size} onClick={generate}>{L('プロジェクトを生成して開く', 'Generate the project and open it')}</button>
            <span className="dim">{L('出力先:', 'Output:')} <span className="mono">{joinPath(workspace, slug(spec.name))}</span></span>
          </div>
        </div>
      )}
    </>
  );
}
