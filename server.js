// ============================================================================
// XCM STORE — Pure Node.js HTTP Server (Zero Express, Zero TypeScript)
// Serves /api/* via persistent server-side storage + static HTML5/CSS3/JS files.
// ============================================================================

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HostingStorageAdapter } from './lib/storage-adapter.js';
import { JsonDatabaseStore } from './lib/db-store.js';
import { handleApiRequest } from './lib/api-router.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const BLOCKED_STATIC_PREFIXES = [
  'storage/',
  'lib/',
  'data/',
  'scripts/',
  'node_modules/',
  '.git/',
  '.env',
];

const storage = new HostingStorageAdapter();
const jsonDb = new JsonDatabaseStore(storage);

async function boot() {
  await storage.init();
  await jsonDb.init();

  const server = http.createServer(async (req, res) => {
    const reqUrl = req.url || '/';
    if (reqUrl.startsWith('/api/')) {
      await handleApiRequest(req, res, { storage, jsonDb });
      return;
    }

    const urlPath = decodeURIComponent(reqUrl.split('?')[0]);
    let relativePath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');

    // Never expose internal backend data, storage directories, or env files statically
    if (BLOCKED_STATIC_PREFIXES.some((prefix) => relativePath === prefix || relativePath.startsWith(prefix))) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    let targetPath = path.resolve(ROOT_DIR, relativePath);
    if (!targetPath.startsWith(ROOT_DIR + path.sep) && targetPath !== ROOT_DIR) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    if (fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory()) {
      targetPath = path.join(targetPath, 'index.html');
    }

    if (!fs.existsSync(targetPath)) {
      const htmlCandidate = targetPath + '.html';
      if (fs.existsSync(htmlCandidate) && fs.statSync(htmlCandidate).isFile()) {
        targetPath = htmlCandidate;
      } else {
        targetPath = path.join(ROOT_DIR, 'index.html');
      }
    }

    const ext = path.extname(targetPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(targetPath, (err, content) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal server error');
        return;
      }
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(content);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `XCM Store running on http://0.0.0.0:${PORT} (Storage driver: ${storage.driver}, writable: ${storage.persistenceVerified})`
    );
  });
}

boot().catch((err) => {
  console.error('Failed to boot XCM Store server:', err);
  process.exit(1);
});
