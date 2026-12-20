import ignore, { type Ignore } from 'ignore';
// mcpb ライブラリは使うときまで読み込まない (アプリの起動を速くするため)
const excludePatterns = (): string[] => (require('@anthropic-ai/mcpb/node') as typeof import('@anthropic-ai/mcpb/node')).EXCLUDE_PATTERNS as string[];
import * as fs from 'node:fs';
import * as path from 'node:path';
import { walkFiles } from './util';

/** パッケージに常に含めないもの（生成物・履歴・エディタ設定など） */
export const ALWAYS_EXCLUDE = ['.mcpbgen', '.upstream', 'dist-mcpb', '/release', '.git', '.vscode', '.idea', '.DS_Store', 'Thumbs.db', 'desktop.ini'];

/** 「サイズ最適化」が有効なときに追加で除外するもの */
export const SLIM_EXCLUDE = [
  '__pycache__', '*.pyc', '*.pyo', '.venv', 'venv', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox',
  '.github', '.gitattributes', 'coverage', '.nyc_output', '*.tsbuildinfo', '*.swp', '*.orig',
  '/test', '/tests', '/__tests__', '/spec', '/docs', '/examples',
  '*.test.js', '*.spec.js', '*.test.ts', '*.spec.ts', '*.test.mjs',
  'node_modules/**/test', 'node_modules/**/tests', 'node_modules/**/__tests__', 'node_modules/**/docs',
  'node_modules/**/example', 'node_modules/**/examples', 'node_modules/**/.github',
  'node_modules/**/*.md', 'node_modules/**/*.markdown', 'node_modules/**/*.ts.map', 'node_modules/**/CHANGELOG*',
  'node_modules/**/*.flow', 'node_modules/**/.eslintrc*', 'node_modules/**/.travis.yml', 'node_modules/**/appveyor.yml',
  'server/lib/**/tests', 'server/lib/**/test', 'server/lib/bin', 'server/lib/**/*.dist-info/RECORD',
];

export function readMcpbIgnore(root: string): string[] {
  try {
    return fs
      .readFileSync(path.join(root, '.mcpbignore'), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
  } catch {
    return [];
  }
}

export interface IgnoreOptions {
  optimize: boolean;
  extra?: string[];
  /** true: node_modules / server/lib を除外 (ステージングで入れ直す用) */
  skipDeps?: boolean;
  /** true: package-lock.json 等 mcpb 既定の除外を使わない (ステージ作成用) */
  noDefaults?: boolean;
}

export function makeIgnore(root: string, o: IgnoreOptions): Ignore {
  const ig = ignore();
  ig.add(ALWAYS_EXCLUDE);
  if (!o.noDefaults) ig.add(excludePatterns());
  else ig.add(['.env', '.env.*', '!.env.example', '!.env.sample', '*.log', '.DS_Store']);
  if (o.optimize) ig.add(SLIM_EXCLUDE);
  if (o.skipDeps) ig.add(['/node_modules', '/server/lib']);
  ig.add(readMcpbIgnore(root));
  if (o.extra?.length) ig.add(o.extra);
  return ig;
}

export interface PackFile {
  path: string;
  abs: string;
  size: number;
}

export function collectFiles(root: string, ig: Ignore): { files: PackFile[]; ignoredCount: number } {
  let ignored = 0;
  const entries = walkFiles(root, {
    skip: (rel, _name, isDir) => {
      let hit = false;
      try {
        hit = ig.ignores(isDir ? rel + '/' : rel);
      } catch {
        hit = false;
      }
      if (hit) ignored++;
      return hit;
    },
  });
  return { files: entries.map((e) => ({ path: e.rel, abs: e.abs, size: e.size })), ignoredCount: ignored };
}
