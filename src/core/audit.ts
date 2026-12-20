import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Lang } from './types';
import { exists, pick, readJson, readText, rmrf, run, which } from './util';
import { findPython } from './bundler';

export interface AuditResult {
  tool: string;
  ok: boolean;
  counts: Record<string, number>;
  items: { name: string; severity: string; detail?: string }[];
  note?: string;
}

export async function auditDependencies(root: string, lang: Lang = 'ja'): Promise<AuditResult[]> {
  const L = pick(lang);
  const results: AuditResult[] = [];

  if (exists(path.join(root, 'package.json'))) {
    const res: AuditResult = { tool: 'npm audit', ok: false, counts: {}, items: [] };
    results.push(res);
    if (!which('npm')) {
      res.note = L('npm が見つかりません', 'npm not found');
    } else {
      let cwd = root;
      let tmp: string | null = null;
      if (!exists(path.join(root, 'package-lock.json'))) {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcpbgen-audit-'));
        fs.copyFileSync(path.join(root, 'package.json'), path.join(tmp, 'package.json'));
        const g = await run('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: tmp, timeoutMs: 120_000 });
        if (g.code !== 0) res.note = L('ロックファイルの生成に失敗したため、結果が不完全な可能性があります', 'Could not generate a lockfile; results may be incomplete');
        cwd = tmp;
      }
      const r = await run('npm', ['audit', '--omit=dev', '--json'], { cwd, timeoutMs: 120_000 });
      if (tmp) rmrf(tmp);
      try {
        const j = JSON.parse(r.stdout);
        const meta = j?.metadata?.vulnerabilities ?? {};
        res.counts = { critical: meta.critical ?? 0, high: meta.high ?? 0, moderate: meta.moderate ?? 0, low: meta.low ?? 0 };
        for (const v of Object.values<any>(j?.vulnerabilities ?? {})) {
          const via = (v.via ?? []).map((x: any) => (typeof x === 'string' ? x : x.title)).filter(Boolean).slice(0, 2).join(' / ');
          res.items.push({ name: v.name, severity: v.severity, detail: via });
        }
        res.items.sort((a, b) => order(b.severity) - order(a.severity));
        res.ok = true;
        if (j?.error?.summary) {
          res.ok = false;
          res.note = String(j.error.summary);
        }
      } catch {
        res.note = (r.stderr || r.error || L('npm audit の結果を解析できませんでした (オフラインの可能性)', 'Could not parse npm audit output (offline?)')).slice(0, 300);
      }
    }
  }

  const req = path.join(root, 'requirements.txt');
  if (exists(req)) {
    const res: AuditResult = { tool: 'pip-audit', ok: false, counts: {}, items: [] };
    results.push(res);
    let r = which('pip-audit') ? await run('pip-audit', ['-r', req, '-f', 'json', '--progress-spinner', 'off'], { timeoutMs: 180_000 }) : null;
    if (!r) {
      const py = await findPython();
      if (py) {
        const probe = await run(py[0], [...py.slice(1), '-m', 'pip_audit', '--version'], { timeoutMs: 20_000 });
        if (probe.code === 0) r = await run(py[0], [...py.slice(1), '-m', 'pip_audit', '-r', req, '-f', 'json', '--progress-spinner', 'off'], { timeoutMs: 180_000 });
      }
    }
    if (!r) {
      res.note = L('pip-audit が未インストールです (pip install pip-audit)', 'pip-audit is not installed (pip install pip-audit)');
    } else {
      try {
        const j = JSON.parse(r.stdout);
        const deps: any[] = Array.isArray(j) ? j : j.dependencies ?? [];
        let n = 0;
        for (const d of deps) {
          for (const v of d.vulns ?? []) {
            n++;
            res.items.push({ name: `${d.name} ${d.version}`, severity: 'unknown', detail: `${v.id}${v.fix_versions?.length ? ' → ' + v.fix_versions.join(', ') : ''}` });
          }
        }
        res.counts = { vulnerabilities: n };
        res.ok = true;
      } catch {
        res.note = (r.stderr || r.error || '').slice(0, 300);
      }
    }
  }
  if (!results.length) results.push({ tool: '-', ok: true, counts: {}, items: [], note: L('監査対象の依存定義 (package.json / requirements.txt) がありません', 'No dependency manifest to audit') });
  return results;
}

const order = (s: string) => ({ critical: 4, high: 3, moderate: 2, low: 1 } as Record<string, number>)[s] ?? 0;

export interface LicenseInfo {
  name: string;
  version: string;
  license: string;
}
export interface LicenseReport {
  total: number;
  byLicense: Record<string, number>;
  copyleft: LicenseInfo[];
  unknown: LicenseInfo[];
  packages: LicenseInfo[];
}

const COPYLEFT = /\b(A?GPL|LGPL|SSPL|EUPL|OSL|CPAL|CC-BY-SA)/i;

function nodeLicense(pkg: any): string {
  const l = pkg?.license ?? pkg?.licenses;
  if (!l) return '';
  if (typeof l === 'string') return l;
  if (Array.isArray(l)) return l.map((x) => (typeof x === 'string' ? x : x?.type)).filter(Boolean).join(' OR ');
  return l.type ?? '';
}

export function licenseReport(root: string): LicenseReport {
  const packages: LicenseInfo[] = [];
  const nm = path.join(root, 'node_modules');
  if (exists(nm)) {
    const visit = (dir: string) => {
      let names: string[] = [];
      try {
        names = fs.readdirSync(dir);
      } catch {
        return;
      }
      for (const n of names) {
        if (n.startsWith('.')) continue;
        const p = path.join(dir, n);
        if (n.startsWith('@')) {
          visit(p);
          continue;
        }
        const pkg = readJson<any>(path.join(p, 'package.json'));
        if (pkg) packages.push({ name: pkg.name ?? n, version: pkg.version ?? '', license: nodeLicense(pkg) });
      }
    };
    visit(nm);
  }
  for (const lib of [path.join(root, 'server', 'lib'), path.join(root, 'lib')]) {
    if (!exists(lib)) continue;
    let names: string[] = [];
    try {
      names = fs.readdirSync(lib).filter((n) => n.endsWith('.dist-info'));
    } catch {
      /* ignore */
    }
    for (const di of names) {
      const meta = readText(path.join(lib, di, 'METADATA'), 500_000) ?? '';
      const name = /^Name:\s*(.+)$/m.exec(meta)?.[1]?.trim() ?? di.replace(/-[\d.]+\.dist-info$/, '');
      const version = /^Version:\s*(.+)$/m.exec(meta)?.[1]?.trim() ?? '';
      let license = /^License-Expression:\s*(.+)$/m.exec(meta)?.[1]?.trim() ?? '';
      if (!license) {
        const cls = [...meta.matchAll(/^Classifier:\s*License\s*::\s*(?:OSI Approved\s*::\s*)?(.+)$/gm)].map((m) => m[1].trim());
        license = cls.join(' OR ');
      }
      if (!license) {
        const l = /^License:\s*(.+)$/m.exec(meta)?.[1]?.trim() ?? '';
        license = l.length < 60 ? l : '';
      }
      packages.push({ name, version, license });
    }
  }
  const byLicense: Record<string, number> = {};
  for (const p of packages) byLicense[p.license || 'UNKNOWN'] = (byLicense[p.license || 'UNKNOWN'] ?? 0) + 1;
  return {
    total: packages.length,
    byLicense,
    copyleft: packages.filter((p) => COPYLEFT.test(p.license)),
    unknown: packages.filter((p) => !p.license || /^(UNKNOWN|SEE LICENSE)/i.test(p.license)),
    packages: packages.sort((a, b) => a.name.localeCompare(b.name)),
  };
}
