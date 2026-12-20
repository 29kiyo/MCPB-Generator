'use strict';
// 動作確認用サンプル: 依存ゼロの MCP (stdio) サーバー
const GREETING = process.env.GREETING || 'Hello';
const tools = [
  { name: 'greet', description: '名前を受け取って挨拶を返します', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  { name: 'add', description: '2 つの数を足します', inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] } },
];
function send(o) { process.stdout.write(JSON.stringify(o) + '\n'); }
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    const m = JSON.parse(line);
    if (m.id === undefined) continue;
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: (m.params && m.params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'hello-mcpb', version: '0.1.0' } } });
    else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools } });
    else if (m.method === 'tools/call') {
      const a = m.params.arguments || {};
      const text = m.params.name === 'greet' ? GREETING + ', ' + a.name + '!' : m.params.name === 'add' ? String(Number(a.a) + Number(a.b)) : 'unknown tool';
      send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text }] } });
    } else if (m.method === 'ping') send({ jsonrpc: '2.0', id: m.id, result: {} });
    else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'method not found' } });
  }
});
console.error('[hello-mcpb] started');
