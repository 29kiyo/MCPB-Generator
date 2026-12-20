import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  analyzePack, buildMcpb, buildManifest, checkEnvironment, convertServer, convertWebGroup, discoverFromUrl, generateApiProject, importFromGitHub, lintManifest, loadConfig, loadOpenApiSpec, parseClaudeConfig,
  readManifest, runMcpTest, scanProject, writeManifest, autoFix, humanSize, saveConfig,
} from './core';
import type { Lang } from './core';

const argv = process.argv.slice(2);
const cmd = argv[0];
const flags = new Set(argv.filter((a) => a.startsWith('--') && !a.includes('=')));
const opt = (k: string) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const positional = argv.slice(1).filter((a) => !a.startsWith('--'));
const lang: Lang = (opt('lang') as Lang) || 'ja';

function usage() {
  console.log(`MCPB generator CLI
  scan <dir>                      プロジェクトを解析 (種類 / エントリ / 環境変数)
  init <dir>                      manifest.json を生成
  lint <dir> [--fix]              manifest を検証 (--fix で自動修正)
  test <dir>                      MCP サーバーを仮起動して tools/list を取得
  build <dir> [--bundle=deps|single-file] [--bump=patch|minor|major] [--no-optimize] [--no-guide] [--out=DIR] [--note=TEXT] [--allow-secrets]
  from-config <config.json> <outDir>   claude_desktop_config.json を .mcpb プロジェクトに変換
  github <url> <workspaceDir>     GitHub リポジトリを取り込んで manifest を生成
  web <url> <outDir> [--tools=30] Web ページ (ドキュメント) の mcpServers 設定 / OpenAPI 仕様書から .mcpb プロジェクトを生成
  env                             動作環境 (npm / Python / uv) を確認
  options: --lang=ja|en`);
}

async function main() {
  if (!cmd || cmd === 'help' || cmd === '--help') return usage();
  if (cmd === 'scan') {
    const s = scanProject(path.resolve(positional[0] ?? '.'));
    console.log(JSON.stringify(s, null, 2));
  } else if (cmd === 'init') {
    const root = path.resolve(positional[0] ?? '.');
    const m = buildManifest(scanProject(root), { lang });
    writeManifest(root, m);
    console.log(`manifest.json を作成しました: ${path.join(root, 'manifest.json')}`);
  } else if (cmd === 'lint') {
    const root = path.resolve(positional[0] ?? '.');
    let m = readManifest(root);
    if (!m) throw new Error('manifest.json not found');
    if (flags.has('--fix')) {
      const r = autoFix(root, m);
      m = r.manifest;
      writeManifest(root, m);
      r.applied.forEach((a) => console.log('fixed:', a));
    }
    const issues = lintManifest(root, m, lang);
    for (const i of issues) console.log(`[${i.level}] ${i.code}: ${i.message}`);
    if (!issues.length) console.log('OK');
    process.exitCode = issues.some((i) => i.level === 'error') ? 1 : 0;
  } else if (cmd === 'test') {
    const root = path.resolve(positional[0] ?? '.');
    const m = readManifest(root);
    if (!m) throw new Error('manifest.json not found');
    const r = await runMcpTest({ root, manifest: m, values: {}, lang, onLog: (e) => console.log(`${e.dir.padEnd(3)} ${e.text}`) });
    console.log(r.ok ? `\nOK: ${r.tools.length} tools (${r.serverInfo?.name ?? '?'} ${r.serverInfo?.version ?? ''})` : `\nFAILED: ${r.error}`);
    r.tools.forEach((t) => console.log(` - ${t.name}`));
    r.hints.forEach((h) => console.log(`hint: ${h}`));
    process.exitCode = r.ok ? 0 : 1;
  } else if (cmd === 'build') {
    const root = path.resolve(positional[0] ?? '.');
    const cfg = loadConfig(root);
    const bundle = (opt('bundle') as any) ?? cfg.bundle;
    const optimize = !flags.has('--no-optimize') && cfg.optimize;
    const pre = analyzePack({ root, optimize, extraIgnore: cfg.extraIgnore, assets: cfg.assets, lang });
    if (!('error' in pre)) console.log(`対象 ${pre.fileCount} ファイル / ${humanSize(pre.breakdown.totalUnpacked)}`);
    const r = await buildMcpb(
      {
        root, outDir: opt('out'), bundle, optimize, bump: (opt('bump') as any) ?? 'none', writeGuide: !flags.has('--no-guide'),
        note: opt('note'), allowSecrets: flags.has('--allow-secrets'), assets: cfg.assets, extraIgnore: cfg.extraIgnore, lang,
      },
      (s) => console.log(s),
    );
    if (!r.ok) {
      console.error('ERROR:', r.error);
      r.issues.filter((i) => i.level === 'error').forEach((i) => console.error(` - ${i.message}`));
      r.secrets.forEach((s) => console.error(` secret: ${s.file}:${s.line} ${s.rule} ${s.preview}`));
      process.exitCode = 1;
    } else console.log(`${r.outputPath}\n${humanSize(r.size ?? 0)} / ${r.fileCount} files / sha256 ${r.sha256}`);
  } else if (cmd === 'from-config') {
    const text = fs.readFileSync(path.resolve(positional[0]), 'utf8');
    const { servers, error } = parseClaudeConfig(text);
    if (error) throw new Error(error);
    const out = path.resolve(positional[1] ?? './converted');
    for (const s of servers) {
      const dir = path.join(out, s.name);
      const r = await convertServer(s, dir, { lang, log: (m) => console.log(m) });
      saveConfig(dir, { ...loadConfig(dir), bundle: s.kind === 'local-python' ? 'deps' : 'none' });
      console.log(`✔ ${s.name} → ${dir} [${s.kind}]`);
      [...r.notes, ...r.warnings].forEach((n) => console.log(`   - ${n}`));
    }
  } else if (cmd === 'github') {
    const r = await importFromGitHub(positional[0], path.resolve(positional[1] ?? './workspace'), { lang, log: (m) => console.log(m) });
    if (r.needsRelease) {
      console.log(`${r.sourceLang} 製のリポジトリです。GUI の「GitHub から → Releases」でビルド済みバイナリから作成してください`);
      return;
    }
    console.log(`✔ ${r.root} (${r.scan.type ?? '?'} / entry: ${r.scan.entryPoint ?? '-'})`);
    r.notes.forEach((n) => console.log(`   - ${n}`));
  } else if (cmd === 'web') {
    if (!positional[0]) throw new Error('URL を指定してください: web <url> <outDir>');
    const out = path.resolve(positional[1] ?? './web-import');
    const d = await discoverFromUrl(positional[0], lang);
    if (d.unsupported) {
      console.error(`非対応のサイトです (${d.unsupported.reason}): ${d.unsupported.detail}`);
      process.exitCode = 1;
      return;
    }
    for (const g of d.mcp?.groups ?? []) {
      const dir = path.join(out, g.name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '-'));
      const r = await convertWebGroup(g, dir, { lang, sourceUrl: d.url, pageTitle: d.title, log: (m) => console.log(m) });
      console.log(`✔ ${g.name} → ${dir}`);
      [...r.notes, ...r.warnings].forEach((n) => console.log(`   - ${n}`));
    }
    if (d.openapi) {
      const r = await loadOpenApiSpec(d.openapi.specUrl, lang);
      const spec = { ...r.spec, endpoints: r.spec.endpoints.slice(0, Number(opt('tools') ?? 30)) };
      const dir = path.join(out, spec.name);
      generateApiProject(spec, dir, lang);
      console.log(`✔ ${d.openapi.title} → ${dir} (${spec.endpoints.length} / ${r.spec.endpoints.length} tools)`);
      if (r.authNote) console.log(`   - ${r.authNote}`);
    }
  } else if (cmd === 'env') {
    const r = await checkEnvironment(lang);
    for (const t of r.tools) console.log(`${t.ok ? 'OK     ' : 'MISSING'} ${t.id.padEnd(7)} ${t.version ?? ''} ${t.path ?? ''}${t.note ? `  (${t.note})` : ''}`);
  } else usage();
}

main().catch((e) => {
  console.error(String(e?.message ?? e));
  process.exit(1);
});
