import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Lang, Manifest, UserConfigField } from './types';
import { orderManifest } from './manifest';
import { pick, slugify, writeFileEnsured } from './util';

export interface ApiParam {
  name: string;
  in: 'path' | 'query' | 'body' | 'header';
  type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  description?: string;
  required?: boolean;
}
export interface ApiEndpoint {
  toolName: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  params: ApiParam[];
}
export interface WebhookParam {
  name: string;
  type: 'string' | 'number' | 'boolean';
  description?: string;
  required?: boolean;
}
export interface WebhookDef {
  toolName: string;
  description: string;
  method?: 'POST' | 'PUT';
  /** 例: {"text": "{{message}}"}。省略時は引数をそのまま JSON で送る */
  bodyTemplate?: string;
  headers?: Record<string, string>;
  params: WebhookParam[];
}
export interface ApiPrompt {
  name: string;
  description?: string;
  text: string;
  arguments?: string[];
}
export interface ApiSpec {
  name: string;
  displayName?: string;
  description: string;
  version: string;
  author: string;
  license?: string;
  baseUrl: string;
  auth: { type: 'none' | 'bearer' | 'header' | 'query' | 'basic'; headerName?: string; queryName?: string; prefix?: string };
  extraHeaders?: Record<string, string>;
  endpoints: ApiEndpoint[];
  webhooks: WebhookDef[];
  prompts: ApiPrompt[];
  timeoutMs?: number;
  manifestVersion?: string;
}

const toolId = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64) || 'tool';
const envSuffix = (s: string) => toolId(s).toUpperCase().replace(/-/g, '_');
const cfgSuffix = (s: string) => toolId(s).toLowerCase().replace(/-/g, '_');

const SERVER_TEMPLATE = String.raw`'use strict';
// このファイルは MCPB generator が生成した依存ゼロの MCP (stdio) サーバーです。
const SPEC = __SPEC__;
const TIMEOUT = Number(process.env.REQUEST_TIMEOUT_MS) || SPEC.timeoutMs || 30000;
const BASE = String(process.env.API_BASE_URL || SPEC.baseUrl || '').replace(/\/+$/, '');
const TOKEN = process.env.API_TOKEN || '';
const MAX_OUT = 60000;

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }
function logErr() { console.error.apply(console, arguments); }

function schemaOf(params) {
  const properties = {};
  const required = [];
  for (const p of params) {
    const t = ['number', 'boolean', 'object', 'array'].indexOf(p.type) >= 0 ? p.type : 'string';
    properties[p.name] = { type: t, description: p.description || '' };
    if (t === 'array') properties[p.name].items = {};
    if (p.required) required.push(p.name);
  }
  const s = { type: 'object', properties: properties };
  if (required.length) s.required = required;
  return s;
}

const TOOLS = [];
for (const ep of SPEC.endpoints) TOOLS.push({ name: ep.toolName, description: ep.description, inputSchema: schemaOf(ep.params), _ep: ep });
for (const wh of SPEC.webhooks) TOOLS.push({ name: wh.toolName, description: wh.description, inputSchema: schemaOf(wh.params), _wh: wh });

function applyAuth(headers, query) {
  const a = SPEC.auth || { type: 'none' };
  if (!TOKEN || a.type === 'none') return;
  if (a.type === 'bearer') headers['Authorization'] = (a.prefix !== undefined ? a.prefix : 'Bearer ') + TOKEN;
  else if (a.type === 'header') headers[a.headerName || 'X-API-Key'] = (a.prefix || '') + TOKEN;
  else if (a.type === 'query') query.set(a.queryName || 'api_key', TOKEN);
  else if (a.type === 'basic') headers['Authorization'] = 'Basic ' + Buffer.from(TOKEN).toString('base64');
}

async function doFetch(url, init) {
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, TIMEOUT);
  try {
    const res = await fetch(url, Object.assign({}, init, { signal: ctl.signal }));
    let text = await res.text();
    if (text.length > MAX_OUT) text = text.slice(0, MAX_OUT) + '\n...(truncated)';
    return { text: 'HTTP ' + res.status + ' ' + res.statusText + '\n' + text, isError: res.status >= 400 };
  } catch (e) {
    const msg = e && e.name === 'AbortError' ? 'request timed out after ' + TIMEOUT + 'ms' : String((e && e.message) || e);
    return { text: 'Request failed: ' + msg, isError: true };
  } finally {
    clearTimeout(timer);
  }
}

async function callEndpoint(ep, args) {
  let p = ep.path;
  const query = new URLSearchParams();
  const headers = Object.assign({ Accept: 'application/json' }, SPEC.extraHeaders || {});
  const body = {};
  let hasBody = false;
  for (const prm of ep.params) {
    const v = args[prm.name];
    if (v === undefined || v === null) {
      if (prm.required) throw new Error('missing required parameter: ' + prm.name);
      continue;
    }
    if (prm.in === 'path') p = p.split('{' + prm.name + '}').join(encodeURIComponent(String(v)));
    else if (prm.in === 'query') {
      if (Array.isArray(v)) v.forEach(function (x) { query.append(prm.name, String(x)); });
      else query.append(prm.name, typeof v === 'object' ? JSON.stringify(v) : String(v));
    } else if (prm.in === 'header') headers[prm.name] = String(v);
    else { body[prm.name] = v; hasBody = true; }
  }
  const bodyAllowed = ep.method !== 'GET' && ep.method !== 'DELETE';
  if (hasBody && !bodyAllowed) {
    for (const k of Object.keys(body)) query.append(k, typeof body[k] === 'object' ? JSON.stringify(body[k]) : String(body[k]));
  }
  applyAuth(headers, query);
  let url = BASE + p;
  const qs = query.toString();
  if (qs) url += (url.indexOf('?') >= 0 ? '&' : '?') + qs;
  const init = { method: ep.method, headers: headers };
  if (hasBody && bodyAllowed) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return doFetch(url, init);
}

async function callWebhook(wh, args) {
  const url = process.env['WEBHOOK_URL_' + wh.envSuffix];
  if (!url) throw new Error('webhook URL is not configured');
  const headers = Object.assign({ 'Content-Type': 'application/json' }, wh.headers || {});
  let body;
  if (wh.bodyTemplate) {
    body = wh.bodyTemplate.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, function (_m, k) {
      const v = args[k] === undefined || args[k] === null ? '' : String(args[k]);
      return JSON.stringify(v).slice(1, -1);
    });
  } else body = JSON.stringify(args);
  return doFetch(url, { method: wh.method || 'POST', headers: headers, body: body });
}

async function callTool(name, args) {
  const t = TOOLS.find(function (x) { return x.name === name; });
  if (!t) throw new Error('unknown tool: ' + name);
  const r = t._ep ? await callEndpoint(t._ep, args || {}) : await callWebhook(t._wh, args || {});
  return { content: [{ type: 'text', text: r.text }], isError: r.isError };
}

function renderPrompt(p, args) {
  return p.text.replace(/\$\{arguments\.([A-Za-z0-9_]+)\}/g, function (_m, k) { return args && args[k] !== undefined ? String(args[k]) : ''; });
}

async function handle(line) {
  let msg;
  try { msg = JSON.parse(line); } catch (e) { return; }
  const id = msg.id;
  const method = msg.method;
  if (id === undefined || id === null) return; // notification
  const ok = function (result) { send({ jsonrpc: '2.0', id: id, result: result }); };
  const err = function (code, message) { send({ jsonrpc: '2.0', id: id, error: { code: code, message: message } }); };
  try {
    if (method === 'initialize') {
      const caps = { tools: {} };
      if (SPEC.prompts.length) caps.prompts = {};
      ok({ protocolVersion: (msg.params && msg.params.protocolVersion) || '2024-11-05', capabilities: caps, serverInfo: { name: SPEC.name, version: SPEC.version } });
    } else if (method === 'ping') ok({});
    else if (method === 'tools/list') ok({ tools: TOOLS.map(function (t) { return { name: t.name, description: t.description, inputSchema: t.inputSchema }; }) });
    else if (method === 'tools/call') {
      try { ok(await callTool(msg.params.name, msg.params.arguments)); }
      catch (e) { ok({ content: [{ type: 'text', text: String((e && e.message) || e) }], isError: true }); }
    } else if (method === 'prompts/list') {
      ok({ prompts: SPEC.prompts.map(function (p) { return { name: p.name, description: p.description || '', arguments: (p.arguments || []).map(function (a) { return { name: a, required: false }; }) }; }) });
    } else if (method === 'prompts/get') {
      const p = SPEC.prompts.find(function (x) { return x.name === msg.params.name; });
      if (!p) err(-32602, 'unknown prompt: ' + msg.params.name);
      else ok({ description: p.description || '', messages: [{ role: 'user', content: { type: 'text', text: renderPrompt(p, msg.params.arguments) } }] });
    } else if (method === 'resources/list') ok({ resources: [] });
    else err(-32601, 'method not found: ' + method);
  } catch (e) {
    err(-32603, String((e && e.message) || e));
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', function (chunk) {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (line) handle(line).catch(function (e) { logErr(e); });
  }
});
process.stdin.on('end', function () { process.exit(0); });
logErr('[' + SPEC.name + '] MCP server started (' + TOOLS.length + ' tools)');
`;

export function generateServerSource(spec: ApiSpec): string {
  const runtime = {
    name: spec.name,
    version: spec.version,
    baseUrl: spec.baseUrl,
    auth: spec.auth,
    extraHeaders: spec.extraHeaders ?? {},
    timeoutMs: spec.timeoutMs ?? 30000,
    endpoints: spec.endpoints.map((e) => ({ ...e, toolName: toolId(e.toolName) })),
    webhooks: spec.webhooks.map((w) => ({ ...w, toolName: toolId(w.toolName), envSuffix: envSuffix(w.toolName) })),
    prompts: spec.prompts,
  };
  return SERVER_TEMPLATE.split('__SPEC__').join(JSON.stringify(runtime, null, 2));
}

export function generateApiManifest(spec: ApiSpec, lang: Lang = 'ja'): Manifest {
  const L = pick(lang);
  const user_config: Record<string, UserConfigField> = {};
  const env: Record<string, string> = {};
  if (spec.endpoints.length) {
    user_config.base_url = {
      type: 'string',
      title: 'API Base URL',
      description: L('API のベース URL (例: https://api.example.com)', 'Base URL of the API (e.g. https://api.example.com)'),
      required: !spec.baseUrl,
      ...(spec.baseUrl ? { default: spec.baseUrl } : {}),
    };
    env.API_BASE_URL = '${user_config.base_url}';
  }
  if (spec.auth.type !== 'none') {
    user_config.api_token = {
      type: 'string',
      title: 'API Token',
      description: spec.auth.type === 'basic' ? L('"ユーザー名:パスワード" 形式', 'Format "username:password"') : L('API の認証トークン / キー', 'API authentication token / key'),
      required: true,
      sensitive: true,
    };
    env.API_TOKEN = '${user_config.api_token}';
  }
  for (const w of spec.webhooks) {
    const key = `webhook_url_${cfgSuffix(w.toolName)}`;
    user_config[key] = {
      type: 'string',
      title: `${toolId(w.toolName)} Webhook URL`,
      description: L(`ツール ${toolId(w.toolName)} の送信先 Webhook URL`, `Webhook URL for tool ${toolId(w.toolName)}`),
      required: true,
      sensitive: true,
    };
    env[`WEBHOOK_URL_${envSuffix(w.toolName)}`] = '${user_config.' + key + '}';
  }
  user_config.request_timeout_ms = {
    type: 'number',
    title: L('タイムアウト (ms)', 'Request timeout (ms)'),
    description: L('API リクエストのタイムアウト', 'Timeout for API requests'),
    default: spec.timeoutMs ?? 30000,
    min: 1000,
    max: 300000,
  };
  env.REQUEST_TIMEOUT_MS = '${user_config.request_timeout_ms}';

  const tools = [...spec.endpoints, ...spec.webhooks].map((t) => ({ name: toolId(t.toolName), description: t.description }));
  const m: Manifest = {
    manifest_version: spec.manifestVersion ?? '0.2',
    name: slugify(spec.name),
    display_name: spec.displayName || spec.name,
    version: spec.version,
    description: spec.description,
    author: { name: spec.author || 'Unknown' },
    server: { type: 'node', entry_point: 'server/index.js', mcp_config: { command: 'node', args: ['${__dirname}/server/index.js'], env } },
    tools,
    keywords: ['mcp', 'api'],
    compatibility: { platforms: ['darwin', 'win32', 'linux'], runtimes: { node: '>=18.0.0' } },
    user_config,
  };
  if (spec.prompts.length) m.prompts = spec.prompts.map((p) => ({ name: p.name, ...(p.description ? { description: p.description } : {}), ...(p.arguments?.length ? { arguments: p.arguments } : {}), text: p.text }));
  if (spec.license) m.license = spec.license;
  return orderManifest(m);
}

export function generateApiReadme(spec: ApiSpec, lang: Lang = 'ja'): string {
  const L = pick(lang);
  const lines = [`# ${spec.displayName || spec.name}`, '', spec.description, '', `## ${L('ツール', 'Tools')}`, ''];
  for (const e of spec.endpoints) lines.push(`- \`${toolId(e.toolName)}\` — ${e.method} ${e.path} — ${e.description}`);
  for (const w of spec.webhooks) lines.push(`- \`${toolId(w.toolName)}\` — Webhook — ${w.description}`);
  lines.push('', L('このプロジェクトは MCPB generator で生成されました。`server/index.js` は依存ゼロの stdio MCP サーバーです。', 'Generated by MCPB generator. `server/index.js` is a zero-dependency stdio MCP server.'), '');
  return lines.join('\n');
}

/** API 定義から、そのままビルドできるプロジェクトフォルダを作る */
export function generateApiProject(spec: ApiSpec, outDir: string, lang: Lang = 'ja') {
  const manifest = generateApiManifest(spec, lang);
  fs.mkdirSync(outDir, { recursive: true });
  writeFileEnsured(path.join(outDir, 'server', 'index.js'), generateServerSource(spec));
  writeFileEnsured(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  writeFileEnsured(path.join(outDir, 'README.md'), generateApiReadme(spec, lang));
  writeFileEnsured(path.join(outDir, 'api-spec.json'), JSON.stringify(spec, null, 2) + '\n');
  return { manifest, files: ['manifest.json', 'server/index.js', 'README.md', 'api-spec.json'] };
}
