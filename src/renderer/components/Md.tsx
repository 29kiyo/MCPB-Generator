import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useMemo, type MouseEvent as ReactMouseEvent } from 'react';
import { api } from '../api';

/** アプリ内ヘルプなどで使う、読み取り専用の Markdown 表示 */
export function Md({ text, onInternalLink }: { text: string; onInternalLink?: (id: string) => void }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true }) as string), [text]);
  const onClick = (e: ReactMouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    const href = a.getAttribute('href') ?? '';
    e.preventDefault();
    if (/^https?:/i.test(href)) void api.openExternal(href);
    else if (href.startsWith('#')) onInternalLink?.(href.slice(1));
  };
  return <div className="md-preview" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}
