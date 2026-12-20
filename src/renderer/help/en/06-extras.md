# Presets and settings

## Presets

Reusable templates, grouped by category and searchable. "Apply" **adds** to the current manifest and build settings, so a project with a manifest must be open first (the button stays disabled otherwise); name, version and description are left alone.

- API / SaaS: Slack, GitHub, Notion, Google. Token settings and environment variable mapping
- Data and files: local folders, document search, databases, SQLite
- Games and 3D: Roblox Studio, Blender, Unity, Godot, Minecraft
- Runtime: Node.js, Python, prebuilt binary
- Safety and ops: read-only switch, proxy and timeout, Windows only

Preset environment variable names follow common conventions. If your server reads different names, fix them in the Env tab. "Save current settings as a preset" makes your own.

## Settings

- **Language**: 日本語 / English
- **Theme**: dark, light, or follow the system
- **Workspace folder**: where new projects are created. It holds the place you chose on first launch
- **Signing certificate**: what you picked in the Build tab
- **Environment check**: looks for npm / Python / uv on this PC and shows how to install what is missing
- **Licenses**: shows this app's license (MIT License) and the open-source software it uses
- **Run setup again**: shows the first-launch screen once more

## Where data is kept

- App settings: the user data folder (shown at the bottom of Settings)
- Per-project settings and build history: the `.mcpbgen` folder inside the project. It is not packed into the .mcpb
- Newly created projects, such as ones imported from GitHub: the workspace folder

## Keyboard

- Ctrl+S: save the file open in the editor
