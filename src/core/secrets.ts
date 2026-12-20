import type { SecretFinding } from './types';
import { looksBinary } from './util';

interface Rule {
  id: string;
  re: RegExp;
  severity: 'high' | 'medium';
}

const RULES: Rule[] = [
  { id: 'Anthropic API key', re: /sk-ant-[A-Za-z0-9_-]{20,}/, severity: 'high' },
  { id: 'OpenAI API key', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/, severity: 'high' },
  { id: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/, severity: 'high' },
  { id: 'GitHub fine-grained token', re: /\bgithub_pat_[A-Za-z0-9_]{50,}\b/, severity: 'high' },
  { id: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/, severity: 'high' },
  { id: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/, severity: 'high' },
  { id: 'Slack webhook', re: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/, severity: 'high' },
  { id: 'Notion token', re: /\b(?:secret_[A-Za-z0-9]{40,}|ntn_[A-Za-z0-9]{30,})\b/, severity: 'high' },
  { id: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/, severity: 'high' },
  { id: 'Stripe key', re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/, severity: 'high' },
  { id: 'Private key block', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY-----/, severity: 'high' },
  { id: 'Discord webhook', re: /https:\/\/discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/, severity: 'high' },
  {
    id: 'Hard-coded credential',
    re: /(?:api[_-]?key|secret|token|passw(?:or)?d|auth)["']?\s*[:=]\s*["']([^"'\s]{12,})["']/i,
    severity: 'medium',
  },
];

const PLACEHOLDER = /(your|xxxx|example|changeme|placeholder|dummy|sample|<[^>]+>|\$\{|\{\{|process\.env|os\.environ|\*{3,}|0{6,}|test)/i;
const SECRET_FILE = /(^|\/)(\.env(\.[^/]*)?|id_rsa|id_ed25519|.*\.pem|.*\.p12|.*\.pfx|.*\.key|credentials\.json|service[-_]account.*\.json)$/i;
const SAFE_ENV = /\.(example|sample|template|dist)$/i;
const SKIP_DIR = /(^|\/)(node_modules|site-packages|lib\/python[^/]*|server\/lib|\.git)(\/|$)/;

export function redact(s: string): string {
  const t = s.trim();
  if (t.length <= 8) return '****';
  return `${t.slice(0, 4)}…${'*'.repeat(6)}(${t.length})`;
}

export function scanSecrets(files: { path: string; data: Uint8Array }[]): SecretFinding[] {
  const out: SecretFinding[] = [];
  for (const f of files) {
    if (SECRET_FILE.test(f.path) && !SAFE_ENV.test(f.path) && !/\.(pub|crt|cer)$/i.test(f.path)) {
      out.push({ file: f.path, line: 0, rule: 'Secret-like file included', preview: f.path, severity: 'high' });
      continue;
    }
    if (SKIP_DIR.test(f.path)) continue;
    if (f.data.length > 1_500_000 || looksBinary(f.data)) continue;
    const text = Buffer.from(f.data).toString('utf8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length > 2000) continue;
      for (const r of RULES) {
        const m = r.re.exec(line);
        if (!m) continue;
        const val = m[1] ?? m[0];
        if (PLACEHOLDER.test(val) || PLACEHOLDER.test(line.slice(Math.max(0, m.index - 20), m.index + m[0].length + 5)) && r.severity === 'medium') continue;
        out.push({ file: f.path, line: i + 1, rule: r.id, preview: redact(val), severity: r.severity });
        break;
      }
      if (out.length > 200) return out;
    }
  }
  return out;
}
