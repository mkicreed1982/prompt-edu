import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

/**
 * Zero-dependency static HTTP server for Google AI Studio Build & Cloud Run.
 *
 * Guarantees:
 * - Zero outbound network calls (no Gemini API, no TypeSafe API, no external APIs).
 * - Reads NO API keys or secrets.
 * - Binds 0.0.0.0 on process.env.PORT || 3000 (compatible with both AI Studio Build
 *   preview on port 3000 and Cloud Run production PORT injection).
 * - Serves 100% complete verbatim materials from ./public/materials and ./public/downloads.
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.prompt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.prompt', '.md', '.txt', '.svg']);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

async function serveFile(req, res, filePath, method) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=3600';

  const rawBody = await fs.readFile(filePath);
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const useGzip =
    COMPRESSIBLE_EXTS.has(ext) && rawBody.length >= 1024 && acceptEncoding.includes('gzip');

  const body = useGzip ? gzipSync(rawBody) : rawBody;
  const headers = {
    ...SECURITY_HEADERS,
    'Content-Type': contentType,
    'Content-Length': body.length,
    'Cache-Control': cacheControl,
  };
  if (useGzip) {
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  if (ext === '.zip') {
    headers['Content-Disposition'] = `attachment; filename="${path.basename(filePath)}"`;
  }

  res.writeHead(200, headers);
  res.end(method === 'HEAD' ? undefined : body);
}

const server = http.createServer(async (req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let pathname;
  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (pathname === '/healthz') {
    const payload = Buffer.from(JSON.stringify({ ok: true, mode: 'static', apiCalls: false }));
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': payload.length,
      'Cache-Control': 'no-store',
    });
    res.end(method === 'HEAD' ? undefined : payload);
    return;
  }

  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, relativePath);

  if (resolved !== PUBLIC_DIR && !resolved.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(resolved);
    if (stat.isFile()) {
      await serveFile(req, res, resolved, method);
      return;
    }
    if (stat.isDirectory()) {
      const nestedIndex = path.join(resolved, 'index.html');
      const nestedStat = await fs.stat(nestedIndex);
      if (nestedStat.isFile()) {
        await serveFile(req, res, nestedIndex, method);
        return;
      }
    }
  } catch {
    // Fall through to 404 or index.html fallback below
  }

  // Serve index.html only for extensionless page routes; return clean 404 for missing assets/APIs
  if (!path.extname(pathname) && !pathname.startsWith('/api/')) {
    try {
      await serveFile(req, res, path.join(PUBLIC_DIR, 'index.html'), method);
      return;
    } catch {
      // fall through
    }
  }

  res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`Static site listening on http://${HOST}:${PORT} (zero external API calls)`);
});
