import type { Lang, Preset, UserConfigField } from './types';
import { pick } from './util';

type Extra = Partial<UserConfigField>;

/** プリセット用の user_config フィールドを作る小さなヘルパー */
function field(type: UserConfigField['type'], title: string, description: string, extra: Extra = {}): UserConfigField {
  return { type, title, description, ...extra };
}

function envOf(map: Record<string, string>) {
  // { ENV_NAME: 'user_config キー' } -> mcp_config.env
  return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, '${user_config.' + v + '}']));
}

export function builtinPresets(lang: Lang = 'ja'): Preset[] {
  const L = pick(lang);
  const all = ['darwin', 'win32', 'linux'];
  const C = {
    runtime: L('実行環境', 'Runtime'),
    saas: L('API・SaaS 連携', 'API / SaaS'),
    data: L('データ・ファイル', 'Data / files'),
    game: L('ゲーム・3D・デスクトップ連携', 'Games / 3D / desktop'),
    local: L('ローカル・IoT', 'Local / IoT'),
    ops: L('安全・運用オプション', 'Safety / ops options'),
  };

  const list: Preset[] = [
    // ---------------- 実行環境 ----------------
    {
      id: 'builtin-node', category: C.runtime, builtin: true,
      name: L('Node.js 製 MCP サーバー', 'Node.js MCP server'),
      description: L('node 18+ / 依存関係を node_modules ごと同梱 / サイズ最適化', 'node 18+, bundle node_modules, optimize size'),
      data: { manifestPatch: { compatibility: { platforms: all, runtimes: { node: '>=18.0.0' } }, keywords: ['mcp', 'node'] }, bundle: 'deps', optimize: true },
    },
    {
      id: 'builtin-node-single', category: C.runtime, builtin: true,
      name: L('Node.js (単一ファイルにバンドル)', 'Node.js (single-file bundle)'),
      description: L('esbuild で 1 ファイルにまとめ、node_modules を持たない軽量パッケージにする', 'Bundle into one file with esbuild for a tiny package'),
      data: { manifestPatch: { compatibility: { platforms: all, runtimes: { node: '>=18.0.0' } }, keywords: ['mcp', 'node'] }, bundle: 'single-file', optimize: true },
    },
    {
      id: 'builtin-python', category: C.runtime, builtin: true,
      name: L('Python 製 MCP サーバー', 'Python MCP server'),
      description: L('python / python3 の OS 差を吸収し、依存を server/lib に同梱', 'Handle python/python3 per OS; bundle deps into server/lib'),
      data: {
        manifestPatch: {
          server: { mcp_config: { env: { PYTHONPATH: '${__dirname}/server/lib' }, platform_overrides: { darwin: { command: 'python3' }, linux: { command: 'python3' }, win32: { command: 'python' } } } },
          compatibility: { platforms: all, runtimes: { python: '>=3.10' } },
          keywords: ['mcp', 'python'],
        },
        bundle: 'deps', optimize: true,
      },
    },
    {
      id: 'builtin-binary', category: C.runtime, builtin: true,
      name: L('ビルド済みバイナリ (Rust / Go など)', 'Prebuilt binary (Rust / Go …)'),
      description: L('args に --stdio を追加。OS ごとの実行ファイルは「GitHub から → Releases」で組み立てられます', 'Adds --stdio to args. Build per-OS executables via GitHub → Releases'),
      data: { manifestPatch: { server: { mcp_config: { args: ['--stdio'] } }, keywords: ['mcp', 'binary'] }, optimize: true },
    },

    // ---------------- API / SaaS ----------------
    {
      id: 'builtin-api', category: C.saas, builtin: true,
      name: L('API 連携 (ベースURL + トークン)', 'API integration (base URL + token)'),
      description: L('base_url と api_token の入力項目を追加', 'Adds base_url and api_token settings'),
      data: {
        manifestPatch: {
          user_config: {
            base_url: field('string', 'API Base URL', L('API のベース URL', 'Base URL of the API'), { required: true }),
            api_token: field('string', 'API Token', L('API の認証トークン', 'API authentication token'), { required: true, sensitive: true }),
          },
          server: { mcp_config: { env: envOf({ API_BASE_URL: 'base_url', API_TOKEN: 'api_token' }) } },
          keywords: ['mcp', 'api'],
        },
        bundle: 'deps', optimize: true,
      },
    },
    {
      id: 'builtin-slack', category: C.saas, builtin: true,
      name: 'Slack',
      description: L('Bot トークンとチームIDの入力項目 (SLACK_BOT_TOKEN / SLACK_TEAM_ID)', 'Bot token and team ID settings (SLACK_BOT_TOKEN / SLACK_TEAM_ID)'),
      data: {
        manifestPatch: {
          user_config: {
            slack_bot_token: field('string', 'Slack Bot Token', L('xoxb- で始まる Bot User OAuth Token', 'Bot User OAuth Token starting with xoxb-'), { required: true, sensitive: true }),
            slack_team_id: field('string', 'Slack Team ID', L('ワークスペースの ID (T で始まる)', 'Workspace ID (starts with T)'), { required: true }),
          },
          server: { mcp_config: { env: envOf({ SLACK_BOT_TOKEN: 'slack_bot_token', SLACK_TEAM_ID: 'slack_team_id' }) } },
          keywords: ['mcp', 'slack'],
        },
      },
    },
    {
      id: 'builtin-github', category: C.saas, builtin: true,
      name: 'GitHub',
      description: L('個人用アクセストークンの入力項目 (GITHUB_PERSONAL_ACCESS_TOKEN)', 'Personal access token setting (GITHUB_PERSONAL_ACCESS_TOKEN)'),
      data: {
        manifestPatch: {
          user_config: { github_personal_access_token: field('string', 'GitHub Personal Access Token', L('必要最小限の権限だけを付けたトークン', 'A token with only the permissions you need'), { required: true, sensitive: true }) },
          server: { mcp_config: { env: envOf({ GITHUB_PERSONAL_ACCESS_TOKEN: 'github_personal_access_token' }) } },
          keywords: ['mcp', 'github'],
        },
      },
    },
    {
      id: 'builtin-notion', category: C.saas, builtin: true,
      name: 'Notion',
      description: L('インテグレーションのシークレット (NOTION_API_KEY)', 'Integration secret (NOTION_API_KEY)'),
      data: {
        manifestPatch: {
          user_config: { notion_api_key: field('string', 'Notion API Key', L('Notion インテグレーションの内部シークレット', 'Internal integration secret'), { required: true, sensitive: true }) },
          server: { mcp_config: { env: envOf({ NOTION_API_KEY: 'notion_api_key' }) } },
          keywords: ['mcp', 'notion'],
        },
      },
    },
    {
      id: 'builtin-google', category: C.saas, builtin: true,
      name: L('Google (OAuth クライアント)', 'Google (OAuth client)'),
      description: L('クライアント ID / シークレットの入力項目 (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)', 'Client ID / secret settings (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)'),
      data: {
        manifestPatch: {
          user_config: {
            google_client_id: field('string', 'Google Client ID', L('OAuth クライアント ID', 'OAuth client ID'), { required: true }),
            google_client_secret: field('string', 'Google Client Secret', L('OAuth クライアント シークレット', 'OAuth client secret'), { required: true, sensitive: true }),
          },
          server: { mcp_config: { env: envOf({ GOOGLE_CLIENT_ID: 'google_client_id', GOOGLE_CLIENT_SECRET: 'google_client_secret' }) } },
          keywords: ['mcp', 'google'],
        },
      },
    },

    // ---------------- データ・ファイル ----------------
    {
      id: 'builtin-filesystem', category: C.data, builtin: true,
      name: L('ローカルフォルダの操作', 'Local folder access'),
      description: L('アクセスを許可するフォルダを複数選べる項目を追加し、args に渡します', 'Adds a multi-folder picker passed through args'),
      data: {
        manifestPatch: {
          user_config: { allowed_directories: field('directory', L('アクセスを許可するフォルダ', 'Allowed folders'), L('サーバーが読み書きできるフォルダ (複数選択可)', 'Folders the server may read/write (multiple)'), { required: true, multiple: true }) },
          server: { mcp_config: { args: ['${user_config.allowed_directories}'] } },
          keywords: ['mcp', 'filesystem'],
        },
      },
    },
    {
      id: 'builtin-docs', category: C.data, builtin: true,
      name: L('ドキュメントフォルダ検索', 'Document folder search'),
      description: L('検索対象フォルダと拡張子の入力項目 (DOCS_DIR / DOC_EXTENSIONS)', 'Folder and extensions settings (DOCS_DIR / DOC_EXTENSIONS)'),
      data: {
        manifestPatch: {
          user_config: {
            docs_dir: field('directory', L('ドキュメントのフォルダ', 'Documents folder'), L('検索対象のルートフォルダ', 'Root folder to search'), { required: true }),
            doc_extensions: field('string', L('対象の拡張子', 'Extensions'), L('カンマ区切り (例: md,txt,pdf)', 'Comma separated (e.g. md,txt,pdf)'), { default: 'md,txt,pdf' }),
          },
          server: { mcp_config: { env: envOf({ DOCS_DIR: 'docs_dir', DOC_EXTENSIONS: 'doc_extensions' }) } },
          keywords: ['mcp', 'search', 'documents'],
        },
      },
    },
    {
      id: 'builtin-database', category: C.data, builtin: true,
      name: L('データベース (接続文字列 + 読み取り専用)', 'Database (connection string + read-only)'),
      description: L('DATABASE_URL (機密) と読み取り専用スイッチ (既定でオン)', 'DATABASE_URL (secret) and a read-only switch (on by default)'),
      data: {
        manifestPatch: {
          user_config: {
            database_url: field('string', L('接続文字列', 'Connection string'), L('例: postgresql://user:pass@host:5432/db', 'e.g. postgresql://user:pass@host:5432/db'), { required: true, sensitive: true }),
            db_read_only: field('boolean', L('読み取り専用', 'Read-only'), L('オンにすると更新系の操作を拒否します', 'Reject write operations when on'), { default: true }),
          },
          server: { mcp_config: { env: envOf({ DATABASE_URL: 'database_url', DB_READ_ONLY: 'db_read_only' }) } },
          keywords: ['mcp', 'database', 'sql'],
        },
      },
    },
    {
      id: 'builtin-sqlite', category: C.data, builtin: true,
      name: 'SQLite',
      description: L('データベースファイルを選ぶ項目 (SQLITE_DB_PATH)', 'Database file picker (SQLITE_DB_PATH)'),
      data: {
        manifestPatch: {
          user_config: { sqlite_db_path: field('file', L('SQLite ファイル', 'SQLite file'), L('.db / .sqlite ファイル', '.db / .sqlite file'), { required: true }) },
          server: { mcp_config: { env: envOf({ SQLITE_DB_PATH: 'sqlite_db_path' }) } },
          keywords: ['mcp', 'sqlite', 'database'],
        },
      },
    },

    // ---------------- ゲーム・3D・デスクトップ ----------------
    {
      id: 'builtin-roblox', category: C.game, builtin: true,
      name: L('Roblox Studio 連携', 'Roblox Studio integration'),
      description: L('Windows/macOS 限定。Studio 用プラグイン(.rbxm)を同梱して手順書を自動生成', 'Windows/macOS only. Bundle the Studio plugin (.rbxm) and generate setup steps'),
      data: { manifestPatch: { compatibility: { platforms: ['win32', 'darwin'] }, keywords: ['mcp', 'roblox', 'roblox-studio', 'game-development'] }, optimize: true },
    },
    {
      id: 'builtin-blender', category: C.game, builtin: true,
      name: L('Blender 連携', 'Blender integration'),
      description: L('Blender アドオンを同梱して手順書を自動生成', 'Bundle a Blender add-on and generate setup steps'),
      data: { manifestPatch: { keywords: ['mcp', 'blender', '3d'] }, optimize: true },
    },
    {
      id: 'builtin-unity', category: C.game, builtin: true,
      name: L('Unity 連携', 'Unity integration'),
      description: L('Unity パッケージを同梱して手順書を自動生成', 'Bundle a Unity package and generate setup steps'),
      data: { manifestPatch: { keywords: ['mcp', 'unity', 'game-development'] }, optimize: true },
    },
    {
      id: 'builtin-godot', category: C.game, builtin: true,
      name: L('Godot 連携', 'Godot integration'),
      description: L('Godot のアドオンを付属ファイルとして同梱する想定のひな形', 'Template for bundling a Godot add-on as an asset'),
      data: { manifestPatch: { keywords: ['mcp', 'godot', 'game-development'] }, optimize: true },
    },
    {
      id: 'builtin-minecraft', category: C.game, builtin: true,
      name: L('Minecraft サーバー管理 (RCON)', 'Minecraft server admin (RCON)'),
      description: L('ホスト / RCON ポート / RCON パスワード(機密)の入力項目', 'Host / RCON port / RCON password (secret) settings'),
      data: {
        manifestPatch: {
          user_config: {
            mc_host: field('string', L('サーバーのホスト', 'Server host'), L('例: localhost', 'e.g. localhost'), { default: 'localhost' }),
            rcon_port: field('number', 'RCON Port', L('server.properties の rcon.port', 'rcon.port in server.properties'), { default: 25575, min: 1024, max: 65535 }),
            rcon_password: field('string', 'RCON Password', L('server.properties の rcon.password', 'rcon.password in server.properties'), { required: true, sensitive: true }),
          },
          server: { mcp_config: { env: envOf({ MC_HOST: 'mc_host', RCON_PORT: 'rcon_port', RCON_PASSWORD: 'rcon_password' }) } },
          keywords: ['mcp', 'minecraft', 'game-development'],
        },
      },
    },
    {
      id: 'builtin-desktop-app', category: C.game, builtin: true,
      name: L('デスクトップアプリ連携 (Windows / macOS)', 'Desktop app bridge (Windows / macOS)'),
      description: L('Linux を対象外にし、アプリ側のプラグインを付属ファイルで同梱する用', 'Excludes Linux; for bundling an app-side plugin as an asset'),
      data: { manifestPatch: { compatibility: { platforms: ['win32', 'darwin'] }, keywords: ['mcp', 'desktop'] }, optimize: true },
    },

    // ---------------- ローカル・IoT ----------------
    {
      id: 'builtin-ollama', category: C.local, builtin: true,
      name: L('ローカル LLM (Ollama)', 'Local LLM (Ollama)'),
      description: L('接続先 (既定 http://localhost:11434) と既定モデル', 'Endpoint (default http://localhost:11434) and default model'),
      data: {
        manifestPatch: {
          user_config: {
            ollama_host: field('string', 'Ollama Host', L('Ollama の URL', 'Ollama URL'), { default: 'http://localhost:11434' }),
            ollama_model: field('string', L('既定のモデル', 'Default model'), L('例: llama3.2', 'e.g. llama3.2')),
          },
          server: { mcp_config: { env: envOf({ OLLAMA_HOST: 'ollama_host', OLLAMA_MODEL: 'ollama_model' }) } },
          keywords: ['mcp', 'ollama', 'llm'],
        },
      },
    },
    {
      id: 'builtin-homeassistant', category: C.local, builtin: true,
      name: 'Home Assistant',
      description: L('URL と長期アクセストークン(機密)の入力項目', 'URL and long-lived access token (secret) settings'),
      data: {
        manifestPatch: {
          user_config: {
            ha_url: field('string', 'Home Assistant URL', L('例: http://homeassistant.local:8123', 'e.g. http://homeassistant.local:8123'), { required: true }),
            ha_token: field('string', 'Long-lived Access Token', L('プロフィール画面で作成する長期アクセストークン', 'Created in your Home Assistant profile'), { required: true, sensitive: true }),
          },
          server: { mcp_config: { env: envOf({ HA_URL: 'ha_url', HA_TOKEN: 'ha_token' }) } },
          keywords: ['mcp', 'home-assistant', 'iot'],
        },
      },
    },

    // ---------------- 安全・運用オプション ----------------
    {
      id: 'builtin-readonly', category: C.ops, builtin: true,
      name: L('読み取り専用スイッチ', 'Read-only switch'),
      description: L('READ_ONLY を既定オンで追加。危険な操作を最初は止めておきたいときに', 'Adds READ_ONLY (on by default) to disable risky operations initially'),
      data: {
        manifestPatch: {
          user_config: { read_only: field('boolean', L('読み取り専用モード', 'Read-only mode'), L('オンの間は書き込み・削除を行いません', 'No writes or deletes while on'), { default: true }) },
          server: { mcp_config: { env: envOf({ READ_ONLY: 'read_only' }) } },
        },
      },
    },
    {
      id: 'builtin-network', category: C.ops, builtin: true,
      name: L('プロキシ・タイムアウト・ログレベル', 'Proxy / timeout / log level'),
      description: L('社内ネットワーク向けの共通オプション (HTTPS_PROXY / REQUEST_TIMEOUT_MS / LOG_LEVEL)', 'Common options for corporate networks'),
      data: {
        manifestPatch: {
          user_config: {
            https_proxy: field('string', 'HTTPS Proxy', L('例: http://proxy.example.com:8080 (不要なら空欄)', 'e.g. http://proxy.example.com:8080 (leave empty if unused)')),
            request_timeout_ms: field('number', L('タイムアウト (ms)', 'Timeout (ms)'), L('外部リクエストのタイムアウト', 'Timeout for outgoing requests'), { default: 30000, min: 1000, max: 300000 }),
            log_level: field('string', L('ログレベル', 'Log level'), 'debug / info / warn / error', { default: 'info' }),
          },
          server: { mcp_config: { env: envOf({ HTTPS_PROXY: 'https_proxy', REQUEST_TIMEOUT_MS: 'request_timeout_ms', LOG_LEVEL: 'log_level' }) } },
        },
      },
    },
    {
      id: 'builtin-win-only', category: C.ops, builtin: true,
      name: L('Windows 専用', 'Windows only'),
      description: L('対応 OS を Windows のみにする (Windows 自動化ツールなど)', 'Restrict to Windows (automation tools etc.)'),
      data: { manifestPatch: { compatibility: { platforms: ['win32'] }, keywords: ['mcp', 'windows'] } },
    },
  ];
  return list;
}
