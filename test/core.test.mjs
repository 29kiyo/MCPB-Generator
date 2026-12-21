// コア機能のスモークテスト: node test/core.test.mjs  (npm test)
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { unzipSync } from 'fflate';

const require = createRequire(import.meta.url);
const core = require('../dist/core/index.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpbgen-test-'));
let passed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ✔ ${name}`);
  } catch (e) {
    console.error(`  ✖ ${name}\n    ${e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n    ') : e}`);
    process.exitCode = 1;
  }
};
const w = (p, c) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, c);
};

console.log('MCPB generator core tests');

// ---------- scanner ----------
await test('scanner: node project, env vars, ports, assets', async () => {
  const d = path.join(tmp, 'scan-node');
  w(path.join(d, 'package.json'), JSON.stringify({ name: 'demo-server', version: '1.2.3', description: 'demo', main: 'index.js', author: 'Ann <ann@example.com>', license: 'MIT' }));
  w(path.join(d, 'index.js'), "const k = process.env.NOTION_API_KEY; const p = process.env.PORT || 3456; const { FOO_DIR, BAR = 'x' } = process.env; app.listen(8081);");
  w(path.join(d, '.env.example'), '# Slack bot token\nSLACK_BOT_TOKEN=xoxb-your-token\nLOG_LEVEL=info\n');
  w(path.join(d, 'plugin', 'Tool.rbxm'), 'x');
  const s = core.scanProject(d);
  assert.equal(s.type, 'node');
  assert.equal(s.entryPoint, 'index.js');
  assert.equal(s.meta.version, '1.2.3');
  assert.equal(s.meta.authorEmail, 'ann@example.com');
  const names = s.envVars.map((e) => e.name);
  for (const n of ['NOTION_API_KEY', 'PORT', 'FOO_DIR', 'BAR', 'SLACK_BOT_TOKEN', 'LOG_LEVEL']) assert.ok(names.includes(n), `missing ${n}: ${names}`);
  assert.equal(s.envVars.find((e) => e.name === 'NOTION_API_KEY').sensitive, true);
  assert.equal(s.envVars.find((e) => e.name === 'PORT').kind, 'number');
  assert.equal(s.envVars.find((e) => e.name === 'FOO_DIR').kind, 'directory');
  assert.ok(s.ports.some((p) => p.value === 8081));
  assert.ok(s.assets.some((a) => a.kind === 'roblox-plugin'));
});

await test('scanner: python project', async () => {
  const d = path.join(tmp, 'scan-py');
  w(path.join(d, 'requirements.txt'), 'requests\n');
  w(path.join(d, 'server.py'), "import os\nk = os.environ['MY_TOKEN']\nh = os.getenv('HOST_NAME', 'localhost')\nif __name__ == '__main__':\n    pass\n");
  const s = core.scanProject(d);
  assert.equal(s.type, 'python');
  assert.equal(s.entryPoint, 'server.py');
  const h = s.envVars.find((e) => e.name === 'HOST_NAME');
  assert.equal(h.default, 'localhost');
  assert.equal(h.required, false);
  const m = core.buildManifest(s, {});
  assert.equal(m.server.mcp_config.platform_overrides.darwin.command, 'python3');
  assert.equal(m.server.mcp_config.env.MY_TOKEN, '${user_config.my_token}');
});

// ---------- manifest / lint ----------
await test('manifest: generated manifest passes mcpb schema lint', async () => {
  const d = path.join(tmp, 'scan-node');
  const s = core.scanProject(d);
  const m = core.buildManifest(s, {});
  core.writeManifest(d, m);
  const issues = core.lintManifest(d, m, 'en').filter((i) => i.level === 'error');
  assert.deepEqual(issues, [], JSON.stringify(issues));
});

await test('manifest: lint catches problems, autoFix repairs', async () => {
  const d = path.join(tmp, 'lint');
  w(path.join(d, 'Server', 'index.js'), '');
  const m = {
    manifest_version: '0.2', name: 'x', version: '1.0.0', description: 'd', author: { name: 'a' },
    server: { type: 'python', entry_point: '.\\server\\index.js', mcp_config: { command: 'python', args: ['C:\\Users\\me\\x.py', '${user_config.nope}'] } },
  };
  const issues = core.lintManifest(d, m, 'en');
  const codes = issues.map((i) => i.code);
  assert.ok(codes.includes('backslash'));
  assert.ok(codes.includes('abs-path'));
  assert.ok(codes.includes('config-undefined'));
  assert.ok(codes.includes('python-cmd'));
  const fixed = core.autoFix(d, m).manifest;
  assert.equal(fixed.server.entry_point, 'Server/index.js');
  assert.equal(fixed.server.mcp_config.platform_overrides.linux.command, 'python3');
});

// ---------- API builder + generated server ----------
const specBase = {
  name: 'demo-api', description: 'demo api', version: '0.1.0', author: 'tester', baseUrl: '',
  auth: { type: 'bearer' },
  endpoints: [{ toolName: 'get_item', description: 'Get item', method: 'GET', path: '/items/{id}', params: [{ name: 'id', in: 'path', type: 'string', required: true }, { name: 'verbose', in: 'query', type: 'boolean' }] }],
  webhooks: [{ toolName: 'notify', description: 'Notify', params: [{ name: 'message', type: 'string', required: true }], bodyTemplate: '{"text": "{{message}}"}' }],
  prompts: [{ name: 'summarize', description: 'Summarize', text: 'Summarize ${arguments.topic}', arguments: ['topic'] }],
};
const apiDir = path.join(tmp, 'api-project');

await test('apiBuilder: project passes lint (including prompts)', async () => {
  core.generateApiProject(specBase, apiDir, 'en');
  const m = core.readManifest(apiDir);
  const errors = core.lintManifest(apiDir, m, 'en').filter((i) => i.level === 'error');
  assert.deepEqual(errors, [], JSON.stringify(errors));
});

await test('generated server: initialize / tools/list / tools/call / prompts over stdio', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, method: req.method, auth: req.headers.authorization, body });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const child = spawn(process.execPath, [path.join(apiDir, 'server', 'index.js')], {
    env: { ...process.env, API_BASE_URL: `http://127.0.0.1:${port}`, API_TOKEN: 'tok123', WEBHOOK_URL_NOTIFY: `http://127.0.0.1:${port}/hook` },
  });
  let buf = '';
  const waiters = new Map();
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      const msg = JSON.parse(line);
      waiters.get(msg.id)?.(msg);
    }
  });
  const rpc = (id, method, params) => new Promise((resolve) => { waiters.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const init = await rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'demo-api');
  const tools = await rpc(2, 'tools/list', {});
  assert.deepEqual(tools.result.tools.map((t) => t.name), ['get_item', 'notify']);
  const call = await rpc(3, 'tools/call', { name: 'get_item', arguments: { id: 'a b', verbose: true } });
  assert.match(call.result.content[0].text, /HTTP 200/);
  assert.equal(seen[0].url, '/items/a%20b?verbose=true');
  assert.equal(seen[0].auth, 'Bearer tok123');
  const hook = await rpc(4, 'tools/call', { name: 'notify', arguments: { message: 'he said "hi"' } });
  assert.equal(hook.result.isError, false);
  assert.deepEqual(JSON.parse(seen[1].body), { text: 'he said "hi"' });
  const pr = await rpc(5, 'prompts/get', { name: 'summarize', arguments: { topic: 'cats' } });
  assert.equal(pr.result.messages[0].content.text, 'Summarize cats');
  const missing = await rpc(6, 'tools/call', { name: 'get_item', arguments: {} });
  assert.equal(missing.result.isError, true);
  child.kill();
  srv.close();
});

await test('tester: runMcpTest against generated server (config values, tools/list)', async () => {
  const m = core.readManifest(apiDir);
  const r = await core.runMcpTest({
    root: apiDir, manifest: m, lang: 'en', strictEnv: true,
    values: { api_token: 'abc', base_url: 'http://127.0.0.1:9', webhook_url_notify: 'http://127.0.0.1:9/x' },
  });
  assert.equal(r.ok, true, JSON.stringify(r.hints) + r.error);
  assert.equal(r.tools.length, 2);
  assert.equal(r.promptCount, 1);
  assert.ok(r.logs.some((l) => l.dir === 'in'));
});

await test('tester: missing command gives a hint', async () => {
  const m = { ...core.readManifest(apiDir) };
  m.server = { ...m.server, mcp_config: { command: 'definitely-not-a-command-xyz', args: [] } };
  const r = await core.runMcpTest({ root: apiDir, manifest: m, values: {}, lang: 'en', timeoutMs: 5000 });
  assert.equal(r.ok, false);
  assert.ok(r.hints.length > 0);
});

// ---------- build / pack ----------
let builtFile;
await test('packer: build .mcpb with assets + guide + history', async () => {
  w(path.join(apiDir, 'plugin', 'Studio.rbxm'), 'RBXM');
  const r = await core.buildMcpb({
    root: apiDir, bundle: 'none', optimize: true, bump: 'patch', writeGuide: true, note: 'first build', lang: 'en',
    assets: [{ source: 'plugin/Studio.rbxm', dest: 'assets/Studio.rbxm', kind: 'roblox-plugin' }],
  });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.version, '0.1.1');
  builtFile = r.outputPath;
  const files = unzipSync(new Uint8Array(fs.readFileSync(builtFile)));
  const names = Object.keys(files);
  for (const n of ['manifest.json', 'server/index.js', 'assets/Studio.rbxm', 'docs/SETUP_GUIDE.md']) assert.ok(names.includes(n), `missing ${n} in ${names}`);
  assert.ok(!names.some((n) => n.startsWith('.mcpbgen')));
  const guide = Buffer.from(files['docs/SETUP_GUIDE.md']).toString('utf8');
  assert.match(guide, /Roblox Studio/);
  assert.equal(JSON.parse(Buffer.from(files['manifest.json']).toString()).version, '0.1.1');
  assert.equal(core.loadHistory(apiDir).length, 1);
  assert.ok(fs.readFileSync(path.join(apiDir, 'CHANGELOG.md'), 'utf8').includes('first build'));
  assert.ok(r.guidePath && fs.existsSync(r.guidePath));
});

await test('signing: self-signed cert + sign + verify + unpack roundtrip', async () => {
  const certs = core.generateSelfSignedCert(path.join(tmp, 'certs'), 'Test Publisher', 1);
  const r = await core.buildMcpb({ root: apiDir, bundle: 'none', optimize: true, bump: 'none', writeGuide: false, lang: 'en', sign: certs, outDir: path.join(tmp, 'signed-out') });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.signed, true);
  const v = await core.verifyFile(r.outputPath);
  assert.ok(['untrusted', 'self-signed', 'signed'].includes(v.status), v.status);
  assert.equal(v.publisher, 'Test Publisher');
  const plain = await core.verifyFile(builtFile);
  assert.equal(plain.status, 'unsigned');
  const un = await core.unpackMcpb(r.outputPath, path.join(tmp, 'unpacked'));
  assert.equal(un.manifest.name, 'demo-api');
  assert.ok(fs.existsSync(path.join(tmp, 'unpacked', 'server', 'index.js')));
});

await test('packer: secret scan blocks build, allowSecrets overrides', async () => {
  const d = path.join(tmp, 'secret-proj');
  w(path.join(d, 'index.js'), "const t = 'ghp_" + 'a'.repeat(36) + "';\n");
  w(path.join(d, 'package.json'), JSON.stringify({ name: 'sec', version: '1.0.0', description: 'd', main: 'index.js' }));
  core.writeManifest(d, core.buildManifest(core.scanProject(d), {}));
  const base = { root: d, bundle: 'none', optimize: true, bump: 'none', writeGuide: false, lang: 'en' };
  const r1 = await core.buildMcpb(base);
  assert.equal(r1.ok, false);
  assert.ok(r1.secrets.some((s) => s.rule === 'GitHub token'));
  const r2 = await core.buildMcpb({ ...base, allowSecrets: true });
  assert.equal(r2.ok, true, r2.error);
});

await test('packer: .env and node_modules/.bin are never packed; optimize drops tests', async () => {
  const d = path.join(tmp, 'slim');
  w(path.join(d, 'package.json'), JSON.stringify({ name: 'slim', version: '1.0.0', description: 'd', main: 'index.js' }));
  w(path.join(d, 'index.js'), '');
  w(path.join(d, '.env'), 'SECRET=1');
  w(path.join(d, 'tests', 'a.test.js'), '');
  w(path.join(d, 'node_modules', 'dep', 'index.js'), '');
  w(path.join(d, 'node_modules', 'dep', 'README.md'), '# x');
  w(path.join(d, 'node_modules', 'dep', 'test', 't.js'), '');
  core.writeManifest(d, core.buildManifest(core.scanProject(d), {}));
  const r = await core.buildMcpb({ root: d, bundle: 'none', optimize: true, bump: 'none', writeGuide: false, lang: 'en' });
  assert.equal(r.ok, true, r.error);
  const names = Object.keys(unzipSync(new Uint8Array(fs.readFileSync(r.outputPath))));
  assert.ok(names.includes('node_modules/dep/index.js'));
  for (const bad of ['.env', 'tests/a.test.js', 'node_modules/dep/README.md', 'node_modules/dep/test/t.js']) assert.ok(!names.includes(bad), `${bad} should be excluded`);
});

await test('packer: shell scripts get LF endings and exec bit', async () => {
  const d = path.join(tmp, 'sh');
  w(path.join(d, 'package.json'), JSON.stringify({ name: 'sh', version: '1.0.0', description: 'd', main: 'index.js' }));
  w(path.join(d, 'index.js'), '');
  w(path.join(d, 'run.sh'), '#!/bin/sh\r\necho hi\r\n');
  core.writeManifest(d, core.buildManifest(core.scanProject(d), {}));
  const r = await core.buildMcpb({ root: d, bundle: 'none', optimize: false, bump: 'none', writeGuide: false, lang: 'en' });
  assert.equal(r.ok, true, r.error);
  const files = unzipSync(new Uint8Array(fs.readFileSync(r.outputPath)));
  assert.equal(Buffer.from(files['run.sh']).toString(), '#!/bin/sh\necho hi\n');
});

// ---------- config import ----------
await test('configImport: parse + convert local node server and launcher fallback', async () => {
  const proj = path.join(tmp, 'orig-server');
  w(path.join(proj, 'package.json'), JSON.stringify({ name: 'orig', version: '2.0.0', description: 'orig server' }));
  w(path.join(proj, 'src', 'main.js'), 'console.error("hi")');
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const cfg = JSON.stringify({
    mcpServers: {
      local: { command: 'node', args: [path.join(proj, 'src', 'main.js'), dataDir, '--flag'], env: { API_KEY: 'sk-secret-value-123456789012345', MODE: 'fast', DATA_DIR: dataDir } },
      weird: { command: 'uvx', args: ['some-tool', '--x'] },
    },
  });
  const { servers, error } = core.parseClaudeConfig(cfg);
  assert.equal(error, undefined);
  assert.deepEqual(servers.map((s) => s.kind), ['local-node', 'other']);
  const out1 = path.join(tmp, 'conv-local');
  const r1 = await core.convertServer(servers[0], out1, { lang: 'en' });
  const m = r1.manifest;
  assert.equal(m.server.entry_point, 'src/main.js');
  assert.equal(m.user_config.api_key.sensitive, true);
  assert.equal(m.user_config.api_key.default, undefined);
  assert.equal(m.user_config.mode.default, 'fast');
  assert.equal(m.user_config.data_dir.type, 'directory');
  assert.ok(m.server.mcp_config.args.includes('${user_config.path_1}'));
  assert.ok(!JSON.stringify(m).includes('sk-secret'));
  assert.deepEqual(core.lintManifest(out1, m, 'en').filter((i) => i.level === 'error'), []);
  const out2 = path.join(tmp, 'conv-other');
  const r2 = await core.convertServer(servers[1], out2, { lang: 'en' });
  assert.equal(r2.manifest.server.entry_point, 'server/launcher.js');
  assert.deepEqual(core.lintManifest(out2, r2.manifest, 'en').filter((i) => i.level === 'error'), []);
  assert.ok(r2.warnings.length > 0);
});

// ---------- misc ----------
await test('ports: free port search + default assignment avoids duplicates', async () => {
  const p = await core.findFreePort(40000);
  assert.ok(p >= 40000);
  const m = { user_config: { http_port: { type: 'number', title: 'p', description: 'd' } } };
  const reg = path.join(tmp, 'ports.json');
  const a = await core.assignDefaultPorts(m, 'projA', reg, 41000);
  const b = await core.assignDefaultPorts(m, 'projB', reg, 41000);
  assert.notEqual(a.manifest.user_config.http_port.default, b.manifest.user_config.http_port.default);
});

await test('github: URL parsing', async () => {
  assert.deepEqual(core.parseGitHubUrl('https://github.com/owner/repo'), { owner: 'owner', repo: 'repo', ref: undefined, subdir: undefined });
  const r = core.parseGitHubUrl('https://github.com/o/r/tree/dev/packages/mcp');
  assert.equal(r.ref, 'dev');
  assert.equal(r.subdir, 'packages/mcp');
  assert.equal(core.parseGitHubUrl('nonsense'), null);
});

await test('presets: apply keeps author/name, merges user_config', async () => {
  const presets = core.builtinPresets('en');
  const py = presets.find((p) => p.id === 'builtin-python');
  const base = { name: 'x', version: '1.0.0', description: 'd', author: { name: 'Me' }, server: { type: 'python', entry_point: 'a.py', mcp_config: { command: 'python', args: [] } } };
  const r = core.applyPreset(base, { assets: [], bundle: 'none', optimize: true, extraIgnore: [] }, py.data);
  assert.equal(r.manifest.author.name, 'Me');
  assert.equal(r.manifest.server.mcp_config.env.PYTHONPATH, '${__dirname}/server/lib');
  assert.equal(r.config.bundle, 'deps');
});

await test('guide: includes settings table and asset steps (ja)', async () => {
  const g = core.generateGuide({ manifest: { name: 'x', version: '1', description: 'd', server: { type: 'python' }, user_config: { k: { type: 'string', title: 'Key', description: 'desc', required: true, sensitive: true } } }, assets: [{ source: 's', dest: 'assets/a.rbxm', kind: 'roblox-plugin' }], lang: 'ja' });
  assert.match(g, /Roblox/);
  assert.match(g, /🔒/);
  assert.match(g, /python3/);
});

await test('scanner: license is detected from the LICENSE file when package.json has none', async () => {
  const mk = (name, text, pkgLicense) => {
    const d = path.join(tmp, 'lic-' + name);
    w(path.join(d, 'package.json'), JSON.stringify({ name, version: '1.0.0', description: 'd', main: 'index.js', ...(pkgLicense ? { license: pkgLicense } : {}) }));
    w(path.join(d, 'index.js'), '');
    w(path.join(d, 'LICENSE'), text);
    return core.scanProject(d).meta.license;
  };
  assert.equal(mk('mit', 'MIT License\n\nCopyright (c) 2026 X\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software'), 'MIT');
  assert.equal(mk('apache', 'Apache License\nVersion 2.0, January 2004\nhttp://www.apache.org/licenses/'), 'Apache-2.0');
  assert.equal(mk('gpl3', 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007'), 'GPL-3.0');
  assert.equal(mk('lgpl', 'GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007'), 'LGPL-3.0');
  assert.equal(mk('bsd3', 'Redistribution and use in source and binary forms, with or without modification, are permitted provided that ... Neither the name of the copyright holder'), 'BSD-3-Clause');
  // package.json の指定が優先される / "SEE LICENSE IN" は無視して LICENSE ファイルを見る
  assert.equal(mk('pkgwins', 'Permission is hereby granted, free of charge, to any person obtaining a copy', 'ISC'), 'ISC');
  assert.equal(mk('see', 'Permission is hereby granted, free of charge, to any person obtaining a copy', 'SEE LICENSE IN LICENSE'), 'MIT');
  const m = core.buildManifest(core.scanProject(path.join(tmp, 'lic-mit')), {});
  assert.equal(m.license, 'MIT');
});

await test('safety: folder deletion guard', async () => {
  const prot = ['C:\\Users\\owner', 'C:\\Users\\owner\\Documents', 'C:\\Users\\owner\\AppData\\Local', 'C:\\Users\\owner\\AppData\\Local\\MCPB Generator\\workspace'];
  const app = ['C:\\Users\\owner\\vscode_clone\\MCPB generator\\release\\win-unpacked\\resources\\app.asar'];
  const v = (p) => core.assessDeletion(p, prot, app);
  if (process.platform !== 'win32') return; // パスの形式が Windows 前提のテスト
  assert.equal(v('C:\\').reason, 'root');
  assert.equal(v('C:\\Users').reason, 'shallow');
  assert.equal(v('C:\\Users\\owner').reason, 'shallow');
  assert.equal(v('C:\\Users\\owner\\Documents').reason, 'protected'); // 保護フォルダそのもの
  assert.equal(v('C:\\Users\\owner\\AppData').reason, 'protected'); // 保護フォルダを含む
  assert.equal(v('C:\\Users\\owner\\AppData\\Local\\MCPB Generator\\workspace').reason, 'protected'); // 作業フォルダそのもの
  assert.equal(v('C:\\Users\\owner\\vscode_clone\\MCPB generator').reason, 'contains-app'); // アプリ自身を含む
  assert.equal(v('c:\\users\\OWNER\\documents').reason, 'protected'); // 大文字小文字は区別しない
  assert.equal(v('C:\\Users\\owner\\AppData\\Local\\MCPB Generator\\workspace\\my-server').ok, true);
  assert.equal(v('C:\\Users\\owner\\Downloads\\MCPB test\\studio-rust-mcp-server').ok, true);
});


// ---------- web import ----------
const ROBLOX_HTML = '<html><head><title>Connect to the Roblox Studio MCP server</title></head><body><h1>Connect</h1><p>Windows</p><pre><code>{\n"mcpServers": {\n"Roblox_Studio": {\n"command": "cmd.exe",\n"args": ["/c", "%LOCALAPPDATA%\\\\Roblox\\\\mcp.bat"]\n}\n}\n}</code></pre><p>macOS</p><pre><code>{\n  &quot;mcpServers&quot;: {\n    &quot;Roblox_Studio&quot;: {\n      &quot;command&quot;: &quot;/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP&quot;\n    }\n  }\n}</code></pre></body></html>';
const SPEC_YAML = [
  'openapi: 3.0.3',
  'info: { title: Pet Store API, version: "1.2", description: Sample API }',
  'servers: [{ url: "https://api.example.com/v1" }]',
  'components:',
  '  securitySchemes: { key: { type: apiKey, in: header, name: X-API-Key } }',
  '  schemas:',
  '    NewPet: { type: object, required: [name], properties: { name: { type: string, description: Pet name }, age: { type: integer }, tags: { type: array, items: { type: string } } } }',
  'security: [{ key: [] }]',
  'paths:',
  '  /pets:',
  '    get: { operationId: listPets, summary: List pets, parameters: [{ name: limit, in: query, schema: { type: integer } }] }',
  '    post: { operationId: createPet, summary: Create a pet, requestBody: { required: true, content: { application/json: { schema: { $ref: "#/components/schemas/NewPet" } } } } }',
  '  /pets/{petId}:',
  '    get: { summary: Get one pet, parameters: [{ name: petId, in: path, required: true, schema: { type: string } }] }',
  '  /upload:',
  '    post: { operationId: upload, summary: Upload, requestBody: { content: { multipart/form-data: { schema: { type: object } } } } }',
].join('\n');

const webServer = http.createServer((req, res) => {
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type }); res.end(body); };
  const u = req.url.split('?')[0];
  if (u === '/docs/mcp') return send(200, 'text/html; charset=utf-8', ROBLOX_HTML);
  if (u === '/docs/mcp.md') return send(404, 'text/plain', 'nope'); // HTML だけから読めること
  if (u === '/md/mcp.md') return send(200, 'text/markdown', '# Title from md\n\n    \n' + '```json\n{ "mcpServers": { "Tool": { "command": "npx", "args": ["-y", "some-pkg"], // comment\n "env": { "API_KEY": "YOUR_API_KEY" }, }, } }\n```\n');
  if (u === '/md/mcp') return send(200, 'text/html', '<html><body>see md</body></html>');
  if (u === '/spa') return send(200, 'text/html', '<html><body><div id="root"></div><script src="/app.js"></script></body></html>');
  if (u === '/plain') return send(200, 'text/html', '<html><body><h1>Hello</h1><p>' + 'This page has plenty of text but no configuration. '.repeat(40) + '</p></body></html>');
  if (u === '/api/page') return send(200, 'text/html', '<html><body><p>' + 'API docs '.repeat(120) + '</p></body></html>');
  if (u === '/api/llms.txt') return send(200, 'text/plain', '# Pet Store\n\n- [Guide](/api/guide.md)\n- [OpenAPI](/api/openapi.yaml): spec\n');
  if (u === '/api/openapi.yaml') return send(200, 'application/yaml', SPEC_YAML);
  if (u === '/direct/openapi.json') return send(200, 'application/json', JSON.stringify({ swagger: '2.0', info: { title: 'Old API', version: '1' }, host: 'old.example.com', basePath: '/v2', schemes: ['https'], paths: { '/items': { get: { operationId: 'items', parameters: [{ name: 'q', in: 'query', type: 'string' }] } } } }));
  send(404, 'text/plain', 'not found');
});
await new Promise((r) => webServer.listen(0, '127.0.0.1', r));
const WB = 'http://127.0.0.1:' + webServer.address().port;

await test('web: classifyPlatform / lenientParse / extractCodeBlocks', async () => {
  assert.equal(core.classifyPlatform('cmd.exe', ['/c', 'x.bat']), 'win32');
  assert.equal(core.classifyPlatform('C:\\Tools\\x.exe', []), 'win32');
  assert.equal(core.classifyPlatform('/Applications/X.app/Contents/MacOS/x', []), 'darwin');
  assert.equal(core.classifyPlatform('/home/u/bin/x', []), 'linux');
  assert.equal(core.classifyPlatform('npx', ['-y', 'pkg']), 'any');
  assert.equal(core.classifyPlatform('uvx', ['tool']), 'any');
  assert.deepEqual(core.lenientParse('{ "a": 1, // c\n "b": [1,2,], }'), { a: 1, b: [1, 2] });
  const blocks = core.extractCodeBlocks('<pre><code class="x">{ &quot;a&quot;: <span>&lt;1&gt;</span> }</code></pre>', 'html');
  assert.equal(blocks[0], '{ "a": <1> }');
  const md = core.extractCodeBlocks('x\n' + '```json\n{"a":1}\n```\n', 'markdown');
  assert.equal(md[0], '{"a":1}');
});

await test('web: Roblox-style page (Windows + macOS blocks) -> one grouped server', async () => {
  const d = await core.discoverFromUrl(WB + '/docs/mcp', 'en');
  assert.equal(d.unsupported, undefined);
  assert.equal(d.title, 'Connect to the Roblox Studio MCP server');
  assert.equal(d.mcp.groups.length, 1);
  const g = d.mcp.groups[0];
  assert.equal(g.name, 'Roblox_Studio');
  assert.deepEqual(g.variants.map((v) => v.platform).sort(), ['darwin', 'win32']);
  const out = path.join(tmp, 'web-roblox');
  const r = await core.convertWebGroup(g, out, { lang: 'en', sourceUrl: d.url, pageTitle: d.title });
  const m = r.manifest;
  // どちらの OS も、そのまま起動できる設定なので、ランチャーを通さずに、設定ファイルと同じ形で直接起動する
  assert.deepEqual(m.server.mcp_config.platform_overrides.win32, { command: 'cmd.exe', args: ['/c', '%LOCALAPPDATA%\\Roblox\\mcp.bat'] });
  assert.deepEqual(m.server.mcp_config.platform_overrides.darwin, { command: '/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP', args: [] });
  assert.equal(m.compatibility.runtimes, undefined);
  assert.deepEqual([...m.compatibility.platforms].sort(), ['darwin', 'win32']);
  assert.equal(m.homepage, d.url);
  assert.ok(fs.existsSync(path.join(out, 'server', 'launcher.js')));
  assert.deepEqual(core.lintManifest(out, m, 'en').filter((i) => i.level === 'error'), []);
  assert.ok(r.warnings.some((w) => /installed|app/i.test(w)));
});

await test('web: launcher expands %VAR% and ~ in command and args', async () => {
  const out = path.join(tmp, 'launcher-test');
  w(path.join(out, 'echo.js'), 'console.log(process.argv[2] + "|" + process.argv[3]);');
  w(path.join(out, 'launcher.js'), core.LAUNCHER_SOURCE);
  const r = spawnSync(process.execPath, [path.join(out, 'launcher.js'), process.execPath, path.join(out, 'echo.js'), '%MCPB_TEST_VAR%', '~'], { env: { ...process.env, MCPB_TEST_VAR: 'expanded' }, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), 'expanded|' + os.homedir());
});

await test('web: canRunDirect decides between a direct command and the launcher', async () => {
  assert.equal(core.canRunDirect({ command: 'cmd.exe', args: ['/c', '%LOCALAPPDATA%\\x.bat'] }), true);
  assert.equal(core.canRunDirect({ command: '/Applications/X.app/Contents/MacOS/x', args: [] }), true);
  assert.equal(core.canRunDirect({ command: 'npx', args: ['-y', 'pkg'] }), true);
  assert.equal(core.canRunDirect({ command: '%LOCALAPPDATA%\\x.exe', args: [] }), false);
  assert.equal(core.canRunDirect({ command: '~/bin/x', args: [] }), false);
  assert.equal(core.canRunDirect({ command: 'uvx', args: ['--with', '%FOO%'] }), false);
  // 混在: コマンドに %VAR% を含む Windows 版はランチャー経由、macOS 版は直接
  const out = path.join(tmp, 'web-mixed');
  const g = { name: 'Mixed', variants: [{ platform: 'win32', command: '%LOCALAPPDATA%\\App\\srv.exe', args: ['--stdio'], env: {} }, { platform: 'darwin', command: '/Applications/App.app/srv', args: ['--stdio'], env: {} }] };
  const r = await core.convertWebGroup(g, out, { lang: 'en' });
  const po = r.manifest.server.mcp_config.platform_overrides;
  assert.deepEqual(po.win32, { command: 'node', args: ['$' + '{__dirname}/server/launcher.js', '%LOCALAPPDATA%\\App\\srv.exe', '--stdio'] });
  assert.deepEqual(po.darwin, { command: '/Applications/App.app/srv', args: ['--stdio'] });
  assert.equal(r.manifest.compatibility.runtimes.node, '>=18.0.0');
});

await test('era probe: modern / silent / exiting sibling, and log diagnosis', async () => {
  const run = async (name, js) => {
    const root = path.join(tmp, 'era-' + name);
    w(path.join(root, 's.js'), "require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); const send = (o) => console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...o })); " + js + " });");
    return core.runMcpTest({ root, manifest: { server: { mcp_config: { command: process.execPath, args: [path.join(root, 's.js')] } } }, values: {} });
  };
  const ok = "if (m.method === 'initialize') send({ result: { capabilities: {} } }); else if (m.method === 'tools/list') send({ result: { tools: [] } });";
  const modern = await run('modern', "if (m.method === 'server/discover') send({ result: { supportedVersions: ['2026-07-28'], capabilities: {} } }); else if (m.method === 'tools/list') send({ result: { tools: [] } }); else if (m.id) send({ error: { code: -32601, message: 'no' } });");
  assert.equal(modern.era, 'modern');
  assert.equal(modern.ok, true);
  assert.equal((await run('silent', ok)).era, 'legacy');
  const exit = await run('exit', "if (m.method === 'server/discover') process.exit(1); " + ok);
  assert.equal(exit.era, 'legacy');
  assert.match(exit.eraDetail, /exited/);
  assert.equal(core.diagnoseLog('Server transport closed unexpectedly').causes.length, 1);
});

await test('launcher: relays stdin/stdout through pipes and drops ELECTRON_RUN_AS_NODE', async () => {
  const out = path.join(tmp, 'launcher-relay');
  w(path.join(out, 'child.js'), "process.stdin.setEncoding('utf8'); let b = ''; process.stdin.on('data', (d) => (b += d)); process.stdin.on('end', () => console.log('GOT:' + b.trim().toUpperCase() + '|ERN=' + process.env.ELECTRON_RUN_AS_NODE));");
  w(path.join(out, 'launcher.js'), core.LAUNCHER_SOURCE);
  const r = spawnSync(process.execPath, [path.join(out, 'launcher.js'), process.execPath, path.join(out, 'child.js')], { input: 'hello\n', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 20000 });
  assert.equal(r.stdout.trim(), 'GOT:HELLO|ERN=undefined', r.stderr);
  // 子が先に終了したときの終了コードを、そのまま返す
  w(path.join(out, 'exit3.js'), 'process.exit(3);');
  const r2 = spawnSync(process.execPath, [path.join(out, 'launcher.js'), process.execPath, path.join(out, 'exit3.js')], { input: '', encoding: 'utf8', timeout: 20000 });
  assert.equal(r2.status, 3);
});

await test('web: markdown source, comments / trailing commas, npx server converts, placeholders are not defaults', async () => {
  const d = await core.discoverFromUrl(WB + '/md/mcp', 'en');
  assert.equal(d.mcp.groups.length, 1, JSON.stringify(d));
  assert.equal(d.mcp.groups[0].variants[0].platform, 'any');
  assert.equal(d.mcp.groups[0].variants[0].placeholder, true);
});

await test('web: unsupported sites are reported with a reason', async () => {
  assert.equal((await core.discoverFromUrl('ftp://x/y', 'en')).unsupported.reason, 'invalid-url');
  assert.equal((await core.discoverFromUrl(WB + '/missing', 'en')).unsupported.reason, 'fetch-failed');
  assert.equal((await core.discoverFromUrl(WB + '/spa', 'en')).unsupported.reason, 'js-rendered');
  assert.equal((await core.discoverFromUrl(WB + '/plain', 'en')).unsupported.reason, 'not-found');
});

await test('web: llms.txt -> OpenAPI (YAML) -> generated MCP server project', async () => {
  const d = await core.discoverFromUrl(WB + '/api/page', 'en');
  assert.equal(d.unsupported, undefined, JSON.stringify(d.unsupported));
  assert.equal(d.openapi.via, 'llms.txt');
  assert.equal(d.openapi.title, 'Pet Store API');
  assert.equal(d.openapi.version, '1.2.0');
  const { spec, ops } = await core.loadOpenApiSpec(d.openapi.specUrl, 'en');
  assert.equal(spec.baseUrl, 'https://api.example.com/v1');
  assert.deepEqual(spec.auth, { type: 'header', headerName: 'X-API-Key' });
  assert.deepEqual(spec.endpoints.map((e) => e.toolName), ['listPets', 'createPet', 'get_pets_petId']);
  assert.equal(ops.find((o) => o.toolName === 'upload').supported, false);
  const create = spec.endpoints.find((e) => e.toolName === 'createPet');
  assert.deepEqual(create.params.map((p) => [p.name, p.in, p.type, !!p.required]), [['name', 'body', 'string', true], ['age', 'body', 'number', false], ['tags', 'body', 'array', false]]);
  const get = spec.endpoints.find((e) => e.toolName === 'get_pets_petId');
  assert.deepEqual(get.params.map((p) => [p.name, p.in, !!p.required]), [['petId', 'path', true]]);
  const dir = path.join(tmp, 'web-openapi');
  core.generateApiProject(spec, dir, 'en');
  const m = core.readManifest(dir);
  assert.deepEqual(core.lintManifest(dir, m, 'en').filter((i) => i.level === 'error'), []);
  assert.deepEqual(m.tools.map((x) => x.name), ['listPets', 'createPet', 'get_pets_petId']);
});

await test('web: a direct Swagger 2.0 JSON URL works', async () => {
  const d = await core.discoverFromUrl(WB + '/direct/openapi.json', 'en');
  assert.equal(d.openapi.via, 'direct');
  const { spec } = await core.loadOpenApiSpec(d.openapi.specUrl, 'en');
  assert.equal(spec.baseUrl, 'https://old.example.com/v2');
  assert.equal(spec.endpoints[0].toolName, 'items');
  assert.equal(spec.endpoints[0].params[0].in, 'query');
});

await test('envcheck: reports npm / python / uv', async () => {
  const r = await core.checkEnvironment('en');
  assert.deepEqual(r.tools.map((x) => x.id), ['npm', 'python', 'uv']);
  for (const x of r.tools) assert.equal(typeof x.ok, 'boolean');
});
webServer.close();

await test('python: src layout package is launched with -m, test files are never the entry', async () => {
  const d = path.join(tmp, 'py-src-layout');
  w(path.join(d, 'pyproject.toml'), [
    '[project]', 'name = "mcp-server-demo"', 'version = "1.2.3"', 'description = "demo"',
    'authors = [', "    { name = \"Mariusz 'maledorak' Korzekwa\", email = \"a@example.com\" },", ']',
    'license = { text = "MIT" }', 'dependencies = ["mcp>=1.0"]', '[project.scripts]', 'mcp-server-demo = "mcp_server_demo:main"',
  ].join('\n'));
  w(path.join(d, 'src', 'mcp_server_demo', '__init__.py'), 'def main():\n    pass\n');
  w(path.join(d, 'src', 'mcp_server_demo', '__main__.py'), 'from . import main\nmain()\n');
  w(path.join(d, 'tests', 'test_entrypoints.py'), "import pytest\nif __name__ == '__main__':\n    pass\n");
  const s = core.scanProject(d);
  assert.equal(s.type, 'python');
  assert.equal(s.entryPoint, 'src/mcp_server_demo/__main__.py');
  assert.ok(!s.entryCandidates.some((c) => c.startsWith('tests/')));
  assert.deepEqual(s.pythonModule, { name: 'mcp_server_demo', srcDir: 'src' });
  assert.equal(s.meta.license, 'MIT');
  assert.equal(s.meta.author, "Mariusz 'maledorak' Korzekwa");
  const m = core.buildManifest(s, {});
  assert.deepEqual(m.server.mcp_config.args, ['-m', 'mcp_server_demo']);
  assert.equal(m.server.mcp_config.env.PYTHONPATH, '${__dirname}/src');
  const m2 = core.buildManifest(s, { pythonLib: true });
  assert.equal(m2.server.mcp_config.env.PYTHONPATH, '${__dirname}/src:${__dirname}/server/lib');
  assert.equal(m2.server.mcp_config.platform_overrides.win32.env.PYTHONPATH, '${__dirname}/src;${__dirname}/server/lib');
  assert.equal(core.lintManifest(d, m2, 'en').filter((i) => i.level === 'error').length, 0);
  // tester resolves the per-OS separator
  const win = core.resolveLaunch(d, m2, {}, 'win32');
  const mac = core.resolveLaunch(d, m2, {}, 'darwin');
  assert.ok(win.env.PYTHONPATH.includes(';') && !mac.env.PYTHONPATH.includes(';') && mac.env.PYTHONPATH.includes(':'));
  assert.deepEqual(win.args, ['-m', 'mcp_server_demo']);
  // flat layout: a package next to pyproject
  const f2 = path.join(tmp, 'py-flat');
  w(path.join(f2, 'pyproject.toml'), '[project]\nname = "flat-server"\nversion = "0.1.0"\n');
  w(path.join(f2, 'flat_server', '__init__.py'), '');
  w(path.join(f2, 'flat_server', '__main__.py'), 'print(1)\n');
  const s2 = core.scanProject(f2);
  assert.deepEqual(s2.pythonModule, { name: 'flat_server', srcDir: '' });
  assert.equal(core.buildManifest(s2, {}).server.mcp_config.env.PYTHONPATH, '${__dirname}');
  // a plain script project keeps the old behaviour
  const f3 = path.join(tmp, 'py-script');
  w(path.join(f3, 'server.py'), "if __name__ == '__main__':\n    pass\n");
  const s3 = core.scanProject(f3);
  assert.equal(s3.entryPoint, 'server.py');
  assert.equal(s3.pythonModule, undefined);
  assert.deepEqual(core.buildManifest(s3, {}).server.mcp_config.args, ['${__dirname}/server.py']);
});

await test('github release assets: Darwin is not Windows, one build per OS is recommended, tar.gz is extracted', async () => {
  const names = ['x_2.4.1_checksums.txt', 'x_Darwin_arm64.tar.gz', 'x_Darwin_x86_64.tar.gz', 'x_Linux_arm64.tar.gz', 'x_Linux_i386.tar.gz', 'x_Linux_x86_64.tar.gz', 'x_Windows_arm64.zip', 'x_Windows_i386.zip', 'x_Windows_x86_64.zip', 'x.deb', 'x.msi'];
  const assets = names.map((name) => ({ name, size: 1, url: 'u', platform: core.guessPlatform(name), arch: core.guessArch(name), kind: 'exe-archive', recommended: false }));
  assert.equal(core.guessPlatform('x_Darwin_arm64.tar.gz'), 'darwin');
  assert.equal(core.guessPlatform('x_Windows_x86_64.zip'), 'win32');
  assert.equal(core.guessPlatform('studio-win-x64.exe'), 'win32');
  assert.equal(core.guessPlatform('macOS-tool.zip'), 'darwin');
  assert.equal(core.guessPlatform('tool.exe'), 'win32');
  assert.equal(core.guessPlatform('x_Linux_x86_64.tar.gz'), 'linux');
  assert.equal(core.guessPlatform('checksums.txt'), null);
  assert.equal(core.guessArch('x_Linux_i386.tar.gz'), 'x86');
  assert.equal(core.guessArch('x_Darwin_universal.zip'), 'universal');
  core.markRecommended(assets);
  assert.deepEqual(assets.filter((a) => a.recommended).map((a) => a.name).sort(), ['x_Darwin_x86_64.tar.gz', 'x_Linux_x86_64.tar.gz', 'x_Windows_x86_64.zip']);

  // tar.gz: 自前で ustar を組み立てて、展開できるか確かめる
  const zlib = await import('node:zlib');
  const block = (name, body, type = '0') => {
    const h = Buffer.alloc(512);
    h.write(name, 0, 'utf8'); h.write('0000755\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(body.length.toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.write('        ', 148);
    h.write(type, 156); h.write('ustar\0', 257); h.write('00', 263);
    let sum = 0; for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
    return Buffer.concat([h, body, pad]);
  };
  const tarball = zlib.gzipSync(Buffer.concat([block('tool', Buffer.from('#!/bin/sh\necho hi\n')), block('docs/README.md', Buffer.from('# readme')), block('../evil.txt', Buffer.from('x')), block('dir/', Buffer.alloc(0), '5'), Buffer.alloc(1024)]));
  const out = path.join(tmp, 'tar-out');
  const n = core.extractTarGzTo(new Uint8Array(tarball), out);
  assert.equal(n, 2);
  assert.equal(fs.readFileSync(path.join(out, 'tool'), 'utf8'), '#!/bin/sh\necho hi\n');
  assert.equal(fs.readFileSync(path.join(out, 'docs', 'README.md'), 'utf8'), '# readme');
  assert.ok(!fs.existsSync(path.join(tmp, 'evil.txt')));
});

await test('bundler: .pth packages (pywin32) get a sitecustomize.py so they load from server/lib', async () => {
  const lib = path.join(tmp, 'pth-lib');
  w(path.join(lib, 'pkg', '__init__.py'), '');
  assert.equal(core.ensureSiteBoot(lib), false); // .pth が無ければ何もしない
  assert.ok(!fs.existsSync(path.join(lib, 'sitecustomize.py')));
  w(path.join(lib, 'pywin32.pth'), 'win32\nwin32\\lib\nimport pywin32_bootstrap\n');
  assert.equal(core.ensureSiteBoot(lib), true);
  const src = fs.readFileSync(path.join(lib, 'sitecustomize.py'), 'utf8');
  assert.ok(/site\.addsitedir/.test(src));
  assert.equal(core.ensureSiteBoot(lib), false); // 2 回目は何もしない
  // 本当に .pth が処理されるか (python があれば)
  const py = await core.findPython();
  if (py) {
    w(path.join(lib, 'extra_dir', 'helper_mod_xyz.py'), 'VALUE = 42\n');
    w(path.join(lib, 'mine.pth'), 'extra_dir\n');
    const env = { ...process.env, PYTHONPATH: lib };
    delete env.PYTHONHOME;
    delete env.VIRTUAL_ENV;
    const r = spawnSync(py[0], [...py.slice(1), '-c', 'import helper_mod_xyz; print(helper_mod_xyz.VALUE)'], { env, encoding: 'utf8' });
    assert.equal(r.stdout.trim(), '42', r.stderr);
  }
});

await test('bundler: the server own *.dist-info is written so importlib.metadata.version() works', async () => {
  const root = path.join(tmp, 'own-meta-root');
  const stage = path.join(tmp, 'own-meta-stage');
  w(path.join(root, 'pyproject.toml'), '[project]\nname = "mcp-server-demo"\nversion = "1.2.3"\n[tool.x]\nname = "other"\n');
  fs.mkdirSync(path.join(stage, 'server', 'lib'), { recursive: true });
  assert.equal(core.writeOwnDistInfo(stage, root), true);
  assert.ok(fs.existsSync(path.join(stage, 'server', 'lib', 'mcp_server_demo-1.2.3.dist-info', 'METADATA')));
  assert.equal(core.writeOwnDistInfo(stage, root), false); // 2 回目は何もしない
  const py = await core.findPython();
  if (py) {
    const env = { ...process.env, PYTHONPATH: path.join(stage, 'server', 'lib') };
    delete env.PYTHONHOME;
    delete env.VIRTUAL_ENV;
    const r = spawnSync(py[0], [...py.slice(1), '-c', 'from importlib.metadata import version; print(version("mcp-server-demo"))'], { env, encoding: 'utf8' });
    assert.equal(r.stdout.trim(), '1.2.3', r.stderr);
  }
});

console.log(`\n${passed} passed${process.exitCode ? ' (with failures)' : ''}`);
try {
  try {
  fs.rmSync(tmp, { recursive: true, force: true });
} catch {
  /* Windows: 終了直後の子プロセスがフォルダを掴んでいることがある */
}
} catch {
  /* Windows: 終了直後の子プロセスがフォルダを掴んでいることがある */
}

