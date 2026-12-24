import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * Pure-data JSONC parser (comments + trailing commas, strictly parsed via JSON.parse).
 * Rejects JavaScript expressions, trailing tokens after the root value, and unterminated comments.
 */
export function parseJsonc<T = unknown>(source: string): T {
  const len = source.length;
  let out = '';
  let i = 0;

  const skipTrivia = (pos: number): number => {
    let j = pos;
    while (j < len) {
      const ch = source[j]!;
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        j++;
        continue;
      }
      if (ch === '/' && source[j + 1] === '/') {
        j += 2;
        while (j < len && source[j] !== '\n' && source[j] !== '\r') j++;
        continue;
      }
      if (ch === '/' && source[j + 1] === '*') {
        const end = source.indexOf('*/', j + 2);
        if (end === -1) throw new SyntaxError('Unterminated block comment in JSONC');
        j = end + 2;
        continue;
      }
      break;
    }
    return j;
  };

  while (i < len) {
    const ch = source[i]!;
    if (ch === '"') {
      let j = i + 1;
      while (j < len) {
        const c = source[j]!;
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === '"') {
          j++;
          break;
        }
        j++;
      }
      out += source.slice(i, j);
      i = j;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < len && source[i] !== '\n' && source[i] !== '\r') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end === -1) throw new SyntaxError('Unterminated block comment in JSONC');
      out += ' ';
      i = end + 2;
      continue;
    }
    if (ch === ',') {
      const next = skipTrivia(i + 1);
      if (next < len && (source[next] === '}' || source[next] === ']')) {
        i++;
        continue;
      }
    }
    out += ch;
    i++;
  }

  return JSON.parse(out) as T;
}

/** Parse bun.lock as strict JSONC data and validate its top-level packages map. */
export function parseBunLock(source: string): { packages: Record<string, unknown> } {
  const parsed = parseJsonc<unknown>(source);
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !Object.hasOwn(parsed, 'packages')
  ) {
    throw new SyntaxError('Invalid bun.lock structure');
  }
  const packages = (parsed as { packages: unknown }).packages;
  if (!packages || typeof packages !== 'object' || Array.isArray(packages)) {
    throw new SyntaxError('Invalid bun.lock packages map');
  }
  return { packages: packages as Record<string, unknown> };
}

/** Invalidate baked audio when any renderer, encoder, recipe or build dependency changes. */
export function assetFingerprint(
  target: 'native' | 'hig',
  read: (url: URL) => Buffer = readFileSync,
): string {
  const inputs = ['src/engine.ts', 'src/catalog.ts', 'src/validate.ts', 'src/recipes.ts', 'src/wav.ts', 'scripts/asset-fingerprint.ts',
    ...(target === 'native' ? ['scripts/bake-native.ts'] : ['src/cli/index.ts', 'src/semantic.ts', 'scripts/export-approved.ts'])];
  const hash = createHash('sha256');
  const lock = read(new URL('../../../bun.lock', import.meta.url));
  hash.update('bun.lock\0').update(lock);
  for (const path of inputs) hash.update(path).update('\0').update(read(new URL(`../${path}`, import.meta.url))).update('\0');
  const bunLock = parseBunLock(lock.toString('utf8'));
  for (const name of ['esbuild', 'playwright-core', 'node-web-audio-api']) {
    const entry = Object.hasOwn(bunLock.packages, name) ? bunLock.packages[name] : null;
    hash.update(name).update(JSON.stringify(entry ?? null));
  }
  return hash.digest('hex');
}
