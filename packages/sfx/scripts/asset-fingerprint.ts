import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Invalidate baked audio when any renderer, encoder, recipe or build dependency changes. */
export function assetFingerprint(
  target: 'native' | 'hig',
  read: (url: URL) => Buffer = readFileSync,
): string {
  const inputs = ['src/engine.ts', 'src/recipes.ts', 'src/wav.ts', 'scripts/asset-fingerprint.ts',
    ...(target === 'native' ? ['scripts/bake-native.ts'] : ['src/cli/index.ts', 'src/semantic.ts', 'scripts/export-approved.ts'])];
  const hash = createHash('sha256');
  const lock = read(new URL('../../../bun.lock', import.meta.url));
  hash.update('bun.lock\0').update(lock);
  for (const path of inputs) hash.update(path).update('\0').update(read(new URL(`../${path}`, import.meta.url))).update('\0');
  const bunLock = new Function(`return (${lock.toString('utf8')})`)() as { packages: Record<string, unknown> };
  for (const name of ['esbuild', 'playwright-core', 'node-web-audio-api']) {
    hash.update(name).update(JSON.stringify(bunLock.packages[name] ?? null));
  }
  return hash.digest('hex');
}
