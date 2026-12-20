import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type DirEntry } from '../api';
import { Icon, type IconName } from '../Icons';
import { monaco, setManifestSchema } from '../monacoSetup';
import { MarkdownPreview } from './MarkdownPreview';
import { useApp } from '../store';

interface OpenFile {
  rel: string;
  dirty: boolean;
}

const joinRel = (a: string, b: string) => (a ? `${a}/${b}` : b);

export default function EditorPanel() {
  const { L, project, guard, toast, reloadManifest, isDark } = useApp();
  const root = project?.root ?? '';
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const models = useRef(new Map<string, { model: monaco.editor.ITextModel; saved: string }>());
  const [tree, setTree] = useState<Record<string, DirEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['']));
  const [selected, setSelected] = useState<{ rel: string; isDir: boolean }>({ rel: '', isDir: true });
  const [open, setOpen] = useState<OpenFile[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [creating, setCreating] = useState<null | { kind: 'file' | 'dir' | 'rename'; value: string }>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = active;
  const [mdMode, setMdMode] = useState<'edit' | 'split' | 'preview'>('split');
  const [mdText, setMdText] = useState('');
  const isMd = !!active && /\.(md|markdown)$/i.test(active);

  const loadDir = useCallback(
    async (rel: string) => {
      if (!root) return;
      const list = await api.list(root, rel).catch(() => []);
      setTree((t) => ({ ...t, [rel]: list }));
    },
    [root],
  );

  // 初期化 / プロジェクト切替
  useEffect(() => {
    if (!root || !hostRef.current) return;
    setManifestSchema(String(project?.manifest?.manifest_version ?? '0.2'));
    const ed = monaco.editor.create(hostRef.current, { theme: isDark ? 'vs-dark' : 'vs', automaticLayout: true, fontSize: 13, minimap: { enabled: false }, scrollBeyondLastLine: false, tabSize: 2 });
    editorRef.current = ed;
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void save());
    setTree({});
    setExpanded(new Set(['']));
    setOpen([]);
    setActive(null);
    void loadDir('');
    return () => {
      ed.dispose();
      models.current.forEach((m) => m.model.dispose());
      models.current.clear();
      editorRef.current = null;
    };
  }, [root]);

  useEffect(() => {
    monaco.editor.setTheme(isDark ? 'vs-dark' : 'vs');
  }, [isDark]);

  // Markdown ファイルを開いている間は、編集内容を少し遅らせてプレビューに反映する
  useEffect(() => {
    if (!active || !/\.(md|markdown)$/i.test(active)) return;
    const model = models.current.get(active)?.model;
    if (!model) return;
    setMdText(model.getValue());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = model.onDidChangeContent(() => {
      clearTimeout(timer);
      timer = setTimeout(() => setMdText(model.getValue()), 150);
    });
    return () => {
      clearTimeout(timer);
      sub.dispose();
    };
  }, [active]);

  const save = async (rel = activeRef.current) => {
    if (!rel) return;
    const entry = models.current.get(rel);
    if (!entry) return;
    const content = entry.model.getValue();
    await guard(async () => {
      await api.write(root, rel, content);
      entry.saved = content;
      setOpen((o) => o.map((f) => (f.rel === rel ? { ...f, dirty: false } : f)));
      toast(L(`保存: ${rel}`, `Saved: ${rel}`), 'ok');
      if (rel === 'manifest.json') await reloadManifest();
    });
  };

  const openFile = async (rel: string) => {
    if (!models.current.has(rel)) {
      const r = await guard(() => api.read(root, rel));
      if (!r) return;
      if (r.binary) return toast(L('バイナリファイルは開けません', 'Binary files cannot be opened'));
      if (r.tooLarge) return toast(L('ファイルが大きすぎます (3MB 超)', 'File too large (>3 MB)'));
      const uri = monaco.Uri.file(`${root.replace(/\\/g, '/')}/${rel}`);
      const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(r.content, undefined, uri);
      model.onDidChangeContent(() => {
        const e = models.current.get(rel);
        if (!e) return;
        const dirty = model.getValue() !== e.saved;
        setOpen((o) => o.map((f) => (f.rel === rel && f.dirty !== dirty ? { ...f, dirty } : f)));
      });
      models.current.set(rel, { model, saved: r.content });
    }
    setOpen((o) => (o.some((f) => f.rel === rel) ? o : [...o, { rel, dirty: false }]));
    setActive(rel);
    editorRef.current?.setModel(models.current.get(rel)!.model);
  };

  const closeFile = (rel: string) => {
    const f = open.find((x) => x.rel === rel);
    if (f?.dirty && !confirm(L('未保存の変更があります。破棄しますか？', 'Discard unsaved changes?'))) return;
    models.current.get(rel)?.model.dispose();
    models.current.delete(rel);
    const rest = open.filter((x) => x.rel !== rel);
    setOpen(rest);
    if (active === rel) {
      const next = rest[rest.length - 1]?.rel ?? null;
      setActive(next);
      editorRef.current?.setModel(next ? models.current.get(next)!.model : null);
    }
  };

  const toggle = async (rel: string) => {
    const n = new Set(expanded);
    if (n.has(rel)) n.delete(rel);
    else {
      n.add(rel);
      if (!tree[rel]) await loadDir(rel);
    }
    setExpanded(n);
  };

  const baseDir = () => (selected.isDir ? selected.rel : selected.rel.split('/').slice(0, -1).join('/'));

  const submitCreate = async () => {
    if (!creating || !creating.value.trim()) return setCreating(null);
    const name = creating.value.trim();
    await guard(async () => {
      if (creating.kind === 'rename') {
        const parent = selected.rel.split('/').slice(0, -1).join('/');
        const to = joinRel(parent, name);
        await api.rename(root, selected.rel, to);
        const m = models.current.get(selected.rel);
        if (m) {
          m.model.dispose();
          models.current.delete(selected.rel);
          setOpen((o) => o.filter((f) => f.rel !== selected.rel));
          if (active === selected.rel) setActive(null);
        }
        await loadDir(parent);
        setSelected({ rel: to, isDir: selected.isDir });
      } else {
        const dir = baseDir();
        const rel = joinRel(dir, name);
        await api.create(root, rel, creating.kind === 'dir');
        const n = new Set(expanded);
        n.add(dir);
        setExpanded(n);
        await loadDir(dir);
        if (creating.kind === 'file') await openFile(rel);
      }
    });
    setCreating(null);
  };

  const del = async () => {
    if (!selected.rel) return;
    if (!confirm(L(`削除しますか？\n${selected.rel}`, `Delete?\n${selected.rel}`))) return;
    await guard(async () => {
      await api.remove(root, selected.rel);
      for (const rel of [...models.current.keys()]) if (rel === selected.rel || rel.startsWith(selected.rel + '/')) closeFileForce(rel);
      await loadDir(selected.rel.split('/').slice(0, -1).join('/'));
      setSelected({ rel: '', isDir: true });
    });
  };
  const closeFileForce = (rel: string) => {
    models.current.get(rel)?.model.dispose();
    models.current.delete(rel);
    setOpen((o) => o.filter((x) => x.rel !== rel));
    setActive((a) => (a === rel ? null : a));
  };

  if (!project) return null;

  const renderDir = (rel: string, depth: number): ReactNode =>
    (tree[rel] ?? []).map((e) => {
      const p = joinRel(rel, e.name);
      const isOpen = expanded.has(p);
      return (
        <div key={p}>
          <div
            className={`node ${selected.rel === p ? 'sel' : ''}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => {
              setSelected({ rel: p, isDir: e.isDir });
              if (e.isDir) void toggle(p);
            }}
            onDoubleClick={() => !e.isDir && void openFile(p)}
          >
            <span style={{ width: 13, display: 'inline-flex' }}>{e.isDir && <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={13} />}</span>
            <Icon name={e.isDir ? 'folder' : fileIcon(e.name)} size={15} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.name}</span>
          </div>
          {e.isDir && isOpen && renderDir(p, depth + 1)}
        </div>
      );
    });

  return (
    <div className="panel flush">
      <div className="editor-wrap">
        <div className="tree">
          <div className="tools">
            <button className="icon" aria-label={L('新規ファイル', 'New file')} title={L('新規ファイル', 'New file')} onClick={() => setCreating({ kind: 'file', value: '' })}><Icon name="filePlus" size={16} /></button>
            <button className="icon" aria-label={L('新規フォルダ', 'New folder')} title={L('新規フォルダ', 'New folder')} onClick={() => setCreating({ kind: 'dir', value: '' })}><Icon name="folderPlus" size={16} /></button>
            <button className="icon" aria-label={L('名前変更', 'Rename')} disabled={!selected.rel} title={L('名前変更', 'Rename')} onClick={() => setCreating({ kind: 'rename', value: selected.rel.split('/').pop() ?? '' })}><Icon name="pencil" size={16} /></button>
            <button className="icon danger" aria-label={L('削除', 'Delete')} disabled={!selected.rel} title={L('削除', 'Delete')} onClick={del}><Icon name="trash" size={16} /></button>
            <button className="icon" aria-label={L('更新', 'Refresh')} title={L('更新', 'Refresh')} onClick={() => { setTree({}); void loadDir(''); expanded.forEach((r) => r && void loadDir(r)); }}><Icon name="refresh" size={16} /></button>
          </div>
          {creating && (
            <div style={{ padding: '0 8px 8px' }}>
              <input
                autoFocus
                type="text"
                value={creating.value}
                placeholder={creating.kind === 'rename' ? L('新しい名前', 'New name') : creating.kind === 'dir' ? L('フォルダ名', 'Folder name') : L('ファイル名 (例: server/index.js)', 'File name (e.g. server/index.js)')}
                onChange={(e) => setCreating({ ...creating, value: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') void submitCreate(); if (e.key === 'Escape') setCreating(null); }}
                onBlur={() => setTimeout(() => setCreating(null), 150)}
              />
            </div>
          )}
          <div className={`node ${selected.rel === '' ? 'sel' : ''}`} onClick={() => setSelected({ rel: '', isDir: true })} style={{ fontWeight: 600 }}>
            <Icon name="box" size={15} /><span>{root.split(/[\\/]/).pop()}</span>
          </div>
          {renderDir('', 1)}
        </div>
        <div className="ed-main">
          <div className="ed-tabs">
            {open.map((f) => (
              <div key={f.rel} className={`ed-tab ${active === f.rel ? 'active' : ''}`} onClick={() => { setActive(f.rel); editorRef.current?.setModel(models.current.get(f.rel)!.model); }}>
                <span>{f.rel.split('/').pop()}</span>{f.dirty && <span className="dirty" aria-label={L('未保存', 'unsaved')} />}
                <span className="x" onClick={(e) => { e.stopPropagation(); closeFile(f.rel); }}><Icon name="x" size={12} /></span>
              </div>
            ))}
            {active && <div style={{ flex: 1 }} />}
            {isMd && (
              <div className="seg">
                <button className={mdMode === 'edit' ? 'on' : ''} onClick={() => setMdMode('edit')}>{L('編集', 'Edit')}</button>
                <button className={mdMode === 'split' ? 'on' : ''} onClick={() => setMdMode('split')}>{L('分割', 'Split')}</button>
                <button className={mdMode === 'preview' ? 'on' : ''} onClick={() => setMdMode('preview')}>{L('プレビュー', 'Preview')}</button>
              </div>
            )}
            {active && <button className="btn small" style={{ margin: 4 }} onClick={() => save()}>{L('保存 (Ctrl+S)', 'Save (Ctrl+S)')}</button>}
          </div>
          <div className="ed-body" style={{ display: active ? 'flex' : 'none' }}>
            <div className="ed-host" ref={hostRef} style={{ display: isMd && mdMode === 'preview' ? 'none' : 'block' }} />
            {isMd && active && mdMode !== 'edit' && (
              <MarkdownPreview root={root} rel={active} text={mdText} only={mdMode === 'preview'} onOpenFile={(r) => void openFile(r)} />
            )}
          </div>
          {!active && <div className="ed-empty">{L('左のツリーでファイルをダブルクリックして開きます。manifest.json は JSON スキーマで入力補完・検証されます。', 'Double-click a file in the tree. manifest.json gets schema-based completion and validation.')}</div>}
        </div>
      </div>
    </div>
  );
}

function fileIcon(name: string): IconName {
  if (/manifest\.json$/i.test(name)) return 'manifest';
  if (/\.(js|mjs|cjs|ts|tsx|jsx|py|rs|go|sh|bat|ps1)$/i.test(name)) return 'code';
  if (/\.(png|jpe?g|gif|webp|svg|ico)$/i.test(name)) return 'image';
  return 'file';
}
