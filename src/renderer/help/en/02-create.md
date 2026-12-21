# Open and create

"Open / Create" offers six ways to start. New projects are created inside the **workspace folder** you set in Settings.

## Open folder

Pick an existing MCP server folder, or drop a folder onto this screen. Recent projects can be reopened from the list, and the buttons on each row let you:

- folder icon: show the folder in the file manager
- ×: remove it from the list (the folder stays)
- trash icon: delete the folder. It asks first and **moves it to the Recycle Bin** (restorable). Dangerous places such as your home folder cannot be deleted

## From API

Turn a web API into Claude tools without programming.

- Enter the **base URL** and the **authentication** type (Bearer / header / query / Basic)
- Each **endpoint** becomes one tool. `{id}` in the path becomes a path parameter
- A **webhook** becomes a tool that posts to Slack, Discord or any URL. Use `{{name}}` to insert arguments
- **Prompts** are reusable templates. Use `${arguments.name}` for arguments

Tokens and webhook URLs are never written to the files. They become sensitive settings entered at install time.

## From Claude config

Paste the contents of Claude Desktop's config file (usually `%APPDATA%\Claude\claude_desktop_config.json`), or load the file. You can also just drop the file onto this screen ("Find automatically" looks for it). Each server becomes a portable .mcpb project.

- Local Node / Python servers: the files are copied
- Servers started with `npx`: the package is installed and bundled
- Anything else (`uvx` and so on): a launcher is generated; the target PC also needs that command

Secret values are not copied; they become install-time settings.

## From a web page

Enter the URL of a documentation page. The app looks for the two things below and turns what it finds into a .mcpb project. Sites where neither is found are reported as unsupported.

1. **An MCP configuration written on the page**: it looks for a JSON code block containing `"mcpServers"` in the page (or in the same URL with `.md` appended). Separate Windows and macOS configurations are combined into one .mcpb that dispatches the launch command per OS. Placeholder values such as `YOUR_API_KEY` never become defaults; they become install-time settings
2. **A web API spec (OpenAPI / Swagger)**: it follows the site's `llms.txt` (searched up the URL's folders) to links to `openapi.json`, `swagger.json`, `.yaml` and so on. You can also enter the spec URL directly. You then choose which endpoints become tools. The server code and manifest are generated mechanically, without AI

Not supported:

- Pages whose content is built by JavaScript (the configuration is not in the page's HTML)
- Pages with neither a configuration nor a link to a spec
- Remote MCP servers that connect by `url`
- API endpoints that send non-JSON bodies such as forms (only those endpoints cannot be selected)

If the configuration launches an installed app, the app is not included in the .mcpb; the target PC needs it too. Follow the site's terms when using what you import.

## From GitHub

Paste a repository URL. The app downloads it, installs dependencies, builds, and generates the manifest. You can point at a subfolder with `…/tree/branch/folder`.

Projects that do not run from source, such as Rust or Go, are built from the **prebuilt files in Releases**. Pick the file for each OS and the .mcpb gets a launch command for each. If the README mentions `--stdio` or `stdio`, it is added to the launch arguments. `.zip` and `.tar.gz` files are supported, and for each OS one build (x64 / universal preferred) is selected for you. Names such as `…_TOKEN` or `…_API_KEY` found in the README become install-time (sensitive) settings.

## Existing .mcpb

Drop a .mcpb to unpack and edit it. A signed file loses its signature when rebuilt (you can sign it again).

Note: `cmd.exe` and executables given by absolute path are launched directly, without the launcher.
