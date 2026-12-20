import { useEffect, useMemo, useState } from 'react';
import type { Preset } from '../../core/types';
import { api } from '../api';
import { useApp } from '../store';
import { Icon } from '../Icons';
import { Field } from '../ui';
import { EnvCard } from './EnvCheck';
import { LicenseDialog } from './Viewers';

export function PresetsPanel() {
  const { L, lang, project, setManifest, setConfig, guard, toast, setTab } = useApp();
  const [presets, setPresets] = useState<Preset[]>([]);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [query, setQuery] = useState('');
  const load = () => api.presets(lang).then(setPresets).catch(() => undefined);
  useEffect(() => {
    void load();
  }, [lang]);

  const summary = (p: Preset) => {
    const d = p.data;
    const parts: string[] = [];
    const mp = d.manifestPatch ?? {};
    if (mp.user_config) parts.push(`${L('設定項目', 'settings')}: ${Object.keys(mp.user_config).length}`);
    if (mp.compatibility?.platforms) parts.push(`OS: ${mp.compatibility.platforms.join('/')}`);
    if (mp.keywords) parts.push(`keywords: ${mp.keywords.length}`);
    if (d.bundle && d.bundle !== 'none') parts.push(`bundle: ${d.bundle}`);
    if (d.assets?.length) parts.push(`${L('付属ファイル', 'assets')}: ${d.assets.length}`);
    return parts.join(L('、', ', '));
  };

  // カテゴリごとにまとめる (自作プリセットは最後)
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = presets.filter((p) => !q || `${p.name} ${p.description} ${p.category ?? ''}`.toLowerCase().includes(q));
    const map = new Map<string, Preset[]>();
    const mine = L('自作', 'My presets');
    for (const p of filtered) {
      const key = p.builtin ? p.category ?? L('その他', 'Other') : mine;
      map.set(key, [...(map.get(key) ?? []), p]);
    }
    const entries = [...map.entries()];
    return [...entries.filter(([k]) => k !== mine), ...entries.filter(([k]) => k === mine)];
  }, [presets, query, lang]);

  const apply = (p: Preset) =>
    guard(async () => {
      if (!project?.manifest) return;
      const r = await api.applyPreset(p.id, project.manifest, project.config, lang);
      setManifest(r.manifest);
      await setConfig(r.config);
      toast(L(`「${p.name}」を適用しました。内容を確認して保存してください`, `Applied "${p.name}". Review and save.`), 'ok');
    });

  return (
    <div className="panel">
      <h2>{L('プリセット', 'Presets')}</h2>
      <p className="sub">{L('よく使う設定のひな形です。適用すると現在の manifest とビルド設定にマージされます (名前・版・説明は上書きしません)。環境変数名はサーバー側の実装に合わせて、環境変数タブで調整してください。', 'Reusable templates merged into the current manifest and build settings (name/version/description are untouched). Adjust env var names to match your server in the Env tab.')}</p>

      {!project?.manifest && (
        <div className="notice">
          <div className="grow">
            <b>{project ? L('このプロジェクトには manifest がありません', 'This project has no manifest yet') : L('プリセットは、プロジェクトを開いてから適用できます', 'Open a project first to apply presets')}</b>
            <div className="dim">
              {project
                ? L('「概要」で manifest を生成すると、適用できるようになります。', 'Generate a manifest in Overview, then you can apply presets.')
                : L('「適用」は、開いているプロジェクトの manifest に設定を足す操作です。先に「開く / 作る」でプロジェクトを開いてください。', 'Applying adds settings to the open project\u2019s manifest. Open or create a project first.')}
            </div>
          </div>
          <button className="btn primary" onClick={() => setTab(project ? 'project' : 'create')}>{project ? L('概要へ', 'Go to Overview') : L('開く / 作る', 'Open / Create')}</button>
        </div>
      )}

      <div className="row" style={{ marginBottom: 6 }}>
        <input type="text" placeholder={L('プリセットを検索 (例: Slack, DB, ゲーム)', 'Search presets (e.g. Slack, DB, game)')} value={query} onChange={(e) => setQuery(e.target.value)} style={{ maxWidth: 340 }} />
      </div>

      {groups.map(([cat, items]) => (
        <div key={cat}>
          <div className="cat-title">{cat}</div>
          <div className="card" style={{ padding: '4px 12px' }}>
            <table>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id}>
                    <td style={{ width: '30%' }}><b>{p.name}</b> {!p.builtin && <span className="badge info">{L('自作', 'mine')}</span>}</td>
                    <td><div>{p.description}</div><div className="dim" style={{ fontSize: 12 }}>{summary(p)}</div></td>
                    <td style={{ width: 130, textAlign: 'right' }}>
                      <button className="btn small primary" disabled={!project?.manifest} title={!project?.manifest ? L('先にプロジェクトを開いて manifest を作ってください', 'Open a project and create a manifest first') : undefined} onClick={() => apply(p)}>{L('適用', 'Apply')}</button>{' '}
                      {!p.builtin && <button className="btn small danger" onClick={() => guard(async () => { await api.deletePreset(p.id); await load(); })} aria-label={L('削除', 'Delete')}><Icon name="x" size={13} /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {groups.length === 0 && <div className="empty">{L('該当するプリセットがありません', 'No matching presets')}</div>}

      <div className="card" style={{ marginTop: 18 }}>
        <h3>{L('現在の設定をプリセットとして保存', 'Save current settings as a preset')}</h3>
        <div className="grid2">
          <Field label={L('名前', 'Name')}><input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={L('例: Python 製 社内ツール用', 'e.g. Python internal tool')} /></Field>
          <Field label={L('説明', 'Description')}><input type="text" value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
        </div>
        <div className="dim" style={{ margin: '8px 0' }}>{L('保存されるもの: user_config、対応OS/ランタイム、キーワード、ライセンス、作者、env と platform_overrides、同梱設定、除外パターン (名前・版・説明・エントリは含みません)', 'Saved: user_config, platforms/runtimes, keywords, license, author, env & platform_overrides, bundle settings, ignore patterns (not name/version/description/entry).')}</div>
        <button className="btn primary" disabled={!project?.manifest || !name.trim()} onClick={() => guard(async () => {
          await api.savePreset(name.trim(), desc.trim(), project!.manifest!, project!.config);
          setName('');
          setDesc('');
          await load();
          toast(L('プリセットを保存しました', 'Preset saved'), 'ok');
        })}>{L('保存', 'Save')}</button>
      </div>
    </div>
  );
}

export function SettingsPanel() {
  const { L, settings, patchSettings, guard, toast } = useApp();
  const [showLicense, setShowLicense] = useState(false);
  const [info, setInfo] = useState<{ version: string; userData: string; platform: string } | null>(null);
  useEffect(() => {
    api.info().then(setInfo).catch(() => undefined);
  }, []);
  return (
    <div className="panel">
      <h2>{L('設定', 'Settings')}</h2>
      <div className="card">
        <div className="grid2">
          <Field label={L('表示言語', 'Language')}>
            <select value={settings?.lang ?? 'ja'} onChange={(e) => patchSettings({ lang: e.target.value as any })}><option value="ja">日本語</option><option value="en">English</option></select>
          </Field>
          <Field label={L('テーマ', 'Theme')}>
            <select value={settings?.theme ?? 'dark'} onChange={(e) => patchSettings({ theme: e.target.value as any })}>
              <option value="dark">{L('ダークモード', 'Dark')}</option>
              <option value="light">{L('ライトモード', 'Light')}</option>
              <option value="system">{L('システム設定に合わせる', 'Follow system')}</option>
            </select>
          </Field>
          <Field label={L('作業フォルダ (新規プロジェクトの作成先)', 'Workspace folder (new projects)')} wide hint={L('最初に選んだ場所です。変えても、すでにあるプロジェクトは移動しません', 'The place you chose at first launch. Changing it does not move existing projects')}>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input type="text" value={settings?.workspace ?? ''} onChange={(e) => patchSettings({ workspace: e.target.value })} />
              <button className="btn small" onClick={() => guard(async () => { const d = await api.pickFolder(undefined, settings?.workspace); if (d) await patchSettings({ workspace: d }); })}>…</button>
            </div>
          </Field>
        </div>
      </div>
      <div className="card">
        <h3>{L('最初の設定', 'First-launch setup')}</h3>
        <p className="dim" style={{ margin: '0 0 10px' }}>{L('作業フォルダ・言語・画面の色を決める、起動時の画面をもう一度表示します。', 'Shows the first-launch screen again (workspace, language, appearance).')}</p>
        <button className="btn" onClick={() => guard(async () => { await patchSettings({ setupDone: false }); })}>{L('初期設定をやり直す', 'Run setup again')}</button>
      </div>
      <EnvCard />
      <div className="card">
        <h3>{L('ライセンス', 'License')}</h3>
        <p className="dim" style={{ margin: '0 0 10px' }}>{L('MCPB Generator は MIT License で公開されています。このアプリに含まれているオープンソースソフトウェアのライセンスも、確認できます。', 'MCPB Generator is released under the MIT License. You can also see the licenses of the open-source software included in this app.')}</p>
        <button className="btn" onClick={() => setShowLicense(true)}>{L('ライセンスを表示', 'Show licenses')}</button>
      </div>
      <div className="card">
        <h3>{L('署名用の証明書', 'Signing certificate')}</h3>
        {settings?.sign ? <div className="kv"><div>cert</div><div className="mono">{settings.sign.cert}</div><div>key</div><div className="mono">{settings.sign.key}</div></div> : <div className="dim">{L('未設定です (ビルドタブで選択・作成できます)', 'Not set (choose or create it in the Build tab)')}</div>}
        {settings?.sign && <button className="btn small danger" style={{ marginTop: 8 }} onClick={() => guard(async () => { await patchSettings({ sign: undefined }); toast(L('設定を解除しました', 'Cleared')); })}>{L('設定を解除', 'Clear')}</button>}
      </div>
      <div className="card">
        <div className="kv">
          <div>MCPB Generator</div><div>v{info?.version ?? '-'} ({info?.platform})</div>
          <div>{L('設定の保存先', 'Data folder')}</div><div className="mono">{info?.userData}</div>
        </div>
      </div>
      {showLicense && <LicenseDialog onClose={() => setShowLicense(false)} />}
    </div>
  );
}
