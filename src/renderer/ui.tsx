import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Issue } from '../core/types';
import { api } from './api';
import { Icon } from './Icons';
import { useApp } from './store';

export const fmtSize = (n: number): string => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} kB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
};

export function Field({ label, children, hint, wide }: { label: ReactNode; children: ReactNode; hint?: ReactNode; wide?: boolean }) {
  return (
    <div className="field" style={wide ? { gridColumn: '1 / -1' } : undefined}>
      <label>{label}</label>
      {children}
      {hint && <div className="dim" style={{ fontSize: 11.5 }}>{hint}</div>}
    </div>
  );
}

export function IssueList({ issues, empty }: { issues: Issue[]; empty?: string }) {
  if (!issues.length) return <div className="dim">{empty ?? '—'}</div>;
  const order = { error: 0, warn: 1, info: 2 } as const;
  return (
    <div>
      {[...issues].sort((a, b) => order[a.level] - order[b.level]).map((i, k) => (
        <div key={k} className={`issue ${i.level}`}>
          <span className="dot" />
          <div>
            {i.message} {i.fixable && <span className="badge info">auto-fix</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

export function TextLog({ lines, height }: { lines: string[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [lines]);
  return (
    <div className="log" ref={ref} style={height ? { height } : undefined}>
      {lines.length ? lines.map((l, i) => <div key={i} className="l">{l}</div>) : <span className="dim">—</span>}
    </div>
  );
}

/** メイン側の長時間ジョブのログ(job:log)を購読して行リストに溜める */
export function useJobLog() {
  const [lines, setLines] = useState<string[]>([]);
  const off = useRef<(() => void) | null>(null);
  const start = useCallback((job: string) => {
    off.current?.();
    setLines([]);
    off.current = api.onJobLog(job, (line) => setLines((l) => [...l, ...String(line).split(/\r?\n/).filter(Boolean)].slice(-1500)));
  }, []);
  const stop = useCallback(() => {
    off.current?.();
    off.current = null;
  }, []);
  useEffect(() => () => off.current?.(), []);
  const push = useCallback((s: string) => setLines((l) => [...l, s]), []);
  return { lines, start, stop, clear: () => setLines([]), push };
}

/** 各画面の見出しの横に置く、「この画面の説明」へのリンク */
export function HelpLink({ topic }: { topic: string }) {
  const { L, openHelp } = useApp();
  return (
    <button className="btn small" onClick={() => openHelp(topic)}>
      <Icon name="help" size={14} />
      {L('この画面の説明', 'About this screen')}
    </button>
  );
}

/** 画面の上に重ねて表示する、閉じられるダイアログ */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  // 画面の部品の中ではなく <body> の直下に出す。そうしないと、親の幅の制限 (.panel > * の max-width など) を受けて、
  // ダイアログが左に寄り、背景の暗い幕も画面の右側まで届かなくなる
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <b>{title}</b>
          <button className="icon" onClick={onClose} aria-label="Close" title="Close">
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export const newJob = () => `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export const basename = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

export function DropZone({ onFiles, accept, children }: { onFiles: (paths: string[]) => void; accept?: RegExp; children: ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`drop ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter((p) => p && (!accept || accept.test(p)));
        if (paths.length) onFiles(paths);
      }}
    >
      {children}
    </div>
  );
}

/** 中身全体をドロップ先にする。ドラッグ中は、全面に「ここにドロップ」の表示を重ねる */
export function DropArea({ onFiles, children, hint }: { onFiles: (paths: string[]) => void; children: ReactNode; hint: string }) {
  const [depth, setDepth] = useState(0);
  return (
    <div
      className={`droparea ${depth > 0 ? 'over' : ''}`}
      style={{ minHeight: 'calc(100vh - 170px)' }}
      onDragEnter={(e) => {
        e.preventDefault();
        setDepth((n) => n + 1);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => setDepth((n) => Math.max(0, n - 1))}
      onDrop={(e) => {
        e.preventDefault();
        setDepth(0);
        const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
        if (paths.length) onFiles(paths);
      }}
    >
      {children}
      {depth > 0 && <div className="drop-veil">{hint}</div>}
    </div>
  );
}
