# Troubleshooting

## "manifest has errors" and the build stops

The message includes what is wrong (the Overview tab lists the same). "Auto-fix" repairs the fixable ones. Common causes:

- **`entry_point` does not exist**: a TypeScript project has not been built yet. Run "npm install && npm run build" from the warning in the Overview tab. Letter case can cause this too
- **`user_config.xxx` is undefined**: `${user_config.xxx}` is used but no setting exists. Add it in the Env tab

## Python is not found

On Windows, `python` may be a Microsoft Store stub. The test falls back to `py -3` automatically. Make sure `python` works on the target PCs too. Bundling dependencies does not bundle Python itself.

## pip cannot fetch dependencies

If pip is broken for that Python, `uv` is used automatically when installed. Otherwise a temporary virtual environment is created.

## "Non-JSON output" or the test never answers

The server prints non-protocol text to stdout. Send logs to stderr. Servers that run as an HTTP server (not stdio) cannot be packed as they are.

## GitHub says "building from releases"

Rust, Go and similar projects do not run from source, so prebuilt release files are used. Pick the files in the list. If the server needs launch arguments (for example `--stdio`), check args in the Overview tab.

## Possible secrets were found

Use the buttons on the finding in the Build tab: "Exclude" to keep the file out of the package, "Allow" for false positives. Excluding a file the server reads at runtime will break it.

## Signed, but shown as unverified

Self-signed certificates are not trusted by the OS. The signature is present and fine for internal distribution and checks. For wide distribution use a certificate from a trusted authority.

## A web page cannot be imported

- "Unsupported site (JavaScript-rendered page)": the page content is built later by JavaScript, so it cannot be read. Try the `.md` version of the same page, another page that has the configuration, or enter the spec URL directly
- "Unsupported site": neither an mcpServers configuration nor an OpenAPI / Swagger spec was found. You can also copy the configuration by hand and paste it under "From Claude config"
- "Could not fetch the page": a wrong URL, a network problem, or access restrictions on the site

## "Show in folder" or "Open guide" does nothing

"Show in folder" starts the file manager directly with the file selected. On Windows 11 it may open as a new tab of an Explorer window that is already open, so check the tabs if you do not see it. The setup guide (.md) is shown inside the app, so you can read it even without an app for .md files.

## An installed .mcpb shows "Server disconnected"

- Check Claude Desktop's log for a server that starts and exits right away (whatever it wrote to stderr hints at the cause)
- For packages that launch an app (for example ones imported from a web page), check that the app is installed, that its MCP server is enabled inside the app, and that the app is running. The steps are on the page you imported from
- A .mcpb made by an older version of this app launches differently. Import again and rebuild (in Claude Desktop, remove the old extension before installing the new one)

## The port is already in use

The Env tab has port checks and auto-assignment.

## It does not work after installing in Claude Desktop

1. Make sure every required install-time setting is filled in
2. Restart Claude Desktop
3. Reproduce it in this app's Test tab with the same values. The hints and traffic log usually show the cause
