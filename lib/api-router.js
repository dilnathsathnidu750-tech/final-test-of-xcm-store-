// ============================================================================
// XCM STORE — Pure JavaScript Backend API Router
// Handles Auth Sync, Persistent File Management, Orders, Marketplace & Admin.
// Zero Firestore dependencies; never exposes server filesystem paths.
// ============================================================================

import crypto from 'node:crypto';
import Busboy from 'busboy';
import {
  FILE_RULES,
  validateUploadPayload,
} from './storage-adapter.js';
import {
  OWNER_EMAILS,
  STAFF_ROLES,
  SUPER_ADMIN_ROLES,
  FINANCE_ROLES,
  ORDER_STAFF_ROLES,
  PRODUCT_STAFF_ROLES,
  verifyOptionalAuth,
  requireAuth,
  requireStaff,
} from './auth-middleware.js';

const MAX_JSON_BYTES = 1024 * 1024;
const MAX_MULTIPART_BYTES = 55 * 1024 * 1024;

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendError(res, err) {
  const statusCode = Number(err?.statusCode) || 400;
  const message = err instanceof Error ? err.message : String(err || 'Request failed');
  sendJson(res, statusCode, { error: message });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_JSON_BYTES) {
        const err = new Error('JSON body too large.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        const err = new Error('Invalid JSON payload.');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || '';
    if (!contentType.includes('multipart/form-data')) {
      const err = new Error('Expected multipart/form-data upload.');
      err.statusCode = 400;
      return reject(err);
    }

    const fields = {};
    let uploadedFile = null;
    let fileLimitHit = false;

    const busboy = Busboy({
      headers: req.headers,
      limits: {
        files: 1,
        fields: 20,
        fileSize: MAX_MULTIPART_BYTES,
      },
    });

    busboy.on('field', (name, val) => {
      fields[name] = String(val ?? '');
    });

    busboy.on('file', (fieldname, stream, info) => {
      const chunks = [];
      let total = 0;
      stream.on('limit', () => {
        fileLimitHit = true;
        stream.resume();
      });
      stream.on('data', (d) => {
        total += d.length;
        if (!fileLimitHit) chunks.push(d);
      });
      stream.on('end', () => {
        if (!fileLimitHit) {
          uploadedFile = {
            fieldname,
            originalName: info.filename || 'upload.bin',
            mimeType: info.mimeType || 'application/octet-stream',
            buffer: Buffer.concat(chunks),
            sizeBytes: total,
          };
        }
      });
    });

    busboy.on('finish', () => {
      if (fileLimitHit) {
        const err = new Error('Uploaded file exceeds global 55 MB request limit.');
        err.statusCode = 413;
        return reject(err);
      }
      if (!uploadedFile) {
        const err = new Error('No file was attached in the upload request.');
        err.statusCode = 400;
        return reject(err);
      }
      resolve({ fields, file: uploadedFile });
    });

    busboy.on('error', (err) => {
      err.statusCode = 400;
      reject(err);
    });

    req.pipe(busboy);
  });
}

function generateUniqueOrderCode(existingOrders) {
  const used = new Set((existingOrders || []).map((o) => o.orderCode));
  for (let i = 0; i < 40; i++) {
    const code = String(10000000 + crypto.randomInt(0, 90000000));
    if (!used.has(code)) return code;
  }
  throw new Error('Could not allocate unique 8-digit order code.');
}

function sanitizePublicFileMeta(meta) {
  if (!meta) return null;
  return {
    id: meta.id,
    category: meta.category,
    originalName: meta.originalName,
    mimeType: meta.mimeType,
    sizeBytes: meta.sizeBytes,
    visibility: meta.visibility,
    linkedEntityId: meta.linkedEntityId || '',
    url: `api/files/${meta.id}`,
    uploadedAt: meta.uploadedAt,
    updatedAt: meta.updatedAt || meta.uploadedAt,
    uploadedByUid: meta.uploadedByUid || '',
  };
}

function sanitizeUserRecord(u) {
  if (!u) return null;
  const { passwordHash: _p1, password: _p2, ...clean } = u;
  return clean;
}

function appendAudit(db, actor, action, targetType, targetId, details) {
  db.auditLogs = Array.isArray(db.auditLogs) ? db.auditLogs : [];
  db.auditLogs.unshift({
    id: `log-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    timestamp: new Date().toISOString(),
    actorId: actor.uid,
    actorEmail: actor.email || '',
    actorRole: actor.role || 'Staff',
    action,
    targetType,
    targetId,
    details,
  });
  db.auditLogs = db.auditLogs.slice(0, 300);
}

function evaluateCoupon(db, code, subtotal, categoryIds = []) {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) throw new Error('Coupon code is required.');
  const coupon = (db.coupons || []).find((c) => String(c.code || '').toUpperCase() === cleanCode);
  if (!coupon || !coupon.active) {
    throw new Error('Coupon code is invalid or disabled.');
  }
  if (coupon.expiryDate && new Date(coupon.expiryDate) < new Date()) {
    throw new Error('This coupon has expired.');
  }
  if (coupon.usageLimit && Number(coupon.timesUsed || 0) >= Number(coupon.usageLimit)) {
    throw new Error('Coupon usage limit has been reached.');
  }
  if (coupon.minPurchase && Number(subtotal) < Number(coupon.minPurchase)) {
    throw new Error(`Minimum purchase of $${Number(coupon.minPurchase).toFixed(2)} required.`);
  }
  if (coupon.categoryId && !categoryIds.includes(coupon.categoryId)) {
    throw new Error('This coupon applies to a different product category.');
  }

  const discountAmount =
    coupon.type === 'percentage'
      ? Number(((Number(subtotal) * Number(coupon.value)) / 100).toFixed(2))
      : Number(Math.min(Number(subtotal), Number(coupon.value)).toFixed(2));

  return {
    id: coupon.id,
    code: coupon.code,
    type: coupon.type,
    value: coupon.value,
    discountAmount,
  };
}

export async function handleApiRequest(req, res, { storage, jsonDb }) {
  const url = new URL(req.url || '/', 'http://localhost');
  const pathname = url.pathname;
  const method = req.method.toUpperCase();

  // Enforce strict origin checks on credentialed / state-changing requests
  const origin = req.headers['origin'];
  if (origin) {
    const allowedEnv = String(process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const reqHost = req.headers['x-forwarded-host'] || req.headers['host'] || '';
    let originHost = '';
    try {
      originHost = new URL(origin).host;
    } catch {}
    if (originHost === reqHost || allowedEnv.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
  }

  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return true;
  }

  try {
    // ------------------------------------------------------------------------
    // 1. Health & Storage Verification
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        storageDriver: storage.driver,
        persistenceVerified: storage.persistenceVerified,
        authProvider: 'firebase-auth',
        timestamp: new Date().toISOString(),
      });
    }

    // ------------------------------------------------------------------------
    // 2. Public Storefront Bootstrap & Catalog
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/store/bootstrap') {
      const db = await jsonDb.read();
      const categories = (db.categories || [])
        .filter((c) => c.enabled !== false)
        .sort((a, b) => Number(a.order || 99) - Number(b.order || 99));
      const products = (db.products || []).filter((p) => p.status === 'active');
      const reviews = (db.reviews || []).filter((r) => r.status === 'approved');
      return sendJson(res, 200, {
        siteSettings: db.siteSettings,
        bankDetails: db.bankDetails,
        categories,
        products,
        reviews,
      });
    }

    if (method === 'GET' && pathname === '/api/products') {
      const db = await jsonDb.read();
      let items = (db.products || []).filter((p) => p.status === 'active');
      const categoryId = url.searchParams.get('categoryId');
      const subcategoryId = url.searchParams.get('subcategoryId');
      const featured = url.searchParams.get('featured');
      const inStockOnly = url.searchParams.get('inStockOnly') === 'true';
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      const sortBy = url.searchParams.get('sortBy') || 'newest';

      if (featured === 'true') items = items.filter((p) => Boolean(p.featured));
      if (categoryId && categoryId !== 'all') items = items.filter((p) => p.categoryId === categoryId);
      if (subcategoryId && subcategoryId !== 'all') items = items.filter((p) => p.subcategoryId === subcategoryId);
      if (inStockOnly) items = items.filter((p) => Number(p.stockQuantity || 0) > 0);
      if (search) {
        items = items.filter(
          (p) =>
            String(p.name || '').toLowerCase().includes(search) ||
            String(p.description || '').toLowerCase().includes(search) ||
            String(p.sellerName || '').toLowerCase().includes(search)
        );
      }

      const getPrice = (p) => Number(p.discountPrice || p.originalPrice || 0);
      if (sortBy === 'price_asc') items.sort((a, b) => getPrice(a) - getPrice(b));
      else if (sortBy === 'price_desc') items.sort((a, b) => getPrice(b) - getPrice(a));
      else if (sortBy === 'rating') items.sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0));
      else if (sortBy === 'popular') items.sort((a, b) => Number(b.reviewCount || 0) - Number(a.reviewCount || 0));
      else items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

      return sendJson(res, 200, { products: items });
    }

    const productMatch = pathname.match(/^\/api\/products\/([a-zA-Z0-9_-]+)$/);
    if (method === 'GET' && productMatch) {
      const db = await jsonDb.read();
      const prod = (db.products || []).find((p) => p.id === productMatch[1]);
      if (!prod) return sendJson(res, 404, { error: 'Product not found.' });
      if (prod.status !== 'active') {
        const caller = await verifyOptionalAuth(req, jsonDb).catch(() => null);
        if (!caller || (!caller.isStaff && prod.sellerId !== caller.uid)) {
          return sendJson(res, 404, { error: 'Product not available.' });
        }
      }
      const reviews = (db.reviews || []).filter(
        (r) => r.productId === prod.id && r.status === 'approved'
      );
      return sendJson(res, 200, { product: prod, reviews });
    }

    // ------------------------------------------------------------------------
    // 3. Firebase Auth Profile Sync & Updates
    // ------------------------------------------------------------------------
    if (method === 'POST' && pathname === '/api/auth/sync') {
      const caller = await requireAuth(req, jsonDb);
      const body = await readJsonBody(req);
      const profile = await jsonDb.mutate((db) => {
        db.users = Array.isArray(db.users) ? db.users : [];
        let user = db.users.find(
          (u) => u.uid === caller.uid || u.id === caller.uid || (caller.email && u.email?.toLowerCase() === caller.email)
        );
        const now = new Date().toISOString();

        if (!user) {
          const initialRole = caller.emailVerified && OWNER_EMAILS.has(caller.email) ? 'Owner' : 'Customer';
          user = {
            id: caller.uid,
            uid: caller.uid,
            email: caller.email,
            name: String(body.name || caller.name || 'Customer').trim(),
            role: initialRole,
            status: 'active',
            phone: String(body.phone || '').trim(),
            discordTag: String(body.discordTag || '').trim(),
            avatarUrl: caller.avatarUrl || '',
            wishlist: [],
            createdAt: now,
            updatedAt: now,
          };
          db.users.push(user);
        } else {
          user.uid = caller.uid;
          if (caller.emailVerified && OWNER_EMAILS.has(caller.email)) {
            user.role = 'Owner';
          }
          if (caller.avatarUrl && !user.avatarUrl) user.avatarUrl = caller.avatarUrl;
          user.updatedAt = now;
        }
        return sanitizeUserRecord(user);
      });
      return sendJson(res, 200, { profile });
    }

    if (method === 'PATCH' && pathname === '/api/auth/profile') {
      const caller = await requireAuth(req, jsonDb);
      const body = await readJsonBody(req);
      const profile = await jsonDb.mutate((db) => {
        const user = (db.users || []).find((u) => u.uid === caller.uid || u.id === caller.uid);
        if (!user) {
          const err = new Error('User profile not found.');
          err.statusCode = 404;
          throw err;
        }
        if (typeof body.name === 'string' && body.name.trim()) user.name = body.name.trim().slice(0, 100);
        if (typeof body.phone === 'string') user.phone = body.phone.trim().slice(0, 40);
        if (typeof body.discordTag === 'string') user.discordTag = body.discordTag.trim().slice(0, 80);
        if (Array.isArray(body.wishlist)) {
          user.wishlist = body.wishlist.filter((id) => typeof id === 'string').slice(0, 100);
        }
        user.updatedAt = new Date().toISOString();
        return sanitizeUserRecord(user);
      });
      return sendJson(res, 200, { profile });
    }

    // ------------------------------------------------------------------------
    // 4. Persistent File Upload, List, Retrieval, Replacement & Deletion API
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/files') {
      await requireStaff(req, jsonDb, STAFF_ROLES);
      const db = await jsonDb.read();
      const cat = url.searchParams.get('category');
      let files = (db.files || []).map(sanitizePublicFileMeta);
      if (cat && cat !== 'all') {
        files = files.filter((f) => f.category === cat);
      }
      files.sort((a, b) => String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')));
      return sendJson(res, 200, { files });
    }

    if (method === 'POST' && pathname === '/api/files/upload') {
      const caller = await requireAuth(req, jsonDb);
      const { fields, file } = await parseMultipart(req);
      const category = String(fields.category || '').trim();
      const linkedEntityId = String(fields.linkedEntityId || fields.orderId || '').trim();
      const replaceFileId = String(fields.replaceFileId || '').trim();

      if (!FILE_RULES[category]) {
        return sendJson(res, 400, { error: 'Invalid upload directory category.' });
      }

      if (category === 'payment-slips') {
        if (!linkedEntityId) {
          return sendJson(res, 400, { error: 'Order ID is required when uploading a payment slip.' });
        }
        const db = await jsonDb.read();
        const order = (db.orders || []).find((o) => o.id === linkedEntityId);
        if (!order) return sendJson(res, 404, { error: 'Target order not found.' });
        if (order.buyerUid !== caller.uid && !caller.isStaff) {
          return sendJson(res, 403, { error: 'You may only upload payment slips for your own orders.' });
        }
      } else if (!caller.isStaff) {
        return sendJson(res, 403, { error: 'Only authorized administrators can upload store media files.' });
      }

      const { rule, safeName, ext, cleanMime } = validateUploadPayload({
        category,
        originalName: file.originalName,
        mimeType: file.mimeType,
        buffer: file.buffer,
      });

      const fileId = `file-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const objectKey = await storage.putFile({
        category,
        fileId,
        ext,
        buffer: file.buffer,
        mimeType: cleanMime,
      });

      const now = new Date().toISOString();
      const visibility =
        fields.visibility === 'private'
          ? 'private'
          : fields.visibility === 'public' && caller.isStaff && category !== 'payment-slips'
            ? 'public'
            : rule.visibility;

      const meta = {
        id: fileId,
        category,
        objectKey,
        originalName: safeName,
        mimeType: cleanMime,
        sizeBytes: file.buffer.length,
        visibility,
        linkedEntityId,
        uploadedAt: now,
        updatedAt: now,
        uploadedByUid: caller.uid,
      };

      let replacedOldKey = '';
      await jsonDb.mutate((db) => {
        db.files = Array.isArray(db.files) ? db.files : [];
        if (replaceFileId) {
          const idx = db.files.findIndex((f) => f.id === replaceFileId);
          if (idx >= 0) {
            replacedOldKey = db.files[idx].objectKey;
            db.files.splice(idx, 1);
          }
        }
        db.files.unshift(meta);
        if (caller.isStaff) {
          appendAudit(db, caller, 'UPLOAD_FILE', 'FILE', fileId, `Uploaded ${safeName} (${category}, ${file.buffer.length} bytes).`);
        }
      });

      if (replacedOldKey) {
        await storage.deleteFile(replacedOldKey).catch(() => {});
      }

      return sendJson(res, 201, { file: sanitizePublicFileMeta(meta) });
    }

    const fileMatch = pathname.match(/^\/api\/files\/([a-zA-Z0-9_-]+)$/);
    if (fileMatch) {
      const fileId = fileMatch[1];

      if (method === 'GET') {
        const db = await jsonDb.read();
        const meta = (db.files || []).find((f) => f.id === fileId);
        if (!meta) return sendJson(res, 404, { error: 'File not found.' });

        if (meta.visibility === 'private' || meta.category === 'payment-slips') {
          const caller = await requireAuth(req, jsonDb);
          let isAllowed = caller.isStaff || meta.uploadedByUid === caller.uid;
          if (!isAllowed && meta.linkedEntityId) {
            const ord = (db.orders || []).find((o) => o.id === meta.linkedEntityId);
            if (ord && ord.buyerUid === caller.uid) isAllowed = true;
          }
          if (!isAllowed) {
            return sendJson(res, 403, { error: 'Forbidden: Private file access denied.' });
          }
        }

        const buffer = await storage.getFile(meta.objectKey);
        if (!buffer) return sendJson(res, 404, { error: 'Stored file object is missing.' });

        const isInlineSafe =
          meta.mimeType.startsWith('image/') ||
          meta.mimeType.startsWith('video/') ||
          meta.mimeType === 'application/pdf';
        const disposition = isInlineSafe ? 'inline' : 'attachment';

        // Byte-range support for HTML5 video seeking
        const range = req.headers['range'];
        if (range && meta.mimeType.startsWith('video/')) {
          const parts = range.replace(/bytes=/, '').split('-');
          const start = parseInt(parts[0], 10);
          const end = parts[1] ? parseInt(parts[1], 10) : buffer.length - 1;
          if (Number.isNaN(start) || Number.isNaN(end) || start > end || end >= buffer.length) {
            res.writeHead(416, { 'Content-Range': `bytes */${buffer.length}` });
            res.end();
            return true;
          }
          const chunk = buffer.subarray(start, end + 1);
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${buffer.length}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunk.length),
            'Content-Type': meta.mimeType,
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(chunk);
          return true;
        }

        res.writeHead(200, {
          'Content-Type': meta.mimeType,
          'Content-Length': String(buffer.length),
          'Accept-Ranges': 'bytes',
          'Content-Disposition': `${disposition}; filename="${meta.originalName.replace(/"/g, '')}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': meta.visibility === 'private' ? 'private, no-store' : 'public, max-age=86400',
        });
        res.end(buffer);
        return true;
      }

      if (method === 'PUT') {
        const caller = await requireAuth(req, jsonDb);
        const db = await jsonDb.read();
        const existing = (db.files || []).find((f) => f.id === fileId);
        if (!existing) return sendJson(res, 404, { error: 'Target file not found.' });

        if (existing.category === 'payment-slips') {
          if (existing.uploadedByUid !== caller.uid && !caller.isStaff) {
            return sendJson(res, 403, { error: 'Forbidden.' });
          }
        } else if (!caller.isStaff) {
          return sendJson(res, 403, { error: 'Only administrators can replace stored files.' });
        }

        const { file } = await parseMultipart(req);
        const { safeName, ext, cleanMime } = validateUploadPayload({
          category: existing.category,
          originalName: file.originalName,
          mimeType: file.mimeType,
          buffer: file.buffer,
        });

        const newKey = await storage.putFile({
          category: existing.category,
          fileId: existing.id,
          ext,
          buffer: file.buffer,
          mimeType: cleanMime,
        });
        const oldKey = existing.objectKey;

        const updatedMeta = await jsonDb.mutate((mutDb) => {
          const target = (mutDb.files || []).find((f) => f.id === fileId);
          target.objectKey = newKey;
          target.originalName = safeName;
          target.mimeType = cleanMime;
          target.sizeBytes = file.buffer.length;
          target.updatedAt = new Date().toISOString();
          if (caller.isStaff) {
            appendAudit(mutDb, caller, 'REPLACE_FILE', 'FILE', fileId, `Replaced ${safeName} in ${existing.category}.`);
          }
          return sanitizePublicFileMeta(target);
        });

        if (oldKey && oldKey !== newKey) {
          await storage.deleteFile(oldKey).catch(() => {});
        }
        return sendJson(res, 200, { file: updatedMeta });
      }

      if (method === 'DELETE') {
        const caller = await requireStaff(req, jsonDb, STAFF_ROLES);
        let removedKey = '';
        let removedName = '';
        await jsonDb.mutate((db) => {
          const idx = (db.files || []).findIndex((f) => f.id === fileId);
          if (idx < 0) {
            const err = new Error('File not found.');
            err.statusCode = 404;
            throw err;
          }
          removedKey = db.files[idx].objectKey;
          removedName = db.files[idx].originalName;
          db.files.splice(idx, 1);
          appendAudit(db, caller, 'DELETE_FILE', 'FILE', fileId, `Deleted stored file ${removedName}.`);
        });
        if (removedKey) {
          await storage.deleteFile(removedKey);
        }
        return sendJson(res, 200, { ok: true, id: fileId });
      }
    }

    // ------------------------------------------------------------------------
    // 5. Coupons & Verified Reviews
    // ------------------------------------------------------------------------
    if (method === 'POST' && pathname === '/api/coupons/validate') {
      const body = await readJsonBody(req);
      const db = await jsonDb.read();
      const coupon = evaluateCoupon(db, body.code, body.subtotal || 0, body.categoryIds || []);
      return sendJson(res, 200, { coupon });
    }

    if (method === 'POST' && pathname === '/api/reviews') {
      const caller = await requireAuth(req, jsonDb);
      const body = await readJsonBody(req);
      const productId = String(body.productId || '').trim();
      const rating = Number(body.rating);
      const comment = String(body.comment || '').trim();
      if (!productId || !comment || !(rating >= 1 && rating <= 5)) {
        return sendJson(res, 400, { error: 'Valid productId, rating (1-5), and comment are required.' });
      }

      const review = await jsonDb.mutate((db) => {
        const completed = (db.orders || []).find(
          (o) =>
            o.buyerUid === caller.uid &&
            o.status === 'Completed' &&
            (o.items || []).some((i) => i.productId === productId)
        );
        if (!completed && !caller.isStaff) {
          const err = new Error('Only buyers with a Completed order for this product can submit a verified review.');
          err.statusCode = 403;
          throw err;
        }
        const prod = (db.products || []).find((p) => p.id === productId);
        const doc = {
          id: `rev-${Date.now()}`,
          productId,
          productName: prod?.name || productId,
          orderId: completed?.id || 'staff-verified',
          userId: caller.uid,
          userName: caller.name || caller.email || 'Verified Buyer',
          rating,
          comment: comment.slice(0, 1200),
          status: 'approved',
          isPinned: false,
          createdAt: new Date().toISOString(),
        };
        db.reviews = Array.isArray(db.reviews) ? db.reviews : [];
        db.reviews.unshift(doc);
        if (prod) {
          const prodRevs = db.reviews.filter((r) => r.productId === productId && r.status === 'approved');
          const sum = prodRevs.reduce((s, r) => s + Number(r.rating || 5), 0);
          prod.reviewCount = prodRevs.length;
          prod.rating = Number((sum / Math.max(1, prodRevs.length)).toFixed(1));
        }
        return doc;
      });
      return sendJson(res, 201, { review });
    }

    // ------------------------------------------------------------------------
    // 6. Orders Creation, Buyer Tracking & Payment Slip Upload
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/orders/mine') {
      const caller = await requireAuth(req, jsonDb);
      const db = await jsonDb.read();
      const orders = (db.orders || [])
        .filter((o) => o.buyerUid === caller.uid || o.customerId === caller.uid)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      return sendJson(res, 200, { orders });
    }

    const lookupMatch = pathname.match(/^\/api\/orders\/lookup\/([a-zA-Z0-9_-]+)$/);
    if (method === 'GET' && lookupMatch) {
      const idOrCode = lookupMatch[1];
      const caller = await verifyOptionalAuth(req, jsonDb).catch(() => null);
      const db = await jsonDb.read();
      const ord = (db.orders || []).find((o) => o.orderCode === idOrCode || o.id === idOrCode);
      if (!ord) return sendJson(res, 404, { error: `No order found matching "${idOrCode}".` });

      const isOwnerOrStaff = Boolean(caller && (caller.isStaff || ord.buyerUid === caller.uid || ord.customerId === caller.uid));
      if (isOwnerOrStaff) {
        return sendJson(res, 200, { order: ord, isOwner: true });
      }
      if (!/^[0-9]{8}$/.test(idOrCode)) {
        return sendJson(res, 403, { error: 'Enter the 8-digit order verification code or sign in as the order owner.' });
      }
      // Sanitized non-PII tracker view
      return sendJson(res, 200, {
        isOwner: false,
        order: {
          id: ord.id,
          orderCode: ord.orderCode,
          status: ord.status,
          statusHistory: ord.statusHistory || [],
          items: (ord.items || []).map((i) => ({
            productName: i.productName,
            quantity: i.quantity,
            totalPrice: i.totalPrice,
          })),
          originalPrice: ord.originalPrice,
          discountAmount: ord.discountAmount,
          finalPrice: ord.finalPrice,
          bankSnapshot: ord.bankSnapshot,
          discordTicketNumber: ord.discordTicketNumber || '',
          paymentSlipUploaded: Boolean(ord.paymentSlipFileId || ord.paymentSlipUrl),
          createdAt: ord.createdAt,
          updatedAt: ord.updatedAt,
        },
      });
    }

    if (method === 'POST' && pathname === '/api/orders') {
      const caller = await requireAuth(req, jsonDb);
      const body = await readJsonBody(req);
      const requestedItems = Array.isArray(body.items) ? body.items : [];
      if (requestedItems.length === 0) {
        return sendJson(res, 400, { error: 'Cart is empty.' });
      }

      const order = await jsonDb.mutate((db) => {
        const orderCode = generateUniqueOrderCode(db.orders);
        const orderId = `ord-${Date.now()}`;
        const now = new Date().toISOString();
        let originalPrice = 0;
        const categoryIds = [];
        const sellerMap = new Map();
        const resolvedItems = [];

        for (const reqItem of requestedItems) {
          const prod = (db.products || []).find((p) => p.id === reqItem.productId && p.status === 'active');
          if (!prod) {
            throw new Error(`Product "${reqItem.productId}" is no longer available.`);
          }
          const qty = Math.max(1, Math.min(20, parseInt(reqItem.quantity || 1, 10)));
          if (typeof prod.stockQuantity === 'number' && prod.stockQuantity < qty) {
            throw new Error(`Insufficient stock for "${prod.name}".`);
          }

          let unitPrice = Number(prod.discountPrice || prod.originalPrice || 0);
          let deliveryDetails = '';
          if (reqItem.selectedPackageName && Array.isArray(prod.servicePackages)) {
            const matchedPkg = prod.servicePackages.find((pkg) => pkg.name === reqItem.selectedPackageName);
            if (matchedPkg) {
              unitPrice = Number(matchedPkg.price);
              deliveryDetails = `Tier Package: ${matchedPkg.name}`;
            }
          }

          const lineTotal = Number((unitPrice * qty).toFixed(2));
          originalPrice += lineTotal;
          if (prod.categoryId) categoryIds.push(prod.categoryId);

          if (prod.isMarketplace && prod.sellerId && prod.sellerId !== 'xcm-official') {
            sellerMap.set(prod.sellerId, (sellerMap.get(prod.sellerId) || 0) + lineTotal);
          }

          if (typeof prod.stockQuantity === 'number') {
            prod.stockQuantity = Math.max(0, prod.stockQuantity - qty);
          }

          resolvedItems.push({
            productId: prod.id,
            productName: prod.name,
            productImage: (prod.images && prod.images[0]) || 'assets/images/hero_marketplace_gaming_1794043365368.jpg',
            productType: prod.productType || 'digital_key',
            quantity: qty,
            unitPrice,
            totalPrice: lineTotal,
            warranty: prod.warranty || '30-Day Replacement Warranty',
            deliveryDetails,
          });
        }

        originalPrice = Number(originalPrice.toFixed(2));
        let discountAmount = 0;
        let couponCode = '';
        if (body.couponCode) {
          const coupon = evaluateCoupon(db, body.couponCode, originalPrice, categoryIds);
          discountAmount = coupon.discountAmount;
          couponCode = coupon.code;
          const couponDoc = (db.coupons || []).find((c) => c.id === coupon.id);
          if (couponDoc) couponDoc.timesUsed = Number(couponDoc.timesUsed || 0) + 1;
        }

        const finalPrice = Number(Math.max(0, originalPrice - discountAmount).toFixed(2));
        const rate = Number(db.siteSettings?.marketplaceCommissionPercent || 10);
        const sellerCommissions = Array.from(sellerMap.entries()).map(([sellerId, gross]) => {
          const net = Number((gross * (1 - rate / 100)).toFixed(2));
          return {
            sellerId,
            grossAmount: Number(gross.toFixed(2)),
            commissionFee: Number((gross - net).toFixed(2)),
            netAmount: net,
            rate,
            settled: false,
          };
        });

        for (const sc of sellerCommissions) {
          const sp = (db.sellerProfiles || []).find((s) => s.userId === sc.sellerId);
          if (sp) sp.pendingBalance = Number(((sp.pendingBalance || 0) + sc.netAmount).toFixed(2));
        }

        const newOrder = {
          id: orderId,
          orderCode,
          customerId: caller.uid,
          buyerUid: caller.uid,
          customerName: String(body.customerName || caller.name || 'Customer').trim(),
          customerEmail: caller.email,
          discordUsername: String(body.discordUsername || '').trim(),
          phone: String(body.phone || '').trim(),
          items: resolvedItems,
          originalPrice,
          discountAmount,
          finalPrice,
          couponCode,
          status: 'Pending Payment',
          statusHistory: [
            {
              status: 'Pending Payment',
              timestamp: now,
              actor: String(body.customerName || caller.name || 'Customer').trim(),
              actorRole: 'Customer',
              notes: `Order generated with 8-digit verification code ${orderCode}.`,
            },
          ],
          bankSnapshot: { ...(db.bankDetails || {}) },
          paymentSlipFileId: '',
          paymentSlipUrl: '',
          paymentSlipHistory: [],
          sellerCommissions,
          createdAt: now,
          updatedAt: now,
        };

        db.orders = Array.isArray(db.orders) ? db.orders : [];
        db.orders.unshift(newOrder);

        db.notifications = Array.isArray(db.notifications) ? db.notifications : [];
        db.notifications.unshift({
          id: `notif-${Date.now()}`,
          userId: 'ADMIN',
          title: `New Order #${orderCode}`,
          message: `${newOrder.customerName} placed a $${finalPrice.toFixed(2)} order.`,
          type: 'order',
          link: 'admin.html?tab=orders',
          read: false,
          createdAt: now,
        });

        return newOrder;
      });

      return sendJson(res, 201, { order });
    }

    const slipMatch = pathname.match(/^\/api\/orders\/([a-zA-Z0-9_-]+)\/slip$/);
    if (method === 'POST' && slipMatch) {
      const orderId = slipMatch[1];
      const caller = await requireAuth(req, jsonDb);
      const { fields, file } = await parseMultipart(req);

      const dbSnap = await jsonDb.read();
      const targetOrder = (dbSnap.orders || []).find((o) => o.id === orderId);
      if (!targetOrder) return sendJson(res, 404, { error: 'Order not found.' });
      if (targetOrder.buyerUid !== caller.uid && !caller.isStaff) {
        return sendJson(res, 403, { error: 'Forbidden: Only the order owner may upload a payment slip.' });
      }
      if (!['Pending Payment', 'Slip Uploaded', 'Under Review'].includes(targetOrder.status) && !caller.isStaff) {
        return sendJson(res, 400, { error: `Order in status "${targetOrder.status}" can no longer accept slips.` });
      }

      const { safeName, ext, cleanMime } = validateUploadPayload({
        category: 'payment-slips',
        originalName: file.originalName,
        mimeType: file.mimeType,
        buffer: file.buffer,
      });

      const fileId = `slip-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const objectKey = await storage.putFile({
        category: 'payment-slips',
        fileId,
        ext,
        buffer: file.buffer,
        mimeType: cleanMime,
      });

      const now = new Date().toISOString();
      const meta = {
        id: fileId,
        category: 'payment-slips',
        objectKey,
        originalName: safeName,
        mimeType: cleanMime,
        sizeBytes: file.buffer.length,
        visibility: 'private',
        linkedEntityId: orderId,
        uploadedAt: now,
        updatedAt: now,
        uploadedByUid: caller.uid,
      };

      const updatedOrder = await jsonDb.mutate((db) => {
        const ord = (db.orders || []).find((o) => o.id === orderId);
        db.files = Array.isArray(db.files) ? db.files : [];
        db.files.unshift(meta);

        const slipEntry = {
          id: fileId,
          url: `api/files/${fileId}`,
          fileName: safeName,
          mimeType: cleanMime,
          sizeBytes: file.buffer.length,
          uploadedAt: now,
          uploadedBy: ord.customerName || caller.email || caller.uid,
          notes: String(fields.notes || '').trim(),
          source: 'hosting_storage',
        };

        ord.paymentSlipFileId = fileId;
        ord.paymentSlipUrl = `api/files/${fileId}`;
        ord.paymentSlipMimeType = cleanMime;
        ord.paymentSlipSizeBytes = file.buffer.length;
        ord.paymentSlipUploadedAt = now;
        ord.paymentSlipHistory = [...(ord.paymentSlipHistory || []), slipEntry];
        if (fields.discordUsername && String(fields.discordUsername).trim()) {
          ord.discordUsername = String(fields.discordUsername).trim();
        }
        ord.status = 'Slip Uploaded';
        ord.statusHistory = [
          ...(ord.statusHistory || []),
          {
            status: 'Slip Uploaded',
            timestamp: now,
            actor: ord.customerName || caller.uid,
            actorRole: 'Customer',
            notes: String(fields.notes || '').trim() || 'Payment slip uploaded to hosting persistent storage.',
          },
        ];
        ord.updatedAt = now;

        db.notifications = Array.isArray(db.notifications) ? db.notifications : [];
        db.notifications.unshift({
          id: `notif-${Date.now()}`,
          userId: 'ADMIN',
          title: `Payment Slip Uploaded #${ord.orderCode}`,
          message: `${ord.customerName} uploaded a bank receipt image for $${Number(ord.finalPrice).toFixed(2)}.`,
          type: 'payment',
          link: 'admin.html?tab=orders',
          read: false,
          createdAt: now,
        });

        return ord;
      });

      return sendJson(res, 200, { order: updatedOrder, file: sanitizePublicFileMeta(meta) });
    }

    // ------------------------------------------------------------------------
    // 7. Notifications & Customer Support
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/notifications/mine') {
      const caller = await requireAuth(req, jsonDb);
      const db = await jsonDb.read();
      const items = (db.notifications || [])
        .filter((n) => n.userId === caller.uid || (caller.isStaff && n.userId === 'ADMIN'))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 30);
      return sendJson(res, 200, { notifications: items });
    }

    const notifReadMatch = pathname.match(/^\/api\/notifications\/([a-zA-Z0-9_-]+)\/read$/);
    if (method === 'PATCH' && notifReadMatch) {
      const caller = await requireAuth(req, jsonDb);
      await jsonDb.mutate((db) => {
        const n = (db.notifications || []).find((x) => x.id === notifReadMatch[1]);
        if (n && (n.userId === caller.uid || (caller.isStaff && n.userId === 'ADMIN'))) {
          n.read = true;
        }
      });
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && pathname === '/api/support') {
      const caller = await requireAuth(req, jsonDb);
      const body = await readJsonBody(req);
      const message = String(body.message || '').trim();
      const topic = String(body.topic || 'General').trim();
      const code = String(body.orderCode || '').trim();
      if (!message) return sendJson(res, 400, { error: 'Support message is required.' });

      await jsonDb.mutate((db) => {
        db.notifications = Array.isArray(db.notifications) ? db.notifications : [];
        db.notifications.unshift({
          id: `notif-sup-${Date.now()}`,
          userId: 'ADMIN',
          title: `Support [${topic}]${code ? ` #${code}` : ''}`,
          message: `From ${caller.email || caller.uid}: ${message.slice(0, 800)}`,
          type: 'support',
          link: code ? `track.html?code=${encodeURIComponent(code)}` : 'admin.html?tab=orders',
          read: false,
          createdAt: new Date().toISOString(),
        });
      });
      return sendJson(res, 201, { ok: true });
    }

    // ------------------------------------------------------------------------
    // 8. Marketplace Seller Studio Routes
    // ------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/seller/me') {
      const caller = await requireAuth(req, jsonDb);
      const db = await jsonDb.read();
      const profile = (db.sellerProfiles || []).find((s) => s.userId === caller.uid) || null;
      const products = (db.products || []).filter((p) => p.sellerId === caller.uid);
      const withdrawals = (db.withdrawals || [])
        .filter((w) => w.sellerId === caller.uid)
        .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));
      return sendJson(res, 200, { profile, products, withdrawals });
    }

    if (method === 'POST' && pathname === '/api/seller/apply') {
      const caller = await requireAuth(req, jsonDb);
      const body = await readJsonBody(req);
      const storeName = String(body.storeName || '').trim();
      const bio = String(body.bio || '').trim();
      if (!storeName || !bio) return sendJson(res, 400, { error: 'Store name and bio are required.' });

      const profile = await jsonDb.mutate((db) => {
        db.sellerProfiles = Array.isArray(db.sellerProfiles) ? db.sellerProfiles : [];
        const existing = db.sellerProfiles.find((s) => s.userId === caller.uid);
        if (existing) return existing;
        const created = {
          userId: caller.uid,
          storeName: storeName.slice(0, 80),
          bio: bio.slice(0, 600),
          status: 'pending',
          commissionRate: Number(db.siteSettings?.marketplaceCommissionPercent || 10),
          balance: 0,
          pendingBalance: 0,
          totalWithdrawn: 0,
          rating: 5.0,
          createdAt: new Date().toISOString(),
        };
        db.sellerProfiles.push(created);
        return created;
      });
      return sendJson(res, 201, { profile });
    }

    if (method === 'POST' && pathname === '/api/seller/products') {
      const caller = await requireAuth(req, jsonDb);
      const body = await readJsonBody(req);
      const product = await jsonDb.mutate((db) => {
        const sp = (db.sellerProfiles || []).find((s) => s.userId === caller.uid);
        if (!sp || sp.status !== 'approved') {
          const err = new Error('Approved seller account required to submit listings.');
          err.statusCode = 403;
          throw err;
        }
        const name = String(body.name || '').trim();
        const price = Number(body.originalPrice);
        if (!name || !(price > 0)) {
          throw new Error('Valid listing title and price are required.');
        }
        const pid = `prod-seller-${Date.now()}`;
        const prod = {
          id: pid,
          name: name.slice(0, 140),
          slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          categoryId: 'cat-marketplace',
          subcategoryId: String(body.subcategoryId || 'sub-mkt-discord'),
          originalPrice: price,
          stockQuantity: Math.max(1, parseInt(body.stockQuantity || 20, 10)),
          description: String(body.description || '').trim(),
          warranty: 'Standard Marketplace Warranty',
          productType: 'digital_key',
          status: 'draft',
          featured: false,
          images: ['assets/images/product_discord_nitro_1794043366446.jpg'],
          videos: [],
          attachments: [],
          sellerId: caller.uid,
          sellerName: sp.storeName,
          isMarketplace: true,
          rating: 5.0,
          reviewCount: 0,
          createdAt: new Date().toISOString(),
        };
        db.products.unshift(prod);
        return prod;
      });
      return sendJson(res, 201, { product });
    }

    if (method === 'POST' && pathname === '/api/seller/withdrawals') {
      const caller = await requireAuth(req, jsonDb);
      const body = await readJsonBody(req);
      const amount = Number(body.amount);
      const bankDetails = String(body.bankDetails || '').trim();
      if (!(amount >= 5) || !bankDetails) {
        return sendJson(res, 400, { error: 'Minimum payout is $5.00 and bank details are required.' });
      }

      const withdrawal = await jsonDb.mutate((db) => {
        const sp = (db.sellerProfiles || []).find((s) => s.userId === caller.uid);
        if (!sp || sp.status !== 'approved') {
          const err = new Error('Approved seller account required.');
          err.statusCode = 403;
          throw err;
        }
        if (amount > Number(sp.balance || 0)) {
          throw new Error('Requested payout exceeds your available balance.');
        }
        const wid = `wth-${Date.now()}`;
        const doc = {
          id: wid,
          sellerId: caller.uid,
          sellerName: sp.storeName,
          amount,
          bankDetails: bankDetails.slice(0, 300),
          status: 'pending',
          requestedAt: new Date().toISOString(),
        };
        db.withdrawals = Array.isArray(db.withdrawals) ? db.withdrawals : [];
        db.withdrawals.unshift(doc);
        return doc;
      });
      return sendJson(res, 201, { withdrawal });
    }

    // ------------------------------------------------------------------------
    // 9. Authorized Admin Console Routes
    // ------------------------------------------------------------------------
    if (pathname.startsWith('/api/admin/')) {
      const adminUser = await requireStaff(req, jsonDb, STAFF_ROLES);

      if (method === 'GET' && pathname === '/api/admin/overview') {
        const db = await jsonDb.read();
        return sendJson(res, 200, {
          orders: [...(db.orders || [])].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
          products: db.products || [],
          categories: db.categories || [],
          coupons: db.coupons || [],
          reviews: db.reviews || [],
          users: (db.users || []).map(sanitizeUserRecord),
          sellers: db.sellerProfiles || [],
          withdrawals: [...(db.withdrawals || [])].sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || ''))),
          auditLogs: (db.auditLogs || []).slice(0, 80),
          files: (db.files || []).map(sanitizePublicFileMeta),
          siteSettings: db.siteSettings,
          bankDetails: db.bankDetails,
          storageStatus: {
            driver: storage.driver,
            persistenceVerified: storage.persistenceVerified,
          },
        });
      }

      const verifyMatch = pathname.match(/^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)\/verify$/);
      if (method === 'POST' && verifyMatch) {
        await requireStaff(req, jsonDb, ORDER_STAFF_ROLES);
        const body = await readJsonBody(req);
        const decision = body.decision === 'reject' ? 'reject' : 'approve';
        const order = await jsonDb.mutate((db) => {
          const ord = (db.orders || []).find((o) => o.id === verifyMatch[1]);
          if (!ord) {
            const err = new Error('Order not found.');
            err.statusCode = 404;
            throw err;
          }
          const now = new Date().toISOString();
          const nextStatus = decision === 'approve' ? 'Payment Verified' : 'Rejected';
          ord.status = nextStatus;
          ord.updatedAt = now;
          if (body.discordTicketNumber) ord.discordTicketNumber = String(body.discordTicketNumber).trim();
          ord.statusHistory = [
            ...(ord.statusHistory || []),
            {
              status: nextStatus,
              timestamp: now,
              actor: adminUser.email || adminUser.uid,
              actorRole: adminUser.role,
              notes: String(body.notes || (decision === 'approve' ? 'Manual bank wire verified.' : 'Bank payment rejected.')).trim(),
            },
          ];
          db.notifications.unshift({
            id: `notif-${Date.now()}`,
            userId: ord.buyerUid,
            title: `Order #${ord.orderCode} ${nextStatus}`,
            message: ord.statusHistory[ord.statusHistory.length - 1].notes,
            type: 'payment',
            link: `track.html?code=${ord.orderCode}`,
            read: false,
            createdAt: now,
          });
          appendAudit(db, adminUser, decision === 'approve' ? 'VERIFY_PAYMENT' : 'REJECT_PAYMENT', 'ORDER', ord.id, `Set order #${ord.orderCode} to ${nextStatus}.`);
          return ord;
        });
        return sendJson(res, 200, { order });
      }

      const adminOrdMatch = pathname.match(/^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)$/);
      if (method === 'PUT' && adminOrdMatch) {
        await requireStaff(req, jsonDb, ORDER_STAFF_ROLES);
        const body = await readJsonBody(req);
        const order = await jsonDb.mutate((db) => {
          const ord = (db.orders || []).find((o) => o.id === adminOrdMatch[1]);
          if (!ord) {
            const err = new Error('Order not found.');
            err.statusCode = 404;
            throw err;
          }
          const now = new Date().toISOString();
          const nextStatus = String(body.status || ord.status);
          ord.status = nextStatus;
          if (typeof body.discordTicketNumber === 'string') {
            ord.discordTicketNumber = body.discordTicketNumber.trim();
          }
          if (typeof body.internalAdminNotes === 'string') {
            ord.internalAdminNotes = body.internalAdminNotes.trim();
          }
          ord.updatedAt = now;
          ord.statusHistory = [
            ...(ord.statusHistory || []),
            {
              status: nextStatus,
              timestamp: now,
              actor: adminUser.email || adminUser.uid,
              actorRole: adminUser.role,
              notes: String(body.notes || `Order updated to ${nextStatus}`).trim(),
            },
          ];

          if (nextStatus === 'Completed' && Array.isArray(ord.sellerCommissions)) {
            for (const sc of ord.sellerCommissions) {
              if (!sc.settled) {
                sc.settled = true;
                const sp = (db.sellerProfiles || []).find((s) => s.userId === sc.sellerId);
                if (sp) {
                  sp.pendingBalance = Math.max(0, Number(((sp.pendingBalance || 0) - sc.netAmount).toFixed(2)));
                  sp.balance = Number(((sp.balance || 0) + sc.netAmount).toFixed(2));
                }
              }
            }
          }

          db.notifications.unshift({
            id: `notif-${Date.now()}`,
            userId: ord.buyerUid,
            title: `Order #${ord.orderCode} Updated: ${nextStatus}`,
            message: ord.statusHistory[ord.statusHistory.length - 1].notes,
            type: 'order',
            link: `track.html?code=${ord.orderCode}`,
            read: false,
            createdAt: now,
          });
          appendAudit(db, adminUser, 'UPDATE_ORDER', 'ORDER', ord.id, `Order #${ord.orderCode} updated to ${nextStatus}.`);
          return ord;
        });
        return sendJson(res, 200, { order });
      }

      if (method === 'POST' && pathname === '/api/admin/products') {
        await requireStaff(req, jsonDb, PRODUCT_STAFF_ROLES);
        const body = await readJsonBody(req);
        const product = await jsonDb.mutate((db) => {
          const id = body.id && /^[a-zA-Z0-9_-]+$/.test(body.id) ? body.id : `prod-${Date.now()}`;
          const existingIdx = (db.products || []).findIndex((p) => p.id === id);
          const now = new Date().toISOString();
          const record = {
            ...(existingIdx >= 0 ? db.products[existingIdx] : {}),
            id,
            name: String(body.name || '').trim(),
            slug: String(body.name || id).toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            categoryId: String(body.categoryId || 'cat-gaming'),
            subcategoryId: String(body.subcategoryId || 'sub-mc'),
            originalPrice: Number(body.originalPrice || 0),
            discountPrice: body.discountPrice ? Number(body.discountPrice) : null,
            stockQuantity: parseInt(body.stockQuantity || 0, 10),
            warranty: String(body.warranty || '30-Day Full Replacement Warranty'),
            productType: String(body.productType || 'account'),
            status: String(body.status || 'active'),
            featured: Boolean(body.featured),
            description: String(body.description || '').trim(),
            images: Array.isArray(body.images) && body.images.length ? body.images : ['assets/images/hero_marketplace_gaming_1794043365368.jpg'],
            videos: Array.isArray(body.videos) ? body.videos : [],
            attachments: Array.isArray(body.attachments) ? body.attachments : [],
            sellerId: existingIdx >= 0 ? db.products[existingIdx].sellerId : 'xcm-official',
            sellerName: existingIdx >= 0 ? db.products[existingIdx].sellerName : 'XCM Network Official',
            rating: existingIdx >= 0 ? db.products[existingIdx].rating : 5.0,
            reviewCount: existingIdx >= 0 ? db.products[existingIdx].reviewCount : 0,
            createdAt: existingIdx >= 0 ? db.products[existingIdx].createdAt : now,
            updatedAt: now,
          };
          if (existingIdx >= 0) db.products[existingIdx] = record;
          else db.products.unshift(record);
          appendAudit(db, adminUser, existingIdx >= 0 ? 'UPDATE_PRODUCT' : 'CREATE_PRODUCT', 'PRODUCT', id, `Saved product "${record.name}".`);
          return record;
        });
        return sendJson(res, 200, { product });
      }

      const adminProdMatch = pathname.match(/^\/api\/admin\/products\/([a-zA-Z0-9_-]+)$/);
      if (method === 'DELETE' && adminProdMatch) {
        await requireStaff(req, jsonDb, PRODUCT_STAFF_ROLES);
        await jsonDb.mutate((db) => {
          db.products = (db.products || []).filter((p) => p.id !== adminProdMatch[1]);
          appendAudit(db, adminUser, 'DELETE_PRODUCT', 'PRODUCT', adminProdMatch[1], `Removed product ${adminProdMatch[1]}.`);
        });
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/admin/categories') {
        await requireStaff(req, jsonDb, PRODUCT_STAFF_ROLES);
        const body = await readJsonBody(req);
        const category = await jsonDb.mutate((db) => {
          const name = String(body.name || '').trim();
          const id = body.id && /^[a-zA-Z0-9_-]+$/.test(body.id)
            ? body.id
            : `cat-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
          const idx = (db.categories || []).findIndex((c) => c.id === id);
          const rec = {
            ...(idx >= 0 ? db.categories[idx] : { subcategories: [] }),
            id,
            name,
            slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            icon: body.icon || '📦',
            description: String(body.description || '').trim(),
            enabled: body.enabled !== false,
            order: idx >= 0 ? db.categories[idx].order : db.categories.length + 1,
          };
          if (idx >= 0) db.categories[idx] = rec;
          else db.categories.push(rec);
          appendAudit(db, adminUser, 'SAVE_CATEGORY', 'CATEGORY', id, `Saved category "${name}".`);
          return rec;
        });
        return sendJson(res, 200, { category });
      }

      const adminCatMatch = pathname.match(/^\/api\/admin\/categories\/([a-zA-Z0-9_-]+)$/);
      if (adminCatMatch) {
        await requireStaff(req, jsonDb, PRODUCT_STAFF_ROLES);
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const category = await jsonDb.mutate((db) => {
            const cat = (db.categories || []).find((c) => c.id === adminCatMatch[1]);
            if (!cat) throw new Error('Category not found.');
            if (typeof body.enabled === 'boolean') cat.enabled = body.enabled;
            return cat;
          });
          return sendJson(res, 200, { category });
        }
        if (method === 'DELETE') {
          await jsonDb.mutate((db) => {
            db.categories = (db.categories || []).filter((c) => c.id !== adminCatMatch[1]);
          });
          return sendJson(res, 200, { ok: true });
        }
      }

      if (method === 'POST' && pathname === '/api/admin/coupons') {
        await requireStaff(req, jsonDb, SUPER_ADMIN_ROLES);
        const body = await readJsonBody(req);
        const coupon = await jsonDb.mutate((db) => {
          const code = String(body.code || '').trim().toUpperCase();
          if (!code) throw new Error('Coupon code is required.');
          const doc = {
            id: `coup-${code.toLowerCase().replace(/[^a-z0-9]/g, '')}-${Date.now()}`,
            code,
            type: body.type === 'fixed' ? 'fixed' : 'percentage',
            value: Number(body.value || 10),
            minPurchase: Number(body.minPurchase || 0),
            expiryDate: String(body.expiryDate || '2027-12-31'),
            usageLimit: Number(body.usageLimit || 500),
            timesUsed: 0,
            active: true,
          };
          db.coupons.unshift(doc);
          appendAudit(db, adminUser, 'CREATE_COUPON', 'COUPON', doc.id, `Created coupon ${code}.`);
          return doc;
        });
        return sendJson(res, 201, { coupon });
      }

      const adminCoupMatch = pathname.match(/^\/api\/admin\/coupons\/([a-zA-Z0-9_-]+)$/);
      if (adminCoupMatch) {
        await requireStaff(req, jsonDb, SUPER_ADMIN_ROLES);
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const coupon = await jsonDb.mutate((db) => {
            const c = (db.coupons || []).find((x) => x.id === adminCoupMatch[1]);
            if (!c) throw new Error('Coupon not found.');
            if (typeof body.active === 'boolean') c.active = body.active;
            return c;
          });
          return sendJson(res, 200, { coupon });
        }
        if (method === 'DELETE') {
          await jsonDb.mutate((db) => {
            db.coupons = (db.coupons || []).filter((c) => c.id !== adminCoupMatch[1]);
          });
          return sendJson(res, 200, { ok: true });
        }
      }

      const adminRevMatch = pathname.match(/^\/api\/admin\/reviews\/([a-zA-Z0-9_-]+)$/);
      if (method === 'PUT' && adminRevMatch) {
        await requireStaff(req, jsonDb, STAFF_ROLES);
        const body = await readJsonBody(req);
        const review = await jsonDb.mutate((db) => {
          const rev = (db.reviews || []).find((r) => r.id === adminRevMatch[1]);
          if (!rev) throw new Error('Review not found.');
          if (body.status) rev.status = String(body.status);
          if (typeof body.isPinned === 'boolean') rev.isPinned = body.isPinned;
          return rev;
        });
        return sendJson(res, 200, { review });
      }

      const adminSellerMatch = pathname.match(/^\/api\/admin\/sellers\/([a-zA-Z0-9_-]+)$/);
      if (method === 'PUT' && adminSellerMatch) {
        await requireStaff(req, jsonDb, FINANCE_ROLES);
        const body = await readJsonBody(req);
        const seller = await jsonDb.mutate((db) => {
          const s = (db.sellerProfiles || []).find((x) => x.userId === adminSellerMatch[1]);
          if (!s) throw new Error('Seller profile not found.');
          s.status = body.status === 'suspended' ? 'suspended' : 'approved';
          if (s.status === 'approved') {
            const u = (db.users || []).find((usr) => usr.uid === s.userId || usr.id === s.userId);
            if (u && u.role === 'Customer') u.role = 'Seller';
          }
          appendAudit(db, adminUser, 'UPDATE_SELLER', 'SELLER', s.userId, `Set seller "${s.storeName}" to ${s.status}.`);
          return s;
        });
        return sendJson(res, 200, { seller });
      }

      const adminWithdrawMatch = pathname.match(/^\/api\/admin\/withdrawals\/([a-zA-Z0-9_-]+)$/);
      if (method === 'POST' && adminWithdrawMatch) {
        await requireStaff(req, jsonDb, FINANCE_ROLES);
        const body = await readJsonBody(req);
        const withdrawal = await jsonDb.mutate((db) => {
          const w = (db.withdrawals || []).find((x) => x.id === adminWithdrawMatch[1]);
          if (!w || w.status !== 'pending') throw new Error('Pending withdrawal not found.');
          const next = body.status === 'approved' ? 'approved' : 'rejected';
          w.status = next;
          w.processedAt = new Date().toISOString();
          w.processedBy = adminUser.email || adminUser.uid;
          if (next === 'approved') {
            const sp = (db.sellerProfiles || []).find((s) => s.userId === w.sellerId);
            if (sp) {
              sp.balance = Math.max(0, Number(((sp.balance || 0) - w.amount).toFixed(2)));
              sp.totalWithdrawn = Number(((sp.totalWithdrawn || 0) + w.amount).toFixed(2));
            }
          }
          appendAudit(db, adminUser, 'PROCESS_PAYOUT', 'WITHDRAWAL', w.id, `${next} $${w.amount} withdrawal for ${w.sellerName}.`);
          return w;
        });
        return sendJson(res, 200, { withdrawal });
      }

      const adminRoleMatch = pathname.match(/^\/api\/admin\/users\/([a-zA-Z0-9_-]+)\/role$/);
      if (method === 'PUT' && adminRoleMatch) {
        await requireStaff(req, jsonDb, SUPER_ADMIN_ROLES);
        const body = await readJsonBody(req);
        const newRole = String(body.role || 'Customer');
        if (!['Customer', 'Seller', ...STAFF_ROLES].includes(newRole)) {
          return sendJson(res, 400, { error: 'Invalid role value.' });
        }
        const user = await jsonDb.mutate((db) => {
          const u = (db.users || []).find((x) => x.uid === adminRoleMatch[1] || x.id === adminRoleMatch[1]);
          if (!u) throw new Error('User not found.');
          u.role = newRole;
          u.updatedAt = new Date().toISOString();
          appendAudit(db, adminUser, 'SET_USER_ROLE', 'USER', u.uid || u.id, `Assigned role "${newRole}" to ${u.email}.`);
          return sanitizeUserRecord(u);
        });
        return sendJson(res, 200, { user });
      }

      if (method === 'PUT' && pathname === '/api/admin/settings/bank') {
        await requireStaff(req, jsonDb, SUPER_ADMIN_ROLES);
        const body = await readJsonBody(req);
        const bankDetails = await jsonDb.mutate((db) => {
          db.bankDetails = {
            bankName: String(body.bankName || '').trim(),
            accountHolder: String(body.accountHolder || '').trim(),
            accountNumber: String(body.accountNumber || '').trim(),
            branch: String(body.branch || '').trim(),
            paymentDeadlineHours: Number(body.paymentDeadlineHours || 24),
            paymentInstructions: String(body.paymentInstructions || '').trim(),
          };
          appendAudit(db, adminUser, 'UPDATE_BANK_DETAILS', 'SETTINGS', 'bankDetails', 'Updated corporate bank transfer configuration.');
          return db.bankDetails;
        });
        return sendJson(res, 200, { bankDetails });
      }

      if (method === 'PUT' && pathname === '/api/admin/settings/site') {
        await requireStaff(req, jsonDb, SUPER_ADMIN_ROLES);
        const body = await readJsonBody(req);
        const siteSettings = await jsonDb.mutate((db) => {
          db.siteSettings = {
            ...db.siteSettings,
            maintenanceMode: Boolean(body.maintenanceMode),
            maintenanceMessage: String(body.maintenanceMessage || '').trim(),
            estimatedReturnTime: String(body.estimatedReturnTime || '').trim(),
            marketplaceCommissionPercent: Number(body.marketplaceCommissionPercent ?? 10),
            announcementText: String(body.announcementText || '').trim(),
            discordInviteUrl: String(body.discordInviteUrl || '').trim(),
            currentTheme: String(body.currentTheme || 'default'),
          };
          appendAudit(db, adminUser, 'UPDATE_SITE_SETTINGS', 'SETTINGS', 'siteSettings', 'Updated site settings and theme.');
          return db.siteSettings;
        });
        return sendJson(res, 200, { siteSettings });
      }

      if (method === 'POST' && pathname === '/api/admin/seed') {
        await requireStaff(req, jsonDb, SUPER_ADMIN_ROLES);
        const counts = await jsonDb.mutate((db) => {
          const resCounts = jsonDb.resetSeedCatalog(db);
          appendAudit(db, adminUser, 'SEED_CATALOG', 'SYSTEM', 'xcm-store', 'Reset default catalog, coupons, reviews, and bank settings in JSON store.');
          return resCounts;
        });
        return sendJson(res, 200, { ok: true, counts });
      }
    }

    return sendJson(res, 404, { error: 'API route not found.' });
  } catch (err) {
    return sendError(res, err);
  }
}
