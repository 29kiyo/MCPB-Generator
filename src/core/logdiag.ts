/** Claude Desktop の mcp-server-<名前>.log から原因の手がかりを拾う */
export interface LogDiag { commands: string[]; errors: string[]; causes: string[] }
export function diagnoseLog(text: string, lang: 'ja' | 'en' = 'ja'): LogDiag {
  const lines = text.split(/\r?\n/).slice(-2000);
  const pick = (re: RegExp) => lines.filter((l) => re.test(l)).slice(-5).map((l) => l.slice(0, 300));
  const rules: [RegExp, string, string][] = [
    [/ENOENT|not recognized|Cannot find module|MODULE_NOT_FOUND/i, 'コマンドかファイルが見つかりません。パスと配布先の導入状況を確認してください', 'Command or file not found'],
    [/transport closed unexpectedly|process exiting early/i, 'サーバーが途中で終了しました。起動コマンドと直前の stderr を確認してください', 'Server exited early'],
    [/timed out|timeout/i, '応答が時間内にありません', 'Timed out'],
    [/EADDRINUSE/i, 'ポートが使用中です', 'Port in use'],
    [/EACCES|EPERM|Access is denied/i, '権限がありません', 'Permission denied'],
    [/Era probe verdict: legacy/i, '旧方式 (initialize) に切り替わりました。これだけでは異常ではありません', 'Fell back to legacy; not an error by itself'],
  ];
  return {
    commands: pick(/Using MCP server command|Using built-in Node/i),
    errors: pick(/\[error\]|Error:|ENOENT|closed unexpectedly/i),
    causes: rules.filter(([re]) => lines.some((l) => re.test(l))).map((r) => (lang === 'ja' ? r[1] : r[2])),
  };
}
