# Getting started

MCPB Generator turns an MCP server into a single **.mcpb** file. Drag it onto Claude Desktop to install it. Dependencies can be packed in too, so the person who receives it does not need Node.js or Python.

## The workflow

The line at the top of the window is the order of work, left to right.

1. **Overview**: check the name, description and launch settings (manifest.json)
2. **Env**: decide which values (API keys and so on) people enter at install time
3. **Files**: edit code or the manifest directly if you need to
4. **Test**: actually start the server and check that it lists its tools
5. **Build**: run the checks and write the .mcpb

The small square on each step is its state: green is fine, red needs fixing, yellow is worth a look, empty means not checked yet.

## What you need

The app itself works as it is (the Node.js runtime is built in). You only need other tools on the PC for the features below. Anything missing is shown with install instructions on first launch and under Settings → Environment check.

| Tool | Used for |
| --- | --- |
| npm (comes with Node.js) | Bundling dependencies of Node servers, building projects imported from GitHub, converting npx-style configs, vulnerability check |
| Python 3 | Testing Python servers, bundling dependencies (pip) |
| uv (optional) | A substitute when pip is unusable, converting and testing servers run with `uvx` |

## Where to start

- You have a server folder: Open / Create → Open folder
- You want to use a public server: paste its repository URL under "From GitHub"
- A documentation page has an MCP configuration or an API spec: paste the page URL under "From a web page"
- You want Claude to call your own web API: "From API" (no programming)
- You want to share what runs in Claude Desktop today: "From Claude config"
- You want to fix a .mcpb you built earlier: "Existing .mcpb"

See the [glossary](#glossary) for unfamiliar terms.
