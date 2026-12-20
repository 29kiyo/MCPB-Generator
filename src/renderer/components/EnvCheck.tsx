import { useEffect, useState } from 'react';
import type { EnvCheck, ToolStatus } from '../../core/envcheck';
import { api } from '../api';
import { Icon } from '../Icons';
import { useApp } from '../store';
import { Modal } from '../ui';

interface ToolInfo {
  name: string;
  url: string;
  /** どの機能で使うか */
  uses: { ja: string[]; en: string[] };
  /** OS ごとの入れ方 (コマンド) */
  cmds: Partial<Record<NodeJS.Platform, string[]>>;
  optional?: boolean;
}

const INFO: Record<ToolStatus['id'], ToolInfo> = {
  npm: {
    name: 'npm (Node.js)',
    url: 'https://nodejs.org/',
    uses: {
      ja: ['Node 製サーバーの依存関係の同梱 (npm ci)', 'GitHub から取り込んだときのインストールとビルド', 'npx 形式の設定の変換', '依存関係の脆弱性チェック (npm audit)'],
      en: ['Bundling dependencies of Node servers (npm ci)', 'Install and build when importing from GitHub', 'Converting npx-style configurations', 'Vulnerability check (npm audit)'],
    },
    cmds: { win32: ['winget install -e --id OpenJS.NodeJS.LTS'], darwin: ['brew install node'], linux: ['sudo apt install nodejs npm'] },
  },
  python: {
    name: 'Python 3',
    url: 'https://www.python.org/downloads/',
    uses: {
      ja: ['Python 製サーバーのテスト実行', 'Python 製サーバーの依存関係の同梱 (pip)'],
      en: ['Testing Python servers', 'Bundling dependencies of Python servers (pip)'],
    },
    cmds: { win32: ['winget install -e --id Python.Python.3.13'], darwin: ['brew install python'], linux: ['sudo apt install python3 python3-venv python3-pip'] },
  },
  uv: {
    name: 'uv',
    url: 'https://docs.astral.sh/uv/getting-started/installation/',
    uses: {
      ja: ['pip が使えないときの、依存関係の取得の代わり', '`uvx` で動かしているサーバーの変換・テスト'],
      en: ['A substitute for pip when pip is unusable', 'Converting and testing servers run with `uvx`'],
    },
    cmds: {
      win32: ['winget install -e --id astral-sh.uv', 'powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"'],
      darwin: ['brew install uv', 'curl -LsSf https://astral.sh/uv/install.sh | sh'],
      linux: ['curl -LsSf https://astral.sh/uv/install.sh | sh'],
    },
    optional: true,
  },
};

export function EnvCheckView({ data }: { data: EnvCheck }) {
  const { L, lang, toast } = useApp();
  const copy = (s: string) => {
    void navigator.clipboard.writeText(s).then(() => toast(L('コピーしました', 'Copied'), 'ok'));
  };
  const plat = (data.platform === 'win32' || data.platform === 'darwin' ? data.platform : 'linux') as NodeJS.Platform;
  return (
    <div>
      {data.tools.map((t) => {
        const info = INFO[t.id];
        const state = t.ok ? (t.note && /pip|実行できません|could not/.test(t.note) ? 'warn' : 'ok') : 'none';
        return (
          <div key={t.id} style={{ padding: '12px 0', borderTop: '1px solid var(--rule)' }}>
            <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
              <span className={`mark ${t.ok ? state : info.optional ? 'warn' : 'err'}`} style={{ marginTop: 5 }} aria-hidden="true">
                {t.ok && state === 'ok' ? <Icon name="check" size={9} strokeWidth={3.4} /> : '!'}
              </span>
              <div className="grow">
                <div>
                  <b>{info.name}</b>{' '}
                  {t.ok ? <span className="badge ok">{L('見つかりました', 'found')}{t.version ? ` ${t.version}` : ''}</span> : <span className="badge err">{L('見つかりません', 'not found')}</span>}{' '}
                  {info.optional && <span className="badge">{L('なくても動きます', 'optional')}</span>}
                </div>
                {t.path && <div className="mono dim" style={{ wordBreak: 'break-all' }}>{t.path}</div>}
                {t.note && <div className={t.ok ? 'dim' : ''} style={t.ok ? undefined : { color: 'var(--warn)' }}>{t.note}</div>}
                <div className="dim" style={{ marginTop: 4 }}>{L('使う機能: ', 'Used for: ')}{info.uses[lang].join(L('、', ', '))}</div>
                {!t.ok && (
                  <div style={{ marginTop: 8 }}>
                    <div className="lbl">{L('入れ方', 'How to install')}</div>
                    {(info.cmds[plat] ?? []).map((c) => (
                      <div key={c} className="row" style={{ flexWrap: 'nowrap', marginTop: 4 }}>
                        <code className="grow" style={{ padding: '4px 8px', wordBreak: 'break-all' }}>{c}</code>
                        <button className="icon" onClick={() => copy(c)} aria-label={L('コマンドをコピー', 'Copy command')} title={L('コピー', 'Copy')}><Icon name="copy" size={15} /></button>
                      </div>
                    ))}
                    <div className="row" style={{ marginTop: 6 }}>
                      <button className="btn small" onClick={() => void api.openExternal(info.url)}><Icon name="external" size={13} />{L('公式ページを開く', 'Open the official page')}</button>
                      <span className="dim">{L('入れたあとは、このアプリを再起動してください (PATH を読み直すため)。', 'After installing, restart this app (so that PATH is reloaded).')}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
      <div className="dim" style={{ marginTop: 6 }}>{L('Node.js の実行環境そのもの (Node 製サーバーのテスト実行用) は、このアプリに内蔵されているので、別に入れる必要はありません。', 'The Node.js runtime itself (used to test Node servers) is built into this app, so you do not need to install it separately.')}</div>
    </div>
  );
}

/** 設定画面に置く、動作環境の確認 */
export function EnvCard() {
  const { L, lang } = useApp();
  const [data, setData] = useState<EnvCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    api.envCheck(lang).then(setData).catch(() => undefined).finally(() => setBusy(false));
  };
  useEffect(run, []);
  return (
    <div className="card">
      <div className="row">
        <h3 className="grow">{L('動作環境の確認', 'Environment check')}</h3>
        <button className="btn small" disabled={busy} onClick={run}><Icon name="refresh" size={13} />{busy ? L('確認中…', 'Checking…') : L('再チェック', 'Check again')}</button>
      </div>
      <p className="dim" style={{ margin: '0 0 6px' }}>{L('このアプリ自体は、これらがなくても起動できます。次の機能を使うときだけ必要です。', 'The app itself starts without these. They are only needed for the features listed below.')}</p>
      {data ? <EnvCheckView data={data} /> : <div className="dim">{L('確認しています…', 'Checking…')}</div>}
    </div>
  );
}

/** 初めて起動したあと、足りないツールがあれば一度だけ知らせる */
export function EnvNotice() {
  const { L, lang, settings, needsSetup, patchSettings } = useApp();
  const [data, setData] = useState<EnvCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = settings?.envNoticeShown;

  useEffect(() => {
    if (needsSetup || !settings || shown) return;
    let alive = true;
    api
      .envCheck(lang)
      .then((d) => {
        if (!alive) return;
        if (d.tools.some((t) => !t.ok)) setData(d);
        else void patchSettings({ envNoticeShown: true });
      })
      .catch(() => void patchSettings({ envNoticeShown: true }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsSetup, !!settings, shown]);

  if (!data || shown) return null;
  const close = () => void patchSettings({ envNoticeShown: true });
  return (
    <Modal title={L('必要なツールの確認', 'Required tools')} onClose={close}>
      <p style={{ marginTop: 0 }}>{L('このアプリ自体は、そのまま使えます。ただ、次のツールが見つからないため、一部の機能は使えません。必要になったときに、下の方法で入れてください。', 'The app works as it is. However, the tools below were not found, so some features are unavailable. Install them when you need those features.')}</p>
      <EnvCheckView data={data} />
      <div className="row end" style={{ marginTop: 14 }}>
        <button className="btn" disabled={busy} onClick={() => { setBusy(true); api.envCheck(lang).then(setData).finally(() => setBusy(false)); }}><Icon name="refresh" size={14} />{L('再チェック', 'Check again')}</button>
        <button className="btn primary" onClick={close}>{L('閉じる', 'Close')}</button>
      </div>
      <div className="dim" style={{ marginTop: 8 }}>{L('この確認は、設定の「動作環境の確認」からいつでも見られます。', 'You can see this check again any time under Settings → Environment check.')}</div>
    </Modal>
  );
}
