import * as fs from 'node:fs';
import * as path from 'node:path';
import { convertServer, envToConfig, parseClaudeConfig, type ConvertResult } from './configImport';
import { LAUNCHER_SOURCE } from './launcherSource';
import { humanize, orderManifest, writeManifest } from './manifest';
import { openApiToSpec, parseSpecText, type OpenApiResult } from './openapi';
import type { Lang, Manifest } from './types';
import { pick, slugify, writeFileEnsured } from './util';

/* =============================================================================
   Web ページ (ドキュメント) から、.mcpb の元になる情報を取り込む
   パターン1: ページ内の "mcpServers" の JSON ブロックを見つけて、そのまま .mcpb にする
   パターン2: llms.txt などから OpenAPI / Swagger の仕様書を見つけて、MCP サーバーを自動生成する
   ============================================================================= */

const UA = 'Mozilla/5.0 (compatible; MCPB-Generator)';

export interface FetchResult {
  ok: boolean;
  status: number;
  text: string;
  contentType: string;
  url: string;
  error?: string;
}

export async function fetchText(url: string, o: { timeoutMs?: number; maxBytes?: number } = {}): Promise<FetchResult> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, status: 0, text: '', contentType: '', url, error: 'invalid-url' };
  }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, status: 0, text: '', contentType: '', url, error: 'invalid-url' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 20_000);
  try {
    const res = await fetch(u, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: 'text/markdown, text/plain, text/html, application/json, application/yaml, */*;q=0.5' },
    });
    const max = o.maxBytes ?? 8_000_000;
    const buf = new Uint8Array(await res.arrayBuffer());
    const text = new TextDecoder('utf-8').decode(buf.length > max ? buf.slice(0, max) : buf);
    return { ok: res.ok, status: res.status, text, contentType: res.headers.get('content-type') ?? '', url: res.url || u.toString() };
  } catch (e: any) {
    return { ok: false, status: 0, text: '', contentType: '', url, error: e?.name === 'AbortError' ? 'timeout' : String(e?.message ?? e) };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- HTML / Markdown からコードブロックを取り出す
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const htmlToText = (inner: string) =>
  decodeEntities(
    inner
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(div|p|li|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );

function htmlCodeBlocks(html: string): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    const t = s.replace(/\n{3,}/g, '\n\n').trim();
    if (t && !out.includes(t)) out.push(t);
  };
  for (const m of html.matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi)) add(htmlToText(m[1]));
  for (const m of html.matchAll(/<code\b[^>]*>([\s\S]*?)<\/code>/gi)) {
    const t = htmlToText(m[1]);
    if (t.includes('\n') || t.includes('mcpServers')) add(t);
  }
  return out;
}

function markdownCodeBlocks(md: string): string[] {
  const out: string[] = [];
  for (const m of md.matchAll(/(?:```|~~~)[^\n]*\n([\s\S]*?)(?:```|~~~)/g)) {
    const t = m[1].trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** HTML または Markdown の本文から、コードブロックの中身だけを取り出す */
export function extractCodeBlocks(text: string, kind: 'html' | 'markdown'): string[] {
  return kind === 'html' ? htmlCodeBlocks(text) : markdownCodeBlocks(text);
}

function balanced(t: string, start: number): string | null {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < t.length && i < start + 200_000; i++) {
    const c = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return t.slice(start, i + 1);
    }
  }
  return null;
}

/** ページの生テキストから、"mcpServers" を含む JSON オブジェクトを直接探す (Next.js などが埋め込んだデータ用) */
function scanForMcpJson(raw: string): string[] {
  const texts = [raw, raw.replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\')];
  const out: string[] = [];
  for (const t of texts) {
    let idx = -1;
    while ((idx = t.indexOf('"mcpServers"', idx + 1)) >= 0 && out.length < 12) {
      const start = t.lastIndexOf('{', idx);
      if (start < 0) continue;
      const b = balanced(t, start);
      if (b && !out.includes(b)) out.push(b);
    }
  }
  return out;
}

/** コメント・末尾のカンマ・波括弧の抜けがあっても、できるだけ JSON として読む。読めなければ undefined */
export function lenientParse(src: string): any | undefined {
  const t = src.trim();
  const noComments = t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'\\])\/\/[^\n]*/g, '$1');
  const cleaned = noComments.replace(/,\s*([}\]])/g, '$1');
  const tries = [t, cleaned];
  if (!t.startsWith('{')) tries.push(`{${cleaned}}`, `{"mcpServers":{${cleaned}}}`);
  for (const s of tries) {
    try {
      const v = JSON.parse(s);
      if (v && typeof v === 'object') return v;
    } catch {
      /* 次の候補へ */
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- mcpServers の抽出 (パターン1)
export type WebPlatform = 'win32' | 'darwin' | 'linux' | 'unix' | 'any';

export interface WebMcpVariant {
  platform: WebPlatform;
  command: string;
  args: string[];
  env: Record<string, string>;
  /** "YOUR_API_KEY" のような、書き換える前提の値を含む */
  placeholder?: boolean;
}
export interface WebMcpGroup {
  name: string;
  variants: WebMcpVariant[];
}

/** 起動コマンドから、どの OS 向けの設定かを推定する (unix = macOS と Linux のどちらでも使える絶対パス) */
export function classifyPlatform(command: string, args: string[]): WebPlatform {
  const all = [command, ...args].join(' ');
  if (/(^|[\\/])cmd(\.exe)?$/i.test(command) || /\.(exe|bat|cmd|ps1)$/i.test(command) || /%[A-Za-z_][A-Za-z0-9_]*%/.test(all) || /(^|\s|")[A-Za-z]:\\/.test(all) || /\\\\/.test(all)) return 'win32';
  if (/\/Applications\//.test(all) || /\.app\//.test(all) || /\/Library\/Application Support\//.test(all) || /(^|\s)\/Users\//.test(all)) return 'darwin';
  if (/(^|\s)\/home\//.test(all)) return 'linux';
  if (/^\//.test(command) || /^~\//.test(command)) return 'unix';
  return 'any';
}

const PLACEHOLDER = /^(your[_-]|<[^>]+>$|\.\.\.$|xxx+|insert|replace|change[_-]?me|todo)|your[_-]?[a-z_-]*(key|token|id|secret|path|url)/i;
const isPlaceholder = (s: string) => PLACEHOLDER.test(s.trim());

const asStrMap = (o: any): Record<string, string> => {
  const out: Record<string, string> = {};
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) out[k] = String(v);
  return out;
};

export function extractMcpGroups(blocks: string[], lang: Lang = 'ja'): { groups: WebMcpGroup[]; skipped: { name: string; reason: string }[] } {
  const L = pick(lang);
  const found: { name: string; v: WebMcpVariant }[] = [];
  const skipped: { name: string; reason: string }[] = [];
  for (const b of blocks) {
    if (!/mcpServers|"command"\s*:/.test(b)) continue;
    const obj = lenientParse(b);
    if (!obj) continue;
    const vals = Object.values(obj);
    const map: Record<string, any> | null =
      obj.mcpServers && typeof obj.mcpServers === 'object' ? obj.mcpServers : vals.length && vals.every((v: any) => v && typeof v === 'object' && ('command' in v || 'url' in v)) ? obj : null;
    if (!map) continue;
    for (const [name, cfg] of Object.entries<any>(map)) {
      if (!cfg || typeof cfg !== 'object') continue;
      if (typeof cfg.command !== 'string') {
        if ((typeof cfg.url === 'string' || typeof cfg.serverUrl === 'string') && !skipped.some((s) => s.name === name)) skipped.push({ name, reason: L('URL で接続するタイプ (リモート) は、.mcpb にできないため対象外です', 'URL-based (remote) servers cannot be packed as .mcpb and were skipped') });
        continue;
      }
      const args = Array.isArray(cfg.args) ? cfg.args.map(String) : [];
      const env = asStrMap(cfg.env);
      const placeholder = [...args, ...Object.values(env)].some(isPlaceholder);
      found.push({ name, v: { platform: classifyPlatform(cfg.command, args), command: cfg.command, args, env, ...(placeholder ? { placeholder: true } : {}) } });
    }
  }
  const groups = new Map<string, WebMcpGroup>();
  for (const { name, v } of found) {
    const g = groups.get(name) ?? { name, variants: [] };
    if (!g.variants.some((x) => x.platform === v.platform && x.command === v.command && JSON.stringify(x.args) === JSON.stringify(v.args))) g.variants.push(v);
    groups.set(name, g);
  }
  return { groups: [...groups.values()], skipped };
}

// ---------------------------------------------------------------- OpenAPI の発見 (パターン2)
export interface SpecLink {
  title: string;
  url: string;
}

/** llms.txt (またはページ) の中から、OpenAPI / Swagger の仕様書らしいリンクを探す */
export function findSpecLinks(text: string, base: string): SpecLink[] {
  const links: SpecLink[] = [];
  const push = (title: string, href: string) => {
    let url: string;
    try {
      url = new URL(href.replace(/[)>.,;]+$/, ''), base).toString();
    } catch {
      return;
    }
    if (!links.some((l) => l.url === url)) links.push({ title: title.trim(), url });
  };
  for (const m of text.matchAll(/\[([^\]]*)\]\(([^)\s]+)\)/g)) push(m[1], m[2]);
  for (const m of text.matchAll(/(?:href|src)=["']([^"']+)["']/gi)) push('', decodeEntities(m[1]));
  for (const m of text.matchAll(/(?<![("'])\bhttps?:\/\/[^\s<>"')\]]+/g)) push('', m[0]);
  const score = (l: SpecLink): number => {
    let p = l.url;
    try {
      p = new URL(l.url).pathname;
    } catch {
      /* そのまま */
    }
    let s = 0;
    if (/(openapi|swagger)[^/]*\.(json|ya?ml)$/i.test(p)) s += 10;
    else if (/\.(json|ya?ml)$/i.test(p) && /(openapi|swagger|api)/i.test(p)) s += 6;
    else if (/\.(json|ya?ml)$/i.test(p) && /(openapi|swagger|api spec|specification|reference)/i.test(l.title)) s += 4;
    if (/(openapi|swagger)/i.test(l.title)) s += 2;
    return s;
  };
  return links.map((l) => ({ l, s: score(l) })).filter((x) => x.s >= 4).sort((a, b) => b.s - a.s).map((x) => x.l);
}

/** 入力された URL から、llms.txt の置き場所の候補を作る (深い階層から順に、ルートまで) */
export function llmsCandidates(input: string): string[] {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    return [];
  }
  const out: string[] = [];
  const segs = u.pathname.split('/').filter(Boolean);
  for (let n = Math.min(segs.length, 4); n >= 0; n--) out.push(`${u.origin}/${segs.slice(0, n).join('/')}${n ? '/' : ''}llms.txt`);
  return [...new Set(out)];
}

// ---------------------------------------------------------------- 調べる (入口)
export interface WebDiscovery {
  url: string;
  title?: string;
  mcp?: { groups: WebMcpGroup[]; skipped: { name: string; reason: string }[] };
  openapi?: { specUrl: string; via: 'direct' | 'llms.txt' | 'page'; llmsUrl?: string; title: string; version: string; operations: number };
  unsupported?: { reason: 'invalid-url' | 'fetch-failed' | 'js-rendered' | 'not-found'; detail: string };
}

const mdUrl = (u: string): string | null => {
  try {
    const x = new URL(u);
    if (/\.(md|markdown|json|ya?ml|txt)$/i.test(x.pathname)) return null;
    x.hash = '';
    x.search = '';
    x.pathname = x.pathname.replace(/\/+$/, '') + '.md';
    return x.toString();
  } catch {
    return null;
  }
};
const looksHtml = (t: string) => /^\s*<(!doctype|html|head|body)/i.test(t);
const pageTitle = (text: string, html: boolean): string | undefined => {
  if (html) {
    const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text);
    const t = m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim() : '';
    return t || undefined;
  }
  return /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
};

async function specInfo(r: FetchResult, lang: Lang) {
  const doc = r.ok ? parseSpecText(r.text) : null;
  if (!doc) return undefined;
  const res = openApiToSpec(doc, r.url, lang);
  return { specUrl: r.url, title: res.title, version: res.version, operations: res.ops.length };
}

async function discoverOpenApi(input: string, pageText: string, lang: Lang): Promise<WebDiscovery['openapi']> {
  // 入力 URL そのものが仕様書
  if (/\.(json|ya?ml)(\?.*)?$/i.test(input)) {
    const info = await specInfo(await fetchText(input, { timeoutMs: 25_000 }), lang);
    if (info) return { ...info, via: 'direct' };
  }
  const tryLinks = async (links: SpecLink[], via: 'llms.txt' | 'page', llmsUrl?: string) => {
    for (const l of links.slice(0, 5)) {
      const info = await specInfo(await fetchText(l.url, { timeoutMs: 25_000 }), lang);
      if (info) return { ...info, via, llmsUrl } as NonNullable<WebDiscovery['openapi']>;
    }
    return undefined;
  };
  // llms.txt から辿る
  for (const c of llmsCandidates(input)) {
    const r = await fetchText(c, { timeoutMs: 12_000 });
    if (!r.ok || looksHtml(r.text) || !r.text.trim()) continue;
    const found = await tryLinks(findSpecLinks(r.text, r.url), 'llms.txt', r.url);
    if (found) return found;
    break;
  }
  // ページ内のリンクから
  if (pageText) return tryLinks(findSpecLinks(pageText, input), 'page');
  return undefined;
}

export async function discoverFromUrl(input: string, lang: Lang = 'ja'): Promise<WebDiscovery> {
  const L = pick(lang);
  const url = input.trim();
  try {
    if (!/^https?:$/.test(new URL(url).protocol)) throw new Error('scheme');
  } catch {
    return { url, unsupported: { reason: 'invalid-url', detail: L('http:// か https:// で始まる URL を入力してください', 'Enter a URL starting with http:// or https://') } };
  }

  // ページ本文: まず .md を試し、だめなら HTML
  let pageText = '';
  let title: string | undefined;
  let fetched = false;
  let lastError: FetchResult | undefined;
  let blocks: string[] = [];
  let html = '';
  const md = mdUrl(url);
  if (md) {
    const r = await fetchText(md);
    if (r.ok && !looksHtml(r.text)) {
      fetched = true;
      pageText = r.text;
      title = pageTitle(r.text, false);
      blocks = markdownCodeBlocks(r.text);
    }
  }
  let ex = extractMcpGroups(blocks, lang);
  if (!ex.groups.length) {
    const r = await fetchText(url);
    if (!r.ok) lastError = r;
    else {
      fetched = true;
      const isMd = !looksHtml(r.text) && /```/.test(r.text);
      html = isMd ? '' : r.text;
      pageText ||= r.text;
      title ??= pageTitle(r.text, !isMd);
      ex = extractMcpGroups(isMd ? markdownCodeBlocks(r.text) : htmlCodeBlocks(r.text), lang);
      if (!ex.groups.length) ex = extractMcpGroups(scanForMcpJson(r.text), lang);
    }
  }

  const openapi = await discoverOpenApi(url, pageText, lang);
  const out: WebDiscovery = { url, title };
  if (ex.groups.length || ex.skipped.length) out.mcp = ex;
  if (openapi) out.openapi = openapi;
  if (ex.groups.length || openapi) return out;

  // どちらも見つからない
  if (!fetched && lastError) {
    const why = lastError.status ? `HTTP ${lastError.status}` : lastError.error ?? L('接続エラー', 'connection error');
    out.unsupported = { reason: 'fetch-failed', detail: L(`ページを取得できませんでした (${why})`, `Could not fetch the page (${why})`) };
  } else if (html && html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, '').replace(/\s+/g, ' ').trim().length < 1500 && /id=["'](root|app|__next|__nuxt)["']|<noscript/i.test(html)) {
    out.unsupported = { reason: 'js-rendered', detail: L('ページの内容が JavaScript で後から描画されるようで、設定を読み取れませんでした', 'The page seems to be rendered by JavaScript, so its content could not be read') };
  } else {
    out.unsupported = { reason: 'not-found', detail: L('mcpServers の設定も、OpenAPI / Swagger の仕様書 (llms.txt 経由を含む) も見つかりませんでした', 'Neither an mcpServers config nor an OpenAPI / Swagger spec (including via llms.txt) was found') };
  }
  return out;
}

export async function loadOpenApiSpec(specUrl: string, lang: Lang = 'ja'): Promise<OpenApiResult> {
  const L = pick(lang);
  const r = await fetchText(specUrl, { timeoutMs: 30_000 });
  if (!r.ok) throw new Error(L(`仕様書を取得できませんでした (${r.status || r.error})`, `Could not fetch the spec (${r.status || r.error})`));
  const doc = parseSpecText(r.text);
  if (!doc) throw new Error(L('OpenAPI / Swagger の仕様書として読み取れませんでした', 'Could not read it as an OpenAPI / Swagger spec'));
  return openApiToSpec(doc, r.url, lang);
}

// ---------------------------------------------------------------- mcpServers の変換 (パターン1)
const platformKeys = (p: WebPlatform): ('win32' | 'darwin' | 'linux')[] => (p === 'unix' ? ['darwin', 'linux'] : p === 'any' ? ['win32', 'darwin', 'linux'] : [p]);

/** 書き換える前提の値 ("YOUR_..." など) は、既定値にしない (インストール時に入力してもらう) */
function dropPlaceholderDefaults(conf: ReturnType<typeof envToConfig>, env: Record<string, string>) {
  for (const [k, v] of Object.entries(env)) {
    if (!isPlaceholder(v)) continue;
    const f = conf.user_config[k.toLowerCase()];
    if (f) {
      delete f.default;
      f.required = true;
    }
  }
}

const CMD_SHELL = /(^|[\\/])cmd(\.exe)?$/i;

/**
 * 設定ファイルに書くのと同じ形で、そのまま起動できるか。
 * コマンド自体に %NAME% や先頭の ~ があると、CreateProcess は展開しないのでランチャーが必要。引数の %NAME% は、cmd.exe なら自分で展開できる。
 */
export function canRunDirect(v: { command: string; args: string[] }): boolean {
  if (/%|^~/.test(v.command)) return false;
  const needsExpansion = v.args.some((a) => /%[A-Za-z_][A-Za-z0-9_]*%|^~(?=$|[\\/])/.test(a));
  return !needsExpansion || CMD_SHELL.test(v.command);
}

function buildLauncherProject(g: WebMcpGroup, outDir: string, o: { lang: Lang; sourceUrl?: string; pageTitle?: string }): ConvertResult {
  const L = pick(o.lang);
  fs.mkdirSync(outDir, { recursive: true });
  writeFileEnsured(path.join(outDir, 'server', 'launcher.js'), LAUNCHER_SOURCE);
  const env: Record<string, string> = Object.assign({}, ...g.variants.map((v) => v.env));
  const conf = envToConfig(env, o.lang);
  dropPlaceholderDefaults(conf, env);
  const warnings = [...conf.warnings];
  const launch = '${__dirname}/server/launcher.js';
  const byPlat: Partial<Record<'win32' | 'darwin' | 'linux', WebMcpVariant>> = {};
  for (const v of g.variants) for (const k of platformKeys(v.platform)) byPlat[k] ??= v;
  const platforms = Object.keys(byPlat) as ('win32' | 'darwin' | 'linux')[];
  const argsOf = (v: WebMcpVariant) => [launch, v.command, ...v.args];
  const first = (byPlat.win32 ?? byPlat.darwin ?? byPlat.linux)!;
  const name = slugify(g.name);
  const m: Manifest = {
    manifest_version: '0.2',
    name,
    display_name: humanize(name),
    version: '0.1.0',
    description: o.pageTitle ? `${g.name} - ${o.pageTitle}` : o.sourceUrl ? L(`${g.name} (${o.sourceUrl} の設定から作成)`, `${g.name} (created from the config at ${o.sourceUrl})`) : g.name,
    author: { name: 'Unknown' },
    server: { type: 'node', entry_point: 'server/launcher.js', mcp_config: { command: 'node', args: argsOf(first), platform_overrides: {} as Record<string, any> } },
    keywords: ['mcp'],
    compatibility: { platforms, runtimes: { node: '>=18.0.0' } },
  };
  // そのまま起動できる設定は、ランチャー (Node) を通さずに直接起動する。設定ファイルに書く場合と同じ起動方法で、いちばん確実
  let allDirect = true;
  for (const k of platforms) {
    const v = byPlat[k]!;
    if (canRunDirect(v)) m.server.mcp_config.platform_overrides[k] = { command: v.command, args: v.args };
    else {
      allDirect = false;
      m.server.mcp_config.platform_overrides[k] = { command: 'node', args: argsOf(v) };
    }
  }
  if (allDirect) delete m.compatibility!.runtimes;
  // platform_overrides が無視されても直接起動できるように、基本の設定も直接起動にする
  if (canRunDirect(first)) Object.assign(m.server.mcp_config, { command: first.command, args: first.args });
  if (/^https?:\/\//.test(o.sourceUrl ?? '')) m.homepage = o.sourceUrl;
  if (Object.keys(conf.user_config).length) {
    m.user_config = conf.user_config;
    m.server.mcp_config.env = conf.env;
  }
  writeManifest(outDir, m);
  const cmds = g.variants.map((v) => `- ${v.platform}: \`${[v.command, ...v.args].join(' ')}\``).join('\n');
  fs.writeFileSync(
    path.join(outDir, 'README.md'),
    `# ${g.name}\n\n${L('Web ページに書かれていた設定から、MCPB Generator が作成しました。', 'Created by MCPB Generator from a configuration found on a web page.')}\n\n${o.sourceUrl ? `${L('取り込み元', 'Source')}: ${o.sourceUrl}\n\n` : ''}${L('起動コマンド', 'Launch commands')}:\n\n${cmds}\n`,
    'utf8',
  );
  warnings.push(L(`この .mcpb は、${g.name} の実行ファイルを起動するだけです。配布先の PC にも、そのアプリが入っている必要があります。アプリ側で MCP サーバーを有効にする操作が必要なときは、取り込み元のページの手順に従ってください`, `This .mcpb only launches the ${g.name} executable; the target PC must have that app installed`));
  if (platforms.length < 3) warnings.push(L(`対応 OS は ${platforms.join(' / ')} のみです`, `Only ${platforms.join(' / ')} are covered`));
  if (g.variants.some((v) => v.placeholder)) warnings.push(L('「YOUR_...」のような、書き換える前提の値が含まれています。内容を確認してください', 'It contains placeholder values such as "YOUR_..."; please review them'));
  return { outDir, manifest: orderManifest(m), notes: [], warnings };
}

/** 1つのサーバー (OS ごとの設定をまとめたもの) を、.mcpb のプロジェクトにする */
export async function convertWebGroup(g: WebMcpGroup, outDir: string, o: { lang: Lang; sourceUrl?: string; pageTitle?: string; log?: (s: string) => void }): Promise<ConvertResult> {
  if (g.variants.some((v) => v.platform !== 'any')) return buildLauncherProject(g, outDir, o);
  // どの OS でも同じ起動方法 (npx など): 通常の変換 (npx は同梱、そのほかはランチャー)
  const v = g.variants[0];
  const { servers } = parseClaudeConfig(JSON.stringify({ mcpServers: { [g.name]: { command: v.command, args: v.args, env: v.env } } }));
  const r = await convertServer(servers[0], outDir, { lang: o.lang, log: o.log });
  for (const [k, val] of Object.entries(v.env)) {
    if (!isPlaceholder(val)) continue;
    const f = r.manifest.user_config?.[k.toLowerCase()];
    if (f) {
      delete f.default;
      f.required = true;
    }
  }
  if (/^https?:\/\//.test(o.sourceUrl ?? '')) r.manifest.homepage = o.sourceUrl;
  if (o.pageTitle) r.manifest.description = `${g.name} - ${o.pageTitle}`;
  writeManifest(outDir, r.manifest);
  return r;
}
