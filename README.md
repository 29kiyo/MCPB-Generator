# MCPB Generator

MCP サーバー・Web API・Claude の設定・GitHub のリポジトリ・Web ページから、Claude Desktop 用の拡張パッケージ **`.mcpb`** を作る Windows 向けのデスクトップアプリです。

## ダウンロード

**[Releases ページ](../../releases/latest)** から、最新版をダウンロードできます (ビルドする必要はありません)。次の3種類があります。迷ったら「インストーラー」を選んでください。

| ファイル | 向いている人 |
|---|---|
| `MCPB-Generator-Setup-<バージョン>.exe` (インストーラー) | ふつうに使いたい人。スタートメニューに登録され、アンインストールもできます |
| `MCPB-Generator-<バージョン>-portable.exe` (ポータブル) | インストールせずに使いたい人。**初回だけ展開に十数秒かかり**、2回目以降はすぐ起動します |
| `MCPB-Generator-<バージョン>-win-x64.zip` | 展開して、好きな場所に置いて使いたい人 |

- 署名していないため、初めて起動すると Windows の SmartScreen が「WindowsによってPCが保護されました」と表示することがあります。その場合は **「詳細情報」→「実行」** を押してください
- ダウンロードしたファイルが壊れていないかは、同じ場所にある `SHA256SUMS.txt` の値と比べて確認できます
- アンインストール: インストーラー版は Windows の「設定 → アプリ」から。ポータブル版は `%LOCALAPPDATA%\MCPB Generator\portable` を、zip 版は展開したフォルダを削除してください。設定は `%APPDATA%\mcpb-generator`、新しく作ったプロジェクトは、既定では `%LOCALAPPDATA%\MCPB Generator\workspace` にあります

## できること

| 作り方 | 内容 |
|---|---|
| フォルダを開く | 手元の MCP サーバー (Node / Python / ビルド済みバイナリ) を、`.mcpb` にします |
| API から作る | Web API の URL と認証方式、エンドポイントを入力するだけで、プログラミングなしに MCP サーバーを作ります |
| Claude 設定JSON から | `claude_desktop_config.json` を、他の PC でも動く `.mcpb` に変換します (ファイルをドラッグ＆ドロップするだけでも読み込めます) |
| **Web ページから** | ドキュメントのページの URL から、ページに書かれた MCP の設定 (`mcpServers`) や、`llms.txt` から辿れる OpenAPI / Swagger の仕様書を見つけて、`.mcpb` にします。対応していないサイトは「非対応」と表示されます |
| GitHub から | リポジトリの URL から、ダウンロード → 依存関係のインストール → ビルド → manifest の生成までを自動で行います。Rust / Go など、Releases にビルド済みファイルがあるものにも対応します |
| 既存の .mcpb | 作った `.mcpb` を展開して、編集し直します |

作ったあとは、次の機能で仕上げます。

- **テスト**: 実際にサーバーを起動して、ツールの一覧が返ってくるか確かめます (通信ログとヒント付き)。本番の前に別プロセスで新旧のプロトコル (`server/discover` / `initialize`) を判定し、結果のコピーと、Claude Desktop のログ診断もできます
- **検査**: manifest の検証と自動修正、機密情報のチェック、依存関係の脆弱性とライセンスの確認、サイズの内訳
- **ビルド**: 依存関係の同梱、単一ファイル化、署名、バージョン更新、ビルド履歴、配布用のセットアップ手順書の自動生成。OS ごとの起動方法と同梱ファイルを事前に確認できます
- **サンプル**: `samples/claude_desktop_config.sample.json` は、「Claude 設定JSON から」を試すための設定ファイルです (中身はダミー値です)
- **プリセット**: 24 種類のひな形 (Slack / GitHub / Notion / Roblox Studio / Blender など) と、自作の保存
- **ヘルプ**: アプリの中に、使い方・用語集・困ったときの対処があります (日本語 / English)

## 動作環境

- **OS**: Windows 10 / 11 (64 ビット)。配布している実行ファイルは Windows 用です
- **Claude Desktop**: 作った `.mcpb` を使うときに必要です
- **このアプリ自体は、他に何も入れなくても動きます** (Node.js の実行環境は内蔵しています)。次の機能を使うときだけ、PC に別のツールが必要です。足りないものは、初めて起動したときと、設定の「動作環境の確認」に、入れ方つきで表示されます

| ツール | 使う場面 | 入れ方の例 (Windows) |
|---|---|---|
| **npm** (Node.js 付属) | Node 製サーバーの依存関係の同梱、GitHub から取り込んだときのビルド、`npx` 形式の変換、脆弱性チェック | `winget install -e --id OpenJS.NodeJS.LTS` |
| **Python 3** | Python 製サーバーのテスト、依存関係の同梱 (pip) | `winget install -e --id Python.Python.3.13` |
| **uv** (なくても動きます) | pip が使えないときの代わり、`uvx` で動くサーバーの変換・テスト | `winget install -e --id astral-sh.uv` |

- インターネットへの接続が必要な場面: GitHub / Web ページからの取り込み、Releases のダウンロード、依存関係のインストール、脆弱性チェック
- インストールしたあとは、このアプリを再起動してください (PATH を読み直すため)

## 免責事項・ご注意

**必ずお読みください。**

- **機密情報のチェックは、完全ではありません。** 決まった形 (API キー・トークン・秘密鍵・`.env` など) を探す仕組みなので、**見逃すことがあります** (形が違うもの、分割・暗号化されたもの、パスワードのような普通の文字列など)。逆に、機密ではないのに疑われる (誤検出) こともあります。「問題なし」と表示されても、安全を保証するものではありません。配布や公開の前に、ご自身でファイルの中身を必ず確認してください
- **脆弱性・ライセンスの確認も、参考情報です。** `npm audit` / `pip-audit` の結果と、各ライブラリが申告しているライセンスをまとめたもので、すべての問題や正確な条件を保証するものではありません。ライセンスの扱いに迷うときは、各ライブラリの原文を確認してください
- **作った `.mcpb` の動作や安全性は、保証できません。** テスト機能は「サーバーが起動して、ツールの一覧を返すか」の確認です。配布する前に、Claude Desktop に実際にインストールして試してください
- **取り込んだ外部のコードは、第三者のものです。** GitHub・Web ページ・既存の `.mcpb` から取り込むものは、信頼できるものだけにしてください。取り込み時のインストールではインストールスクリプトを実行しませんが、**ビルド (`npm run build` など) は、取り込んだリポジトリのコードを実行します**。配布するときは、元のライセンスと作者の表示にも従ってください
- **Web ページからの取り込みは、すべてのサイトに対応していません。** JavaScript で内容を作るページや、設定・仕様書が見つからないページは「非対応」になります。取り込んだ内容は、そのサイトの利用規約に従って使ってください。ページに書かれた設定をそのまま使うため、内容が古い・誤っている場合もあります
- **Python / `uvx` / 実行ファイルを起動する型のサーバーは、配布先の PC にも、それぞれの実行環境やアプリが必要です** (Node は Claude Desktop に内蔵されています)。Python の依存関係の同梱は、**ビルドした OS 向け**です。ネイティブ拡張 (`.pyd` / `.so`) を含むものは、他の OS では動きません
- **署名**: 自己署名の証明書で署名した `.mcpb` は、OS に信頼されていないため「検証済み」とは表示されません (社内配布や動作確認用です)。広く配布するときは、信頼された認証局の証明書を使ってください
- **フォルダの削除**: 「最近のプロジェクト」から削除したフォルダは、ごみ箱に移動します (あとから戻せます)。実行前に確認が出ますが、元から持っていたソースコードを選ばないよう、ご注意ください。大事なプロジェクトは、ご自身でバックアップを取ってください
- **通信について**: このアプリは、上に書いた操作をしたときにだけ、必要な通信をします。利用状況などを、開発者に送ることはありません。API キーなどの機密項目は、`.mcpb` のファイルには入りません (インストール時に Claude Desktop が保管します)
- **非公式のツールです。** このアプリは、Anthropic 社の公式製品ではなく、同社とは関係がありません。「Claude」は Anthropic 社の商標です。Roblox などの名前も、それぞれの会社の商標です
- 本ソフトウェアは、MIT ライセンスのもとで、**現状のまま (AS IS)・無保証** で提供されます。使用によって生じたいかなる損害についても、作者は責任を負いません (詳しくは [LICENSE](LICENSE))

## ライセンス

- このアプリ (MCPB Generator) は、**[MIT License](LICENSE)** で公開しています
- 使用しているオープンソースソフトウェア (React、Monaco Editor、marked、DOMPurify、yaml、node-forge、`@anthropic-ai/mcpb`、フォントなど) と、そのライセンスは、**[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt)** にまとめています。アプリの「設定 → ライセンス」からも見られます。いずれも MIT・ISC・BSD・Apache 2.0・SIL OFL などの、商用利用や再配布ができるライセンスです (二重ライセンスのものは、より緩いほうを適用しています)
- 土台の Electron と Chromium のライセンスは、アプリのフォルダにある `LICENSE.electron.txt` と `LICENSES.chromium.html` にあります
- 画面のフォントは、BIZ UDPGothic と Saira Stencil One です (どちらも SIL Open Font License 1.1)

---

# 開発者向け

ここから下は、ソースコードからビルドしたり、開発したりする人向けです。

## 起動

```bat
start.bat            :: 初回は npm install と build を自動実行
```

または

```bat
npm install
npm run build
npm start
```

開発中は `npm run dev` (Vite のホットリロード付き)。Node.js 20 以上が必要です。

## CLI

画面を使わずに、コマンドからも同じ処理ができます。

```bat
npm run build:main
node dist\cli\cli.js scan <dir>
node dist\cli\cli.js init <dir>
node dist\cli\cli.js lint <dir> --fix
node dist\cli\cli.js test <dir>
node dist\cli\cli.js build <dir> --bundle=deps --bump=patch --note="修正"
node dist\cli\cli.js from-config claude_desktop_config.json .\converted
node dist\cli\cli.js github https://github.com/owner/repo .\workspace
node dist\cli\cli.js web https://example.com/docs/mcp .\web-import
node dist\cli\cli.js env
```

## 構成

```
src/core/        UI 非依存のコア (scanner / manifest / packer / bundler / tester / apiBuilder / configImport / githubImport / webImport / openapi ...)
src/main/        Electron メイン (IPC, app:// プロトコル)
src/renderer/    React UI (Monaco エディタ、ヘルプ本文を含む)
src/cli.ts       CLI
test/core.test.mjs  コアのテスト (npm test)
installer/       Inno Setup のスクリプト (インストーラー / ポータブル exe)
scripts/         ビルド・ライセンス一覧の生成・起動時間の計測など
```

プロジェクトごとの設定・履歴は対象フォルダの `.mcpbgen/` に保存されます (`.mcpb` には含まれません)。

## 配布物の作成

```bat
npm run dist        :: ライセンス一覧を更新して、release\ に zip と win-unpacked (展開済みアプリ) を作成
npm run installer   :: Inno Setup でインストーラーとポータブル exe を作成 (事前に npm run dist が必要)
npm run licenses    :: THIRD-PARTY-NOTICES.txt だけを作り直す
```

| 形式 | ファイル名 |
|---|---|
| インストーラー (Inno Setup) | `MCPB-Generator-Setup-<ver>.exe` |
| ポータブル exe | `MCPB-Generator-<ver>-portable.exe` |
| zip | `MCPB-Generator-<ver>-win-x64.zip` |

**ポータブル exe は、初回だけ** `%LOCALAPPDATA%\MCPB Generator\portable\<バージョン>` に展開し、**2回目以降は展開せずにすぐ起動**します (electron-builder の標準のポータブル形式は、起動のたびに約400MBを展開し直すため毎回10秒以上かかります)。インストール扱いにはならず、スタートメニューもレジストリも作りません。

`npm run installer` には Inno Setup (6 / 7) が必要です。`ISCC_PATH` 環境変数で ISCC.exe の場所を指定することもできます。アイコンは `build/icon.ico` / `build/icon.png` です。

`THIRD-PARTY-NOTICES.txt` は、実際にバンドルされたパッケージから自動で作ります。GPL など強いコピーレフトのライセンスや、ライセンス不明のものが入ると、警告して `npm run dist` を止めます。依存ライブラリを足したときは、`npm run licenses` で作り直してください。

## 起動の速さ

- 展開済みのアプリ (zip を展開したもの、インストール版) は、画面が出るまで約 1.5 秒です
- ポータブル exe は、初回だけ展開に十数秒かかり、2回目以降は約 2 秒で起動します
- 起動時間は `npm run bench -- "<exe のパス>" 4 --keep` で測れます (回ごとの時間と、メイン側の各段階の時間を表示します)
- 重い部品 (Monaco エディタ、Markdown 表示、署名用ライブラリ、manifest の検証スキーマ) は、使うときまで読み込みません

## GitHub Actions でリリース

`.github/workflows/release.yml` が手動実行用のワークフローです。

1. GitHub の **Actions → Release → Run workflow** を開く
2. **version** に `v1.0.0` の形式で入力 (プレリリースにする場合は prerelease にチェック)
3. 実行すると、そのバージョンのタグが作られ、GitHub リリースに上の3種類と `SHA256SUMS.txt` が添付されます

- アーティファクト (`upload-artifact`) は使わず、リリースに直接添付します
- 形式が違う場合や、同じタグ / リリースが既にある場合は、ビルドの前に失敗します
- アプリのバージョンは入力値から自動で反映されます (リポジトリへのコミットはしません)
- アプリには、`LICENSE` と `THIRD-PARTY-NOTICES.txt` が同梱されます (リリース時に自動で最新のものが入ります)

## 動作確認の状況

- コア: `npm test` (35 件。Web ページからの取り込み、OpenAPI の変換、動作環境の確認を含む)
- 実際に公開されているドキュメントのページ (Windows 用と macOS 用の2つの設定を1つにまとめるもの) と、OpenAPI の仕様書の URL を直接入力したもの
- 実際に公開されている GitHub リポジトリ (Node 製のモノレポのサブフォルダ) の取り込み → ビルド → テスト → 依存同梱 → .mcpb
- Releases にビルド済みバイナリがある Rust 製サーバー (Windows / macOS) からの組み立て
- Python の依存同梱 (pip が壊れた環境では uv に自動で切り替え)
- パッケージ版 (`release\win-unpacked`) での単一ファイル化 / 依存同梱ビルド
- ポータブル exe / zip / Inno Setup インストーラーの作成、インストール → 起動 → アンインストール (Inno Setup 7 で確認)
- `actionlint` によるワークフローの構文検査 (実際の GitHub 上での実行は未確認)
- 公式 `@anthropic-ai/mcpb` CLI による manifest 検証と .mcpb の読み取り
- 作った .mcpb を Claude Desktop にインストールして認識されること (すべての種類のサーバーで確認したわけではありません)

## 実装上の注意

- Windows の `python` コマンドは Microsoft Store のスタブのことがあります。テストでは `py -3` などで自動的に代替します
- バイナリ型サーバーは起動引数が必要なことがあります (例: `--stdio`)。プロジェクトタブの args で設定してください
- モノレポのサブフォルダを取り込むと、親ディレクトリの tsconfig を `.upstream/` に取得して参照を付け替えます (配布物には含まれません)
- Claude Desktop の Windows ストア版から、このアプリを起動すると、`AppData` への書き込みが Claude 専用の領域に振り替えられ、エクスプローラーから見えなくなります。エクスプローラーなど、通常の方法で起動してください
