import type { EnvCheck } from '../core/envcheck';
import type { ApiSpec } from '../core/apiBuilder';
import type { OpenApiOp } from '../core/openapi';
import type { WebDiscovery, WebMcpGroup } from '../core/webImport';
import type {
  AssetSpec, BuildResult, DetectedEnv, HistoryEntry, Issue, Lang, LogEntry, Manifest, Preset, ProjectConfig, ScanResult, SecretFinding, SizeBreakdown, TestResult,
} from '../core/types';

declare global {
  interface Window {
    api: {
      invoke(channel: string, ...args: unknown[]): Promise<{ ok: boolean; data?: any; error?: string }>;
      on(channel: string, cb: (payload: any) => void): () => void;
      pathForFile(file: File): string;
    };
  }
}

async function call<T = any>(channel: string, ...args: unknown[]): Promise<T> {
  const r = await window.api.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error ?? 'unknown error');
  return r.data as T;
}

export interface Settings {
  lang: Lang;
  workspace: string;
  recent: string[];
  sign?: { cert: string; key: string };
  theme?: 'dark' | 'light' | 'system';
  setupDone?: boolean;
  envNoticeShown?: boolean;
}
export interface AppPaths {
  local: string;
  roaming: string;
  home: string;
  platform: string;
}
export interface DirEntry {
  name: string;
  isDir: boolean;
  size: number;
}
export interface FileContent {
  content: string;
  binary: boolean;
  tooLarge: boolean;
  size: number;
}
export interface AnalyzeResult {
  fileCount: number;
  ignoredCount: number;
  breakdown: SizeBreakdown;
  files: { path: string; bytes: number }[];
  secrets: SecretFinding[];
  issues: Issue[];
}
export interface AuditItem {
  tool: string;
  ok: boolean;
  counts: Record<string, number>;
  items: { name: string; severity: string; detail?: string }[];
  note?: string;
}
export interface LicenseReport {
  total: number;
  byLicense: Record<string, number>;
  copyleft: { name: string; version: string; license: string }[];
  unknown: { name: string; version: string; license: string }[];
  packages: { name: string; version: string; license: string }[];
}
export interface ClaudeServerEntry {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  kind: 'local-node' | 'local-python' | 'npx' | 'other';
  localScript?: string;
  npmPackage?: string;
}
export interface ReleaseAsset {
  name: string;
  size: number;
  url: string;
  platform: 'win32' | 'darwin' | 'linux' | null;
  arch: 'x64' | 'arm64' | 'x86' | 'universal' | null;
  recommended: boolean;
  kind: string;
}

export const api = {
  info: () => call<{ version: string; userData: string; platform: string; settings: Settings }>('app:info'),
  setSettings: (patch: Partial<Settings>) => call<Settings>('settings:set', patch),
  paths: () => call<AppPaths>('app:paths'),
  ensureDir: (dir: string) => call<string>('fs:ensureDir', dir),
  isDir: (p: string) => call<boolean>('fs:isDir', p),
  findClaudeConfig: () => call<string[]>('config:find'),
  recentStatus: (paths: string[]) => call<{ path: string; exists: boolean; hasManifest: boolean }[]>('recent:status', paths),
  removeRecent: (p: string) => call<Settings>('recent:remove', p),
  trashProject: (root: string, lang: Lang) => call<{ cancelled?: boolean; trashed?: boolean; removed?: boolean }>('project:trash', root, lang),
  envCheck: (lang: Lang) => call<EnvCheck>('env:check', lang),
  licenseTexts: () => call<{ license: string; notices: string; version: string }>('app:license'),
  existsMany: (paths: string[]) => call<boolean[]>('fs:existsMany', paths),
  readGuide: (file: string) => call<string>('guide:read', file),
  webDiscover: (url: string, lang: Lang) => call<WebDiscovery>('web:discover', url, lang),
  webOpenApi: (specUrl: string, lang: Lang) => call<{ spec: ApiSpec; ops: OpenApiOp[]; authNote?: string }>('web:openapi', specUrl, lang),
  webConvert: (group: WebMcpGroup, workspace: string, sourceUrl: string, title: string | undefined, job: string, lang: Lang) =>
    call<{ root: string; manifest: Manifest; notes: string[]; warnings: string[] }>('web:convert', group, workspace, sourceUrl, title, job, lang),
  addRecent: (root: string) => call<Settings>('settings:addRecent', root),
  pickFolder: (title?: string, defaultPath?: string) => call<string | null>('dialog:folder', title, defaultPath),
  pickFile: (title?: string, filters?: { name: string; extensions: string[] }[]) => call<string | null>('dialog:file', title, filters),
  pickFiles: (title?: string, filters?: { name: string; extensions: string[] }[]) => call<string[]>('dialog:files', title, filters),
  showInFolder: (p: string) => call('shell:show', p),
  openPath: (p: string) => call('shell:open', p),
  openExternal: (u: string) => call('shell:external', u),

  scan: (root: string) => call<ScanResult>('project:scan', root),
  readManifest: (root: string) => call<Manifest | null>('project:readManifest', root),
  writeManifest: (root: string, m: Manifest) => call('project:writeManifest', root, m),
  generateManifest: (root: string, o: { lang: Lang; manifestVersion?: string; author?: string }) => call<Manifest>('project:generate', root, o),
  lint: (root: string, m: Manifest, lang: Lang) => call<Issue[]>('project:lint', root, m, lang),
  autofix: (root: string, m: Manifest) => call<{ manifest: Manifest; applied: string[] }>('project:autofix', root, m),
  applyEnv: (m: Manifest, envs: DetectedEnv[], lang: Lang) => call<Manifest>('project:applyEnv', m, envs, lang),
  bump: (v: string, kind: 'patch' | 'minor' | 'major') => call<string>('project:bump', v, kind),
  getConfig: (root: string) => call<ProjectConfig>('project:getConfig', root),
  setConfig: (root: string, cfg: ProjectConfig) => call('project:setConfig', root, cfg),
  history: (root: string) => call<HistoryEntry[]>('project:history', root),
  runNpmBuild: (root: string, job: string, lang: Lang) => call<{ ok: boolean; message: string }>('project:build', root, job, lang),
  createProjectDir: (parent: string, name: string) => call<string>('project:create', parent, name),

  list: (root: string, rel: string) => call<DirEntry[]>('fs:list', root, rel),
  read: (root: string, rel: string) => call<FileContent>('fs:read', root, rel),
  write: (root: string, rel: string, content: string) => call('fs:write', root, rel, content),
  create: (root: string, rel: string, isDir: boolean) => call('fs:create', root, rel, isDir),
  remove: (root: string, rel: string) => call('fs:delete', root, rel),
  rename: (root: string, from: string, to: string) => call('fs:rename', root, from, to),
  copyIn: (root: string, src: string, destRel: string) => call<string>('fs:copyIn', root, src, destRel),
  setIcon: (root: string, base64Png: string) => call<string>('icon:set', root, base64Png),
  addScreenshot: (root: string, src: string) => call<string>('shot:add', root, src),
  dataUrl: (root: string, rel: string) => call<string | null>('fs:readDataUrl', root, rel),

  test: (root: string, m: Manifest, values: Record<string, any>, strictEnv: boolean, lang: Lang) => call<TestResult>('test:run', root, m, values, strictEnv, lang),
  checkPorts: (ports: number[]) => call<{ port: number; free: boolean }[]>('port:check', ports),
  freePort: (start: number) => call<number>('port:free', start),
  assignPorts: (m: Manifest, root: string, start: number) => call<{ manifest: Manifest; changes: { key: string; port: number }[] }>('port:assign', m, root, start),

  analyze: (o: any) => call<AnalyzeResult | { error: string }>('build:analyze', o),
  build: (o: any, job: string) => call<BuildResult>('build:run', o, job),
  audit: (root: string, lang: Lang) => call<AuditItem[]>('audit:run', root, lang),
  licenses: (root: string) => call<LicenseReport>('license:report', root),
  genCert: (cn: string) => call<{ cert: string; key: string }>('sign:generate', cn),
  verify: (file: string) => call<{ status: string; [k: string]: any }>('sign:verify', file),

  genApi: (spec: any, outDir: string, lang: Lang) => call<{ manifest: Manifest; files: string[] }>('api:generate', spec, outDir, lang),
  parseConfig: (text: string) => call<{ servers: ClaudeServerEntry[]; error?: string }>('config:parse', text),
  convertServer: (entry: ClaudeServerEntry, outDir: string, job: string, lang: Lang) =>
    call<{ outDir: string; manifest: Manifest; notes: string[]; warnings: string[] }>('config:convert', entry, outDir, job, lang),
  importGithub: (url: string, workspace: string, job: string, lang: Lang, install: boolean) =>
    call<
      | { needsRelease: false; root: string; scan: ScanResult; manifest: Manifest; notes: string[] }
      | { needsRelease: true; sourceLang: string; description?: string; license?: string }
    >('github:import', url, workspace, job, lang, install),
  githubReleases: (url: string) => call<{ ref: { owner: string; repo: string }; tag: string; assets: ReleaseAsset[]; suggestedArgs: string[]; suggestedEnv: string[]; description?: string; license?: string; owner: string }>('github:releases', url),
  assembleBinary: (outDir: string, assets: ReleaseAsset[], meta: any, job: string, lang: Lang) =>
    call<{ manifest: Manifest; warnings: string[] }>('github:assemble', outDir, assets, meta, job, lang),
  openMcpb: (file: string, destDir: string) => call<{ manifest: Manifest | null; fileCount: number; signature: { status: string; [k: string]: any } }>('mcpb:open', file, destDir),

  presets: (lang: Lang) => call<Preset[]>('preset:list', lang),
  savePreset: (name: string, desc: string, m: Manifest, cfg: ProjectConfig) => call<Preset>('preset:save', name, desc, m, cfg),
  deletePreset: (id: string) => call('preset:delete', id),
  applyPreset: (id: string, m: Manifest, cfg: ProjectConfig, lang: Lang) => call<{ manifest: Manifest; config: ProjectConfig }>('preset:apply', id, m, cfg, lang),

  onJobLog: (job: string, cb: (line: string) => void) => window.api.on('job:log', (p) => p.job === job && cb(p.line)),
  onTestLog: (cb: (e: LogEntry) => void) => window.api.on('test:log', cb),
  pathForFile: (f: File) => window.api.pathForFile(f),
};

export type { AssetSpec };
