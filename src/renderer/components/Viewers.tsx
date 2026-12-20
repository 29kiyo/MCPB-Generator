import { useEffect, useState } from 'react';
import { api } from '../api';
import { useApp } from '../store';
import { Modal } from '../ui';
import { Md } from './Md';

/** 本体のライセンスと、使用しているオープンソースのライセンスを表示する */
export function LicenseDialog({ onClose }: { onClose: () => void }) {
  const { L } = useApp();
  const [tab, setTab] = useState<'app' | 'oss'>('app');
  const [texts, setTexts] = useState<{ license: string; notices: string; version: string } | null>(null);
  useEffect(() => {
    api.licenseTexts().then(setTexts).catch(() => setTexts({ license: '', notices: '', version: '' }));
  }, []);
  const text = tab === 'app' ? texts?.license : texts?.notices;
  return (
    <Modal title={L('ライセンス', 'Licenses')} onClose={onClose} wide>
      <div className="tabs" style={{ marginBottom: 12 }}>
        <button className={tab === 'app' ? 'active' : ''} onClick={() => setTab('app')}>MCPB Generator (MIT License)</button>
        <button className={tab === 'oss' ? 'active' : ''} onClick={() => setTab('oss')}>{L('使用しているオープンソース', 'Open-source software used')}</button>
      </div>
      {tab === 'oss' && <p className="dim" style={{ marginTop: 0 }}>{L('このアプリに含まれているソフトウェアと、そのライセンスです。Electron / Chromium のライセンスは、アプリのフォルダにある LICENSE.electron.txt と LICENSES.chromium.html にあります。', 'Software included in this app and its licenses. The licenses of Electron / Chromium are in LICENSE.electron.txt and LICENSES.chromium.html in the app folder.')}</p>}
      <pre className="license-text">{texts === null ? L('読み込んでいます…', 'Loading…') : text || L('ライセンスファイルが見つかりませんでした', 'License file not found')}</pre>
    </Modal>
  );
}

/** 配布用ガイド (.md) を、アプリの中で表示する (.md を開くアプリが無い PC でも見られるように) */
export function GuideViewer({ file, onClose }: { file: string; onClose: () => void }) {
  const { L } = useApp();
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.readGuide(file).then(setText).catch((e) => setErr(String(e?.message ?? e)));
  }, [file]);
  return (
    <Modal title={L('配布用ガイド', 'Setup guide')} onClose={onClose} wide>
      <div className="mono dim" style={{ marginBottom: 8, wordBreak: 'break-all' }}>{file}</div>
      {err ? <div style={{ color: 'var(--err)' }}>{err}</div> : text === null ? <div className="dim">{L('読み込んでいます…', 'Loading…')}</div> : <Md text={text} />}
    </Modal>
  );
}
