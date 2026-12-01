// ============================================================================
// XCM STORE — Netlify Serverless Function Adapter for Persistent Cloud Storage
// Routes /api/* requests to the shared JavaScript API router using Netlify Blobs
// or S3-compatible remote storage (because Netlify's local disk is ephemeral).
// ============================================================================

import { Readable } from 'node:stream';
import { HostingStorageAdapter } from '../../lib/storage-adapter.js';
import { JsonDatabaseStore } from '../../lib/db-store.js';
import { handleApiRequest } from '../../lib/api-router.js';

if (!process.env.STORAGE_DRIVER) {
  process.env.STORAGE_DRIVER = 'netlify-blobs';
}

let bootPromise = null;
const storage = new HostingStorageAdapter();
const jsonDb = new JsonDatabaseStore(storage);

async function ensureReady() {
  if (!bootPromise) {
    bootPromise = (async () => {
      await storage.init();
      await jsonDb.init();
    })();
  }
  return bootPromise;
}

export default async (request) => {
  await ensureReady();

  const urlObj = new URL(request.url);
  const bodyBuf =
    request.method !== 'GET' && request.method !== 'HEAD'
      ? Buffer.from(await request.arrayBuffer())
      : null;

  const mockReq = bodyBuf ? Readable.from([bodyBuf]) : Readable.from([]);
  mockReq.method = request.method;
  mockReq.url = urlObj.pathname + urlObj.search;
  mockReq.headers = Object.fromEntries(request.headers.entries());

  let statusCode = 200;
  const responseHeaders = {};
  const chunks = [];

  return await new Promise((resolve) => {
    const mockRes = {
      setHeader(k, v) {
        responseHeaders[k] = v;
      },
      writeHead(code, headers = {}) {
        statusCode = code;
        Object.assign(responseHeaders, headers);
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        resolve(
          new Response(Buffer.concat(chunks), {
            status: statusCode,
            headers: responseHeaders,
          })
        );
      },
    };

    handleApiRequest(mockReq, mockRes, { storage, jsonDb });
  });
};
