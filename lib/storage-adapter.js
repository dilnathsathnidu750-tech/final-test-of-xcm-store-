// ============================================================================
// XCM STORE — Persistent Hosting File Storage Adapter (Pure JavaScript)
// Supports:
//   1. "local": Persistent server-side filesystem (STORAGE_ROOT/uploads/...)
//   2. "s3": S3-compatible object storage (Cloudflare R2 / AWS S3 / B2)
//   3. "netlify-blobs": Netlify Blobs store for Netlify Functions deployments
// Never stores permanent files in /tmp and never exposes server paths.
// ============================================================================

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const FILE_RULES = Object.freeze({
  'product-images': {
    dir: 'product-images',
    visibility: 'public',
    maxBytes: 5 * 1024 * 1024,
    allowedMimes: new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
    allowedExts: new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']),
  },
  videos: {
    dir: 'videos',
    visibility: 'public',
    maxBytes: 50 * 1024 * 1024,
    allowedMimes: new Set(['video/mp4', 'video/webm', 'video/ogg']),
    allowedExts: new Set(['mp4', 'webm', 'ogv', 'ogg']),
  },
  'payment-slips': {
    dir: 'payment-slips',
    visibility: 'private',
    maxBytes: 5 * 1024 * 1024,
    allowedMimes: new Set(['image/png', 'image/jpeg', 'image/webp']),
    allowedExts: new Set(['png', 'jpg', 'jpeg', 'webp']),
  },
  attachments: {
    dir: 'attachments',
    visibility: 'private',
    maxBytes: 15 * 1024 * 1024,
    allowedMimes: new Set([
      'application/pdf',
      'text/plain',
      'application/zip',
      'application/x-zip-compressed',
      'image/png',
      'image/jpeg',
      'image/webp',
    ]),
    allowedExts: new Set(['pdf', 'txt', 'zip', 'png', 'jpg', 'jpeg', 'webp']),
  },
});

export function getStorageDriverName() {
  const raw = String(process.env.STORAGE_DRIVER || 'local').trim().toLowerCase();
  if (raw === 's3' || raw === 'netlify-blobs') return raw;
  return 'local';
}

export function resolveStorageRoot() {
  const configured = String(process.env.STORAGE_ROOT || '').trim();
  const base = configured
    ? path.resolve(configured)
    : path.resolve(process.cwd(), 'storage');
  // Never permit /tmp as persistent storage root
  if (base === '/tmp' || base.startsWith('/tmp' + path.sep)) {
    throw new Error('Temporary directory /tmp is prohibited for permanent file storage.');
  }
  return base;
}

export function verifyMagicBytes(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;

  if (mimeType === 'image/png') {
    return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/gif') {
    const hdr = buffer.subarray(0, 6).toString('ascii');
    return hdr === 'GIF87a' || hdr === 'GIF89a';
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mimeType === 'application/pdf') {
    return buffer.subarray(0, 4).toString('ascii') === '%PDF';
  }
  if (mimeType === 'application/zip' || mimeType === 'application/x-zip-compressed') {
    return buffer[0] === 0x50 && buffer[1] === 0x4b;
  }
  if (mimeType === 'video/mp4') {
    return buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (mimeType === 'video/webm') {
    return buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  }
  if (mimeType === 'video/ogg') {
    return buffer.subarray(0, 4).toString('ascii') === 'OggS';
  }
  if (mimeType === 'text/plain') {
    // Reject obvious HTML/script payloads disguised as text/plain
    const head = buffer.subarray(0, 512).toString('utf8').toLowerCase();
    return !head.includes('<script') && !head.includes('<!doctype html') && !head.includes('<html');
  }
  return false;
}

export function validateUploadPayload({ category, originalName, mimeType, buffer }) {
  const rule = FILE_RULES[category];
  if (!rule) {
    throw new Error('Unsupported storage category.');
  }
  const safeName = path.basename(String(originalName || 'file')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const ext = (safeName.split('.').pop() || '').toLowerCase();
  if (!ext || !rule.allowedExts.has(ext)) {
    throw new Error(`Unsupported file extension ".${ext || 'none'}" for ${category}.`);
  }
  const cleanMime = String(mimeType || '').toLowerCase().split(';')[0].trim();
  if (!rule.allowedMimes.has(cleanMime)) {
    throw new Error(`Unsupported MIME type "${cleanMime}" for ${category}.`);
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (buffer.length > rule.maxBytes) {
    const mb = Math.round(rule.maxBytes / (1024 * 1024));
    throw new Error(`File exceeds maximum allowed size of ${mb} MB for ${category}.`);
  }
  if (!verifyMagicBytes(buffer, cleanMime)) {
    throw new Error('File contents do not match its declared file type.');
  }
  return { rule, safeName, ext, cleanMime };
}

function buildObjectKey(category, fileId, ext) {
  if (!/^[a-zA-Z0-9_-]+$/.test(fileId)) {
    throw new Error('Invalid file identifier.');
  }
  const rule = FILE_RULES[category];
  if (!rule) throw new Error('Invalid file category.');
  return `${rule.dir}/${fileId}.${ext}`;
}

function resolveConfinedDiskPath(uploadsBaseDir, objectKey) {
  const normalized = String(objectKey || '').replace(/^\/+/, '');
  const resolved = path.resolve(uploadsBaseDir, normalized);
  if (!resolved.startsWith(uploadsBaseDir + path.sep)) {
    throw new Error('Invalid storage boundary.');
  }
  return resolved;
}

// ---------------------------------------------------------------------------
// S3-Compatible REST Signing Helper (Cloudflare R2 / AWS S3 / Backblaze B2)
// ---------------------------------------------------------------------------
function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

async function s3Request(method, objectKey, bodyBuffer = null, contentType = 'application/octet-stream') {
  const endpoint = String(process.env.S3_ENDPOINT || '').replace(/\/+$/, '');
  const bucket = String(process.env.S3_BUCKET || '').trim();
  const region = String(process.env.S3_REGION || 'auto').trim();
  const accessKeyId = String(process.env.S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(process.env.S3_SECRET_ACCESS_KEY || '').trim();

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('S3 storage driver is selected, but S3 environment credentials are incomplete.');
  }

  const targetUrl = new URL(`${endpoint}/${bucket}/${objectKey}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(bodyBuffer || Buffer.alloc(0));

  const headers = {
    host: targetUrl.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (bodyBuffer) {
    headers['content-type'] = contentType;
  }

  const signedHeaderKeys = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = signedHeaderKeys.join(';');
  const canonicalRequest = [
    method,
    targetUrl.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authHeader = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(targetUrl.toString(), {
    method,
    headers: {
      ...headers,
      Authorization: authHeader,
    },
    body: bodyBuffer || undefined,
  });

  return res;
}

export class HostingStorageAdapter {
  constructor() {
    this.driver = getStorageDriverName();
    this.rootDir = resolveStorageRoot();
    this.uploadsDir = path.join(this.rootDir, 'uploads');
    this.dataDir = path.join(this.rootDir, 'data');
    this.persistenceVerified = false;
  }

  async init() {
    if (this.driver === 'local') {
      await fsp.mkdir(this.dataDir, { recursive: true });
      for (const rule of Object.values(FILE_RULES)) {
        await fsp.mkdir(path.join(this.uploadsDir, rule.dir), { recursive: true });
      }
      // Verify writable local storage cleanly without writing into /tmp
      const probe = path.join(this.dataDir, `.write-check-${process.pid}`);
      await fsp.writeFile(probe, 'ok', 'utf8');
      await fsp.unlink(probe);
      this.persistenceVerified = true;
    } else if (this.driver === 's3') {
      this.persistenceVerified = Boolean(
        process.env.S3_ENDPOINT &&
          process.env.S3_BUCKET &&
          process.env.S3_ACCESS_KEY_ID &&
          process.env.S3_SECRET_ACCESS_KEY
      );
    } else if (this.driver === 'netlify-blobs') {
      this.persistenceVerified = true;
    }
  }

  async putFile({ category, fileId, ext, buffer, mimeType }) {
    const objectKey = buildObjectKey(category, fileId, ext);
    if (this.driver === 'local') {
      const targetPath = resolveConfinedDiskPath(this.uploadsDir, objectKey);
      await fsp.mkdir(path.dirname(targetPath), { recursive: true });
      const stagePath = `${targetPath}.writing-${crypto.randomBytes(4).toString('hex')}`;
      await fsp.writeFile(stagePath, buffer);
      await fsp.rename(stagePath, targetPath);
      return objectKey;
    }
    if (this.driver === 's3') {
      const res = await s3Request('PUT', objectKey, buffer, mimeType);
      if (!res.ok) {
        throw new Error(`Object storage upload failed (${res.status}).`);
      }
      return objectKey;
    }
    if (this.driver === 'netlify-blobs') {
      const { getStore } = await import('@netlify/blobs');
      const store = getStore('xcm-store-files');
      await store.set(objectKey, buffer, { metadata: { mimeType } });
      return objectKey;
    }
    throw new Error('Unsupported storage driver.');
  }

  async getFile(objectKey) {
    if (this.driver === 'local') {
      const targetPath = resolveConfinedDiskPath(this.uploadsDir, objectKey);
      if (!fs.existsSync(targetPath)) return null;
      return await fsp.readFile(targetPath);
    }
    if (this.driver === 's3') {
      const res = await s3Request('GET', objectKey);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Object storage read failed (${res.status}).`);
      return Buffer.from(await res.arrayBuffer());
    }
    if (this.driver === 'netlify-blobs') {
      const { getStore } = await import('@netlify/blobs');
      const store = getStore('xcm-store-files');
      const arr = await store.get(objectKey, { type: 'arrayBuffer' });
      return arr ? Buffer.from(arr) : null;
    }
    return null;
  }

  async deleteFile(objectKey) {
    if (!objectKey) return;
    if (this.driver === 'local') {
      const targetPath = resolveConfinedDiskPath(this.uploadsDir, objectKey);
      if (fs.existsSync(targetPath)) {
        await fsp.unlink(targetPath);
      }
      return;
    }
    if (this.driver === 's3') {
      await s3Request('DELETE', objectKey).catch(() => {});
      return;
    }
    if (this.driver === 'netlify-blobs') {
      const { getStore } = await import('@netlify/blobs');
      const store = getStore('xcm-store-files');
      await store.delete(objectKey).catch(() => {});
    }
  }
}
