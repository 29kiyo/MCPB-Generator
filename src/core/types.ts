export type Lang = 'ja' | 'en';
export type ServerType = 'node' | 'python' | 'binary';
export type ConfigFieldType = 'string' | 'number' | 'boolean' | 'directory' | 'file';

/** manifest.json は仕様が版ごとに違うため緩い型で扱い、検証は mcpb の zod スキーマに任せる */
export type Manifest = Record<string, any>;

export interface UserConfigField {
  type: ConfigFieldType;
  title: string;
  description: string;
  required?: boolean;
  default?: string | number | boolean | string[];
  multiple?: boolean;
  sensitive?: boolean;
  min?: number;
  max?: number;
}

export interface DetectedEnv {
  name: string;
  sources: string[];
  required: boolean;
  default?: string;
  description?: string;
  sensitive: boolean;
  kind: ConfigFieldType;
}

export interface DetectedPort {
  value: number;
  source: string;
}

export interface AssetCandidate {
  path: string; // プロジェクトルートからの相対パス
  kind: string; // roblox-plugin / blender-addon / unity-package / vscode-extension / other
}

export interface ScanResult {
  root: string;
  type: ServerType | null;
  entryPoint: string | null;
  entryCandidates: string[];
  /** Python のパッケージ形式 (src/<pkg>/__main__.py など)。python -m <name> で起動する */
  pythonModule?: { name: string; srcDir: string };
  meta: {
    name?: string;
    version?: string;
    description?: string;
    author?: string;
    authorEmail?: string;
    authorUrl?: string;
    license?: string;
    repository?: string;
    homepage?: string;
  };
  envVars: DetectedEnv[];
  ports: DetectedPort[];
  assets: AssetCandidate[];
  hasManifest: boolean;
  hasPackageJson: boolean;
  hasNodeModules: boolean;
  hasLockfile: boolean;
  hasRequirements: boolean;
  hasPyproject: boolean;
  fileCount: number;
  warnings: string[];
  /** type を判定できない場合のソース言語 (rust / go / dotnet / java) */
  sourceLang?: string;
}

export type IssueLevel = 'error' | 'warn' | 'info';
export interface Issue {
  level: IssueLevel;
  code: string;
  message: string;
  fixable?: boolean;
}

export interface LogEntry {
  t: number;
  dir: 'out' | 'in' | 'err' | 'sys';
  text: string;
}

export interface ToolInfo {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface TestResult {
  era?: 'modern' | 'legacy' | 'failed';
  eraDetail?: string;
  ok: boolean;
  durationMs: number;
  command: string;
  serverInfo?: { name?: string; version?: string };
  protocolVersion?: string;
  tools: ToolInfo[];
  promptCount: number;
  resourceCount: number;
  stderrTail: string;
  error?: string;
  hints: string[];
  logs: LogEntry[];
}

export interface SecretFinding {
  file: string;
  line: number;
  rule: string;
  preview: string;
  severity: 'high' | 'medium';
}

export interface SizeBreakdown {
  totalUnpacked: number;
  fileCount: number;
  byTopDir: { name: string; bytes: number; files: number }[];
  largest: { path: string; bytes: number }[];
}

export interface AssetSpec {
  source: string; // 絶対パス（または project 相対）
  dest: string; // バンドル内の相対パス (例: assets/Plugin.rbxm)
  kind: string;
  description?: string;
}

export interface BuildOptions {
  root: string;
  outDir?: string;
  bundle: 'none' | 'deps' | 'single-file';
  optimize: boolean;
  bump: 'none' | 'patch' | 'minor' | 'major';
  writeGuide: boolean;
  note?: string;
  allowSecrets?: boolean;
  secretAllow?: string[];
  sign?: { cert: string; key: string; intermediates?: string[] } | null;
  assets?: AssetSpec[];
  extraIgnore?: string[];
  lang: Lang;
  strictEnvTest?: boolean;
}

export interface BuildResult {
  ok: boolean;
  outputPath?: string;
  guidePath?: string;
  size?: number;
  fileCount?: number;
  sha256?: string;
  version?: string;
  breakdown?: SizeBreakdown;
  secrets: SecretFinding[];
  issues: Issue[];
  logs: string[];
  error?: string;
  signed?: boolean;
}

export interface HistoryEntry {
  version: string;
  builtAt: string;
  file: string;
  sizeBytes: number;
  sha256: string;
  fileCount: number;
  signed: boolean;
  note?: string;
}

export interface ProjectConfig {
  assets: AssetSpec[];
  bundle: 'none' | 'deps' | 'single-file';
  optimize: boolean;
  extraIgnore: string[];
  /** 誤検出として許可した機密チェック結果 ("ファイル|ルール名") */
  secretAllow: string[];
}

export interface PresetData {
  manifestPatch: Manifest;
  assets?: AssetSpec[];
  bundle?: 'none' | 'deps' | 'single-file';
  optimize?: boolean;
  extraIgnore?: string[];
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  category?: string;
  data: PresetData;
}
