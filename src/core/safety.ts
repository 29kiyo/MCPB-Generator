import * as path from 'node:path';
import { isInside } from './util';

export type DeleteVerdict = { ok: true } | { ok: false; reason: 'root' | 'shallow' | 'protected' | 'contains-app' };

const norm = (p: string) => {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

/**
 * アプリからフォルダを削除してよいかの安全確認。
 * - ドライブ直下 / 浅すぎる場所 (例: C:\Users\owner) は不可
 * - protectedDirs (ホーム・ドキュメント・AppData・作業フォルダなど) そのもの、またはそれらを含むフォルダは不可
 * - mustNotContain (このアプリ自身の置き場所など) を含むフォルダは不可
 */
export function assessDeletion(target: string, protectedDirs: string[], mustNotContain: string[] = []): DeleteVerdict {
  const abs = path.resolve(target);
  const parsed = path.parse(abs);
  if (abs === parsed.root) return { ok: false, reason: 'root' };
  const depth = abs.slice(parsed.root.length).split(path.sep).filter(Boolean).length;
  if (depth < 3) return { ok: false, reason: 'shallow' };
  const a = norm(abs);
  for (const p of protectedDirs.filter(Boolean)) {
    const q = norm(p);
    if (a === q || isInside(a, q)) return { ok: false, reason: 'protected' };
  }
  for (const p of mustNotContain.filter(Boolean)) {
    if (isInside(a, norm(p))) return { ok: false, reason: 'contains-app' };
  }
  return { ok: true };
}
