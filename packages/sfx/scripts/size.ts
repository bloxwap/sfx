// Bundle-size budget: bundles the published entry the way an app bundler would (minified, ESM),
// then gzips and brotli-compresses it. Fails when the gzipped size exceeds the budget.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';

// The full API includes bounded rendering, rollback, shared preference ownership, binding leases, and defensive guards.
// Keep a measured 8.375 KiB ceiling for these correctness guarantees; play-only consumers tree-shake the rest.
export const BUDGET_GZIP = 8576;

const entries: [label: string, contents: string, external?: string[]][] = [
  ['full bundle', `export * from './dist/index.js';`],
  ['play() only', `export { play } from './dist/index.js';`],
  ['bind() only', `export { bind } from './dist/index.js';`],
  ['native full', `export * from './dist/native.js';`],
  ['native play', `export { play } from './dist/native.js';`],
  ['react full', `export * from './dist/react.js';`, ['react']],
  ['react sound', `export { useSound } from './dist/react.js';`, ['react']],
  ['rn full', `export * from './dist/react.native.js';`, ['react']],
  ['rn sound', `export { useSound } from './dist/react.native.js';`, ['react']],
];

export interface SizeCheckOptions {
  budgetGzip?: number;
  resolveDir?: string;
  log?: (message: string) => void;
  error?: (message: string) => void;
}

export async function checkSizes(options: SizeCheckOptions = {}): Promise<boolean> {
  const {
    budgetGzip = BUDGET_GZIP,
    resolveDir = fileURLToPath(new URL('..', import.meta.url)),
    log = console.log,
    error = console.error,
  } = options;
  const results = await Promise.all(entries.map(async ([label, contents, external]) => {
    const result = await build({
      stdin: { contents, resolveDir, loader: 'js' },
      bundle: true, minify: true, format: 'esm', write: false, treeShaking: true, target: 'es2022',
      ...(external ? { external } : {}),
    });
    const code = result.outputFiles[0].contents;
    const gzip = gzipSync(code, { level: 9 }).length;
    const brotli = brotliCompressSync(code).length;
    return { label, min: code.length, gzip, brotli };
  }));
  let failed = false;
  for (const { label, min, gzip, brotli } of results) {
    log(`${label.padEnd(12)} ${String(min).padStart(6)} B min  ${String(gzip).padStart(5)} B gzip  ${String(brotli).padStart(5)} B brotli`);
    if (label === 'full bundle' && gzip > budgetGzip) {
      error(`::error::full bundle is ${gzip} B gzipped, over the ${budgetGzip} B budget`);
      failed = true;
    }
  }
  return !failed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const budgetGzip = process.env.SFX_BUDGET_GZIP ? Number(process.env.SFX_BUDGET_GZIP) : BUDGET_GZIP;
  if (!(await checkSizes({ budgetGzip }))) process.exit(1);
}
