import * as fs from 'node:fs';
import * as path from 'node:path';
import type { HistoryEntry, ProjectConfig } from './types';
import { readJson } from './util';

const dir = (root: string) => path.join(root, '.mcpbgen');

export const DEFAULT_CONFIG: ProjectConfig = { assets: [], bundle: 'none', optimize: true, extraIgnore: [], secretAllow: [] };

export function loadConfig(root: string): ProjectConfig {
  const c = readJson<Partial<ProjectConfig>>(path.join(dir(root), 'project.json')) ?? {};
  return { ...DEFAULT_CONFIG, ...c, assets: c.assets ?? [], extraIgnore: c.extraIgnore ?? [], secretAllow: c.secretAllow ?? [] };
}

export function saveConfig(root: string, cfg: ProjectConfig) {
  fs.mkdirSync(dir(root), { recursive: true });
  fs.writeFileSync(path.join(dir(root), 'project.json'), JSON.stringify(cfg, null, 2));
}

export function loadHistory(root: string): HistoryEntry[] {
  return readJson<HistoryEntry[]>(path.join(dir(root), 'history.json')) ?? [];
}

export function appendHistory(root: string, entry: HistoryEntry) {
  const h = loadHistory(root);
  h.unshift(entry);
  fs.mkdirSync(dir(root), { recursive: true });
  fs.writeFileSync(path.join(dir(root), 'history.json'), JSON.stringify(h.slice(0, 200), null, 2));
}

/** CHANGELOG.md の先頭にエントリを追加する */
export function prependChangelog(root: string, entry: HistoryEntry) {
  const file = path.join(root, 'CHANGELOG.md');
  const date = entry.builtAt.slice(0, 10);
  const block = `## ${entry.version} - ${date}\n\n${entry.note ? `- ${entry.note.replace(/\r?\n/g, '\n  ')}\n` : '- (no notes)\n'}\n`;
  let cur = '';
  try {
    cur = fs.readFileSync(file, 'utf8');
  } catch {
    /* new file */
  }
  if (!cur) {
    fs.writeFileSync(file, `# Changelog\n\n${block}`);
    return;
  }
  const idx = cur.indexOf('\n## ');
  const next = idx >= 0 ? cur.slice(0, idx + 1) + block + cur.slice(idx + 1) : cur.trimEnd() + '\n\n' + block;
  fs.writeFileSync(file, next);
}
