import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { useApp } from '../store';
import { Icon } from '../Icons';
import { Md } from './Md';

const ja = import.meta.glob('../help/ja/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const en = import.meta.glob('../help/en/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

// 画面の名前から、説明がある節への対応
const TOPIC_TO_SECTION: Record<string, string> = {
  start: 'start', create: 'create', project: 'project', env: 'project', editor: 'files', test: 'files',
  build: 'build', presets: 'extras', settings: 'extras', trouble: 'trouble', glossary: 'glossary',
};

interface Section {
  id: string;
  title: string;
  text: string;
}

export default function HelpPanel() {
  const { L, lang, helpTopic } = useApp();
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState('start');
  const [version, setVersion] = useState('');

  const sections = useMemo<Section[]>(() => {
    const src = lang === 'ja' ? ja : en;
    return Object.entries(src)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([path, text]) => ({
        id: (path.split('/').pop() ?? '').replace(/^\d+-/, '').replace(/\.md$/, ''),
        title: /^#\s+(.+)$/m.exec(text)?.[1] ?? path,
        text,
      }));
  }, [lang]);

  useEffect(() => {
    api.info().then((i) => setVersion(i.version)).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (helpTopic) setCurrent(TOPIC_TO_SECTION[helpTopic] ?? helpTopic);
  }, [helpTopic]);

  const q = query.trim().toLowerCase();
  const hits = q ? sections.filter((s) => `${s.title}\n${s.text}`.toLowerCase().includes(q)) : [];
  const shown = q ? hits : sections.filter((s) => s.id === current);

  return (
    <div className="panel">
      <div className="row" style={{ marginBottom: 6 }}>
        <h2 className="grow" style={{ marginBottom: 0 }}>{L('ヘルプ', 'Help')}</h2>
        <div className="row" style={{ width: 280, flexWrap: 'nowrap', gap: 6 }}>
          <Icon name="help" size={16} />
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={L('ヘルプ内を検索', 'Search the help')} aria-label={L('ヘルプ内を検索', 'Search the help')} />
        </div>
      </div>
      <p className="sub">{L('画面上部のラインの順に使えば、.mcpb ができあがります。困ったときは「困ったとき」の節を見てください。', 'Work along the line at the top and you will end up with a .mcpb. If something goes wrong, see the troubleshooting section.')}</p>

      <div className="help">
        <nav className="help-toc" aria-label={L('ヘルプの目次', 'Help contents')}>
          {sections.map((s) => (
            <button key={s.id} className={!q && s.id === current ? 'on' : ''} onClick={() => { setQuery(''); setCurrent(s.id); }}>
              {s.title}
            </button>
          ))}
          {version && <div className="dim" style={{ padding: '14px 12px 0', fontSize: 12 }}>MCPB Generator v{version}</div>}
        </nav>
        <div>
          {q && <div className="dim" style={{ marginBottom: 10 }}>{hits.length ? L(`「${query}」を含む節: ${hits.length} 件`, `${hits.length} section(s) containing "${query}"`) : L(`「${query}」は見つかりませんでした。別の言葉で試してください。`, `Nothing found for "${query}". Try another word.`)}</div>}
          {shown.map((s) => (
            <section key={s.id} style={{ marginBottom: 28 }}>
              <Md text={s.text} onInternalLink={(id) => { setQuery(''); setCurrent(TOPIC_TO_SECTION[id] ?? id); }} />
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
