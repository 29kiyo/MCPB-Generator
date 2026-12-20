# Glossary

**.mcpb**
An extension package for Claude Desktop. It is a zip containing manifest.json, the server code, and optionally its dependencies.

**MCP (Model Context Protocol)**
A common protocol that lets AI such as Claude use external tools and data. An MCP server is a program that provides those tools.

**manifest.json**
The description of a .mcpb: name, version, how to launch the server, install-time settings.

**entry_point**
The first file run when the server starts.

**user_config**
Settings people fill in at install time: API keys, folders, port numbers.

**Sensitive setting**
A setting such as an API key that must not be written to files. It is not packed into the .mcpb; Claude Desktop stores it safely.

**platform_overrides**
Per-OS launch commands. For example Python is `python` on Windows and `python3` on macOS / Linux.

**stdio**
Communication over standard input and output. Claude Desktop starts the server and talks to it over stdio.

**tools/list**
The MCP request that returns the tools a server has. The Test tab checks this first.

**mcpServers**
The section of Claude Desktop's config file (claude_desktop_config.json) that lists how to launch MCP servers. Documentation pages show examples in the same shape.

**llms.txt**
A file that lists a site's pages for AI to read. It links to documentation pages and specs.

**OpenAPI / Swagger**
A file that describes a web API (paths, methods, parameters, types) in a fixed format. With it, the list of tools can be generated mechanically.

**Dependency bundling**
Packing the libraries the server uses (such as node_modules) into the .mcpb.

**SHA-256**
A fingerprint of a file. Whoever receives it can check the file was not altered.

**Self-signed**
Signed with a certificate you made yourself. It detects tampering but is not trusted by the OS.
