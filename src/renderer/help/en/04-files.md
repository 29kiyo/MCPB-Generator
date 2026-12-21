# Files and test

## Files

Double-click a file in the tree to open it.

- Save with **Ctrl+S**. Unsaved files show a yellow square on their tab
- `manifest.json` gets completion and validation from the official schema
- `.md` files can be shown as **Edit / Split / Preview**. Relative images and links to other .md files work
- Add, rename and delete files from the buttons above the tree
- Binary files and files over 3 MB cannot be opened

## Test

Before building, the server is really started. `${__dirname}` and settings are expanded the same way Claude Desktop does, and MCP `initialize` and `tools/list` are sent.

1. If there are settings, enter test values. They are not saved
2. Press "Run test"
3. On **PASS**, the tools are listed. "Write tools to manifest" copies them into the manifest

Tick **Minimal environment** to run closer to a user's PC, without extra environment variables or paths. Keep it on for the final check.

When a test fails you get hints. The **traffic log** shows what was sent, what came back, and the server's stderr. Click a row to expand the JSON.

> In MCP stdio, stdout is reserved for the protocol. Write logs to stderr.

## Protocol era, copying results, log check

- Before the real test, a separate process receives `server/discover` and the result shows modern or legacy. Legacy only means falling back to `initialize`; it is not an error by itself
- "Copy result" collects the verdict, command and log. Secrets are masked, but not perfectly, so check before sharing
- At the bottom of the Test tab, choose Claude Desktop's `mcp-server-<name>.log` to see likely causes
