import * as fs from 'node:fs';
import * as path from 'node:path';
import { unzipSync } from 'fflate';
import type { Lang, Manifest, Preset, PresetData, ProjectConfig } from './types';
import { deepMerge, pick, readJson } from './util';
import { isInside } from './util';

// ---------- presets ----------

export { builtinPresets } from './builtinPresets';

export function loadUserPresets(file: string): Preset[] {
  return readJson<Preset[]>(file) ?? [];
}

export function saveUserPreset(file: string, preset: Preset) {
  const all = loadUserPresets(file).filter((p) => p.id !== preset.id);
  all.push(preset);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(all, null, 2));
}

export function deleteUserPreset(file: string, id: string) {
  fs.writeFileSync(file, JSON.stringify(loadUserPresets(file).filter((p) => p.id !== id), null, 2));
}

/** 現在のプロジェクト設定から、再利用できる部分だけを取り出してプリセットにする */
export function presetFromProject(manifest: Manifest, cfg: ProjectConfig, name: string, description: string): Preset {
  const mc = manifest.server?.mcp_config ?? {};
  const patch: Manifest = {};
  for (const k of ['user_config', 'compatibility', 'keywords', 'license', 'author', 'homepage', 'support', 'privacy_policies']) if (manifest[k] !== undefined) patch[k] = structuredClone(manifest[k]);
  const sp: Manifest = {};
  if (mc.env) sp.env = structuredClone(mc.env);
  if (mc.platform_overrides) sp.platform_overrides = structuredClone(mc.platform_overrides);
  if (Object.keys(sp).length) patch.server = { mcp_config: sp };
  return {
    id: 'user-' + Date.now().toString(36),
    name,
    description,
    builtin: false,
    data: { manifestPatch: patch, assets: cfg.assets, bundle: cfg.bundle, optimize: cfg.optimize, extraIgnore: cfg.extraIgnore },
  };
}

export function applyPreset(manifest: Manifest, cfg: ProjectConfig, data: PresetData): { manifest: Manifest; config: ProjectConfig } {
  const patch = structuredClone(data.manifestPatch ?? {});
  // 既に設定済みの名前・版・説明・作者は上書きしない
  if (manifest.author?.name && manifest.author.name !== 'Unknown') delete patch.author;
  const merged = deepMerge(manifest, patch);
  // 対応 OS は「足す」のではなく置き換える (例: Windows 専用プリセット)
  if (patch.compatibility?.platforms) merged.compatibility = { ...(merged.compatibility ?? {}), platforms: patch.compatibility.platforms };
  const config: ProjectConfig = {
    ...cfg,
    bundle: data.bundle ?? cfg.bundle,
    optimize: data.optimize ?? cfg.optimize,
    extraIgnore: Array.from(new Set([...(cfg.extraIgnore ?? []), ...(data.extraIgnore ?? [])])),
    assets: [...cfg.assets, ...(data.assets ?? []).filter((a) => !cfg.assets.some((x) => x.dest === a.dest))],
  };
  return { manifest: merged, config };
}

// ---------- existing .mcpb ----------

export async function unpackMcpb(file: string, destDir: string): Promise<{ manifest: Manifest | null; fileCount: number; signature: { status: string; [k: string]: any } }> {
  const { extractSignatureBlock, verifyMcpbFile } = require('@anthropic-ai/mcpb/node') as typeof import('@anthropic-ai/mcpb/node');
  const buf = fs.readFileSync(file);
  const { originalContent } = extractSignatureBlock(buf);
  const entries = unzipSync(new Uint8Array(originalContent));
  fs.mkdirSync(destDir, { recursive: true });
  let n = 0;
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.endsWith('/')) continue;
    const to = path.join(destDir, name);
    if (!isInside(destDir, to)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, bytes);
    n++;
  }
  let signature: any = { status: 'unsigned' };
  try {
    signature = await verifyMcpbFile(file);
  } catch {
    /* ignore */
  }
  return { manifest: readJson<Manifest>(path.join(destDir, 'manifest.json')), fileCount: n, signature };
}
