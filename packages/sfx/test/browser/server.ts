import { createServer, type Server } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Serves only the explicit browser/benchmark fixtures and built dist outputs.
const defaultRoot = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');

const ALLOWED_HTML = new Set([
  '/test/browser/fixture.html',
  '/bench/perf/fixture.html',
  '/bench/perf/variants.fixture.html',
]);

const ALLOWED_JS_DIST = /^\/dist\/[a-zA-Z0-9_./-]+\.js$/;
const ALLOWED_JS_VARIANT = /^\/\.perf-variants\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/[a-zA-Z0-9_./-]+\.js$/;

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
};

export function resolveFixturePath(requestPath: string, rootDir: string = defaultRoot): string | null {
  const pathname = requestPath === '/' ? '/test/browser/fixture.html' : requestPath;
  if (pathname.includes('..') || pathname.includes('\\') || pathname.includes('\0')) return null;

  let allowedBase: string;
  if (ALLOWED_HTML.has(pathname)) {
    allowedBase = rootDir;
  } else if (ALLOWED_JS_DIST.test(pathname)) {
    allowedBase = resolve(rootDir, 'dist');
  } else if (ALLOWED_JS_VARIANT.test(pathname)) {
    allowedBase = resolve(rootDir, '.perf-variants');
  } else {
    return null;
  }

  const file = resolve(rootDir, `.${pathname}`);
  if (!file.startsWith(allowedBase + sep)) return null;
  return file;
}

export function createFixtureServer(rootDir: string = defaultRoot): Server {
  const resolvedRoot = resolve(rootDir);
  return createServer(async (request, response) => {
    for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
      response.setHeader(header, value);
    }
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      const file = resolveFixturePath(pathname, resolvedRoot);
      if (!file) throw new Error('Not allowed');
      const [canonicalRoot, canonicalFile] = await Promise.all([realpath(resolvedRoot), realpath(file)]);
      if (!canonicalFile.startsWith(canonicalRoot + sep)) throw new Error('Outside root');
      response.setHeader('Content-Type', canonicalFile.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
      response.end(await readFile(canonicalFile));
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const raw = process.env.SFX_TEST_PORT ?? process.env.PORT;
  const port = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : 3908;
  const server = createFixtureServer().listen(port, '127.0.0.1', () => {
    const address = server.address();
    const bound = typeof address === 'object' && address ? address.port : port;
    console.log(`SFX test fixture server → http://127.0.0.1:${bound}/`);
  });
}
