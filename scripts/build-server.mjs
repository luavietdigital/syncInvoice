import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const outDir = path.resolve(rootDir, 'dist-server');

fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.resolve(rootDir, 'server.ts')],
  outfile: path.resolve(outDir, 'server.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  minify: true,
  sourcemap: false,
  external: ['vite'],
  banner: {
    js: 'const __importMetaUrl = require("url").pathToFileURL(__filename).href;',
  },
  define: {
    'import.meta.url': '__importMetaUrl',
  },
});

const stat = fs.statSync(path.resolve(outDir, 'server.cjs'));
console.log(
  `Built dist-server/server.cjs (${Math.round(stat.size / 1024)} KB) for Desktop packaging.`
);
