import { useEffect, useState } from 'react';
import type { ApiEndpoint, ApiParam, ApiPrompt, ApiSpec, WebhookDef } from '../../core/apiBuilder';
import { api, type ClaudeServerEntry, type ReleaseAsset } from '../api';
import WebSub from './WebSub';
import { useApp } from '../store';
import { Icon } from '../Icons';
import { basename, DropArea, DropZone, Field, fmtSize, HelpLink, newJob, TextLog, useJobLog } from '../ui';

type Sub = 'open' | 'api' | 'config' | 'web' | 'github' | 'mcpb';

const joinPath = (a: string, b: string) => a.replace(/[\\/]+$/, '') + (a.includes('\\') ? '\\' : '/') + b;
const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';

export default function CreatePanel() {
  const { L, settings, openProject, guard, toast } = useApp();
  const [sub, setSub] = useState<Sub>('open');
  // 画面にドロップされたファイル。種類に応じて、該当のタブで取り込む
  const [dropped, setDropped] = useState<{ kind: 'config'; text: string; n: number } | { kind: 'mcpb'; path: string; n: number } | null>(null);
  const onDrop = (paths: string[]) =>
    guard(async () => {
      const p = paths[0];
      if (/\.json$/i.test(p)) {
        const r = await api.read(dirOf(p), basename(p));
        if (r.binary || r.tooLarge) throw new Error(L('このファイルは読み込めません', 'This file cannot be read'));
        setSub('config');
        setDropped({ kind: 'config', text: r.content, n: Date.now() });
      } else if (/\.(mcpb|dxt)$/i.test(p)) {
        setSub('mcpb');
        setDropped({ kind: 'mcpb', path: p, n: Date.now() });
      } else if (await api.isDir(p)) {
        await openProject(p);
      } else {
        toast(L('対応していないファイルです (フォルダ、.json、.mcpb をドロップしてください)', 'Unsupported file (drop a folder, a .json or a .mcpb)'));
      }
    });
  const tabs: [Sub, string][] = [
    ['open', L('フォルダを開く', 'Open folder')],
    ['api', L('API から作る', 'From API')],
    ['config', L('Claude 設定JSON から', 'From Claude config')],
    ['web', L('Web ページから', 'From a web page')],
    ['github', L('GitHub から', 'From GitHub')],
    ['mcpb', L('既存の .mcpb', 'Existing .mcpb')],
  ];
  return (
    <div className="panel">
      <DropArea onFiles={onDrop} hint={L('ここにドロップ: フォルダ / claude_desktop_config.json / .mcpb', 'Drop here: a folder / claude_desktop_config.json / a .mcpb')}>
      <div className="row"><h2 className="grow">{L('プロジェクトを開く / 作る', 'Open or create a project')}</h2><HelpLink topic="create" /></div>
      <p className="sub">{L('すでに手元にある MCP サーバーのフォルダを開くか、API・設定JSON・GitHub・既存の .mcpb から始められます。', 'Open an existing MCP server folder, or start from an API, a config JSON, GitHub, or an existing .mcpb.')}</p>
      <div className="tabs">
        {tabs.map(([k, label]) => (
          <button key={k} className={sub === k ? 'active' : ''} onClick={() => setSub(k)}>
            {label}
          </button>
        ))}
      </div>
      {sub === 'open' && <OpenSub />}
      {sub === 'api' && <ApiSub workspace={settings?.workspace ?? ''} openProject={openProject} />}
      {sub === 'config' && <ConfigSub workspace={settings?.workspace ?? ''} openProject={openProject} dropped={dropped?.kind === 'config' ? dropped : null} />}
      {sub === 'web' && <WebSub workspace={settings?.workspace ?? ''} openProject={openProject} />}
      {sub === 'github' && <GithubSub workspace={settings?.workspace ?? ''} openProject={openProject} />}
      {sub === 'mcpb' && <McpbSub workspace={settings?.workspace ?? ''} openProject={openProject} dropped={dropped?.kind === 'mcpb' ? dropped : null} />}
      </DropArea>
    </div>
  );
}

// ---------------------------------------------------------------- open
function OpenSub() {
  const { L, lang, settings, project, openProject, closeProject, guard, toast, refreshSettings } = useApp();
  const recent = settings?.recent ?? [];
  const [status, setStatus] = useState<Record<string, { exists: boolean; hasManifest: boolean }>>({});
  const key = recent.join('|');
  useEffect(() => {
    if (!recent.length) {
      setStatus({});
      return;
    }
    api.recentStatus(recent).then((list) => setStatus(Object.fromEntries(list.map((x) => [x.path, x])))).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const removeFromList = (p: string) =>
    guard(async () => {
      await api.removeRecent(p);
      await refreshSettings();
    });
  // フォルダごと削除 (ごみ箱へ)。確認ダイアログはアプリ側 (メイン) で出す
  const trash = (p: string) =>
    guard(async () => {
      const r = await api.trashProject(p, lang);
      if (r.cancelled) return;
      if (project?.root === p) closeProject();
      await refreshSettings();
      toast(r.trashed ? L('フォルダをごみ箱に移動しました', 'Moved the folder to the Recycle Bin') : L('フォルダが見つからなかったため、一覧から外しました', 'The folder was not found, so it was removed from the list'), 'ok');
    });

  return (
    <>
      <div className="card">
        <div className="row">
          <button
            className="btn primary"
            onClick={() =>
              guard(async () => {
                const dir = await api.pickFolder(L('MCP サーバーのフォルダを選択', 'Select the MCP server folder'));
                if (dir) await openProject(dir);
              })
            }
          >
            <Icon name="folder" size={15} />
            {L('フォルダを選んで開く…', 'Choose folder…')}
          </button>
          <span className="dim">{L('フォルダをこの画面にドラッグ＆ドロップして開くこともできます。', 'You can also drop a folder onto this screen.')}</span>
        </div>
      </div>
      <div className="card">
        <h3>{L('最近のプロジェクト', 'Recent projects')}</h3>
        {recent.length ? (
          <table>
            <tbody>
              {recent.map((p) => {
                const st = status[p];
                const missing = !!st && !st.exists;
                return (
                  <tr key={p}>
                    <td>
                      <div>
                        <b>{p.split(/[\\/]/).filter(Boolean).pop()}</b>{' '}
                        {project?.root === p && <span className="badge info">{L('開いています', 'open')}</span>}{' '}
                        {missing && <span className="badge err">{L('見つかりません', 'not found')}</span>}
                      </div>
                      <div className="mono dim" style={{ wordBreak: 'break-all' }}>{p}</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button className="btn small" disabled={missing} onClick={() => openProject(p)}>{L('開く', 'Open')}</button>{' '}
                      <button className="icon" disabled={missing} title={L('エクスプローラーでフォルダを開く', 'Show the folder in the file manager')} aria-label={L('エクスプローラーでフォルダを開く', 'Show the folder in the file manager')} onClick={() => guard(() => api.openPath(p))}>
                        <Icon name="folder" size={16} />
                      </button>
                      <button className="icon" title={L('一覧から外す (フォルダは残ります)', 'Remove from this list (the folder stays)')} aria-label={L('一覧から外す', 'Remove from this list')} onClick={() => removeFromList(p)}>
                        <Icon name="x" size={16} />
                      </button>
                      <button className="icon danger" title={L('フォルダを削除… (ごみ箱へ移動。実行前に確認します)', 'Delete the folder… (moves it to the Recycle Bin; asks first)')} aria-label={L('フォルダを削除', 'Delete the folder')} onClick={() => trash(p)}>
                        <Icon name="trash" size={16} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="dim">{L('まだありません', 'None yet')}</div>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- api
const emptyEndpoint = (): ApiEndpoint => ({ toolName: '', description: '', method: 'GET', path: '/', params: [] });
const emptyWebhook = (): WebhookDef => ({ toolName: '', description: '', method: 'POST', bodyTemplate: '{"text": "{{message}}"}', params: [{ name: 'message', type: 'string', required: true, description: '' }] });

function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

function ApiSub({ workspace, openProject }: { workspace: string; openProject: (r: string) => Promise<void> }) {
  const { L, lang, guard, toast } = useApp();
  const [spec, setSpec] = useState<ApiSpec>({
    name: 'my-api',
    displayName: '',
    description: '',
    version: '0.1.0',
    author: '',
    baseUrl: 'https://api.example.com',
    auth: { type: 'bearer' },
    endpoints: [{ toolName: 'list_items', description: L('アイテム一覧を取得', 'List items'), method: 'GET', path: '/v1/items', params: [{ name: 'limit', in: 'query', type: 'number', description: '', required: false }] }],
    webhooks: [],
    prompts: [],
  });
  const [headersText, setHeadersText] = useState('');
  const set = (p: Partial<ApiSpec>) => setSpec((s) => ({ ...s, ...p }));
  const setEp = (i: number, p: Partial<ApiEndpoint>) => set({ endpoints: spec.endpoints.map((e, k) => (k === i ? { ...e, ...p } : e)) });
  const setParam = (i: number, j: number, p: Partial<ApiParam>) => setEp(i, { params: spec.endpoints[i].params.map((x, k) => (k === j ? { ...x, ...p } : x)) });
  const setWh = (i: number, p: Partial<WebhookDef>) => set({ webhooks: spec.webhooks.map((e, k) => (k === i ? { ...e, ...p } : e)) });
  const setPr = (i: number, p: Partial<ApiPrompt>) => set({ prompts: spec.prompts.map((e, k) => (k === i ? { ...e, ...p } : e)) });

  const generate = () =>
    guard(async () => {
      if (!spec.name.trim()) throw new Error(L('名前を入力してください', 'Enter a name'));
      if (!spec.endpoints.length && !spec.webhooks.length) throw new Error(L('エンドポイントか Webhook を 1 つ以上追加してください', 'Add at least one endpoint or webhook'));
      for (const e of spec.endpoints) if (!e.toolName.trim()) throw new Error(L('ツール名が空のエンドポイントがあります', 'An endpoint has no tool name'));
      for (const w of spec.webhooks) if (!w.toolName.trim()) throw new Error(L('ツール名が空の Webhook があります', 'A webhook has no tool name'));
      const finalSpec: ApiSpec = {
        ...spec,
        name: slug(spec.name),
        description: spec.description || L(`${spec.name} の API を Claude から使うための MCP サーバー`, `MCP server for the ${spec.name} API`),
        extraHeaders: parseHeaders(headersText),
      };
      const out = joinPath(workspace, finalSpec.name);
      await api.genApi(finalSpec, out, lang);
      toast(L('プロジェクトを生成しました', 'Project generated'), 'ok');
      await openProject(out);
    });

  return (
    <>
      <div className="card">
        <h3>{L('基本情報', 'Basics')}</h3>
        <div className="grid3">
          <Field label={L('名前 (英小文字)', 'Name (lowercase)')}><input type="text" value={spec.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label={L('表示名', 'Display name')}><input type="text" value={spec.displayName} onChange={(e) => set({ displayName: e.target.value })} /></Field>
          <Field label={L('バージョン', 'Version')}><input type="text" value={spec.version} onChange={(e) => set({ version: e.target.value })} /></Field>
          <Field label={L('作者', 'Author')}><input type="text" value={spec.author} onChange={(e) => set({ author: e.target.value })} /></Field>
          <Field label={L('API ベース URL (既定値)', 'API base URL (default)')} hint={L('インストール時に変更もできます', 'Can be changed at install time')}><input type="text" value={spec.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} /></Field>
          <Field label={L('説明', 'Description')}><input type="text" value={spec.description} onChange={(e) => set({ description: e.target.value })} /></Field>
        </div>
      </div>

      <div className="card">
        <h3>{L('認証', 'Authentication')}</h3>
        <div className="grid3">
          <Field label={L('方式', 'Type')}>
            <select value={spec.auth.type} onChange={(e) => set({ auth: { ...spec.auth, type: e.target.value as any } })}>
              <option value="none">{L('なし', 'None')}</option>
              <option value="bearer">Bearer token</option>
              <option value="header">{L('カスタムヘッダー', 'Custom header')}</option>
              <option value="query">{L('クエリパラメータ', 'Query parameter')}</option>
              <option value="basic">Basic (user:pass)</option>
            </select>
          </Field>
          {spec.auth.type === 'header' && <Field label={L('ヘッダー名', 'Header name')}><input type="text" placeholder="X-API-Key" value={spec.auth.headerName ?? ''} onChange={(e) => set({ auth: { ...spec.auth, headerName: e.target.value } })} /></Field>}
          {spec.auth.type === 'query' && <Field label={L('パラメータ名', 'Parameter name')}><input type="text" placeholder="api_key" value={spec.auth.queryName ?? ''} onChange={(e) => set({ auth: { ...spec.auth, queryName: e.target.value } })} /></Field>}
          {(spec.auth.type === 'bearer' || spec.auth.type === 'header') && <Field label={L('値の接頭辞', 'Value prefix')} hint={spec.auth.type === 'bearer' ? L('空欄で "Bearer "', 'empty = "Bearer "') : undefined}><input type="text" value={spec.auth.prefix ?? ''} onChange={(e) => set({ auth: { ...spec.auth, prefix: e.target.value || undefined } })} /></Field>}
        </div>
        <Field label={L('共通ヘッダー (1行に「名前: 値」)', 'Common headers (one "Name: value" per line)')}>
          <textarea value={headersText} onChange={(e) => setHeadersText(e.target.value)} placeholder="Notion-Version: 2022-06-28" style={{ minHeight: 50 }} />
        </Field>
        <div className="dim" style={{ marginTop: 6 }}>{L('トークンはインストール時に入力する「機密項目」になり、ファイルには含まれません。', 'The token becomes a sensitive install-time setting and is never written into the package.')}</div>
      </div>

      <div className="card">
        <div className="row"><h3 className="grow">{L('REST エンドポイント (1つがツール1つになります)', 'REST endpoints (each becomes a tool)')}</h3><button className="btn small" onClick={() => set({ endpoints: [...spec.endpoints, emptyEndpoint()] })}><Icon name="plus" size={13} />{L('追加', 'Add')}</button></div>
        {spec.endpoints.map((ep, i) => (
          <div key={i} className="card" style={{ background: 'var(--bg)' }}>
            <div className="grid3">
              <Field label={L('ツール名', 'Tool name')}><input type="text" value={ep.toolName} onChange={(e) => setEp(i, { toolName: e.target.value })} placeholder="get_item" /></Field>
              <Field label={L('メソッド', 'Method')}>
                <select value={ep.method} onChange={(e) => setEp(i, { method: e.target.value as any })}>{['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m}>{m}</option>)}</select>
              </Field>
              <Field label={L('パス ({id} でパスパラメータ)', 'Path ({id} for path params)')}><input type="text" value={ep.path} onChange={(e) => setEp(i, { path: e.target.value })} placeholder="/v1/items/{id}" /></Field>
              <Field label={L('説明 (Claude が読む)', 'Description (read by Claude)')} wide><input type="text" value={ep.description} onChange={(e) => setEp(i, { description: e.target.value })} /></Field>
            </div>
            <table style={{ marginTop: 8 }}>
              <thead><tr><th>{L('パラメータ', 'Param')}</th><th>{L('場所', 'In')}</th><th>{L('型', 'Type')}</th><th>{L('必須', 'Req')}</th><th>{L('説明', 'Description')}</th><th /></tr></thead>
              <tbody>
                {ep.params.map((p, j) => (
                  <tr key={j}>
                    <td><input type="text" value={p.name} onChange={(e) => setParam(i, j, { name: e.target.value })} /></td>
                    <td><select value={p.in} onChange={(e) => setParam(i, j, { in: e.target.value as any })}>{['path', 'query', 'body', 'header'].map((x) => <option key={x}>{x}</option>)}</select></td>
                    <td><select value={p.type} onChange={(e) => setParam(i, j, { type: e.target.value as any })}>{['string', 'number', 'boolean', 'object', 'array'].map((x) => <option key={x}>{x}</option>)}</select></td>
                    <td><input type="checkbox" checked={!!p.required} onChange={(e) => setParam(i, j, { required: e.target.checked })} /></td>
                    <td><input type="text" value={p.description ?? ''} onChange={(e) => setParam(i, j, { description: e.target.value })} /></td>
                    <td><button className="btn small danger" onClick={() => setEp(i, { params: ep.params.filter((_, k) => k !== j) })}><Icon name="x" size={13} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn small" onClick={() => setEp(i, { params: [...ep.params, { name: '', in: 'query', type: 'string', required: false }] })}><Icon name="plus" size={13} />{L('パラメータ', 'Param')}</button>
              <div className="grow" />
              <button className="btn small danger" onClick={() => set({ endpoints: spec.endpoints.filter((_, k) => k !== i) })}>{L('このエンドポイントを削除', 'Remove endpoint')}</button>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="row"><h3 className="grow">{L('Webhook 送信 (Slack / Discord / 任意の URL へ送るツール)', 'Webhook senders (tools that post to Slack / Discord / any URL)')}</h3><button className="btn small" onClick={() => set({ webhooks: [...spec.webhooks, emptyWebhook()] })}><Icon name="plus" size={13} />{L('追加', 'Add')}</button></div>
        {spec.webhooks.map((w, i) => (
          <div key={i} className="card" style={{ background: 'var(--bg)' }}>
            <div className="grid2">
              <Field label={L('ツール名', 'Tool name')}><input type="text" value={w.toolName} onChange={(e) => setWh(i, { toolName: e.target.value })} placeholder="send_slack_message" /></Field>
              <Field label={L('説明', 'Description')}><input type="text" value={w.description} onChange={(e) => setWh(i, { description: e.target.value })} /></Field>
              <Field label={L('本文テンプレート ({{引数名}} を置換)', 'Body template ({{param}} is replaced)')} wide><textarea value={w.bodyTemplate ?? ''} onChange={(e) => setWh(i, { bodyTemplate: e.target.value })} style={{ minHeight: 50 }} /></Field>
              <Field label={L('引数 (1行に「名前:型」。例 message:string)', 'Params (one "name:type" per line)')} wide>
                <textarea value={w.params.map((p) => `${p.name}:${p.type}${p.required ? '' : '?'}`).join('\n')} onChange={(e) => setWh(i, { params: e.target.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const m = /^([A-Za-z0-9_]+)\s*:\s*(string|number|boolean)?(\?)?$/.exec(l); return { name: m?.[1] ?? l, type: (m?.[2] as any) ?? 'string', required: !m?.[3] }; }) })} style={{ minHeight: 50 }} />
              </Field>
            </div>
            <div className="row end" style={{ marginTop: 6 }}><button className="btn small danger" onClick={() => set({ webhooks: spec.webhooks.filter((_, k) => k !== i) })}>{L('削除', 'Remove')}</button></div>
            <div className="dim">{L('送信先 URL は機密項目としてインストール時に入力します。', 'The destination URL is asked at install time as a sensitive setting.')}</div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="row"><h3 className="grow">{L('プロンプト (定型文)', 'Prompts (templates)')}</h3><button className="btn small" onClick={() => set({ prompts: [...spec.prompts, { name: '', description: '', text: '', arguments: [] }] })}><Icon name="plus" size={13} />{L('追加', 'Add')}</button></div>
        {spec.prompts.map((p, i) => (
          <div key={i} className="card" style={{ background: 'var(--bg)' }}>
            <div className="grid2">
              <Field label={L('名前', 'Name')}><input type="text" value={p.name} onChange={(e) => setPr(i, { name: e.target.value })} /></Field>
              <Field label={L('引数名 (カンマ区切り)', 'Argument names (comma separated)')}><input type="text" value={(p.arguments ?? []).join(',')} onChange={(e) => setPr(i, { arguments: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} /></Field>
              <Field label={L('説明', 'Description')} wide><input type="text" value={p.description ?? ''} onChange={(e) => setPr(i, { description: e.target.value })} /></Field>
              <Field label={L('本文 (${arguments.名前} で引数を埋め込み)', 'Text (use ${arguments.name})')} wide><textarea value={p.text} onChange={(e) => setPr(i, { text: e.target.value })} /></Field>
            </div>
            <div className="row end"><button className="btn small danger" onClick={() => set({ prompts: spec.prompts.filter((_, k) => k !== i) })}>{L('削除', 'Remove')}</button></div>
          </div>
        ))}
      </div>

      <div className="row">
        <button className="btn primary" onClick={generate}>{L('プロジェクトを生成して開く', 'Generate project and open')}</button>
        <span className="dim">{L('出力先:', 'Output:')} <span className="mono">{joinPath(workspace, slug(spec.name))}</span></span>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- config
function ConfigSub({ workspace, openProject, dropped }: { workspace: string; openProject: (r: string) => Promise<void>; dropped: { text: string; n: number } | null }) {
  const { L, lang, guard, toast } = useApp();
  const [text, setText] = useState('');
  const [servers, setServers] = useState<ClaudeServerEntry[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<{ name: string; dir: string; notes: string[] }[]>([]);
  const job = useJobLog();

  // ドロップされた設定ファイルを、そのまま解析する
  useEffect(() => {
    if (dropped) {
      setText(dropped.text);
      void parse(dropped.text);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropped?.n]);

  const findConfig = () =>
    guard(async () => {
      const found = await api.findClaudeConfig();
      if (!found.length) {
        toast(L('Claude Desktop の設定ファイルが見つかりませんでした。ファイルをドラッグ＆ドロップするか、場所を選んでください。', 'Could not find the Claude Desktop config. Drop the file here or choose it manually.'));
        return;
      }
      const r = await api.read(dirOf(found[0]), basename(found[0]));
      setText(r.content);
      await parse(r.content);
      toast(L(`読み込みました: ${found[0]}${found.length > 1 ? ` (ほかに ${found.length - 1} 件の候補あり)` : ''}`, `Loaded: ${found[0]}${found.length > 1 ? ` (${found.length - 1} more candidate(s))` : ''}`), 'ok');
    });

  const parse = (t: string) =>
    guard(async () => {
      const r = await api.parseConfig(t);
      if (r.error) throw new Error(L('解析できませんでした: ', 'Could not parse: ') + r.error);
      setServers(r.servers);
      setSel(new Set(r.servers.map((s) => s.name)));
      if (!r.servers.length) toast(L('mcpServers が見つかりません', 'No mcpServers found'));
    });

  const kindLabel = (k: ClaudeServerEntry['kind']) => ({ 'local-node': L('ローカル Node', 'Local Node'), 'local-python': L('ローカル Python', 'Local Python'), npx: 'npx', other: L('その他 (ランチャー)', 'Other (launcher)') }[k]);

  const convert = () =>
    guard(async () => {
      const id = newJob();
      job.start(id);
      const results: typeof done = [];
      for (const s of servers.filter((x) => sel.has(x.name))) {
        const dir = joinPath(joinPath(workspace, 'converted'), slug(s.name));
        job.push(L(`${s.name} を変換しています`, `Converting ${s.name}`));
        try {
          const r = await api.convertServer(s, dir, id, lang);
          results.push({ name: s.name, dir, notes: [...r.notes, ...r.warnings] });
          job.push(L(`${s.name} を変換しました: ${dir}`, `Converted ${s.name}: ${dir}`));
        } catch (e: any) {
          job.push(L(`${s.name} の変換に失敗しました: ${e.message}`, `Failed to convert ${s.name}: ${e.message}`));
        }
      }
      setDone(results);
      job.stop();
    });

  return (
    <>
      <div className="card">
        <p className="sub">{L('claude_desktop_config.json の内容（mcpServers を含む部分）を貼り付けるか、ファイルを読み込みます。ファイルをこの画面にドラッグ＆ドロップするだけでも読み込めます。他の PC でも動く .mcpb プロジェクトに変換します。API キーなどの値はファイルに含めず、インストール時の入力項目になります。', 'Paste your claude_desktop_config.json (the mcpServers part) or load the file. You can also just drop the file onto this screen. Converts each server into a portable .mcpb project. Secret values are not copied; they become install-time settings.')}</p>
        <div className="row" style={{ marginBottom: 8 }}>
          <button className="btn" onClick={() => guard(async () => { const f = await api.pickFile(L('設定 JSON を選択', 'Select config JSON'), [{ name: 'JSON', extensions: ['json'] }]); if (f) { const r = await api.read(dirOf(f), basename(f)); setText(r.content); await parse(r.content); } })}>{L('ファイルを読み込む…', 'Load file…')}</button>
          <button className="btn" onClick={findConfig}>{L('自動で探す', 'Find automatically')}</button>
          <button className="btn primary" onClick={() => parse(text)} disabled={!text.trim()}>{L('解析', 'Parse')}</button>
        </div>
        <textarea value={text} onChange={(e) => setText(e.target.value)} style={{ minHeight: 160 }} placeholder={'{\n  "mcpServers": {\n    "my-server": { "command": "node", "args": ["C:\\\\path\\\\to\\\\index.js"], "env": { "API_KEY": "..." } }\n  }\n}'} />
      </div>
      {servers.length > 0 && (
        <div className="card">
          <h3>{L('検出したサーバー', 'Detected servers')}</h3>
          <table>
            <thead><tr><th /><th>{L('名前', 'Name')}</th><th>{L('種類', 'Kind')}</th><th>{L('コマンド', 'Command')}</th><th>env</th></tr></thead>
            <tbody>
              {servers.map((s) => (
                <tr key={s.name}>
                  <td><input type="checkbox" checked={sel.has(s.name)} onChange={(e) => { const n = new Set(sel); e.target.checked ? n.add(s.name) : n.delete(s.name); setSel(n); }} /></td>
                  <td>{s.name}</td>
                  <td><span className="badge info">{kindLabel(s.kind)}</span></td>
                  <td className="mono">{[s.command, ...s.args].join(' ').slice(0, 90)}</td>
                  <td>{Object.keys(s.env).length}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" onClick={convert} disabled={!sel.size}>{L('選択したサーバーを変換', 'Convert selected')}</button>
            <span className="dim">{L('出力先:', 'Output:')} <span className="mono">{joinPath(workspace, 'converted')}</span></span>
          </div>
        </div>
      )}
      {(job.lines.length > 0 || done.length > 0) && (
        <div className="card">
          <TextLog lines={job.lines} height={140} />
          {done.map((d) => (
            <div key={d.dir} style={{ marginTop: 10 }}>
              <div className="row"><b>{d.name}</b><div className="grow" /><button className="btn small primary" onClick={() => openProject(d.dir)}>{L('開く', 'Open')}</button></div>
              {d.notes.map((n, i) => <div key={i} className="dim">• {n}</div>)}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- github
function GithubSub({ workspace, openProject }: { workspace: string; openProject: (r: string) => Promise<void> }) {
  const { L, lang, guard, toast } = useApp();
  const [url, setUrl] = useState('');
  const [install, setInstall] = useState(true);
  const [releases, setReleases] = useState<{ tag: string; assets: ReleaseAsset[]; repo: string; suggestedArgs: string[]; suggestedEnv?: string[]; description?: string; license?: string; owner?: string } | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const job = useJobLog();

  const run = (fn: (id: string) => Promise<void>) =>
    guard(async () => {
      setBusy(true);
      const id = newJob();
      job.start(id);
      try {
        await fn(id);
      } finally {
        job.stop();
        setBusy(false);
      }
    });

  return (
    <>
      <div className="card">
        <p className="sub">{L('公開されている MCP サーバーのリポジトリ URL を入力すると、ダウンロード、依存関係の取得、ビルド、manifest の生成までを自動で行います。Roblox Studio 用プラグイン(.rbxm)などの付属ファイルも検出します。', 'Enter a public MCP server repo URL. It downloads, installs/builds, and generates the manifest. Plugin files such as .rbxm are detected too.')}</p>
        <div className="row">
          <input className="grow" type="text" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/owner/repo  (…/tree/branch/subdir も可)" />
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <label className="check"><input type="checkbox" checked={install} onChange={(e) => setInstall(e.target.checked)} />{L('npm install / build を実行する', 'Run npm install / build')}</label>
          <div className="grow" />
          <button className="btn primary" disabled={busy || !url.trim()} onClick={() => run(async (id) => {
            const r = await api.importGithub(url, workspace, id, lang, install);
            if (r.needsRelease) {
              job.push(L(`${r.sourceLang} 製のリポジトリです。ソースのままでは .mcpb にできないため、Releases のビルド済みバイナリから作ります`, `This is a ${r.sourceLang} project; building from its prebuilt release binaries instead`));
              const rel = await api.githubReleases(url);
              setReleases({ tag: rel.tag, assets: rel.assets, repo: rel.ref.repo, suggestedArgs: rel.suggestedArgs, suggestedEnv: rel.suggestedEnv, description: rel.description, license: rel.license, owner: rel.owner });
              setPick(new Set(rel.assets.filter((a) => a.recommended).map((a) => a.name)));
              toast(L('下の一覧から、使うファイルを選んでください', 'Choose the files to use in the list below'), 'info');
              return;
            }
            r.notes.forEach((n) => job.push('• ' + n));
            toast(L('取り込み完了', 'Imported'), 'ok');
            await openProject(r.root);
          })}>{L('ソースを取り込む', 'Import source')}</button>
          <button className="btn" disabled={busy || !url.trim()} onClick={() => run(async () => { const r = await api.githubReleases(url); setReleases({ tag: r.tag, assets: r.assets, repo: r.ref.repo, suggestedArgs: r.suggestedArgs, suggestedEnv: r.suggestedEnv, description: r.description, license: r.license, owner: r.owner }); setPick(new Set(r.assets.filter((a) => a.recommended).map((a) => a.name))); })}>{L('Releases のバイナリから作る…', 'From release binaries…')}</button>
        </div>
      </div>

      {releases && (
        <div className="card">
          <h3>{L('最新リリース', 'Latest release')}: {releases.tag}</h3>
          {releases.suggestedArgs.length > 0 && <div className="dim" style={{ marginBottom: 6 }}>{L('README の記載から、起動引数に', 'From the README, launch args will be set to')} <code>{releases.suggestedArgs.join(' ')}</code> {L('を設定します', '')}</div>}
          {(releases.suggestedEnv?.length ?? 0) > 0 && <div className="dim" style={{ marginBottom: 6 }}>{L('README の記載から、インストール時の入力項目に', 'From the README, these become install-time settings:')} <code>{releases.suggestedEnv!.join(', ')}</code></div>}
          <p className="sub">{L('Rust / Go などでビルド済みのサーバーを同梱します。OS ごとに、使う版 (x64 を優先) が最初から選ばれています。OS ごとのバイナリと、Studio プラグインなどの付属ファイルを選んでください。', 'Bundle prebuilt servers (Rust/Go…). Pick per-OS binaries and any plugin files.')}</p>
          <table>
            <thead><tr><th /><th>{L('ファイル', 'File')}</th><th>OS</th><th>{L('サイズ', 'Size')}</th></tr></thead>
            <tbody>
              {releases.assets.map((a) => (
                <tr key={a.name}>
                  <td><input type="checkbox" checked={pick.has(a.name)} onChange={(e) => { const n = new Set(pick); e.target.checked ? n.add(a.name) : n.delete(a.name); setPick(n); }} /></td>
                  <td className="mono">{a.name}</td>
                  <td>{a.kind === 'plugin' ? <span className="badge ok">plugin</span> : a.platform ? <><span className="badge info">{a.platform}</span>{a.arch && <span className="badge" style={{ marginLeft: 4 }}>{a.arch}</span>}</> : <span className="badge">?</span>}</td>
                  <td>{fmtSize(a.size)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" disabled={busy || !pick.size} onClick={() => run(async (id) => {
              const out = joinPath(workspace, slug(releases.repo));
              const r = await api.assembleBinary(out, releases.assets.filter((a) => pick.has(a.name)), { name: releases.repo, version: releases.tag, repoUrl: `https://github.com/${parseOwner(url)}/${releases.repo}`, args: releases.suggestedArgs, envNames: releases.suggestedEnv, description: releases.description, license: releases.license, author: releases.owner }, id, lang);
              r.warnings.forEach((w) => job.push(L('注意: ', 'Note: ') + w));
              await openProject(out);
            })}>{L('選択したファイルでプロジェクトを作成', 'Create project from selection')}</button>
          </div>
        </div>
      )}
      {job.lines.length > 0 && <div className="card"><TextLog lines={job.lines} height={170} /></div>}
    </>
  );
}
const parseOwner = (u: string) => /github\.com\/([^/]+)\//.exec(u)?.[1] ?? u.split('/')[0];

// ---------------------------------------------------------------- mcpb
function McpbSub({ workspace, openProject, dropped }: { workspace: string; openProject: (r: string) => Promise<void>; dropped: { path: string; n: number } | null }) {
  const { L, guard, toast } = useApp();
  const [info, setInfo] = useState<{ file: string; dir: string; sig: string; count: number } | null>(null);
  useEffect(() => {
    if (dropped) void load(dropped.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropped?.n]);
  const load = (file: string) =>
    guard(async () => {
      const dir = joinPath(joinPath(workspace, 'edited'), slug(basename(file).replace(/\.mcpb$/i, '')));
      const r = await api.openMcpb(file, dir);
      if (!r.manifest) throw new Error(L('manifest.json が見つかりません', 'manifest.json not found'));
      setInfo({ file, dir, sig: r.signature.status, count: r.fileCount });
      toast(L(`${r.fileCount} ファイルを展開しました`, `Extracted ${r.fileCount} files`), 'ok');
    });
  return (
    <div className="card">
      <p className="sub">{L('過去に作った .mcpb をドラッグ＆ドロップすると、中身を展開してバージョンや説明文を直し、再パッケージできます。', 'Drop a previously built .mcpb to extract it, edit version/description, and repackage.')}</p>
      <DropZone accept={/\.mcpb$/i} onFiles={(p) => load(p[0])}>
        <div style={{ padding: 18 }}>{L('ここに .mcpb をドロップ', 'Drop a .mcpb here')}<br /><button className="btn" style={{ marginTop: 8 }} onClick={() => guard(async () => { const f = await api.pickFile('.mcpb', [{ name: 'MCPB', extensions: ['mcpb', 'dxt'] }]); if (f) await load(f); })}>{L('ファイルを選ぶ…', 'Choose file…')}</button></div>
      </DropZone>
      {info && (
        <div style={{ marginTop: 12 }}>
          <div className="kv">
            <div>{L('元ファイル', 'Source')}</div><div className="mono">{info.file}</div>
            <div>{L('展開先', 'Extracted to')}</div><div className="mono">{info.dir}</div>
            <div>{L('署名', 'Signature')}</div><div><span className={`badge ${info.sig === 'unsigned' ? '' : 'ok'}`}>{info.sig}</span> {info.sig !== 'unsigned' && <span className="dim">{L('再パッケージすると署名は外れます (再署名できます)', 'Repackaging removes the signature (you can re-sign)')}</span>}</div>
          </div>
          <div className="row" style={{ marginTop: 10 }}><button className="btn primary" onClick={() => openProject(info.dir)}>{L('編集を開始', 'Start editing')}</button></div>
        </div>
      )}
    </div>
  );
}
