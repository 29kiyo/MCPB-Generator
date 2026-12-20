import type { AssetSpec, Lang, Manifest } from './types';
import { pick } from './util';

export function assetInstructions(a: AssetSpec, lang: Lang): string[] {
  const L = pick(lang);
  const file = a.dest.split('/').pop() ?? a.dest;
  switch (a.kind) {
    case 'roblox-plugin':
      return [
        L(`同梱の \`${file}\` を取り出し、Roblox Studio のプラグインフォルダにコピーします。`, `Extract the bundled \`${file}\` and copy it to the Roblox Studio plugins folder.`),
        L('   - Windows: `%LOCALAPPDATA%\\Roblox\\Plugins`', '   - Windows: `%LOCALAPPDATA%\\Roblox\\Plugins`'),
        L('   - macOS: `~/Documents/Roblox/Plugins`', '   - macOS: `~/Documents/Roblox/Plugins`'),
        L('Roblox Studio を再起動し、「プラグイン」タブに表示されることを確認します。', 'Restart Roblox Studio and confirm the plugin appears in the Plugins tab.'),
      ];
    case 'blender-addon':
      return [
        L(`Blender の「編集 → プリファレンス → アドオン → インストール」から \`${file}\` を選びます。`, `In Blender: Edit → Preferences → Add-ons → Install, then choose \`${file}\`.`),
        L('インストール後、アドオンのチェックボックスを有効にします。', 'Enable the add-on checkbox after installing.'),
      ];
    case 'unity-package':
      return [
        L(`Unity で「Assets → Import Package → Custom Package...」から \`${file}\` を選んでインポートします。`, `In Unity: Assets → Import Package → Custom Package..., then pick \`${file}\`.`),
      ];
    case 'vscode-extension':
      return [L(`ターミナルで \`code --install-extension ${file}\` を実行します。`, `Run \`code --install-extension ${file}\` in a terminal.`)];
    default:
      return [L(`\`${a.dest}\` を必要な場所にコピーして使用してください。${a.description ? ' ' + a.description : ''}`, `Copy \`${a.dest}\` to where it is needed.${a.description ? ' ' + a.description : ''}`)];
  }
}

export const ASSET_KIND_LABELS: Record<string, { ja: string; en: string }> = {
  'roblox-plugin': { ja: 'Roblox Studio プラグイン', en: 'Roblox Studio plugin' },
  'blender-addon': { ja: 'Blender アドオン', en: 'Blender add-on' },
  'unity-package': { ja: 'Unity パッケージ', en: 'Unity package' },
  'vscode-extension': { ja: 'VS Code 拡張', en: 'VS Code extension' },
  other: { ja: 'その他', en: 'Other' },
};

export interface GuideInput {
  manifest: Manifest;
  assets: AssetSpec[];
  lang: Lang;
  fileName?: string;
  sha256?: string;
  sizeBytes?: number;
  signed?: boolean;
  notes?: string[];
}

export function generateGuide(g: GuideInput): string {
  const { manifest: m, lang } = g;
  const L = pick(lang);
  const title = m.display_name || m.name;
  const out: string[] = [];
  out.push(`# ${title} ${L('セットアップガイド', 'Setup Guide')}`, '');
  out.push(`> ${m.description ?? ''}`, '');
  out.push(`- ${L('バージョン', 'Version')}: ${m.version}`);
  if (m.author?.name) out.push(`- ${L('作者', 'Author')}: ${m.author.name}`);
  if (m.license) out.push(`- ${L('ライセンス', 'License')}: ${m.license}`);
  if (g.fileName) out.push(`- ${L('ファイル', 'File')}: \`${g.fileName}\``);
  if (g.sha256) out.push(`- SHA-256: \`${g.sha256}\``);
  out.push('');

  out.push(`## 1. ${L('動作環境', 'Requirements')}`, '');
  const platforms: string[] = m.compatibility?.platforms ?? ['darwin', 'win32', 'linux'];
  const pname: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };
  out.push(`- ${L('対応 OS', 'Platforms')}: ${platforms.map((p) => pname[p] ?? p).join(', ')}`);
  out.push(`- ${L('Claude Desktop (MCPB / 拡張機能に対応した最新版)', 'Claude Desktop (a recent version with extension/MCPB support)')}`);
  const rt = m.compatibility?.runtimes ?? {};
  if (m.server?.type === 'python') out.push(`- Python ${rt.python ?? '3.10+'} ${L('(PATH に python / python3 が必要)', '(python / python3 must be on PATH)')}`);
  if (m.server?.type === 'node') out.push(`- Node.js ${rt.node ?? '18+'} ${L('(Claude Desktop 内蔵のものを使用するため通常は追加インストール不要)', '(Claude Desktop ships its own; normally no install needed)')}`);
  out.push('');

  out.push(`## 2. ${L('インストール手順', 'Installation')}`, '');
  out.push(L('1. Claude Desktop を起動します。', '1. Launch Claude Desktop.'));
  out.push(L(`2. \`${g.fileName ?? m.name + '.mcpb'}\` をダブルクリック、または Claude Desktop のウィンドウにドラッグ＆ドロップします。`, `2. Double-click \`${g.fileName ?? m.name + '.mcpb'}\` or drag it onto the Claude Desktop window.`));
  out.push(L('3. 表示された内容を確認し「インストール」を押します。', '3. Review the dialog and click Install.'));
  out.push(L('4. 下記の設定項目を入力し、拡張機能を有効にします。', '4. Fill in the settings below and enable the extension.'));
  if (g.signed) out.push('', L('※ このファイルは署名されています。', 'Note: this file is signed.'));
  out.push('');

  const uc = Object.entries<any>(m.user_config ?? {});
  out.push(`## 3. ${L('設定項目', 'Settings')}`, '');
  if (!uc.length) out.push(L('設定項目はありません。', 'No settings required.'));
  else {
    out.push(`| ${L('項目', 'Name')} | ${L('種類', 'Type')} | ${L('必須', 'Required')} | ${L('既定値', 'Default')} | ${L('説明', 'Description')} |`);
    out.push('|---|---|---|---|---|');
    for (const [k, f] of uc) {
      const def = f.sensitive ? '—' : f.default !== undefined ? `\`${String(f.default)}\`` : '—';
      out.push(`| ${f.title ?? k}${f.sensitive ? ' 🔒' : ''} | ${f.type}${f.multiple ? '[]' : ''} | ${f.required ? '✔' : ''} | ${def} | ${String(f.description ?? '').replace(/\|/g, '\\|')} |`);
    }
    out.push('', L('🔒 は機密情報です。OS のキーチェーン等に安全に保存されます。', '🔒 marks sensitive values, stored securely by the OS keychain.'));
  }
  out.push('');

  const tools: any[] = m.tools ?? [];
  if (tools.length) {
    out.push(`## 4. ${L('提供ツール', 'Provided tools')}`, '');
    for (const t of tools) out.push(`- \`${t.name}\`${t.description ? ` — ${t.description}` : ''}`);
    out.push('');
  }

  let n = tools.length ? 5 : 4;
  if (g.assets.length) {
    out.push(`## ${n++}. ${L('付属ファイルのセットアップ', 'Bundled assets')}`, '');
    for (const a of g.assets) {
      const label = ASSET_KIND_LABELS[a.kind]?.[lang] ?? a.kind;
      out.push(`### ${label}: \`${a.dest}\``, '');
      if (a.description) out.push(a.description, '');
      assetInstructions(a, lang).forEach((l, i) => out.push(l.startsWith('   ') ? l : `${i + 1}. ${l}`));
      out.push('', L('`.mcpb` は zip 形式です。拡張子を `.zip` に変えて展開すると付属ファイルを取り出せます。', 'An `.mcpb` is a zip archive; rename it to `.zip` to extract the bundled files.'), '');
    }
  }

  out.push(`## ${n++}. ${L('トラブルシューティング', 'Troubleshooting')}`, '');
  out.push(`- **${L('起動しない / ツールが表示されない', 'Does not start / no tools shown')}**: ${L('Claude Desktop を完全に終了して再起動し、拡張機能の設定画面でエラー表示を確認してください。', 'Fully quit and relaunch Claude Desktop, then check the extension page for errors.')}`);
  if (m.server?.type === 'python') out.push(`- **Python ${L('が見つからない', 'not found')}**: ${L('Python 3 をインストールし、ターミナルで `python --version` (mac/Linux は `python3 --version`) が通ることを確認してください。', 'Install Python 3 and make sure `python --version` (`python3 --version` on mac/Linux) works.')}`);
  if (m.server?.type === 'binary') out.push(`- **macOS**: ${L('「開発元を検証できません」と出た場合は、システム設定 → プライバシーとセキュリティ から許可してください。', 'If macOS blocks the binary, allow it in System Settings → Privacy & Security.')}`);
  if (m.server?.type === 'binary' || platforms.includes('win32')) out.push(`- **Windows SmartScreen**: ${L('警告が出る場合は「詳細情報 → 実行」を選んでください（署名済みの場合は発行元が表示されます）。', 'If SmartScreen warns, choose More info → Run anyway.')}`);
  const portKeys = uc.filter(([k, f]) => f.type === 'number' && /port/i.test(k));
  if (portKeys.length) out.push(`- **${L('ポート競合', 'Port conflicts')}**: ${L(`設定項目 (${portKeys.map(([k]) => k).join(', ')}) のポート番号を、他のアプリが使っていない値に変更してください。`, `Change the port (${portKeys.map(([k]) => k).join(', ')}) to one that is free.`)}`);
  out.push(`- **${L('設定を変更したのに反映されない', 'Settings not applied')}**: ${L('拡張機能を一度無効化して再度有効にしてください。', 'Disable and re-enable the extension.')}`);
  if (m.support) out.push(`- ${L('サポート', 'Support')}: ${m.support}`);
  if (g.notes?.length) {
    out.push('', `## ${L('ビルド時の注意', 'Build notes')}`, '');
    for (const x of g.notes) out.push(`- ${x}`);
  }
  out.push('');
  return out.join('\n');
}
