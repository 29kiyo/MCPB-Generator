import * as fs from 'node:fs';
import * as path from 'node:path';

// 署名まわりのライブラリは重いので、使うときまで読み込まない (アプリの起動を速くするため)
const forgeLib = () => require('node-forge') as typeof import('node-forge');
const mcpbNode = () => require('@anthropic-ai/mcpb/node') as typeof import('@anthropic-ai/mcpb/node');

export function generateSelfSignedCert(dir: string, commonName: string, years = 3): { cert: string; key: string } {
  const forge = forgeLib();
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01' + forge.util.bytesToHex(forge.random.getBytesSync(8));
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + years);
  const attrs = [
    { name: 'commonName', value: commonName },
    { name: 'organizationName', value: commonName },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true },
    { name: 'extKeyUsage', codeSigning: true },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  fs.mkdirSync(dir, { recursive: true });
  const certPath = path.join(dir, 'signing-cert.pem');
  const keyPath = path.join(dir, 'signing-key.pem');
  fs.writeFileSync(certPath, forge.pki.certificateToPem(cert));
  fs.writeFileSync(keyPath, forge.pki.privateKeyToPem(keys.privateKey), { mode: 0o600 });
  return { cert: certPath, key: keyPath };
}

export function signFile(mcpbPath: string, cert: string, key: string, intermediates?: string[]) {
  mcpbNode().signMcpbFile(mcpbPath, cert, key, intermediates);
}

/**
 * mcpb 標準の検証は「OS が信頼する証明書」のみ署名済み扱いにし、それ以外は unsigned を返す。
 * 自己署名など署名ブロックがあるのに未信頼のケースは untrusted として区別する。
 */
export async function verifyFile(mcpbPath: string): Promise<{ status: string; [k: string]: any }> {
  const { extractSignatureBlock, verifyMcpbFile } = mcpbNode();
  const r: any = await verifyMcpbFile(mcpbPath);
  if (r.status !== 'unsigned') return r;
  const { pkcs7Signature } = extractSignatureBlock(fs.readFileSync(mcpbPath));
  if (!pkcs7Signature) return r;
  let publisher: string | undefined;
  try {
    const forge = forgeLib();
    const p7: any = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(pkcs7Signature.toString('binary')));
    publisher = p7.certificates?.[0]?.subject?.getField('CN')?.value;
  } catch {
    /* ignore */
  }
  return { status: 'untrusted', publisher };
}
