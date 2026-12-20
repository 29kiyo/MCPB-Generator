import { useEffect, useState } from 'react';
import type { Issue, Manifest } from '../../core/types';
import { api } from '../api';
import { useApp } from '../store';
import { Icon } from '../Icons';
import { DropZone, Field, HelpLink, IssueList, newJob, TextLog, useJobLog } from '../ui';

export function setIn(obj: Manifest, path: string[], value: any): Manifest {
  const out = structuredClone(obj);
  let cur: any = out;
  for (let i = 0; i < path.length - 1; i++) {
    if (typeof cur[path[i]] !== 'object' || cur[path[i]] === null) cur[path[i]] = {};
    cur = cur[path[i]];
  }
  const last = path[path.length - 1];
  if (value === '' || value === undefined || (Array.isArray(value) && value.length === 0)) delete cur[last];
  else cur[last] = value;
  return out;
}

export default function ProjectPanel() {
  const { L, lang, project, setManifest, saveManifest, dirty, rescan, toast, guard, reloadManifest, closeProject } = useApp();
  const [issues, setIssues] = useState<Issue[]>([]);
  const [icon, setIcon] = useState<string | null>(null);
  const [mver, setMver] = useState('0.2');
  const job = useJobLog();
  const [building, setBuilding] = useState(false);
  const m = project?.manifest ?? null;

  useEffect(() => {
    if (!project || !m) return;
    const t = setTimeout(() => api.lint(project.root, m, lang).then(setIssues).catch(() => undefined), 350);
    return () => clearTimeout(t);
  }, [project?.root, m, lang]);

  useEffect(() => {
    if (!project || !m?.icon || /^https?:/.test(m.icon)) return setIcon(null);
    api.dataUrl(project.root, m.icon).then(setIcon).catch(() => setIcon(null));
  }, [project?.root, m?.icon]);

  if (!project) return null;
  const scan = project.scan;

  const upd = (path: string[], v: any) => m && setManifest(setIn(m, path, v));

  const generate = () =>
    guard(async () => {
      const gen = await api.generateManifest(project.root, { lang, manifestVersion: mver });
      setManifest(m ? { ...gen, ...preserve(m) } : gen);
      toast(L('スキャン結果から manifest を生成しました。内容を確認して保存してください', 'Manifest generated from scan. Review and save.'), 'ok');
    });

  const warnText = (w: string) => {
    if (w === 'entry:none') return L('エントリポイントを検出できませんでした', 'Entry point not detected');
    if (w === 'build:needed') return L('エントリポイントがありません。ビルド (npm run build) が必要かもしれません', 'Entry missing; a build (npm run build) may be required');
    if (w.startsWith('entry:missing:')) return L(`エントリポイントのファイルがありません: ${w.slice(14)}`, `Entry file missing: ${w.slice(14)}`);
    return w;
  };

  const pickIcon = () =>
    guard(async () => {
      const f = await api.pickFile(L('アイコン画像 (PNG)', 'Icon image (PNG)'), [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]);
      if (f) await applyIcon(f);
    });

  const applyIcon = async (file: string) => {
    const dir = file.replace(/[\\/][^\\/]*$/, '');
    const name = file.split(/[\\/]/).pop()!;
    const url = await api.dataUrl(dir, name);
    if (!url) return;
    const img = new Image();
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error('image load failed'));
      img.src = url;
    });
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const ctx = c.getContext('2d')!;
    const s = Math.min(512 / img.width, 512 / img.height);
    ctx.drawImage(img, (512 - img.width * s) / 2, (512 - img.height * s) / 2, img.width * s, img.height * s);
    const b64 = c.toDataURL('image/png').split(',')[1];
    const rel = await api.setIcon(project.root, b64);
    if (m) setManifest(setIn(m, ['icon'], rel));
    toast(L('512×512 の icon.png を作成しました', 'Created 512×512 icon.png'), 'ok');
  };

  const addShots = (files: string[]) =>
    guard(async () => {
      if (!m) return;
      const rels: string[] = [];
      for (const f of files) rels.push(await api.addScreenshot(project.root, f));
      setManifest(setIn(m, ['screenshots'], Array.from(new Set([...(m.screenshots ?? []), ...rels]))));
    });

  const npmBuild = () =>
    guard(async () => {
      setBuilding(true);
      const id = newJob();
      job.start(id);
      const r = await api.runNpmBuild(project.root, id, lang);
      job.stop();
      setBuilding(false);
      toast(r.ok ? L('ビルド完了', 'Build finished') : r.message, r.ok ? 'ok' : 'err');
      await rescan();
    });

  if (!m) {
    return (
      <div className="panel">
        <h2>{L('manifest.json がありません', 'No manifest.json yet')}</h2>
        <p className="sub">{L('フォルダの内容を解析して、manifest.json を自動生成します。', 'Analyze this folder and generate manifest.json automatically.')}</p>
        <ScanCard />
        <div className="card">
          <div className="row">
            <Field label="manifest_version">
              <select value={mver} onChange={(e) => setMver(e.target.value)}><option>0.2</option><option>0.3</option><option>0.4</option></select>
            </Field>
            <button className="btn primary" onClick={generate} style={{ alignSelf: 'flex-end' }}>{L('manifest を生成', 'Generate manifest')}</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="panel">
      <div className="row" style={{ marginBottom: 12 }}>
        <h2 className="grow">{L('プロジェクト概要', 'Project overview')}</h2>
        <HelpLink topic="project" />
        <button className="btn" onClick={() => (!dirty || confirm(L('未保存の変更があります。閉じますか？', 'Unsaved changes. Close anyway?'))) && closeProject()}>
          <Icon name="x" size={14} />
          {L('プロジェクトを閉じる', 'Close project')}
        </button>
        <button className="btn" onClick={reloadManifest}>{L('ディスクから再読込', 'Reload from disk')}</button>
        <button className="btn primary" disabled={!dirty} onClick={async () => (await saveManifest()) && toast(L('保存しました', 'Saved'), 'ok')}><Icon name="save" size={14} />{L('保存', 'Save')}</button>
      </div>

      <ScanCard />
      {scan && scan.warnings.length > 0 && (
        <div className="card">
          {scan.warnings.map((w) => <div key={w} className="issue warn"><span className="dot" />{warnText(w)}</div>)}
          {scan.warnings.includes('build:needed') && (
            <div style={{ marginTop: 8 }}>
              <button className="btn small" disabled={building} onClick={npmBuild}>{L('npm install && npm run build を実行', 'Run npm install && npm run build')}</button>
              {job.lines.length > 0 && <div style={{ marginTop: 8 }}><TextLog lines={job.lines} height={120} /></div>}
            </div>
          )}
        </div>
      )}

      <div className="card">
        <h3>{L('基本情報', 'Basics')}</h3>
        <div className="grid3">
          <Field label="name"><input type="text" value={m.name ?? ''} onChange={(e) => upd(['name'], e.target.value)} /></Field>
          <Field label="display_name"><input type="text" value={m.display_name ?? ''} onChange={(e) => upd(['display_name'], e.target.value)} /></Field>
          <Field label="version">
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input type="text" value={m.version ?? ''} onChange={(e) => upd(['version'], e.target.value)} />
              {(['patch', 'minor', 'major'] as const).map((k) => (
                <button key={k} className="btn small" title={L(`${k} を1つ上げる`, `Raise ${k} by one`)} onClick={() => guard(async () => upd(['version'], await api.bump(String(m.version ?? '0.1.0'), k)))}>{k}</button>
              ))}
            </div>
          </Field>
          <Field label="manifest_version">
            <select value={m.manifest_version ?? '0.2'} onChange={(e) => upd(['manifest_version'], e.target.value)}><option>0.2</option><option>0.3</option><option>0.4</option></select>
          </Field>
          <Field label={L('作者名', 'Author')}><input type="text" value={m.author?.name ?? ''} onChange={(e) => upd(['author', 'name'], e.target.value)} /></Field>
          <Field label="license"><input type="text" value={m.license ?? ''} onChange={(e) => upd(['license'], e.target.value)} placeholder="MIT" /></Field>
          <Field label="description" wide><input type="text" value={m.description ?? ''} onChange={(e) => upd(['description'], e.target.value)} /></Field>
          <Field label="long_description" wide><textarea value={m.long_description ?? ''} onChange={(e) => upd(['long_description'], e.target.value)} /></Field>
          <Field label={L('作者メール', 'Author email')}><input type="text" value={m.author?.email ?? ''} onChange={(e) => upd(['author', 'email'], e.target.value)} /></Field>
          <Field label={L('作者URL', 'Author URL')}><input type="text" value={m.author?.url ?? ''} onChange={(e) => upd(['author', 'url'], e.target.value)} /></Field>
          <Field label="homepage"><input type="text" value={m.homepage ?? ''} onChange={(e) => upd(['homepage'], e.target.value)} /></Field>
          <Field label={L('リポジトリ URL', 'Repository URL')}><input type="text" value={m.repository?.url ?? ''} onChange={(e) => upd(['repository'], e.target.value ? { type: 'git', url: e.target.value } : '')} /></Field>
          <Field label="support"><input type="text" value={m.support ?? ''} onChange={(e) => upd(['support'], e.target.value)} /></Field>
          <Field label={L('キーワード (カンマ区切り)', 'Keywords (comma separated)')}><input type="text" value={(m.keywords ?? []).join(', ')} onChange={(e) => upd(['keywords'], e.target.value.split(',').map((s) => s.trim()).filter(Boolean))} /></Field>
        </div>
      </div>

      <div className="card">
        <h3>{L('サーバー起動設定', 'Server launch')}</h3>
        <div className="grid3">
          <Field label="server.type">
            <select value={m.server?.type ?? 'node'} onChange={(e) => upd(['server', 'type'], e.target.value)}><option>node</option><option>python</option><option>binary</option></select>
          </Field>
          <Field label="entry_point"><input type="text" value={m.server?.entry_point ?? ''} onChange={(e) => upd(['server', 'entry_point'], e.target.value)} list="entries" />
            <datalist id="entries">{scan?.entryCandidates.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="command"><input type="text" value={m.server?.mcp_config?.command ?? ''} onChange={(e) => upd(['server', 'mcp_config', 'command'], e.target.value)} /></Field>
          <Field label={L('args (1行1引数)', 'args (one per line)')} wide><textarea style={{ minHeight: 50 }} value={(m.server?.mcp_config?.args ?? []).join('\n')} onChange={(e) => upd(['server', 'mcp_config', 'args'], e.target.value.split('\n').map((s) => s.trim()).filter(Boolean))} /></Field>
          <Field label="platform_overrides (JSON)" wide hint={L('OS ごとに command / args / env を変える場合に使います', 'Per-OS command/args/env overrides')}>
            <PlatformOverrides value={m.server?.mcp_config?.platform_overrides} onChange={(v) => upd(['server', 'mcp_config', 'platform_overrides'], v)} />
          </Field>
        </div>
      </div>

      <div className="card">
        <h3>{L('アイコン / スクリーンショット', 'Icon / screenshots')}</h3>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div>
            {icon ? <img className="icon-prev" src={icon} /> : <div className="icon-prev" />}
          </div>
          <div className="grow">
            <DropZone accept={/\.(png|jpe?g|webp)$/i} onFiles={(p) => guard(() => applyIcon(p[0]))}>
              {L('画像をドロップすると、512×512 の PNG に整えます', 'Drop an image and it is fitted to a 512×512 PNG')} <button className="btn small" onClick={pickIcon}>{L('選択…', 'Choose…')}</button>
            </DropZone>
          </div>
          <div className="grow">
            <DropZone accept={/\.(png|jpe?g|webp|gif)$/i} onFiles={addShots}>{L('スクリーンショットをドロップ', 'Drop screenshots')} ({(m.screenshots ?? []).length})</DropZone>
            <div className="chips" style={{ marginTop: 6 }}>
              {(m.screenshots ?? []).map((s: string) => <span key={s} className="badge">{s} <a className="link" onClick={() => upd(['screenshots'], (m.screenshots ?? []).filter((x: string) => x !== s))}>{L('外す', 'remove')}</a></span>)}
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row"><h3 className="grow">{L('manifest 検証', 'Manifest validation')}</h3>
          {issues.some((i) => i.fixable) && <button className="btn small" onClick={() => guard(async () => { const r = await api.autofix(project.root, m); setManifest(r.manifest); toast(r.applied.length ? r.applied.join('\n') : L('修正はありません', 'Nothing to fix'), 'ok'); })}>{L('自動修正', 'Auto-fix')}</button>}
          <button className="btn small" onClick={generate}>{L('スキャンから再生成', 'Regenerate from scan')}</button>
        </div>
        <IssueList issues={issues} empty={L('問題は見つかりませんでした', 'No issues found')} />
      </div>
    </div>
  );

  function ScanCard() {
    if (!scan) return null;
    return (
      <div className="card">
        <div className="kv">
          <div>{L('フォルダ', 'Folder')}</div><div className="mono">{project!.root}</div>
          <div>{L('検出した種類', 'Detected type')}</div><div>{scan.type ? <span className="badge info">{scan.type}</span> : <span className="badge warn">{L('不明', 'unknown')}</span>}</div>
          <div>{L('エントリ候補', 'Entry candidates')}</div><div className="mono">{scan.entryCandidates.join(', ') || '—'}</div>
          <div>{L('ファイル数', 'Files')}</div><div>{scan.fileCount}{scan.hasNodeModules && <span className="badge" style={{ marginLeft: 8 }}>node_modules</span>}</div>
          <div>{L('環境変数', 'Env vars')}</div><div>{scan.envVars.length}{scan.ports.length > 0 && <span className="dim"> / {L('ポート', 'ports')}: {scan.ports.map((p) => p.value).join(', ')}</span>}</div>
          {scan.assets.length > 0 && <><div>{L('付属ファイル候補', 'Asset candidates')}</div><div className="mono">{scan.assets.map((a) => a.path).join(', ')}</div></>}
        </div>
        <div className="row end"><button className="btn small" onClick={rescan}>{L('再スキャン', 'Rescan')}</button></div>
      </div>
    );
  }
}

/** スキャンからの再生成時に、ユーザーが入力済みの項目を保持する */
function preserve(m: Manifest): Manifest {
  const keep: Manifest = {};
  for (const k of ['display_name', 'long_description', 'icon', 'screenshots', 'tools', 'prompts', 'privacy_policies', 'support', 'documentation']) if (m[k] !== undefined) keep[k] = m[k];
  return keep;
}

function PlatformOverrides({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const [text, setText] = useState(value ? JSON.stringify(value, null, 2) : '');
  const [err, setErr] = useState('');
  useEffect(() => setText(value ? JSON.stringify(value, null, 2) : ''), [JSON.stringify(value)]);
  return (
    <>
      <textarea
        style={{ minHeight: 70 }}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (!e.target.value.trim()) {
            setErr('');
            return onChange('');
          }
          try {
            onChange(JSON.parse(e.target.value));
            setErr('');
          } catch (x: any) {
            setErr(String(x.message));
          }
        }}
      />
      {err && <div style={{ color: 'var(--err)', fontSize: 12 }}>{err}</div>}
    </>
  );
}
