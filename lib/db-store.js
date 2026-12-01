// ============================================================================
// XCM STORE — Persistent JSON Database Manager (Zero Firestore)
// Stores application state & file metadata in STORAGE_ROOT/data/xcm-store.json
// (or remote S3 / Netlify Blobs JSON store when running on ephemeral hosts).
// ============================================================================

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

function normalizeAssetString(url) {
  if (!url || typeof url !== 'string') return url;
  return url.replace(/^\/?src\/assets\//, 'assets/');
}

function buildDefaultSeedData() {
  const seedPath = path.resolve(process.cwd(), 'data', 'xcm_database.json');
  let raw = {};
  if (fs.existsSync(seedPath)) {
    try {
      raw = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    } catch {
      raw = {};
    }
  }

  // Strip any legacy password hashes and normalize static image paths
  const cleanUsers = (raw.users || []).map((u) => {
    const { passwordHash: _removed, password: _removed2, ...rest } = u;
    return {
      ...rest,
      uid: rest.uid || rest.id,
      email: String(rest.email || '').toLowerCase(),
      wishlist: Array.isArray(rest.wishlist) ? rest.wishlist : [],
    };
  });

  const cleanProducts = (raw.products || []).map((p) => ({
    ...p,
    images: (p.images || []).map(normalizeAssetString),
    videos: Array.isArray(p.videos) ? p.videos : [],
    attachments: Array.isArray(p.attachments) ? p.attachments : [],
  }));

  const cleanOrders = (raw.orders || []).map((o) => ({
    ...o,
    buyerUid: o.buyerUid || o.customerId || '',
    paymentSlipFileId: o.paymentSlipFileId || '',
    paymentSlipUrl: normalizeAssetString(o.paymentSlipUrl || ''),
    paymentSlipHistory: Array.isArray(o.paymentSlipHistory) ? o.paymentSlipHistory : [],
    items: (o.items || []).map((it) => ({
      ...it,
      productImage: normalizeAssetString(it.productImage || ''),
    })),
  }));

  return {
    siteSettings: raw.siteSettings || {
      maintenanceMode: false,
      maintenanceMessage:
        'XCM Store is currently undergoing scheduled infrastructure upgrades. We will be back online shortly.',
      estimatedReturnTime: '2026-12-01 16:00 UTC',
      marketplaceCommissionPercent: 10,
      currentTheme: 'default',
      announcementText:
        'EXCLUSIVE: Use coupon code XCM25 for 25% OFF your entire digital gaming & Discord cart!',
      discordInviteUrl: 'https://discord.gg/xcmnetwork',
      supportEmail: 'support@xcmnetwork.com',
      storeUrl: 'store.xcmnetwork.com',
    },
    bankDetails: raw.bankDetails || {
      bankName: 'XCM Global Commerce Bank',
      accountHolder: 'XCM NETWORK DIGITAL SERVICES LLC',
      accountNumber: '9042-8812-7741-002',
      branch: 'International Tech Financial Center, Suite 400',
      paymentInstructions:
        '1. Transfer the exact order total via online banking or direct wire.\n2. Enter your unique 8-digit Order Code as the transfer reference.\n3. Upload a clear image screenshot of your bank transfer receipt.\n4. XCM Finance Staff verify payment and authorize Discord Ticket Verification.',
      paymentDeadlineHours: 24,
    },
    categories: raw.categories || [],
    products: cleanProducts,
    coupons: raw.coupons || [],
    users: cleanUsers,
    sellerProfiles: raw.sellerProfiles || [],
    withdrawals: raw.withdrawals || [],
    orders: cleanOrders,
    reviews: raw.reviews || [],
    auditLogs: raw.auditLogs || [],
    notifications: raw.notifications || [],
    files: Array.isArray(raw.files) ? raw.files : [],
  };
}

export class JsonDatabaseStore {
  constructor(storageAdapter) {
    this.storage = storageAdapter;
    this.dbFilePath = path.join(storageAdapter.dataDir, 'xcm-store.json');
    this.writeQueue = Promise.resolve();
    this.cache = null;
  }

  async init() {
    if (this.storage.driver === 'local') {
      if (!fs.existsSync(this.dbFilePath)) {
        const seeded = buildDefaultSeedData();
        await this.#writeRawLocal(seeded);
        this.cache = seeded;
      } else {
        const content = await fsp.readFile(this.dbFilePath, 'utf8');
        this.cache = JSON.parse(content);
      }
      return;
    }

    if (this.storage.driver === 'netlify-blobs') {
      const { getStore } = await import('@netlify/blobs');
      const store = getStore('xcm-store-data');
      const existing = await store.get('xcm-store.json', { type: 'json' });
      if (!existing) {
        const seeded = buildDefaultSeedData();
        await store.setJSON('xcm-store.json', seeded);
        this.cache = seeded;
      } else {
        this.cache = existing;
      }
      return;
    }

    // S3-compatible JSON store
    const buf = await this.storage.getFile('attachments/xcm-store-db.txt').catch(() => null);
    if (!buf) {
      const seeded = buildDefaultSeedData();
      this.cache = seeded;
      await this.#persist(seeded);
    } else {
      this.cache = JSON.parse(buf.toString('utf8'));
    }
  }

  async #writeRawLocal(data) {
    await fsp.mkdir(this.storage.dataDir, { recursive: true });
    const stagePath = path.join(
      this.storage.dataDir,
      `xcm-store.stage-${crypto.randomBytes(4).toString('hex')}.json`
    );
    await fsp.writeFile(stagePath, JSON.stringify(data, null, 2), 'utf8');
    await fsp.rename(stagePath, this.dbFilePath);
  }

  async #persist(data) {
    if (this.storage.driver === 'local') {
      await this.#writeRawLocal(data);
    } else if (this.storage.driver === 'netlify-blobs') {
      const { getStore } = await import('@netlify/blobs');
      const store = getStore('xcm-store-data');
      await store.setJSON('xcm-store.json', data);
    } else if (this.storage.driver === 's3') {
      const buf = Buffer.from(JSON.stringify(data, null, 2), 'utf8');
      // Store JSON DB under private s3 key directly via adapter extension
      await this.storage.putFile({
        category: 'attachments',
        fileId: 'xcm-store-db',
        ext: 'txt',
        buffer: buf,
        mimeType: 'text/plain',
      });
    }
  }

  async read() {
    if (!this.cache) {
      await this.init();
    }
    return this.cache;
  }

  async mutate(mutatorFn) {
    const run = async () => {
      const db = await this.read();
      const result = await mutatorFn(db);
      await this.#persist(db);
      return result;
    };
    const next = this.writeQueue.then(run, run);
    this.writeQueue = next.catch(() => {});
    return next;
  }

  resetSeedCatalog(db) {
    const defaults = buildDefaultSeedData();
    db.siteSettings = defaults.siteSettings;
    db.bankDetails = defaults.bankDetails;
    db.categories = defaults.categories;
    db.products = defaults.products;
    db.coupons = defaults.coupons;
    db.reviews = defaults.reviews;
    return {
      categories: db.categories.length,
      products: db.products.length,
      coupons: db.coupons.length,
      reviews: db.reviews.length,
    };
  }
}
