import type { Lang } from './types';
import type { ApiEndpoint, ApiParam, ApiSpec } from './apiBuilder';
import { pick, slugify } from './util';

// YAML の読み込みは重くはないが、使うときまで読み込まない (アプリの起動を速くするため)
const yamlParse = (text: string): any => (require('yaml') as typeof import('yaml')).parse(text);

export interface OpenApiOp {
  toolName: string;
  method: string;
  path: string;
  summary: string;
  supported: boolean;
  reason?: string;
}

export interface OpenApiResult {
  spec: ApiSpec;
  ops: OpenApiOp[];
  authNote?: string;
  title: string;
  version: string;
}

/** OpenAPI (3.x) / Swagger (2.0) の本文 (JSON または YAML) を読み込む。仕様書でなければ null */
export function parseSpecText(text: string): any | null {
  let doc: any = null;
  const t = text.trim();
  try {
    doc = t.startsWith('{') ? JSON.parse(t) : yamlParse(t);
  } catch {
    try {
      doc = yamlParse(t);
    } catch {
      return null;
    }
  }
  if (!doc || typeof doc !== 'object') return null;
  const okVersion = (typeof doc.openapi === 'string' && doc.openapi.startsWith('3')) || (typeof doc.swagger === 'string' && doc.swagger.startsWith('2'));
  if (!okVersion || !doc.paths || typeof doc.paths !== 'object') return null;
  return doc;
}

function deref(node: any, root: any, depth = 0): any {
  if (!node || typeof node !== 'object' || depth > 10) return node;
  const ref = node.$ref;
  if (typeof ref === 'string' && ref.startsWith('#/')) {
    let cur: any = root;
    for (const seg of ref.slice(2).split('/')) {
      cur = cur?.[decodeURIComponent(seg.replace(/~1/g, '/').replace(/~0/g, '~'))];
      if (cur === undefined) return undefined;
    }
    return deref(cur, root, depth + 1);
  }
  return node;
}

/** allOf を、プロパティと必須項目だけ平らにまとめる */
function flatten(schema: any, root: any, depth = 0): any {
  const s = deref(schema, root);
  if (!s || typeof s !== 'object' || depth > 6) return s;
  if (!Array.isArray(s.allOf)) return s;
  const merged: any = { ...s, properties: { ...(s.properties ?? {}) }, required: [...(s.required ?? [])] };
  delete merged.allOf;
  for (const part of s.allOf) {
    const p = flatten(part, root, depth + 1);
    if (!p) continue;
    Object.assign(merged.properties, p.properties ?? {});
    merged.required.push(...(p.required ?? []));
    if (!merged.type && p.type) merged.type = p.type;
  }
  return merged;
}

function mapType(schema: any): ApiParam['type'] {
  let t = schema?.type;
  if (Array.isArray(t)) t = t.find((x: string) => x !== 'null');
  if (t === 'integer' || t === 'number') return 'number';
  if (t === 'boolean') return 'boolean';
  if (t === 'array') return 'array';
  if (t === 'object' || schema?.properties) return 'object';
  return 'string';
}

const oneLine = (s: unknown, max = 300) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const sanitizeName = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
const SKIP_HEADERS = new Set(['authorization', 'content-type', 'accept', 'user-agent', 'host', 'cookie', 'content-length']);

function describeSchema(desc: unknown, schema: any): string {
  const base = oneLine(desc ?? schema?.description, 200);
  const en = Array.isArray(schema?.enum) ? `(${schema.enum.slice(0, 12).join(' | ')})` : '';
  return [base, en].filter(Boolean).join(' ');
}

function coerceVersion(v: unknown): string {
  const s = String(v ?? '');
  let m = /^(\d+)\.(\d+)\.(\d+)/.exec(s);
  if (m) return `${m[1]}.${m[2]}.${m[3]}`;
  m = /^v?(\d+)(?:\.(\d+))?/.exec(s);
  return m ? `${m[1]}.${m[2] ?? '0'}.0` : '0.1.0';
}

/** OpenAPI の定義から、API ビルダー用の仕様 (ツール一覧) を機械的に作る */
export function openApiToSpec(doc: any, specUrl: string, lang: Lang = 'ja'): OpenApiResult {
  const L = pick(lang);
  const isV2 = typeof doc.swagger === 'string';
  const info = doc.info ?? {};
  const title = oneLine(info.title, 80) || 'api';

  // ---- ベース URL ----
  let origin = '';
  try {
    origin = new URL(specUrl).origin;
  } catch {
    origin = '';
  }
  let baseUrl = origin;
  if (isV2) {
    const scheme = (doc.schemes ?? []).includes('https') ? 'https' : doc.schemes?.[0] ?? 'https';
    if (doc.host) baseUrl = `${scheme}://${doc.host}${doc.basePath ?? ''}`;
    else if (doc.basePath) baseUrl = origin + doc.basePath;
  } else if (doc.servers?.[0]?.url) {
    let u = String(doc.servers[0].url);
    for (const [k, v] of Object.entries<any>(doc.servers[0].variables ?? {})) u = u.split(`{${k}}`).join(String(v?.default ?? ''));
    try {
      baseUrl = new URL(u, specUrl).toString();
    } catch {
      baseUrl = u;
    }
  }
  baseUrl = baseUrl.replace(/\/+$/, '');

  // ---- 認証 ----
  const schemes: Record<string, any> = doc.components?.securitySchemes ?? doc.securityDefinitions ?? {};
  const usedName = (Array.isArray(doc.security) && doc.security[0] ? Object.keys(doc.security[0])[0] : undefined) ?? Object.keys(schemes)[0];
  const sch = usedName ? deref(schemes[usedName], doc) : undefined;
  let auth: ApiSpec['auth'] = { type: 'none' };
  let authNote: string | undefined;
  if (sch) {
    if (sch.type === 'http' && /bearer/i.test(sch.scheme ?? '')) auth = { type: 'bearer' };
    else if ((sch.type === 'http' && /basic/i.test(sch.scheme ?? '')) || sch.type === 'basic') auth = { type: 'basic' };
    else if (sch.type === 'apiKey' && sch.in === 'header') auth = { type: 'header', headerName: sch.name };
    else if (sch.type === 'apiKey' && sch.in === 'query') auth = { type: 'query', queryName: sch.name };
    else if (sch.type === 'oauth2' || sch.type === 'openIdConnect') {
      auth = { type: 'bearer' };
      authNote = L('OAuth 方式です。取得済みのアクセストークンをインストール時に入力する形になります', 'OAuth: you enter an access token you already have at install time');
    }
  }

  // ---- ツール (エンドポイント) ----
  const endpoints: ApiEndpoint[] = [];
  const ops: OpenApiOp[] = [];
  const used = new Set<string>();
  for (const [p, pathItem] of Object.entries<any>(doc.paths ?? {})) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const op = pathItem[method];
      if (!op || typeof op !== 'object') continue;
      let name = sanitizeName(op.operationId ? String(op.operationId) : `${method}_${p}`) || `${method}_op`;
      const baseName = name;
      for (let i = 2; used.has(name); i++) name = `${baseName.slice(0, 60)}_${i}`;
      used.add(name);
      const summary = oneLine(op.summary || op.description || `${method.toUpperCase()} ${p}`, 120);
      const description = oneLine([op.summary, op.description].filter(Boolean).join(' - ') || `${method.toUpperCase()} ${p}`);
      const record = (supported: boolean, reason?: string) => ops.push({ toolName: name, method: method.toUpperCase(), path: p, summary, supported, reason });

      const params: ApiParam[] = [];
      const seen = new Set<string>();
      let unsupported: string | undefined;
      const all = [...(pathItem.parameters ?? []), ...(op.parameters ?? [])].map((x) => deref(x, doc)).filter(Boolean);
      for (const prm of all) {
        const where = prm.in as string;
        if (where === 'formData') {
          unsupported = L('フォーム形式 (formData) は未対応です', 'formData is not supported');
          continue;
        }
        if (where === 'body') {
          const sc = flatten(prm.schema, doc);
          addBody(params, seen, sc, !!prm.required, doc, L);
          continue;
        }
        if (where !== 'path' && where !== 'query' && where !== 'header') continue;
        if (where === 'header' && SKIP_HEADERS.has(String(prm.name).toLowerCase())) continue;
        const sc = isV2 ? prm : flatten(prm.schema, doc) ?? {};
        const key = `${where}:${prm.name}`;
        if (seen.has(key) || seen.has(prm.name)) continue;
        seen.add(key);
        seen.add(prm.name);
        params.push({ name: String(prm.name), in: where, type: mapType(sc), description: describeSchema(prm.description, sc), required: where === 'path' ? true : !!prm.required });
      }
      // OpenAPI 3: requestBody
      if (op.requestBody) {
        const rb = deref(op.requestBody, doc);
        const content: Record<string, any> = rb?.content ?? {};
        const key = Object.keys(content).find((k) => k === 'application/json') ?? Object.keys(content).find((k) => /json/i.test(k)) ?? Object.keys(content).find((k) => k === '*/*');
        if (!key) unsupported = unsupported ?? L('JSON 以外のリクエスト本文 (multipart など) は未対応です', 'Non-JSON request bodies (multipart etc.) are not supported');
        else addBody(params, seen, flatten(content[key]?.schema, doc), !!rb?.required, doc, L);
      }
      if (unsupported) {
        record(false, unsupported);
        continue;
      }
      endpoints.push({ toolName: name, description, method: method.toUpperCase() as ApiEndpoint['method'], path: p, params });
      record(true);
    }
  }

  const spec: ApiSpec = {
    name: slugify(title),
    displayName: title,
    description: oneLine(info.description, 200) || L(`${title} の API を Claude から使うための MCP サーバー`, `MCP server for the ${title} API`),
    version: coerceVersion(info.version),
    author: info.contact?.name ? String(info.contact.name) : '',
    license: typeof info.license?.identifier === 'string' ? info.license.identifier : undefined,
    baseUrl,
    auth,
    endpoints,
    webhooks: [],
    prompts: [],
  };
  return { spec, ops, authNote, title, version: spec.version };
}

function addBody(params: ApiParam[], seen: Set<string>, schema: any, required: boolean, root: any, L: (ja: string, en: string) => string) {
  if (!schema) return;
  const props = schema.properties && typeof schema.properties === 'object' ? Object.entries<any>(schema.properties) : [];
  if ((schema.type === 'object' || props.length) && props.length) {
    const req = new Set<string>(schema.required ?? []);
    for (const [k, v] of props.slice(0, 40)) {
      if (seen.has(k)) continue; // 同名の引数があるときは、本文側を省く (送信時の名前を変えられないため)
      seen.add(k);
      const sc = flatten(v, root) ?? {};
      params.push({ name: k, in: 'body', type: mapType(sc), description: describeSchema(sc.description, sc), required: req.has(k) });
    }
    return;
  }
  if (!seen.has('body')) {
    seen.add('body');
    params.push({ name: 'body', in: 'body', type: schema.type === 'array' ? 'array' : 'object', description: L('リクエスト本文 (JSON)', 'Request body (JSON)'), required });
  }
}
