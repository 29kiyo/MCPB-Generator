# Build

Build checks, bundles and writes the package.

## Packaging options

- **Dependency bundling**
  - None: packs the folder as it is
  - Bundle dependencies: Node uses `npm ci --omit=dev`, Python installs into `server/lib`. The receiver needs nothing installed
  - Single-file bundle (Node only): one small file. Dynamic `require` and native modules may break, so always test
- **Version**: bump patch / minor / major while building
- **Release note**: saved to `CHANGELOG.md` and the build history
- **Ignore patterns**: same syntax as `.gitignore`
- **Optimize size**: drops tests, docs and caches that are not needed at runtime
- **Signing**: choose a certificate or create a self-signed one. Self-signed is for internal use and is not trusted by the OS

## Bundled assets

Roblox Studio plugins (.rbxm), Blender or Unity add-ons and similar files can ride along. Install steps for them are written into the setup guide automatically.

## Pre-flight checks

"Run all checks" covers:

- **Manifest validation**: anything that would stop the build
- **Secrets**: API keys, tokens, private keys. Each finding has two buttons
  - "Exclude": the file is left out of the package, added to the ignore patterns, and the check re-runs
  - "Allow": for false positives. The file stays in and the same finding is ignored from now on
- **Size breakdown**
- **Vulnerabilities**: `npm audit` / `pip-audit`
- **Licenses**: copyleft licenses are flagged

## The result

After "Build .mcpb", the result appears as a **tag** showing version, file name, size and SHA-256, with a button to open the folder.

- The default output is `dist-mcpb` inside the project; change it with "Change"
- With "Generate setup guide" on, a guide covering installation, settings and troubleshooting is written as well (also inside the .mcpb as `docs/SETUP_GUIDE.md`)
- Past builds are listed under **Build history**

## Checks before building

- **How it launches**: shows, per OS, direct or via launcher, with the actual command
- **Files to be packed**: available after the pre-flight check; selected files are added to the ignore patterns
- **Version**: if this version was already built, a button bumps the patch number
