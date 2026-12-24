// Serves the static export under its base path, the way GitHub Pages will.
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, join, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = await realpath(fileURLToPath(new URL('../out/', import.meta.url)).replace(/\/$/, ''));
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
try { await stat(join(root, 'index.html')); } catch { throw new Error('Build the docs first with npm run docs:build.'); }
const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };
const securityHeaders = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' };
const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    if (basePath && path === '/') { response.writeHead(302, { ...securityHeaders, Location: `${basePath}/` }); response.end(); return; }
    if (basePath && path !== basePath && !path.startsWith(`${basePath}/`)) throw new Error('Not found');
    let file = resolve(root, `.${path.slice(basePath.length) || '/'}`);
    if (file !== root && !file.startsWith(root + sep)) throw new Error('Not found');
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const canonicalFile = await realpath(file);
    if (!canonicalFile.startsWith(root + sep)) throw new Error('Not found');
    const content = await readFile(canonicalFile);
    response.writeHead(200, { ...securityHeaders, 'Content-Type': mime[extname(canonicalFile)] ?? 'application/octet-stream' });
    response.end(content);
  } catch {
    response.writeHead(404, { ...securityHeaders, 'Content-Type': 'text/html; charset=utf-8' });
    response.end(await readFile(join(root, '404.html')));
  }
});
const port = Number(process.env.PORT ?? 3903);
server.listen(port, '127.0.0.1', () => {
  const address = server.address();
  const bound = typeof address === 'object' && address ? address.port : port;
  console.log(`Static docs preview → http://localhost:${bound}${basePath}/`);
});
