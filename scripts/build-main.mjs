import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * sourcemap: 開発時 (npm run dev) は true。配布用は false にして、サイズを小さく・読み込みを速くする
 */
export async function buildMain({ sourcemap = false } = {}) {
  const common = {
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    sourcemap,
    minifyWhitespace: !sourcemap,
    minifySyntax: !sourcemap,
    external: ['electron', 'esbuild'],
    logLevel: 'info',
    absWorkingDir: root,
    // mcpb 内の ESM 専用コードが import.meta を使っても壊れないようにする
    define: { 'import.meta.url': '__importMetaUrl' },
    banner: { js: 'const __importMetaUrl = require("url").pathToFileURL(__filename).href;' },
  };
  await Promise.all([
    build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.js' }),
    build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist/main/preload.js', banner: {}, define: {} }),
    build({ ...common, entryPoints: ['src/cli.ts'], outfile: 'dist/cli/cli.js' }),
    build({ ...common, entryPoints: ['src/core/index.ts'], outfile: 'dist/core/index.js' }),
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildMain({ sourcemap: process.argv.includes('--sourcemap') }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
