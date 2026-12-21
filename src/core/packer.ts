import { zipSync, type Zippable } from 'fflate';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AssetSpec, BuildOptions, BuildResult, HistoryEntry, Issue, Lang, Manifest, SecretFinding, SizeBreakdown } from './types';
import { collectFiles, makeIgnore } from './files';
import { generateGuide } from './guide';
import { lintManifest, orderManifest, bumpVersion, readManifest, writeManifest } from './manifest';
import { appendHistory, prependChangelog } from './project';
import { scanSecrets } from './secrets';
import { signFile } from './sign';
import { prepareStage, type StageResult } from './bundler';
import { exists, looksBinary, pick, sha256, slugify } from './util';

interface PackedFile {
  data: Uint8Array;
  mode: number;
}

const SHELL_EXT = new Set(['.sh', '.bash', '.zsh', '.command']);
const NO_COMPRESS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.zip', '.gz', '.tgz', '.woff', '.woff2', '.mp3', '.mp4', '.rbxm', '.unitypackage', '.vsix', '.7z', '.xz', '.br']);

function prepareFile(abs: string, rel: string, type?: string, entry?: string): PackedFile {
  let data: Uint8Array = fs.readFileSync(abs);
  const base = path.posix.basename(rel);
  const ext = path.posix.extname(base).toLowerCase();
  const shebang = data.length > 2 && data[0] === 0x23 && data[1] === 0x21;
  let mode = 0o644;
  if (shebang || SHELL_EXT.has(ext)) {
    // シェルスクリプトの CRLF は mac/Linux で "bad interpreter" の原因になるため LF に正規化
    if (!looksBinary(data) && (data as Buffer).includes(13)) data = Buffer.from(Buffer.from(data).toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
    mode = 0o755;
  }
  if (type === 'binary' && (rel === entry || ext === '.bin' || (!ext && !/^(license|licence|notice|readme|changelog|makefile|copying)/i.test(base)))) mode = 0o755;
  return { data, mode };
}

function breakdownOf(files: Map<string, PackedFile>): SizeBreakdown {
  const top = new Map<string, { bytes: number; files: number }>();
  const all: { path: string; bytes: number }[] = [];
  let total = 0;
  for (const [p, f] of files) {
    const seg = p.includes('/') ? p.split('/')[0] + '/' : '(root)';
    const cur = top.get(seg) ?? { bytes: 0, files: 0 };
    cur.bytes += f.data.length;
    cur.files++;
    top.set(seg, cur);
    all.push({ path: p, bytes: f.data.length });
    total += f.data.length;
  }
  // node_modules / server/lib は内訳をもう一段掘る
  const deep = new Map<string, { bytes: number; files: number }>();
  for (const [p, f] of files) {
    const m = /^(node_modules\/(?:@[^/]+\/)?[^/]+|server\/lib\/[^/]+)\//.exec(p);
    if (!m) continue;
    const cur = deep.get(m[1]) ?? { bytes: 0, files: 0 };
    cur.bytes += f.data.length;
    cur.files++;
    deep.set(m[1], cur);
  }
  const byTopDir = [...top.entries()].map(([name, v]) => ({ name, ...v }));
  for (const [name, v] of [...deep.entries()].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 12)) byTopDir.push({ name: '  ↳ ' + name, ...v });
  byTopDir.sort((a, b) => (a.name.startsWith('  ↳') ? 0 : 1) - (b.name.startsWith('  ↳') ? 0 : 1) || b.bytes - a.bytes);
  // 見やすさのため: 通常のディレクトリ → 内訳の順
  const normal = byTopDir.filter((x) => !x.name.startsWith('  ↳')).sort((a, b) => b.bytes - a.bytes);
  const inner = byTopDir.filter((x) => x.name.startsWith('  ↳'));
  return {
    totalUnpacked: total,
    fileCount: files.size,
    byTopDir: [...normal, ...inner],
    largest: all.sort((a, b) => b.bytes - a.bytes).slice(0, 15),
  };
}

function resolveAssets(root: string, assets: AssetSpec[], lang: Lang): { files: [string, PackedFile][]; issues: Issue[] } {
  const L = pick(lang);
  const files: [string, PackedFile][] = [];
  const issues: Issue[] = [];
  for (const a of assets) {
    const src = path.isAbsolute(a.source) ? a.source : path.join(root, a.source);
    const dest = a.dest.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!dest || dest.split('/').includes('..')) {
      issues.push({ level: 'error', code: 'asset-dest', message: L(`同梱先が不正です: ${a.dest}`, `Invalid asset destination: ${a.dest}`) });
      continue;
    }
    if (!exists(src)) {
      issues.push({ level: 'error', code: 'asset-missing', message: L(`同梱ファイルが見つかりません: ${a.source}`, `Asset not found: ${a.source}`) });
      continue;
    }
    files.push([dest, { data: fs.readFileSync(src), mode: 0o644 }]);
  }
  return { files, issues };
}

export interface PackAnalysis {
  fileCount: number;
  ignoredCount: number;
  breakdown: SizeBreakdown;
  files: { path: string; bytes: number }[];
  secrets: SecretFinding[];
  issues: Issue[];
}

function gather(dir: string, manifest: Manifest, o: Pick<BuildOptions, 'optimize' | 'extraIgnore' | 'assets' | 'lang'>, assetBase: string = dir) {
  const ig = makeIgnore(dir, { optimize: o.optimize, extra: o.extraIgnore });
  const { files, ignoredCount } = collectFiles(dir, ig);
  const map = new Map<string, PackedFile>();
  const type = manifest.server?.type;
  const entry = manifest.server?.entry_point;
  for (const f of files) {
    try {
      map.set(f.path, prepareFile(f.abs, f.path, type, entry));
    } catch {
      /* 読めないファイルはスキップ */
    }
  }
  const assetRes = resolveAssets(assetBase, o.assets ?? [], o.lang);
  for (const [p, f] of assetRes.files) map.set(p, f);
  map.set('manifest.json', { data: Buffer.from(JSON.stringify(orderManifest(manifest), null, 2) + '\n', 'utf8'), mode: 0o644 });
  return { map, ignoredCount, assetIssues: assetRes.issues };
}

/** ビルド前のプレビュー: 含まれるファイル数・サイズ内訳・機密情報の検出・manifest 検証 */
/** 「誤検出として許可」した結果を取り除く */
export function filterSecrets(list: SecretFinding[], allow: string[] = []): SecretFinding[] {
  return list.filter((s) => !allow.includes(`${s.file}|${s.rule}`));
}

export function analyzePack(opts: Pick<BuildOptions, 'root' | 'optimize' | 'extraIgnore' | 'assets' | 'lang' | 'secretAllow'>): PackAnalysis | { error: string } {
  const manifest = readManifest(opts.root);
  if (!manifest) return { error: 'manifest.json not found' };
  const { map, ignoredCount, assetIssues } = gather(opts.root, manifest, opts);
  const secrets = filterSecrets(scanSecrets([...map.entries()].map(([p, f]) => ({ path: p, data: f.data }))), opts.secretAllow);
  const issues = [...lintManifest(opts.root, manifest, opts.lang), ...assetIssues];
  return { fileCount: map.size, ignoredCount, breakdown: breakdownOf(map), files: [...map].map(([path, f]) => ({ path, bytes: f.data.length })), secrets, issues };
}

export async function buildMcpb(opts: BuildOptions, onLog?: (s: string) => void): Promise<BuildResult> {
  const L = pick(opts.lang);
  const logs: string[] = [];
  const log = (s: string) => {
    logs.push(s);
    onLog?.(s);
  };
  const fail = (error: string, extra: Partial<BuildResult> = {}): BuildResult => ({ ok: false, error, secrets: [], issues: [], logs, ...extra });
  let stage: StageResult | null = null;
  try {
    let manifest = readManifest(opts.root);
    if (!manifest) return fail(L('manifest.json がありません。先に生成してください', 'manifest.json not found'));

    if (opts.bump !== 'none') {
      const next = bumpVersion(String(manifest.version ?? '0.1.0'), opts.bump);
      log(L(`バージョンを ${manifest.version} → ${next} に更新`, `Version ${manifest.version} → ${next}`));
      manifest.version = next;
      writeManifest(opts.root, manifest);
    }

    log(L('manifest を検証中...', 'Validating manifest ...'));
    const issues = lintManifest(opts.root, manifest, opts.lang);
    const errors = issues.filter((i) => i.level === 'error');
    if (errors.length) {
      const detail = errors.slice(0, 3).map((e) => e.message).join(' / ');
      return fail(L(`manifest にエラーが ${errors.length} 件あります: ${detail}`, `${errors.length} manifest error(s): ${detail}`), { issues });
    }

    let packDir = opts.root;
    const notes: string[] = [];
    if (opts.bundle !== 'none') {
      stage = await prepareStage(opts.root, manifest, opts.bundle, { lang: opts.lang, optimize: opts.optimize, extraIgnore: opts.extraIgnore, log });
      packDir = stage.dir;
      manifest = stage.manifest;
      notes.push(...stage.notes);
      stage.notes.forEach((n) => log(n));
    }

    log(L('ファイルを収集中...', 'Collecting files ...'));
    const { map, ignoredCount, assetIssues } = gather(packDir, manifest, { optimize: opts.optimize, extraIgnore: opts.extraIgnore, assets: opts.assets, lang: opts.lang }, opts.root);
    const assetErr = assetIssues.filter((i) => i.level === 'error');
    if (assetErr.length) return fail(assetErr.map((i) => i.message).join('\n'), { issues: [...issues, ...assetIssues] });
    log(L(`${map.size} ファイル (除外 ${ignoredCount})`, `${map.size} files (${ignoredCount} excluded)`));

    const secrets = filterSecrets(scanSecrets([...map.entries()].map(([p, f]) => ({ path: p, data: f.data }))), opts.secretAllow);
    const high = secrets.filter((s) => s.severity === 'high');
    if (high.length && !opts.allowSecrets) {
      return fail(L(`機密情報らしき内容が ${high.length} 件見つかったため中止しました。内容を確認してください`, `Aborted: ${high.length} possible secret(s) found`), { secrets, issues });
    }
    if (secrets.length) log(L(`機密情報の疑い ${secrets.length} 件 (許可して続行します)`, `${secrets.length} possible secret(s); continuing as allowed`));

    const name = String(manifest.name);
    const version = String(manifest.version);
    const fileName = `${slugify(name)}-${version}.mcpb`;

    if (opts.writeGuide) {
      const guide = generateGuide({ manifest, assets: opts.assets ?? [], lang: opts.lang, fileName, notes, signed: !!opts.sign });
      map.set('docs/SETUP_GUIDE.md', { data: Buffer.from(guide, 'utf8'), mode: 0o644 });
    }

    const breakdown = breakdownOf(map);
    log(L('zip を作成中...', 'Creating archive ...'));
    const zippable: Zippable = {};
    for (const [p, f] of [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const ext = path.posix.extname(p).toLowerCase();
      zippable[p] = [f.data, { level: NO_COMPRESS.has(ext) ? 0 : 9, os: 3, attrs: (f.mode & 0o777) << 16 }];
    }
    const zip = zipSync(zippable, { mtime: new Date() });

    const outDir = opts.outDir ? path.resolve(opts.outDir) : path.join(opts.root, 'dist-mcpb');
    fs.mkdirSync(outDir, { recursive: true });
    const outputPath = path.join(outDir, fileName);
    fs.writeFileSync(outputPath, zip);

    let signed = false;
    if (opts.sign) {
      log(L('署名中...', 'Signing ...'));
      signFile(outputPath, opts.sign.cert, opts.sign.key, opts.sign.intermediates);
      signed = true;
    }
    const finalBuf = fs.readFileSync(outputPath);
    const hash = sha256(finalBuf);

    let guidePath: string | undefined;
    if (opts.writeGuide) {
      guidePath = path.join(outDir, `${slugify(name)}-${version}-SETUP.md`);
      fs.writeFileSync(guidePath, generateGuide({ manifest, assets: opts.assets ?? [], lang: opts.lang, fileName, sha256: hash, sizeBytes: finalBuf.length, signed, notes }), 'utf8');
    }

    const entry: HistoryEntry = { version, builtAt: new Date().toISOString(), file: outputPath, sizeBytes: finalBuf.length, sha256: hash, fileCount: map.size, signed, note: opts.note };
    appendHistory(opts.root, entry);
    if (opts.note) prependChangelog(opts.root, entry);
    log(L(`完了: ${outputPath}`, `Done: ${outputPath}`));

    return { ok: true, outputPath, guidePath, size: finalBuf.length, fileCount: map.size, sha256: hash, version, breakdown, secrets, issues, logs, signed };
  } catch (e: any) {
    log(`エラー: ${String(e?.message ?? e)}`);
    return fail(String(e?.message ?? e));
  } finally {
    stage?.cleanup();
  }
}
