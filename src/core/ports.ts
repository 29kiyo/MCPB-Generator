import * as net from 'node:net';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Manifest } from './types';

export function isPortFree(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });
}

export async function findFreePort(start = 3100, avoid: Set<number> = new Set(), tries = 300): Promise<number> {
  for (let p = start; p < start + tries && p <= 65535; p++) {
    if (avoid.has(p)) continue;
    if (await isPortFree(p)) return p;
  }
  throw new Error('no free port found');
}

export async function checkPorts(ports: number[]): Promise<{ port: number; free: boolean }[]> {
  const out: { port: number; free: boolean }[] = [];
  for (const p of ports) out.push({ port: p, free: await isPortFree(p) });
  return out;
}

/** manifest 内で「ポート」を表す user_config フィールドのキーを列挙する */
export function portFields(m: Manifest): string[] {
  return Object.entries<any>(m.user_config ?? {})
    .filter(([k, v]) => v?.type === 'number' && /port/i.test(k))
    .map(([k]) => k);
}

interface Registry {
  assigned: Record<string, number>; // "<project>:<key>" -> port
}

function loadReg(file: string): Registry {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Registry;
  } catch {
    return { assigned: {} };
  }
}

/**
 * 他の .mcpb プロジェクトで割り当て済みのポートと被らない既定ポートを user_config に設定する。
 * registryFile にプロジェクトごとの割当を保存する。
 */
export async function assignDefaultPorts(
  manifest: Manifest,
  projectId: string,
  registryFile: string,
  start = 3100,
): Promise<{ manifest: Manifest; changes: { key: string; port: number }[] }> {
  const m: Manifest = structuredClone(manifest);
  const reg = loadReg(registryFile);
  const changes: { key: string; port: number }[] = [];
  const used = new Set<number>(Object.entries(reg.assigned).filter(([k]) => !k.startsWith(projectId + ':')).map(([, v]) => v));
  for (const key of portFields(m)) {
    const cur = m.user_config[key].default;
    const regKey = `${projectId}:${key}`;
    let port = typeof cur === 'number' ? cur : reg.assigned[regKey];
    if (!port || used.has(port) || !(await isPortFree(port))) port = await findFreePort(start, used);
    used.add(port);
    reg.assigned[regKey] = port;
    if (m.user_config[key].default !== port) changes.push({ key, port });
    m.user_config[key].default = port;
    if (m.user_config[key].min === undefined) m.user_config[key].min = 1024;
    if (m.user_config[key].max === undefined) m.user_config[key].max = 65535;
  }
  fs.mkdirSync(path.dirname(registryFile), { recursive: true });
  fs.writeFileSync(registryFile, JSON.stringify(reg, null, 2));
  return { manifest: m, changes };
}
