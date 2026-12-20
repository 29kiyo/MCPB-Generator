import { useEffect, useState } from 'react';
import { api, type AppPaths } from '../api';
import { Icon } from '../Icons';
import { useApp } from '../store';

type Where = 'local' | 'roaming' | 'home' | 'custom';

/** 初めて起動したときに、作業フォルダ・言語・テーマを決める画面 */
export default function FirstRun() {
  const { L, lang, settings, patchSettings, completeSetup, guard } = useApp();
  const [paths, setPaths] = useState<AppPaths | null>(null);
  const [where, setWhere] = useState<Where>('local');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const theme = settings?.theme ?? 'system';

  useEffect(() => {
    api.paths().then(setPaths).catch(() => undefined);
  }, []);

  const options: { id: Where; title: string; desc: string; path: string }[] = paths
    ? [
        {
          id: 'local',
          title: L('アプリのデータ領域 (おすすめ)', 'App data folder (recommended)'),
          desc: paths.platform === 'win32' ? L('AppData\\Local の中です。どの PC にも必ずあり、他の PC と同期されません。', 'Inside AppData\\Local. Exists on every PC and is never synced.') : L('どの環境にも必ずある場所です。', 'A location that exists everywhere.'),
          path: paths.local,
        },
        ...(paths.platform === 'win32'
          ? [{ id: 'roaming' as const, title: L('ローミング領域 (AppData\\Roaming)', 'Roaming folder (AppData\\Roaming)'), desc: L('会社のドメイン環境では、他の PC と同期されて重くなることがあります。', 'On corporate domains this may sync between PCs and slow things down.'), path: paths.roaming }]
          : []),
        { id: 'home', title: L('ホームフォルダの直下', 'Directly in your home folder'), desc: L('エクスプローラーから見つけやすい場所です。', 'Easy to find in the file manager.'), path: paths.home },
        { id: 'custom', title: L('好きな場所を選ぶ', 'Choose another folder'), desc: custom || L('「選ぶ」を押してフォルダを指定します。', 'Press Choose to pick a folder.'), path: custom },
      ]
    : [];
  const chosen = options.find((o) => o.id === where)?.path ?? '';
  const ready = !!chosen && !busy;

  const themes: { id: 'light' | 'dark' | 'system'; label: string }[] = [
    { id: 'light', label: L('ライト', 'Light') },
    { id: 'dark', label: L('ダーク', 'Dark') },
    { id: 'system', label: L('システムに合わせる', 'Follow system') },
  ];

  return (
    <div className="overlay">
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="fr-title">
        <div className="dialog-head">
          <img src="./icon.png" alt="" />
          <div>
            <b>MCPB</b>
            <span id="fr-title">{L('最初に、3つだけ決めてください', 'Three quick choices to start')}</span>
          </div>
        </div>
        <div className="dialog-body">
          <fieldset>
            <legend>{L('作業フォルダ', 'Workspace folder')}</legend>
            <p className="dim" style={{ margin: '0 0 10px' }}>{L('新しく作るプロジェクトは、ここに置かれます。あとから設定で変えられます。', 'New projects are created here. You can change it later in Settings.')}</p>
            <div className="choices" role="radiogroup">
              {options.map((o) => (
                <label key={o.id} className={`choice ${where === o.id ? 'on' : ''}`}>
                  <input type="radio" name="where" checked={where === o.id} onChange={() => setWhere(o.id)} />
                  <div className="grow">
                    <b>{o.title}</b>
                    {o.id === 'custom' ? (
                      <div className="row" style={{ marginTop: 4 }}>
                        <span className="path grow">{o.desc}</span>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => guard(async () => { const d = await api.pickFolder(L('作業フォルダを選択', 'Choose the workspace folder')); if (d) { setCustom(d); setWhere('custom'); } })}
                        >
                          <Icon name="folder" size={14} />
                          {L('選ぶ', 'Choose')}
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="dim" style={{ fontSize: 13 }}>{o.desc}</div>
                        <div className="path">{o.path}</div>
                      </>
                    )}
                  </div>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend>{L('言語', 'Language')}</legend>
            <div className="seg" style={{ margin: 0 }} role="radiogroup" aria-label={L('言語', 'Language')}>
              {(['ja', 'en'] as const).map((l) => (
                <button key={l} type="button" className={lang === l ? 'on' : ''} onClick={() => patchSettings({ lang: l })}>
                  {l === 'ja' ? '日本語' : 'English'}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend>{L('画面の色', 'Appearance')}</legend>
            <div className="themes" role="radiogroup" aria-label={L('画面の色', 'Appearance')}>
              {themes.map((t) => (
                <button key={t.id} type="button" className={`theme-opt ${theme === t.id ? 'on' : ''}`} onClick={() => patchSettings({ theme: t.id })} aria-pressed={theme === t.id}>
                  <div className={`pv ${t.id}`} />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="dialog-foot">
          <span className="dim grow">{L('これらは、あとから「設定」でいつでも変更できます。', 'You can change all of these later in Settings.')}</span>
          <button
            className="btn primary big"
            disabled={!ready}
            onClick={async () => {
              setBusy(true);
              await completeSetup({ workspace: chosen, lang, theme });
              setBusy(false);
            }}
          >
            {busy ? L('準備しています…', 'Setting up…') : L('この設定で始める', 'Start with these settings')}
          </button>
        </div>
      </div>
    </div>
  );
}
