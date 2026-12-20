import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useEffect, useMemo, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { api } from '../api';

/** ファイル rel からの相対パス src を、プロジェクトルート基準のパスに直す (ルートの外へ出る場合は null) */
export function resolveRel(rel: string, src: string): string | null {
  const base = rel.split('/').slice(0, -1);
  const out = src.startsWith('/') ? [] : [...base];
  for (const seg of src.replace(/^\/+/, '').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join('/');
}

const slugify = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');

export function MarkdownPreview({ root, rel, text, only, onOpenFile }: { root: string; rel: string; text: string; only: boolean; onOpenFile: (rel: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const html = useMemo(() => {
    const clean = DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true }) as string);
    // 相対パスの画像は、ブラウザが先に読みに行って 404 にならないよう src を data-src へ退避する
    const doc = new DOMParser().parseFromString(clean, 'text/html');
    doc.querySelectorAll('img').forEach((img) => {
      const src = img.getAttribute('src') ?? '';
      if (src && !/^(https?:|data:|blob:)/i.test(src)) {
        img.setAttribute('data-src', src);
        img.removeAttribute('src');
      }
    });
    return doc.body.innerHTML;
  }, [text]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    // 見出しにアンカー用の id を付ける
    el.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
      if (!h.id) h.id = slugify(h.textContent ?? '');
    });
    // 相対パスの画像はプロジェクト内のファイルから読み込む
    el.querySelectorAll('img').forEach((img) => {
      const src = img.getAttribute('data-src') ?? '';
      if (!src) return;
      let target: string | null = null;
      try {
        target = resolveRel(rel, decodeURI(src.split('#')[0].split('?')[0]));
      } catch {
        target = null;
      }
      if (!target) return;
      api.dataUrl(root, target).then((url) => {
        if (!cancelled && url) img.setAttribute('src', url);
      }).catch(() => undefined);
    });
    return () => {
      cancelled = true;
    };
  }, [html, root, rel]);

  const onClick = (e: ReactMouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    const href = a.getAttribute('href') ?? '';
    e.preventDefault();
    if (/^https?:/i.test(href)) void api.openExternal(href);
    else if (href.startsWith('#')) ref.current?.querySelector(`[id="${CSS.escape(decodeURIComponent(href.slice(1)))}"]`)?.scrollIntoView({ behavior: 'smooth' });
    else if (/\.(md|markdown)(#.*)?$/i.test(href)) {
      try {
        const t = resolveRel(rel, decodeURI(href.split('#')[0]));
        if (t) onOpenFile(t);
      } catch {
        /* ignore */
      }
    }
  };

  return <div ref={ref} className={`md-preview ${only ? 'only' : ''}`} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}
