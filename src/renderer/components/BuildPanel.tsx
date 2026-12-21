import { useEffect, useState } from 'react';
import type { AssetSpec, BuildResult, HistoryEntry, ProjectConfig } from '../../core/types';
import { api, type AnalyzeResult, type AuditItem, type LicenseReport } from '../api';
import { useApp } from '../store';
import { Icon } from '../Icons';
import { FileList, LaunchCard } from './Extras';
import { GuideViewer } from './Viewers';
import { basename, DropZone, Field, fmtSize, HelpLink, IssueList, newJob, TextLog, useJobLog } from '../ui';

const KINDS = ['roblox-plugin', 'blender-addon', 'unity-package', 'vscode-extension', 'other'];
const guessKind = (name: string) => (/\.(rbxm|rbxmx)$/i.test(name) ? 'roblox-plugin' : /\.unitypackage$/i.test(name) ? 'unity-package' : /\.vsix$/i.test(name) ? 'vscode-extension' : /blender/i.test(name) ? 'blender-addon' : 'other');

export default function BuildPanel() {
  const { L, lang, project, settings, patchSettings, setConfig, guard, toast, dirty, saveManifest, rescan, reloadManifest, setBuildStatus } = useApp();
  const [bump, setBump] = useState<'none' | 'patch' | 'minor' | 'major'>('none');
  const [note, setNote] = useState('');
  const [guide, setGuide] = useState(true);
  const [outDir, setOutDir] = useState('');
  const [allowSecrets, setAllowSecrets] = useState(false);
  const [sign, setSign] = useState(false);
  const [analysis, setAnalysis] = useState<AnalyzeResult | null>(null);
  const [audit, setAudit] = useState<AuditItem[] | null>(null);
  const [lic, setLic] = useState<LicenseReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [building, setBuilding] = useState(false);
  const [result, setResult] = useState<BuildResult | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [verifyMsg, setVerifyMsg] = useState('');
  const job = useJobLog();

  const root = project?.root ?? '';
  useEffect(() => {
    if (root) api.history(root).then(setHistory).catch(() => undefined);
    setAnalysis(null);
    setResult(null);
  }, [root]);

  const [guideFile, setGuideFile] = useState<string | null>(null);
  const [exists, setExists] = useState<Record<string, boolean>>({});
  const guideOf = (file: string) => file.replace(/\.mcpb$/i, '-SETUP.md');
  useEffect(() => {
    const files = history.slice(0, 15).flatMap((h) => [h.file, guideOf(h.file)]);
    if (!files.length) return;
    api.existsMany(files).then((arr) => setExists(Object.fromEntries(files.map((f, i) => [f, arr[i]])))).catch(() => undefined);
  }, [history]);
  const reveal = (p: string) =>
    guard(async () => {
      await api.showInFolder(p);
      toast(L('エクスプローラーで開きました。見当たらないときは、エクスプローラーのタブも確認してください', 'Opened in the file manager. If you cannot see it, check the file manager tabs too'), 'ok');
    });
  const copyPath = (p: string) =>
    guard(async () => {
      await navigator.clipboard.writeText(p);
      toast(L('パスをコピーしました', 'Path copied'), 'ok');
    });

  if (!project) return null;
  if (!project.manifest) return <div className="panel"><div className="empty">{L('先に manifest を生成してください', 'Generate a manifest first')}</div></div>;
  const cfg = project.config;
  const patchCfg = (p: Partial<ProjectConfig>) => setConfig({ ...cfg, ...p });
  const setAsset = (i: number, p: Partial<AssetSpec>) => patchCfg({ assets: cfg.assets.map((a, k) => (k === i ? { ...a, ...p } : a)) });

  const addAssets = (files: string[]) => {
    const add: AssetSpec[] = files.map((f) => ({ source: f, dest: `assets/${basename(f)}`, kind: guessKind(basename(f)) }));
    patchCfg({ assets: [...cfg.assets, ...add.filter((a) => !cfg.assets.some((x) => x.dest === a.dest))] });
  };

  const analyzeOpts = (c: ProjectConfig = cfg) => ({ root, optimize: c.optimize, extraIgnore: c.extraIgnore, assets: c.assets, secretAllow: c.secretAllow, lang });

  // .gitignore 形式でルート基準に固定したパターンを作る (特殊文字はエスケープ)
  const ignorePattern = (file: string) => '/' + file.replace(/([\[\]*?!#\\])/g, '\\$1');
  const excludeFiles = async (files: string[]) => {
    const entry = String(project.manifest?.server?.entry_point ?? '');
    const targets = Array.from(new Set(files)).filter((f) => f !== 'manifest.json');
    if (targets.includes(entry) && !confirm(L(`${entry} はサーバーのエントリポイントです。除外すると起動できなくなります。それでも除外しますか？`, `${entry} is the server entry point. Excluding it will break the server. Continue?`))) return;
    const next: ProjectConfig = { ...cfg, extraIgnore: Array.from(new Set([...cfg.extraIgnore, ...targets.map(ignorePattern)])) };
    await setConfig(next);
    toast(L(`${targets.length} 件を除外パターンに追加しました`, `Added ${targets.length} pattern(s) to the ignore list`), 'ok');
    await preflight(next);
  };
  const allowFinding = async (s: { file: string; rule: string }) => {
    const next: ProjectConfig = { ...cfg, secretAllow: Array.from(new Set([...(cfg.secretAllow ?? []), `${s.file}|${s.rule}`])) };
    await setConfig(next);
    toast(L('誤検出として許可しました (このファイルの同じ種類の検出を今後無視します)', 'Allowed as a false positive for this file and rule'), 'ok');
    await preflight(next);
  };

  const preflight = (c?: ProjectConfig) =>
    guard(async () => {
      if (dirty) await saveManifest();
      setChecking(true);
      try {
        const a = await api.analyze(analyzeOpts(c));
        if ('error' in a) throw new Error(a.error);
        setAnalysis(a);
        const [au, li] = await Promise.all([api.audit(root, lang).catch(() => null), api.licenses(root).catch(() => null)]);
        setAudit(au);
        setLic(li);
      } finally {
        setChecking(false);
      }
    });

  const doBuild = () =>
    guard(async () => {
      if (dirty) await saveManifest();
      setBuilding(true);
      setResult(null);
      setVerifyMsg('');
      const id = newJob();
      job.start(id);
      try {
        const r = await api.build(
          {
            root, outDir: outDir || undefined, bundle: cfg.bundle, optimize: cfg.optimize, bump, writeGuide: guide, note: note || undefined,
            allowSecrets, sign: sign && settings?.sign ? settings.sign : null, assets: cfg.assets, extraIgnore: cfg.extraIgnore, secretAllow: cfg.secretAllow, lang,
          },
          id,
        );
        setResult(r);
        setBuildStatus(r.ok ? 'ok' : 'fail', r.version);
        if (r.ok) {
          toast(L('ビルド完了', 'Build complete'), 'ok');
          setNote('');
          setBump('none');
          api.history(root).then(setHistory).catch(() => undefined);
          await reloadManifest();
          await rescan();
        } else toast(r.error ?? 'failed', 'err');
      } finally {
        job.stop();
        setBuilding(false);
      }
    });

  const totalMax = analysis ? Math.max(...analysis.breakdown.byTopDir.map((d) => d.bytes), 1) : 1;
  const secretsHigh = analysis?.secrets.filter((s) => s.severity === 'high').length ?? 0;

  return (
    <div className="panel">
      <div className="row"><h2 className="grow">{L('ビルド', 'Build')}</h2><HelpLink topic="build" /></div>
      <p className="sub">{L('.mcpb を書き出す前の検証・サイズ確認・機密チェックから、署名・配布ガイド生成までをここで行います。', 'Validate, inspect size, scan for secrets, then package, sign and generate a distribution guide.')}</p>

      <LaunchCard L={L} manifest={project.manifest} />
      {bump === 'none' && history.some((h) => h.version === project.manifest?.version) && (
        <div className="issue warn"><span className="dot" />{L(`${project.manifest.version} はビルド済みです`, `${project.manifest.version} was already built`)} <button className="btn small" onClick={() => setBump('patch')}>{L('パッチ番号を上げる', 'Bump patch')}</button></div>
      )}
      <div className="card">
        <h3>{L('パッケージ設定', 'Packaging options')}</h3>
        <div className="grid2">
          <Field label={L('依存関係の同梱 (ランタイム全部入り)', 'Dependency bundling')}
            hint={cfg.bundle === 'none' ? L('現在のフォルダの内容をそのまま使います', 'Packs the folder as-is') : cfg.bundle === 'deps' ? L('Node: npm ci --omit=dev / Python: pip で server/lib に取得して同梱します', 'Node: npm ci --omit=dev / Python: pip into server/lib') : L('esbuild で 1 ファイルにまとめ node_modules を不要にします (Node のみ)', 'Bundle into one file with esbuild (Node only)')}>
            <select value={cfg.bundle} onChange={(e) => patchCfg({ bundle: e.target.value as any })}>
              <option value="none">{L('しない (今のフォルダのまま)', 'None (as-is)')}</option>
              <option value="deps">{L('依存関係を同梱する', 'Bundle dependencies')}</option>
              <option value="single-file">{L('単一ファイルにバンドル (Node)', 'Single-file bundle (Node)')}</option>
            </select>
          </Field>
          <Field label={L('バージョン', 'Version bump')}>
            <select value={bump} onChange={(e) => setBump(e.target.value as any)}>
              <option value="none">{L(`そのまま (${project.manifest.version})`, `Keep (${project.manifest.version})`)}</option>
              <option value="patch">patch</option><option value="minor">minor</option><option value="major">major</option>
            </select>
          </Field>
          <Field label={L('変更メモ (CHANGELOG.md と履歴に記録)', 'Release note (CHANGELOG.md & history)')} wide><input type="text" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <Field label={L('除外パターン (.mcpbignore 形式・1行1つ)', 'Extra ignore patterns (one per line)')} wide>
            <textarea style={{ minHeight: 50 }} value={cfg.extraIgnore.join('\n')} onChange={(e) => patchCfg({ extraIgnore: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })} placeholder={'*.sqlite\nnotes/'} />
          </Field>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <label className="check"><input type="checkbox" checked={cfg.optimize} onChange={(e) => patchCfg({ optimize: e.target.checked })} />{L('サイズ最適化 (テスト・ドキュメント・キャッシュ等を除外)', 'Optimize size (drop tests/docs/caches)')}</label>
          <label className="check"><input type="checkbox" checked={guide} onChange={(e) => setGuide(e.target.checked)} />{L('配布用セットアップガイドを生成', 'Generate setup guide')}</label>
          <label className="check"><input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} />{L('署名する', 'Sign')}</label>
        </div>
        {sign && (
          <div className="row" style={{ marginTop: 10 }}>
            {settings?.sign ? <span className="mono dim">{settings.sign.cert}</span> : <span className="badge warn">{L('証明書が未設定です', 'No certificate set')}</span>}
            <button className="btn small" onClick={() => guard(async () => { const c = await api.pickFile(L('証明書 (PEM)', 'Certificate (PEM)'), [{ name: 'PEM', extensions: ['pem', 'crt', 'cer'] }]); if (!c) return; const k = await api.pickFile(L('秘密鍵 (PEM)', 'Private key (PEM)'), [{ name: 'PEM', extensions: ['pem', 'key'] }]); if (k) await patchSettings({ sign: { cert: c, key: k } }); })}>{L('証明書を選択…', 'Choose cert…')}</button>
            <button className="btn small" onClick={() => guard(async () => { const cn = project.manifest?.author?.name ?? 'MCPB Generator'; const r = await api.genCert(cn); await patchSettings({ sign: r }); toast(L('自己署名証明書を作成しました (社内配布・検証用)', 'Self-signed certificate created (for internal/testing use)'), 'ok'); })}>{L('自己署名証明書を作る', 'Create self-signed')}</button>
          </div>
        )}
        <div className="row" style={{ marginTop: 10 }}>
          <span className="lbl">{L('出力先:', 'Output:')}</span>
          <span className="mono">{outDir || `${root}\\dist-mcpb`}</span>
          <button className="btn small" onClick={() => guard(async () => { const d = await api.pickFolder(); if (d) setOutDir(d); })}>{L('変更…', 'Change…')}</button>
          {outDir && <button className="btn small" onClick={() => setOutDir('')}>{L('既定に戻す', 'Reset')}</button>}
        </div>
      </div>

      <div className="card">
        <h3>{L('付属ファイル (プラグイン・アドオン等)', 'Bundled assets (plugins, add-ons…)')}</h3>
        <p className="sub">{L('Roblox Studio の .rbxm、Blender / Unity 用アドオンなどを同じパッケージに入れ、セットアップ手順書に導入方法を自動で書き出します。', 'Include Roblox .rbxm, Blender/Unity add-ons, etc. Install steps are written into the setup guide automatically.')}</p>
        {cfg.assets.length > 0 && (
          <table>
            <thead><tr><th>{L('元ファイル', 'Source')}</th><th>{L('パッケージ内の場所', 'Path in package')}</th><th>{L('種類', 'Kind')}</th><th>{L('メモ', 'Note')}</th><th /></tr></thead>
            <tbody>
              {cfg.assets.map((a, i) => (
                <tr key={i}>
                  <td className="mono" title={a.source} style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.source}</td>
                  <td><input type="text" value={a.dest} onChange={(e) => setAsset(i, { dest: e.target.value })} /></td>
                  <td><select value={a.kind} onChange={(e) => setAsset(i, { kind: e.target.value })}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></td>
                  <td><input type="text" value={a.description ?? ''} onChange={(e) => setAsset(i, { description: e.target.value })} /></td>
                  <td><button className="btn small danger" onClick={() => patchCfg({ assets: cfg.assets.filter((_, k) => k !== i) })}><Icon name="x" size={13} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div style={{ marginTop: 8 }}>
          <DropZone onFiles={addAssets}>
            {L('ファイルをドロップして追加', 'Drop files to add')} <button className="btn small" onClick={() => guard(async () => addAssets(await api.pickFiles(L('同梱するファイル', 'Files to bundle'))))}>{L('選択…', 'Choose…')}</button>
            {project.scan && project.scan.assets.filter((a) => !cfg.assets.some((x) => x.source === a.path)).map((a) => (
              <div key={a.path} style={{ marginTop: 6 }}><span className="mono">{a.path}</span> <button className="btn small" onClick={() => patchCfg({ assets: [...cfg.assets, { source: a.path, dest: `assets/${basename(a.path)}`, kind: a.kind }] })}>{L('検出されたファイルを追加', 'Add detected file')}</button></div>
            ))}
          </DropZone>
        </div>
      </div>

      <div className="card">
        <div className="row"><h3 className="grow">{L('事前チェック', 'Pre-flight checks')}</h3><button className="btn" disabled={checking} onClick={() => preflight()}>{checking ? L('チェック中…', 'Checking…') : L('検証・サイズ・機密・脆弱性・ライセンスを確認', 'Run all checks')}</button></div>
        {analysis && (
          <>
            <h3 style={{ marginTop: 14 }}>{L('manifest 検証', 'Manifest validation')}</h3>
            <IssueList issues={analysis.issues} empty={L('問題なし', 'No issues')} />

            <h3 style={{ marginTop: 14 }}>{L('機密情報チェック', 'Secret scan')} {analysis.secrets.length ? <span className={`badge ${secretsHigh ? 'err' : 'warn'}`}>{analysis.secrets.length}</span> : <span className="badge ok">OK</span>}</h3>
            {analysis.secrets.length > 0 && (
              <>
                <table>
                  <thead><tr><th>{L('重要度', 'Severity')}</th><th>{L('ファイル', 'File')}</th><th>{L('行', 'Line')}</th><th>{L('種類', 'Rule')}</th><th>{L('内容(一部)', 'Preview')}</th><th /></tr></thead>
                  <tbody>{analysis.secrets.slice(0, 40).map((s, i) => (
                    <tr key={i}>
                      <td><span className={`badge ${s.severity === 'high' ? 'err' : 'warn'}`}>{s.severity}</span></td>
                      <td className="mono">{s.file}</td><td>{s.line || '-'}</td><td>{s.rule}</td><td className="mono">{s.preview}</td>
                      <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                        <button className="btn small" title={L('このファイルをパッケージから除外します', 'Exclude this file from the package')} onClick={() => guard(() => excludeFiles([s.file]))}>{L('除外に追加', 'Exclude')}</button>{' '}
                        {s.line > 0 && <button className="btn small" title={L('誤検出なので今後は無視します (ファイルは同梱されます)', 'False positive: ignore from now on (the file stays in the package)')} onClick={() => guard(() => allowFinding(s))}>{L('誤検出として許可', 'Allow')}</button>}
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
                <div className="row" style={{ marginTop: 8 }}>
                  <button className="btn small" onClick={() => guard(() => excludeFiles(analysis.secrets.map((s) => s.file)))}>{L(`検出されたファイルをすべて除外に追加 (${new Set(analysis.secrets.map((s) => s.file)).size} 件)`, `Exclude all flagged files (${new Set(analysis.secrets.map((s) => s.file)).size})`)}</button>
                  <span className="dim">{L('「除外」はそのファイルをパッケージに入れません。サーバーが実行時に読むファイルを除外すると動かなくなるので注意してください。', 'Excluded files are not packaged; do not exclude files the server needs at runtime.')}</span>
                </div>
                <label className="check" style={{ marginTop: 6 }}><input type="checkbox" checked={allowSecrets} onChange={(e) => setAllowSecrets(e.target.checked)} />{L('内容を確認したうえで、機密の疑いがあっても続行する', 'I reviewed the findings; build anyway')}</label>
              </>
            )}

            <FileList L={L} files={analysis.files} onExclude={(f) => guard(() => excludeFiles(f))} />
            <h3 style={{ marginTop: 14 }}>{L('サイズ内訳', 'Size breakdown')} <span className="dim">{analysis.fileCount} files / {fmtSize(analysis.breakdown.totalUnpacked)} ({L('展開時', 'unpacked')}, {L(`${analysis.ignoredCount} 件除外`, `${analysis.ignoredCount} excluded`)})</span></h3>
            {cfg.bundle !== 'none' && <div className="dim" style={{ marginBottom: 6 }}>{L('※ 依存関係の同梱は実ビルド時に行われるため、ここには含まれていません', 'Dependencies are fetched at build time and are not counted here')}</div>}
            <table>
              <tbody>
                {analysis.breakdown.byTopDir.slice(0, 18).map((d) => (
                  <tr key={d.name}><td className="mono" style={{ width: 240 }}>{d.name}</td><td style={{ width: 90 }}>{fmtSize(d.bytes)}</td><td style={{ width: 70 }} className="dim">{d.files}</td><td><div className="bar"><i style={{ width: `${Math.max(2, (d.bytes / totalMax) * 100)}%` }} /></div></td></tr>
                ))}
              </tbody>
            </table>
            <details style={{ marginTop: 8 }}><summary className="dim" style={{ cursor: 'pointer' }}>{L('大きいファイル Top 15', 'Largest files (top 15)')}</summary>
              <table><tbody>{analysis.breakdown.largest.map((f) => <tr key={f.path}><td className="mono">{f.path}</td><td style={{ width: 100 }}>{fmtSize(f.bytes)}</td></tr>)}</tbody></table>
            </details>
          </>
        )}
        {audit && (
          <>
            <h3 style={{ marginTop: 14 }}>{L('依存関係の脆弱性', 'Dependency vulnerabilities')}</h3>
            {audit.map((a) => (
              <div key={a.tool} style={{ marginBottom: 8 }}>
                <div className="row"><b>{a.tool}</b>{a.ok ? Object.entries(a.counts).map(([k, v]) => <span key={k} className={`badge ${v ? (k === 'critical' || k === 'high' ? 'err' : 'warn') : 'ok'}`}>{k}: {v}</span>) : <span className="badge warn">{L('未実行', 'not run')}</span>}</div>
                {a.note && <div className="dim">{a.note}</div>}
                {a.items.length > 0 && <div className="scroll-sm"><table><tbody>{a.items.slice(0, 30).map((it, i) => <tr key={i}><td className="mono">{it.name}</td><td><span className={`badge ${it.severity === 'critical' || it.severity === 'high' ? 'err' : 'warn'}`}>{it.severity}</span></td><td className="dim">{it.detail}</td></tr>)}</tbody></table></div>}
              </div>
            ))}
          </>
        )}
        {lic && lic.total > 0 && (
          <>
            <h3 style={{ marginTop: 14 }}>{L('同梱ライブラリのライセンス', 'Bundled library licenses')} <span className="dim">({lic.total})</span></h3>
            <div className="chips">{Object.entries(lic.byLicense).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => <span key={k} className="badge">{k}: {v}</span>)}</div>
            {lic.copyleft.length > 0 && <div className="issue warn" style={{ marginTop: 6 }}><span className="dot" />{L('コピーレフト系ライセンスを含みます: ', 'Contains copyleft licenses: ')}{lic.copyleft.slice(0, 8).map((p) => `${p.name} (${p.license})`).join(', ')}</div>}
            {lic.unknown.length > 0 && <div className="dim" style={{ marginTop: 4 }}>{L(`ライセンス不明: ${lic.unknown.length} 件`, `Unknown license: ${lic.unknown.length}`)}</div>}
          </>
        )}
      </div>

      <div className="sticky-actions">
        <div className="row">
          <button className="btn primary big" disabled={building} onClick={doBuild}>{building ? L('ビルド中…', 'Building…') : <><Icon name="box" size={18} />{L('.mcpb を作成', 'Build .mcpb')}</>}</button>
          {cfg.bundle !== 'none' && <span className="dim">{L('依存関係の取得に数分かかることがあります', 'Fetching dependencies may take a few minutes')}</span>}
        </div>
      </div>

      {(job.lines.length > 0 || result) && (
        <div className="card" style={{ marginTop: 14 }}>
          <TextLog lines={job.lines} height={150} />
          {result && !result.ok && (
            <div style={{ marginTop: 10 }}>
              <div style={{ color: 'var(--err)' }}>{result.error}</div>
              <IssueList issues={result.issues.filter((i) => i.level === 'error')} />
              {result.secrets.filter((s) => s.severity === 'high').slice(0, 10).map((s, i) => <div key={i} className="mono dim">{s.file}:{s.line} — {s.rule} {s.preview}</div>)}
            </div>
          )}
          {result?.ok && (
            <div style={{ marginTop: 10 }}>
              <div className="tag">
                <div className="tag-stub">
                  <span className="tag-hole" />
                  <div className="tag-ver">v{result.version}</div>
                  {result.signed && <span className="tag-seal">{L('署名済み', 'Signed')}</span>}
                </div>
                <div className="tag-body">
                  <div className="tag-file">{(result.outputPath ?? '').split(/[\\/]/).pop()}</div>
                  <div className="kv">
                    <div>{L('サイズ', 'Size')}</div><div>{fmtSize(result.size ?? 0)} ({result.fileCount} {L('ファイル', 'files')})</div>
                    <div>SHA-256</div><div className="mono" style={{ wordBreak: 'break-all' }}>{result.sha256}</div>
                    <div>{L('保存先', 'Saved to')}</div><div className="mono" style={{ wordBreak: 'break-all' }}>{result.outputPath}</div>
                    {result.guidePath && <><div>{L('配布ガイド', 'Setup guide')}</div><div className="mono" style={{ wordBreak: 'break-all' }}>{result.guidePath}</div></>}
                  </div>
                </div>
              </div>
              <div className="row" style={{ marginTop: 10 }}>
                <button className="btn" onClick={() => reveal(result.outputPath!)}><Icon name="folder" size={14} />{L('フォルダで表示', 'Show in folder')}</button>
                {result.guidePath && <button className="btn" onClick={() => setGuideFile(result.guidePath!)}>{L('ガイドを開く', 'Open guide')}</button>}
                {result.signed && <button className="btn" onClick={() => guard(async () => {
                  const v = await api.verify(result.outputPath!);
                  setVerifyMsg(v.status === 'untrusted'
                    ? L(`署名あり (証明書は OS 未信頼${v.publisher ? ': ' + v.publisher : ''})`, `Signed (certificate not trusted by OS${v.publisher ? ': ' + v.publisher : ''})`)
                    : `${v.status}${v.publisher ? ' — ' + v.publisher : ''}`);
                })}>{L('署名を検証', 'Verify signature')}</button>}
                {verifyMsg && <span className="badge info">{verifyMsg}</span>}
                <button className="btn push-right" onClick={() => copyPath(result.outputPath!)}><Icon name="copy" size={14} />{L('パスをコピー', 'Copy path')}</button>
              </div>
              {result.issues.filter((i) => i.level !== 'info').length > 0 && <IssueList issues={result.issues.filter((i) => i.level !== 'info')} />}
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="card">
          <h3>{L('ビルド履歴', 'Build history')}</h3>
          <table>
            <thead><tr><th>{L('版', 'Version')}</th><th>{L('日時', 'Date')}</th><th>{L('サイズ', 'Size')}</th><th>{L('メモ', 'Note')}</th><th /></tr></thead>
            <tbody>
              {history.slice(0, 15).map((h, i) => (
                <tr key={i}>
                  <td>{h.version} {h.signed && <span className="badge ok">signed</span>}</td>
                  <td className="dim">{new Date(h.builtAt).toLocaleString()}</td>
                  <td>{fmtSize(h.sizeBytes)}</td>
                  <td>{h.note ?? ''}</td>
                  <td style={{ textAlign: 'right' }}>
                    {/* どの行も、同じ位置に同じボタンが並ぶ (ガイドが無い行は、その場所を空けておく)。パスのコピーは一番右 */}
                    <div className="hist-actions">
                      {exists[h.file] === false ? (
                        <span className="badge err">{L('ファイルなし', 'missing')}</span>
                      ) : exists[guideOf(h.file)] ? (
                        <button className="btn small" onClick={() => setGuideFile(guideOf(h.file))}>{L('ガイド', 'Guide')}</button>
                      ) : (
                        <span />
                      )}
                      <button className="btn small" disabled={exists[h.file] === false} onClick={() => reveal(h.file)}>{L('フォルダで表示', 'Show')}</button>
                      <button className="icon" disabled={exists[h.file] === false} onClick={() => copyPath(h.file)} aria-label={L('パスをコピー', 'Copy path')} title={L('パスをコピー', 'Copy path')}><Icon name="copy" size={15} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {guideFile && <GuideViewer file={guideFile} onClose={() => setGuideFile(null)} />}
    </div>
  );
}
