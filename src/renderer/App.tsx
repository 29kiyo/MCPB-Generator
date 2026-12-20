import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { Icon, type IconName } from './Icons';
import { useApp, type Tab } from './store';
import BuildPanel from './components/BuildPanel';
import CreatePanel from './components/CreatePanel';
import EnvPanel from './components/EnvPanel';
import { EnvNotice } from './components/EnvCheck';
import FirstRun from './components/FirstRun';
import { PresetsPanel, SettingsPanel } from './components/MiscPanels';
import ProjectPanel from './components/ProjectPanel';
import TestPanel from './components/TestPanel';

// 重いものは、開くときに読み込む (起動を速くするため)
const EditorPanel = lazy(() => import('./components/EditorPanel')); // Monaco
const HelpPanel = lazy(() => import('./components/HelpPanel')); // Markdown 表示とヘルプ本文

type Mark = 'none' | 'ok' | 'warn' | 'err';

const MAX_LEVEL = 5;

/**
 * 上部バーが1行に収まるように、収まるまで段階的に表示を詰める (0: そのまま → 5: 最小)。
 * ウィンドウの幅や中身が変わるたびに、自動でやり直す。
 */
function useFitLevel(deps: unknown[]) {
  const ref = useRef<HTMLElement>(null);
  const [level, setLevel] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      let l = 0;
      for (; l <= MAX_LEVEL; l++) {
        el.dataset.level = String(l);
        if (el.scrollWidth <= el.clientWidth + 1) break;
      }
      l = Math.min(l, MAX_LEVEL);
      el.dataset.level = String(l);
      setLevel((p) => (p === l ? p : l));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { ref, level };
}

export default function App() {
  const { L, tab, setTab, project, dirty, saveManifest, closeProject, status, needsSetup } = useApp();
  const m = project?.manifest ?? null;
  const closeIt = () => {
    if (!dirty || confirm(L('未保存の変更があります。閉じますか？', 'Unsaved changes. Close anyway?'))) closeProject();
  };

  // 環境変数の検出結果のうち、まだ入力項目に反映していないものの数
  const uc = m?.user_config ?? {};
  const unapplied = (project?.scan?.envVars ?? []).filter((e) => !uc[e.name.toLowerCase()]).length;

  const marks: Record<string, { state: Mark; label: string }> = {
    project: !m
      ? { state: 'none', label: L('manifest がありません', 'No manifest yet') }
      : status.lintErrors > 0
        ? { state: 'err', label: L(`エラー ${status.lintErrors} 件`, `${status.lintErrors} error(s)`) }
        : status.lintWarns > 0
          ? { state: 'warn', label: L(`確認事項 ${status.lintWarns} 件`, `${status.lintWarns} warning(s)`) }
          : { state: 'ok', label: L('問題なし', 'No issues') },
    env:
      !project?.scan || project.scan.envVars.length === 0
        ? { state: 'none', label: L('検出された環境変数はありません', 'No env vars detected') }
        : unapplied > 0
          ? { state: 'warn', label: L(`入力項目に未反映の環境変数が ${unapplied} 件`, `${unapplied} env var(s) not yet applied`) }
          : { state: 'ok', label: L('検出した環境変数はすべて反映済み', 'All detected env vars applied') },
    editor: { state: 'none', label: '' },
    test: status.test === 'ok' ? { state: 'ok', label: L('テスト成功', 'Test passed') } : status.test === 'fail' ? { state: 'err', label: L('テスト失敗', 'Test failed') } : { state: 'none', label: L('未テスト', 'Not tested') },
    build: status.build === 'ok' ? { state: 'ok', label: L(`ビルド済み ${status.buildVersion ?? ''}`, `Built ${status.buildVersion ?? ''}`) } : status.build === 'fail' ? { state: 'err', label: L('ビルド失敗', 'Build failed') } : { state: 'none', label: L('未ビルド', 'Not built') },
  };

  const line: { id: Tab; icon: IconName; label: string }[] = [
    { id: 'project', icon: 'manifest', label: L('概要', 'Overview') },
    { id: 'env', icon: 'sliders', label: L('環境変数', 'Env') },
    { id: 'editor', icon: 'code', label: L('ファイル', 'Files') },
    { id: 'test', icon: 'flask', label: L('テスト', 'Test') },
    { id: 'build', icon: 'box', label: L('ビルド', 'Build') },
  ];
  const tools: { id: Tab; icon: IconName; label: string }[] = [
    { id: 'presets', icon: 'layers', label: L('プリセット', 'Presets') },
    { id: 'settings', icon: 'gear', label: L('設定', 'Settings') },
    { id: 'help', icon: 'help', label: L('ヘルプ', 'Help') },
  ];

  const { ref: barRef, level } = useFitLevel([L('', 'x'), project?.root, m?.name, m?.display_name, dirty, tab, status.test, status.build, status.lintErrors, status.lintWarns, unapplied]);

  return (
    <div className="app">
      <header className="topbar" ref={barRef} data-level={level}>
        <div className="wordmark" title="MCPB Generator">
          <img src="./icon.png" alt="" />
          <div>
            <b>MCPB</b>
            <small>Generator</small>
          </div>
        </div>
        <div className="sep" />
        <button className={`station ${tab === 'create' ? 'active' : ''}`} onClick={() => setTab('create')} aria-current={tab === 'create' ? 'page' : undefined} title={L('開く / 作る', 'Open / Create')}>
          <Icon name="folderPlus" size={16} className="st-ic" />
          <span className="st-label">{L('開く / 作る', 'Open / Create')}</span>
        </button>
        {project && (
          <>
            <div className="sep" />
            <div className="proj-group">
              <button className="proj" onClick={() => setTab('project')} title={project.root}>
                <b>{m?.display_name || m?.name || project.root.split(/[\\/]/).pop()}</b>
                <span>{`\u200E${project.root}`}</span>
              </button>
              <button className="proj-close" onClick={closeIt} title={L('このプロジェクトを閉じて、開く / 作る の画面に戻ります', 'Close this project and go back to Open / Create')} aria-label={L('プロジェクトを閉じる', 'Close project')}>
                <Icon name="x" size={13} />
                <span className="lbl">{L('閉じる', 'Close')}</span>
              </button>
            </div>
          </>
        )}
        <nav className="line" aria-label={L('作業の流れ', 'Workflow')}>
          {line.map((s) => {
            const mk = marks[s.id];
            return (
              <button key={s.id} className={`station ${tab === s.id ? 'active' : ''}`} disabled={!project} onClick={() => setTab(s.id)} aria-current={tab === s.id ? 'page' : undefined} title={[s.label, mk.label].filter(Boolean).join(': ')}>
                <span className={`mark ${mk.state}`} aria-label={mk.label || undefined}>
                  {mk.state === 'ok' ? <Icon name="check" size={9} strokeWidth={3.4} /> : mk.state === 'err' || mk.state === 'warn' ? '!' : null}
                </span>
                <Icon name={s.icon} size={15} className="st-ic" />
                <span className="st-label">{s.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="tools">
          {project?.manifest && dirty && (
            <button className="save-btn" onClick={() => void saveManifest()} title={L('変更を保存', 'Save changes')}>
              <Icon name="save" size={15} />
              <span className="lbl">{L('変更を保存', 'Save changes')}</span>
            </button>
          )}
          {tools.map((t) => (
            <button key={t.id} className={`tool ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} title={t.label} aria-label={t.label}>
              <Icon name={t.icon} size={16} />
              <span className="lbl">{t.label}</span>
            </button>
          ))}
        </div>
      </header>
      <main className="main">
        {tab === 'create' && <CreatePanel />}
        {tab === 'project' && project && <ProjectPanel />}
        {tab === 'env' && project && <EnvPanel />}
        {tab === 'editor' && project && (
          <Suspense fallback={<div className="panel"><div className="empty">{L('エディタを読み込んでいます…', 'Loading editor…')}</div></div>}>
            <EditorPanel />
          </Suspense>
        )}
        {tab === 'test' && project && <TestPanel />}
        {tab === 'build' && project && <BuildPanel />}
        {tab === 'presets' && <PresetsPanel />}
        {tab === 'settings' && <SettingsPanel />}
        {tab === 'help' && (
          <Suspense fallback={<div className="panel"><div className="empty">{L('ヘルプを読み込んでいます…', 'Loading help…')}</div></div>}>
            <HelpPanel />
          </Suspense>
        )}
      </main>
      {needsSetup && <FirstRun />}
      <EnvNotice />
    </div>
  );
}
