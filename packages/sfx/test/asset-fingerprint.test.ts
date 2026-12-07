import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetFingerprint } from '../scripts/asset-fingerprint.ts';

test('assetFingerprint returns deterministic 64-hex hashes distinct per target', () => {
  const nativeA = assetFingerprint('native');
  const nativeB = assetFingerprint('native');
  const hig = assetFingerprint('hig');
  assert.match(nativeA, /^[0-9a-f]{64}$/);
  assert.match(hig, /^[0-9a-f]{64}$/);
  assert.equal(nativeA, nativeB);
  assert.notEqual(nativeA, hig);
});

test('assetFingerprint falls back to null for missing lockfile entries and reacts to input changes', () => {
  const makeReader = (lock: string, override = '') => (url: URL): Buffer => {
    if (url.pathname.endsWith('/bun.lock')) return Buffer.from(lock, 'utf8');
    if (override && url.pathname.endsWith('/src/wav.ts')) return Buffer.from(override, 'utf8');
    return Buffer.from(`content:${url.pathname}`, 'utf8');
  };
  const missing = assetFingerprint('native', makeReader('{ packages: { esbuild: ["esbuild@1.0.0"] } }'));
  const present = assetFingerprint('native', makeReader('{ packages: { esbuild: ["esbuild@1.0.0"], "playwright-core": ["p@1"], "node-web-audio-api": ["n@1"] } }'));
  const changed = assetFingerprint('native', makeReader('{ packages: { esbuild: ["esbuild@1.0.0"] } }', 'modified'));
  const higMissing = assetFingerprint('hig', makeReader('{ packages: {} }'));
  assert.match(missing, /^[0-9a-f]{64}$/);
  assert.notEqual(missing, present);
  assert.notEqual(missing, changed);
  assert.notEqual(missing, higMissing);
});
