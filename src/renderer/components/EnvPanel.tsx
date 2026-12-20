import { useEffect, useState } from 'react';
import type { ConfigFieldType, DetectedEnv, UserConfigField } from '../../core/types';
import { api } from '../api';
import { useApp } from '../store';
import { Icon } from '../Icons';
import { HelpLink } from '../ui';
import { setIn } from './ProjectPanel';

interface Row extends DetectedEnv {
  include: boolean;
}

const TYPES: ConfigFieldType[] = ['string', 'number', 'boolean', 'directory', 'file'];

export default function EnvPanel() {
  const { L, lang, project, setManifest, guard, toast } = useApp();
  const m = project?.manifest ?? null;
  const [rows, setRows] = useState<Row[]>([]);
  const [portState, setPortState] = useState<Record<string, boolean | undefined>>({});

  useEffect(() => {
    const applied = new Set(Object.keys(m?.user_config ?? {}));
    setRows((project?.scan?.envVars ?? []).map((e) => ({ ...e, include: !applied.has(e.name.toLowerCase()) })));
  }, [project?.scan]);

  if (!project) return null;
  if (!m) return <div className="panel"><div className="empty">{L('先に「プロジェクト」タブで manifest を生成してください', 'Generate a manifest in the Project tab first')}</div></div>;

  const upd = (i: number, p: Partial<Row>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const uc: Record<string, UserConfigField> = m.user_config ?? {};
  const setField = (key: string, p: Partial<UserConfigField>) => setManifest(setIn(m, ['user_config', key], { ...uc[key], ...p }));
  const removeField = (key: string) => {
    let next = structuredClone(m);
    delete next.user_config?.[key];
    if (next.user_config && !Object.keys(next.user_config).length) delete next.user_config;
    const env = next.server?.mcp_config?.env;
    if (env) for (const [k, v] of Object.entries<string>(env)) if (v.includes('${user_config.' + key + '}')) delete env[k];
    setManifest(next);
  };
  const portKeys = Object.entries(uc).filter(([k, f]) => f.type === 'number' && /port/i.test(k)).map(([k]) => k);

  const apply = () =>
    guard(async () => {
      const chosen = rows.filter((r) => r.include);
      if (!chosen.length) return toast(L('反映する項目を選んでください', 'Select items to apply'));
      setManifest(await api.applyEnv(m, chosen, lang));
      setRows((r) => r.map((x) => (x.include ? { ...x, include: false } : x)));
      toast(L(`${chosen.length} 件を user_config に反映しました (保存を忘れずに)`, `Applied ${chosen.length} item(s). Don't forget to save.`), 'ok');
    });

  const checkPort = (key: string) =>
    guard(async () => {
      const v = Number(uc[key].default);
      if (!v) return;
      const [r] = await api.checkPorts([v]);
      setPortState((s) => ({ ...s, [key]: r.free }));
    });

  return (
    <div className="panel">
      <div className="row"><h2 className="grow">{L('環境変数 / 設定項目 (user_config)', 'Environment variables / settings (user_config)')}</h2><HelpLink topic="env" /></div>
      <p className="sub">{L('ソースコード・.env.example・README から環境変数を自動検出しました。選んだものが、インストール時の入力フォームになります。API キーなど機密らしいものは「機密」にして保存されます。', 'Env vars were detected from source, .env.example and README. Selected ones become the install-time form. Secret-looking ones are marked sensitive.')}</p>

      <div className="card">
        <div className="row"><h3 className="grow">{L('検出した環境変数', 'Detected variables')} ({rows.length})</h3><button className="btn small" onClick={() => setRows((r) => r.map((x) => ({ ...x, include: true })))}>{L('すべて選択', 'Select all')}</button><button className="btn primary small" onClick={apply}>{L('選択を user_config に反映', 'Apply selected')}</button></div>
        {rows.length === 0 ? <div className="dim">{L('検出された環境変数はありません', 'None detected')}</div> : (
          <table>
            <thead><tr><th /><th>{L('変数名', 'Name')}</th><th>{L('型', 'Type')}</th><th>{L('必須', 'Req')}</th><th>{L('機密', 'Secret')}</th><th>{L('既定値', 'Default')}</th><th>{L('説明', 'Description')}</th><th>{L('検出元', 'Source')}</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.name} style={{ opacity: r.include ? 1 : 0.55 }}>
                  <td><input type="checkbox" checked={r.include} onChange={(e) => upd(i, { include: e.target.checked })} /></td>
                  <td className="mono">{r.name}</td>
                  <td><select value={r.kind} onChange={(e) => upd(i, { kind: e.target.value as ConfigFieldType })}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></td>
                  <td><input type="checkbox" checked={r.required} onChange={(e) => upd(i, { required: e.target.checked })} /></td>
                  <td><input type="checkbox" checked={r.sensitive} onChange={(e) => upd(i, { sensitive: e.target.checked, default: e.target.checked ? undefined : r.default })} /></td>
                  <td><input type="text" disabled={r.sensitive} value={r.default ?? ''} onChange={(e) => upd(i, { default: e.target.value || undefined })} /></td>
                  <td><input type="text" value={r.description ?? ''} onChange={(e) => upd(i, { description: e.target.value || undefined })} /></td>
                  <td className="dim" title={r.sources.join('\n')}>{r.sources[0]}{r.sources.length > 1 ? ` +${r.sources.length - 1}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h3>{L('現在の user_config', 'Current user_config')} ({Object.keys(uc).length})</h3>
        {Object.keys(uc).length === 0 ? <div className="dim">{L('設定項目はありません', 'No settings')}</div> : (
          <table>
            <thead><tr><th>key</th><th>{L('表示名', 'Title')}</th><th>{L('型', 'Type')}</th><th>{L('必須', 'Req')}</th><th>{L('機密', 'Secret')}</th><th>{L('既定値', 'Default')}</th><th>{L('説明', 'Description')}</th><th /></tr></thead>
            <tbody>
              {Object.entries(uc).map(([key, f]) => (
                <tr key={key}>
                  <td className="mono">{key}</td>
                  <td><input type="text" value={f.title ?? ''} onChange={(e) => setField(key, { title: e.target.value })} /></td>
                  <td><select value={f.type} onChange={(e) => setField(key, { type: e.target.value as ConfigFieldType })}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></td>
                  <td><input type="checkbox" checked={!!f.required} onChange={(e) => setField(key, { required: e.target.checked || undefined })} /></td>
                  <td><input type="checkbox" checked={!!f.sensitive} onChange={(e) => setField(key, { sensitive: e.target.checked || undefined })} /></td>
                  <td>
                    {f.type === 'boolean' ? <select value={String(f.default ?? '')} onChange={(e) => setField(key, { default: e.target.value === '' ? undefined : e.target.value === 'true' })}><option value="">—</option><option value="true">true</option><option value="false">false</option></select>
                      : <input type={f.type === 'number' ? 'number' : 'text'} value={f.default === undefined ? '' : String(f.default)} onChange={(e) => setField(key, { default: e.target.value === '' ? undefined : f.type === 'number' ? Number(e.target.value) : e.target.value })} />}
                  </td>
                  <td><input type="text" value={f.description ?? ''} onChange={(e) => setField(key, { description: e.target.value })} /></td>
                  <td><button className="btn small danger" onClick={() => removeField(key)}><Icon name="x" size={13} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h3>{L('ポート設定', 'Port settings')}</h3>
        <p className="sub">{L('複数の MCP サーバーを同時に動かすと、同じポート番号が被って起動に失敗することがあります。既定ポートを他のプロジェクトと被らない空き番号にできます。', 'Multiple servers may clash on the same port. Assign defaults that do not overlap with other projects.')}</p>
        {project.scan && project.scan.ports.length > 0 && <div className="dim" style={{ marginBottom: 8 }}>{L('ソース内で見つかったポート:', 'Ports found in source:')} {project.scan.ports.map((p) => `${p.value} (${p.source})`).join(', ')}</div>}
        {portKeys.length === 0 ? <div className="dim">{L('ポート用の number 項目 (key に "port" を含む) がありません。環境変数の型を number にして反映してください。', 'No number setting with "port" in its key.')}</div> : (
          <table>
            <tbody>
              {portKeys.map((k) => (
                <tr key={k}>
                  <td className="mono">{k}</td>
                  <td style={{ width: 130 }}><input type="number" value={String(uc[k].default ?? '')} onChange={(e) => setField(k, { default: Number(e.target.value), min: 1024, max: 65535 })} /></td>
                  <td><button className="btn small" onClick={() => checkPort(k)}>{L('空き確認', 'Check')}</button> {portState[k] === true && <span className="badge ok">{L('空き', 'free')}</span>}{portState[k] === false && <span className="badge err">{L('使用中', 'in use')}</span>}
                    {' '}<button className="btn small" onClick={() => guard(async () => setField(k, { default: await api.freePort(Number(uc[k].default) || 3100), min: 1024, max: 65535 }))}>{L('空きを探す', 'Find free')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {portKeys.length > 0 && <div className="row" style={{ marginTop: 10 }}><button className="btn" onClick={() => guard(async () => { const r = await api.assignPorts(m, project.root, 3100); setManifest(r.manifest); toast(r.changes.length ? r.changes.map((c) => `${c.key}: ${c.port}`).join('\n') : L('変更はありません', 'No changes'), 'ok'); })}>{L('他プロジェクトと被らないよう自動割り当て', 'Auto-assign non-overlapping defaults')}</button></div>}
      </div>
    </div>
  );
}
