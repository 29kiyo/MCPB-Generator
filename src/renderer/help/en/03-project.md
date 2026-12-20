# Overview and env settings

## Overview (manifest.json)

manifest.json describes what is inside a .mcpb: name, version, how to launch the server, and what to ask at install time.

- **No manifest yet**: press "Generate manifest". Type (Node / Python / binary) and entry file are detected for you
- **Version**: the patch / minor / major buttons next to the field raise that part by one. Builds can also bump it
- **Launch settings**: check `entry_point`, `command` and the arguments. Use `platform_overrides` for per-OS commands
- **Icon**: drop an image and it is fitted to a 512×512 PNG. Screenshots can be added too
- **Validation**: mistakes are listed live. "Auto-fix" repairs path separators, letter case, `python` / `python3` differences and more

Changes are applied only when you **save**. A save button appears at the top right while there are unsaved changes.

## Env and settings

Environment variables your server reads (API keys and so on) are detected from the code, `.env.example` and the README.

1. Tick the ones people should fill in at install time
2. Adjust type, required, sensitive, default and description
3. Press "Apply selected to user_config"

Applied items become the install-time form.

- **Sensitive**: mark API keys and tokens as sensitive. No default is stored, and Claude Desktop keeps the value safe
- **Type**: `directory` / `file` give a folder or file picker
- **Ports**: servers sharing a port fail to start. You can check whether a port is free, find a free one, or auto-assign defaults that do not overlap with your other projects
