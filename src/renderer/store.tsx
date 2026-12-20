import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Lang, Manifest, ProjectConfig, ScanResult } from '../core/types';
import { api, type Settings } from './api';

export type Tab = 'create' | 'project' | 'env' | 'editor' | 'test' | 'build' | 'presets' | 'settings' | 'help';

export interface ProjectState {
  root: string;
  scan: ScanResult | null;
  manifest: Manifest | null;
  savedJson: string;
  config: ProjectConfig;
}

interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'err' | 'info';
}

/** 上部のライン (工程) に表示する、プロジェクトの状態 */
export interface LineStatus {
  lintErrors: number;
  lintWarns: number;
  test: 'none' | 'ok' | 'fail';
  build: 'none' | 'ok' | 'fail';
  buildVersion?: string;
}

interface Ctx {
  lang: Lang;
  L: (ja: string, en: string) => string;
  settings: Settings | null;
  patchSettings: (p: Partial<Settings>) => Promise<void>;
  refreshSettings: () => Promise<void>;
  needsSetup: boolean;
  completeSetup: (p: { workspace: string; lang: Lang; theme: NonNullable<Settings['theme']> }) => Promise<boolean>;
  tab: Tab;
  setTab: (t: Tab) => void;
  project: ProjectState | null;
  dirty: boolean;
  openProject: (root: string) => Promise<void>;
  closeProject: () => void;
  rescan: () => Promise<void>;
  setManifest: (m: Manifest) => void;
  saveManifest: () => Promise<boolean>;
  reloadManifest: () => Promise<void>;
  setConfig: (c: ProjectConfig) => Promise<void>;
  toast: (text: string, kind?: Toast['kind']) => void;
  guard: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  isDark: boolean;
  status: LineStatus;
  setTestStatus: (s: LineStatus['test']) => void;
  setBuildStatus: (s: LineStatus['build'], version?: string) => void;
  helpTopic: string | null;
  openHelp: (topic?: string) => void;
}

const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(AppCtx);
  if (!c) throw new Error('AppCtx missing');
  return c;
};

const EMPTY_CONFIG: ProjectConfig = { assets: [], bundle: 'none', optimize: true, extraIgnore: [], secretAllow: [] };
const EMPTY_STATUS: LineStatus = { lintErrors: 0, lintWarns: 0, test: 'none', build: 'none' };

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tab, setTab] = useState<Tab>('create');
  const [project, setProject] = useState<ProjectState | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [status, setStatus] = useState<LineStatus>(EMPTY_STATUS);
  const [helpTopic, setHelpTopic] = useState<string | null>(null);
  const seq = useRef(0);

  const lang: Lang = settings?.lang ?? 'ja';
  const L = useCallback((ja: string, en: string) => (lang === 'ja' ? ja : en), [lang]);

  // テーマ (ダーク / ライト / システムに合わせる)
  const theme = settings?.theme ?? 'dark';
  const [isDark, setIsDark] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && mq.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      setIsDark(dark);
    };
    apply();
    if (theme === 'system') {
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [theme]);

  useEffect(() => {
    api.info().then((i) => setSettings(i.settings)).catch(() => undefined);
  }, []);

  const toast = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 9000 : 3500);
  }, []);

  const guard = useCallback(
    async <T,>(fn: () => Promise<T>) => {
      try {
        return await fn();
      } catch (e: any) {
        toast(String(e?.message ?? e), 'err');
        return undefined;
      }
    },
    [toast],
  );

  const patchSettings = useCallback(async (p: Partial<Settings>) => {
    const s = await api.setSettings(p);
    setSettings(s);
  }, []);

  const refreshSettings = useCallback(async () => {
    const i = await api.info();
    setSettings(i.settings);
  }, []);

  const needsSetup = !!settings && !settings.setupDone;
  const completeSetup = useCallback(
    async (p: { workspace: string; lang: Lang; theme: NonNullable<Settings['theme']> }) => {
      try {
        await api.ensureDir(p.workspace);
        await patchSettings({ ...p, setupDone: true });
        return true;
      } catch (e: any) {
        toast(String(e?.message ?? e), 'err');
        return false;
      }
    },
    [patchSettings, toast],
  );

  const loadProject = useCallback(async (root: string): Promise<ProjectState> => {
    const [scan, manifest, config] = await Promise.all([api.scan(root), api.readManifest(root), api.getConfig(root)]);
    return { root, scan, manifest, savedJson: manifest ? JSON.stringify(manifest) : '', config: config ?? EMPTY_CONFIG };
  }, []);

  const openProject = useCallback(
    async (root: string) => {
      await guard(async () => {
        const p = await loadProject(root);
        setProject(p);
        setStatus(EMPTY_STATUS);
        const s = await api.addRecent(root);
        setSettings(s);
        setTab('project');
      });
    },
    [guard, loadProject],
  );

  const closeProject = useCallback(() => {
    setProject(null);
    setStatus(EMPTY_STATUS);
    setTab('create');
  }, []);

  const rescan = useCallback(async () => {
    if (!project) return;
    await guard(async () => {
      const scan = await api.scan(project.root);
      setProject((p) => (p ? { ...p, scan } : p));
    });
  }, [project, guard]);

  const setManifest = useCallback((m: Manifest) => setProject((p) => (p ? { ...p, manifest: m } : p)), []);

  const saveManifest = useCallback(async () => {
    if (!project?.manifest) return false;
    const r = await guard(async () => {
      await api.writeManifest(project.root, project.manifest!);
      setProject((p) => (p ? { ...p, savedJson: JSON.stringify(p.manifest) } : p));
      return true;
    });
    return !!r;
  }, [project, guard]);

  const reloadManifest = useCallback(async () => {
    if (!project) return;
    await guard(async () => {
      const m = await api.readManifest(project.root);
      setProject((p) => (p ? { ...p, manifest: m, savedJson: m ? JSON.stringify(m) : '' } : p));
    });
  }, [project, guard]);

  const setConfig = useCallback(
    async (c: ProjectConfig) => {
      if (!project) return;
      await guard(async () => {
        await api.setConfig(project.root, c);
        setProject((p) => (p ? { ...p, config: c } : p));
      });
    },
    [project, guard],
  );

  // manifest の検証結果を、上部のラインの「概要」工程に反映する
  const manifestJson = project?.manifest ? JSON.stringify(project.manifest) : '';
  useEffect(() => {
    if (!project?.manifest) {
      setStatus((s) => ({ ...s, lintErrors: 0, lintWarns: 0 }));
      return;
    }
    const t = setTimeout(() => {
      api
        .lint(project.root, project.manifest!, lang)
        .then((issues) => setStatus((s) => ({ ...s, lintErrors: issues.filter((i) => i.level === 'error').length, lintWarns: issues.filter((i) => i.level === 'warn').length })))
        .catch(() => undefined);
    }, 450);
    return () => clearTimeout(t);
  }, [project?.root, manifestJson, lang]);

  const setTestStatus = useCallback((test: LineStatus['test']) => setStatus((s) => ({ ...s, test })), []);
  const setBuildStatus = useCallback((build: LineStatus['build'], buildVersion?: string) => setStatus((s) => ({ ...s, build, buildVersion: buildVersion ?? s.buildVersion })), []);
  const openHelp = useCallback((topic?: string) => {
    setHelpTopic(topic ?? null);
    setTab('help');
  }, []);

  const dirty = !!project?.manifest && JSON.stringify(project.manifest) !== project.savedJson;

  const value = useMemo<Ctx>(
    () => ({
      lang, L, settings, patchSettings, refreshSettings, needsSetup, completeSetup, tab, setTab, project, dirty, openProject, closeProject, rescan, setManifest, saveManifest,
      reloadManifest, setConfig, toast, guard, isDark, status, setTestStatus, setBuildStatus, helpTopic, openHelp,
    }),
    [lang, L, settings, patchSettings, refreshSettings, needsSetup, completeSetup, tab, project, dirty, openProject, closeProject, rescan, setManifest, saveManifest, reloadManifest, setConfig, toast, guard, isDark, status, setTestStatus, setBuildStatus, helpTopic, openHelp],
  );

  return (
    <AppCtx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </AppCtx.Provider>
  );
}
