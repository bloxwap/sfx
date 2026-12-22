import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { assetFingerprint, parseBunLock, parseJsonc } from '../scripts/asset-fingerprint.ts';
import { createFixtureServer, resolveFixturePath, SECURITY_HEADERS } from './browser/server.ts';

describe('safe JSONC lockfile parsing', () => {
  test('parses the repository bun.lock without dynamic code evaluation', async () => {
    const raw = await readFile(new URL('../../../bun.lock', import.meta.url), 'utf8');
    const lock = parseBunLock(raw);
    assert.ok(Object.hasOwn(lock.packages, 'esbuild'));
    assert.ok(Object.hasOwn(lock.packages, 'node-web-audio-api'));
  });

  test('supports comments, trailing commas, and comment-like string literals', () => {
    const sample = `{
      // line comment with , } ]
      "url": "https://example.com/a/*b*/c",
      "escaped": "quote \\" // still string \\\\",
      /* block comment
         spanning lines */
      "arr": [1, 2, /* trailing comment */ ],
      "packages": { "pkg": ["pkg@1.0.0",], // comment before close
      },
    }`;
    assert.deepEqual(parseJsonc(sample), {
      url: 'https://example.com/a/*b*/c',
      escaped: 'quote " // still string \\',
      arr: [1, 2],
      packages: { pkg: ['pkg@1.0.0'] },
    });
  });

  test('rejects and never executes JavaScript expressions in bun.lock', () => {
    const marker = '__SFX_SECURITY_TEST_LOCK_EVAL__';
    const g = globalThis as Record<string, unknown>;
    delete g[marker];

    const payloads = [
      // Bun parser-differential trailing comma-expression after root JSONC object
      `{"packages":{}}, (globalThis.${marker} = "executed", {"packages":{}})`,
      // IIFE inside property value
      `{"packages": (() => { globalThis.${marker} = "executed"; return {}; })()}`,
      // JS expression
      `{"packages": 1 + 1}`,
      // Unterminated block comment
      `{"packages": {} /* unterminated`,
      // Non-object / missing packages map
      `[]`,
      `{}`,
      `{"packages": []}`,
    ];

    try {
      for (const payload of payloads) {
        assert.throws(() => parseBunLock(payload), SyntaxError, `Expected SyntaxError for: ${payload}`);
        assert.equal(g[marker], undefined, `Payload executed JavaScript: ${payload}`);
      }

      // End-to-end check through assetFingerprint() with a poisoned lockfile buffer.
      const poisoned = Buffer.from(payloads[0]!, 'utf8');
      assert.throws(
        () => assetFingerprint('native', (url) => (url.pathname.endsWith('/bun.lock') ? poisoned : Buffer.from('stub'))),
        SyntaxError,
      );
      assert.equal(g[marker], undefined);
    } finally {
      delete g[marker];
    }
  });
});

describe('browser benchmark fixture and server hardening', () => {
  test('variants.fixture.html allowlists only /dist or /.perf-variants/<name>', async () => {
    const html = await readFile(new URL('../bench/perf/variants.fixture.html', import.meta.url), 'utf8');
    const match = html.match(/if \(!(\/\^.*?\$)\/\.test\(dist\)/);
    assert.ok(match, 'variants.fixture.html must validate ?dist against a strict allowlist regex');
    const allowlist = new RegExp(match[1]!.slice(1));

    for (const valid of ['/dist', '/.perf-variants/main', '/.perf-variants/v0.8.2', '/.perf-variants/opt_1-a']) {
      assert.equal(allowlist.test(valid) && !valid.includes('..'), true, `expected valid: ${valid}`);
    }
    for (const invalid of [
      'data:text/javascript,alert(1)//',
      'https://attacker.example',
      '//attacker.example',
      '/dist/../package.json',
      '/.perf-variants/..',
      '/.perf-variants/a/b',
      '/.perf-variants/.hidden',
      '/test/browser',
      '',
    ]) {
      assert.equal(allowlist.test(invalid) && !invalid.includes('..'), false, `expected rejected: ${invalid}`);
    }
  });

  test('resolveFixturePath restricts requests to explicit fixtures and JS outputs', () => {
    const root = '/tmp/sfx-pkg';
    assert.equal(resolveFixturePath('/', root), '/tmp/sfx-pkg/test/browser/fixture.html');
    assert.equal(resolveFixturePath('/test/browser/fixture.html', root), '/tmp/sfx-pkg/test/browser/fixture.html');
    assert.equal(resolveFixturePath('/bench/perf/fixture.html', root), '/tmp/sfx-pkg/bench/perf/fixture.html');
    assert.equal(resolveFixturePath('/bench/perf/variants.fixture.html', root), '/tmp/sfx-pkg/bench/perf/variants.fixture.html');
    assert.equal(resolveFixturePath('/dist/index.js', root), '/tmp/sfx-pkg/dist/index.js');
    assert.equal(resolveFixturePath('/dist/cli/index.js', root), '/tmp/sfx-pkg/dist/cli/index.js');
    assert.equal(resolveFixturePath('/.perf-variants/main/index.js', root), '/tmp/sfx-pkg/.perf-variants/main/index.js');

    for (const blocked of [
      '/package.json',
      '/.env',
      '/src/index.ts',
      '/test/browser/server.ts',
      '/dist/index.js.map',
      '/dist/../package.json',
      '/.perf-variants/../dist/index.js',
      '/.perf-variants/..hidden/index.js',
      '/dist\\index.js',
      '/dist/index.js\0.html',
    ]) {
      assert.equal(resolveFixturePath(blocked, root), null, `expected blocked: ${blocked}`);
    }
  });

  test('fixture HTTP server enforces allowlist, symlink containment, and security headers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sfx-server-test-'));
    const outside = await mkdtemp(join(tmpdir(), 'sfx-outside-'));
    const secretFile = join(outside, 'secret.js');
    await writeFile(secretFile, 'export const secret = 1;\n');
    await mkdir(join(dir, 'dist'), { recursive: true });
    await mkdir(join(dir, 'bench/perf'), { recursive: true });
    await writeFile(join(dir, 'package.json'), '{"private":true}\n');
    await writeFile(join(dir, 'dist/index.js'), 'export const ok = true;\n');
    await writeFile(join(dir, 'bench/perf/variants.fixture.html'), '<!doctype html><title>ok</title>\n');
    await symlink(secretFile, join(dir, 'dist/escape.js'));

    const server = createFixtureServer(dir);
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      const okHtml = await fetch(`${base}/bench/perf/variants.fixture.html`);
      assert.equal(okHtml.status, 200);
      assert.equal(okHtml.headers.get('x-frame-options'), SECURITY_HEADERS['X-Frame-Options']);
      assert.equal(okHtml.headers.get('x-content-type-options'), SECURITY_HEADERS['X-Content-Type-Options']);
      assert.equal(okHtml.headers.get('content-security-policy'), SECURITY_HEADERS['Content-Security-Policy']);

      const okJs = await fetch(`${base}/dist/index.js`);
      assert.equal(okJs.status, 200);
      assert.match(okJs.headers.get('content-type') ?? '', /^text\/javascript/);

      for (const path of ['/package.json', '/dist/escape.js', '/dist/../package.json', '/%2e%2e/package.json']) {
        const res = await fetch(`${base}${path}`);
        assert.equal(res.status, 404, `expected 404 for ${path}`);
        assert.equal(res.headers.get('x-frame-options'), 'DENY');
      }
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      await rm(dir, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});
