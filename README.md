# XCM Store — Pure HTML5 / CSS3 / Vanilla JS + Persistent Hosting Storage Architecture

**XCM Store** is the digital marketplace platform for **XCM Network** — built using **HTML5**, **CSS3**, **Vanilla JavaScript (ES6+)** on the frontend, a pure **Node.js HTTP backend (`server.js`)**, **Firebase Authentication** (Email/Password + Google Sign-In), and **Persistent Hosting Server Storage** + **JSON Data Management** (zero Cloud Firestore, zero Firebase Storage, zero TypeScript, zero frontend frameworks).

---

## 1. Architecture Overview

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | HTML5, CSS3, Vanilla ES6+ JS | Storefront, search/filtering, cart, 8-digit order tracker, Customer Dashboard, Seller Studio, RBAC Admin Console |
| **Authentication** | Firebase Authentication (`xcm-store`) | Email/Password + Google Sign-In; verified server-side via `firebase-admin/auth` `verifyIdToken()` |
| **Database** | JSON Database (`STORAGE_ROOT/data/xcm-store.json`) | Atomic serialized writes storing products, categories, orders, 8-digit lookup codes, users/roles, sellers, withdrawals, coupons, reviews, settings, audit logs, and file metadata |
| **Media & Vault** | Persistent Hosting Storage (`HostingStorageAdapter`) | Directory-partitioned uploads (`product-images`, `videos`, `payment-slips`, `attachments`), byte-range streaming for videos, magic-byte inspection, replacement, and deletion |
| **Netlify Adapter** | `netlify/functions/api.mjs` + `netlify.toml` | Runs `/api/*` using Netlify Blobs or S3-compatible storage (Cloudflare R2 / AWS S3 / Backblaze B2) since Netlify's local filesystem is ephemeral |

---

## 2. Project Directory Structure

```text
xcm-store/
├── index.html                  # Homepage (hero, divisions, featured drops, promo XCM25, reviews, FAQ)
├── server.js                   # Pure Node.js HTTP server (serves static UI + /api/* backend)
├── package.json                # Runtime dependencies (firebase-admin, busboy) & npm scripts
├── .env.example                # Environment variable template (PORT, STORAGE_DRIVER, STORAGE_ROOT, S3_*)
├── _redirects                  # Static route aliases
├── netlify.toml                # Netlify build + /api/* -> /.netlify/functions/api redirect
├── netlify/functions/api.mjs   # Serverless bridge with STORAGE_DRIVER=netlify-blobs / s3
├── data/
│   └── xcm_database.json       # Seed template (copied once into STORAGE_ROOT/data/xcm-store.json)
├── lib/
│   ├── storage-adapter.js      # Local persistent FS + S3 SigV4 + Netlify Blobs storage drivers
│   ├── db-store.js             # Atomic JSON database with write queue & auto-seeding
│   ├── auth-middleware.js      # Firebase ID token verification & server-side RBAC checks
│   └── api-router.js           # Complete REST API (auth, catalog, files, orders, slips, seller, admin)
├── pages/
│   ├── login.html              # Email/Password + Google Sign-In
│   ├── register.html           # Registration + profile sync
│   ├── products.html           # Catalog search, category tabs, stock filter, sorting
│   ├── product-details.html    # Product gallery, video showcase, attachments, packages, verified reviews
│   ├── cart.html               # Cart & server-validated promo coupons
│   ├── checkout.html           # Order placement (8-digit code) + private bank receipt upload
│   ├── track.html              # 8-digit verification tracker + protected slip preview/replacement
│   ├── dashboard.html          # Customer portal (Orders, Wishlist, Notifications, Profile/Password)
│   ├── seller.html             # Creator Marketplace Studio & commission payout requests
│   ├── support.html            # Customer support inquiry dispatch -> Admin inbox
│   ├── legal.html              # Terms, Privacy Policy, Refund Policy
│   └── admin.html              # Full RBAC Admin Panel (including Media & Files vault)
├── css/
│   ├── style.css               # Design tokens, dark glass surfaces, cards, seasonal themes
│   ├── responsive.css          # Mobile navigation & grid breakpoints
│   └── dashboard.css           # Sidebar shell, KPI grids, tables, inspector views
├── js/
│   ├── firebase-config.js      # Firebase Auth init + authenticated fetch & blob helpers
│   ├── utils.js                # Layout shell, seasonal theme sync, notifications, UI helpers
│   ├── auth.js                 # Login, register, Google Sign-In, profile update
│   ├── products.js             # Catalog API, card renderer, wishlist sync, verified reviews
│   ├── cart.js                 # Persistent cart & /api/coupons/validate
│   ├── checkout.js             # Order creation & multipart receipt upload validation
│   ├── orders.js               # Buyer order history & 8-digit tracker lookup
│   ├── seller.js               # Seller onboarding, draft listings & withdrawal requests
│   └── admin.js                # Full RBAC admin console + Media & Files manager
└── assets/
    ├── icons/xcm-logo.png
    └── images/                 # Curated product & hero artwork
```

---

## 3. Firebase Authentication Configuration (`xcm-store`)

Firestore and Firebase Storage are **disabled/removed**. Only **Firebase Authentication** is required:

1. Open [Firebase Console](https://console.firebase.google.com/) and select project **`xcm-store`**.
2. Go to **Authentication → Sign-in method** and enable:
   - **Email/Password**
   - **Google** (configure a valid support email)
3. Go to **Authentication → Settings → Authorized domains** and add every domain where you will host or preview the app (e.g., `localhost`, your Render/Railway/VPS domain, and your `*.netlify.app` or custom domain).
4. **Admin Access**:
   - Verified owner emails (`dilnathsathnidu750@gmail.com`, `owner@xcmnetwork.com` with `email_verified: true`) are automatically granted `Owner` role on first `/api/auth/sync`.
   - Additional staff roles (`Super Admin`, `Admin`, `Finance Manager`, `Order Manager`, `Product Manager`, `Support Manager`, `Moderator`) can be assigned by an `Owner` / `Super Admin` inside **Admin Panel → Staff & RBAC**.

---

## 4. Persistent Hosting Filesystem Storage Setup

`lib/storage-adapter.js` organizes uploaded files into dedicated directories and keeps metadata inside `STORAGE_ROOT/data/xcm-store.json`:

- `uploads/product-images/` — Public catalog images (`.png`, `.jpg`, `.jpeg`, `.webp`, max 5 MB)
- `uploads/videos/` — Public product showcase videos (`.mp4`, `.webm`, max 50 MB, streamed with HTTP `206` byte-range support)
- `uploads/payment-slips/` — Private buyer bank wire receipts (`.png`, `.jpg`, `.jpeg`, `.webp`, max 5 MB, owner + staff only)
- `uploads/attachments/` — Admin/product attachments (`.pdf`, `.txt`, `.zip`, images, max 15 MB)
- `data/xcm-store.json` — Atomic JSON database (`tmp -> rename`)

### Local / VPS / Render / Railway / Fly.io (Persistent Disk)

1. Mount a persistent disk volume on your host (for example `/var/data/xcm-store`).
2. Set environment variables (see `.env.example`):
   ```bash
   PORT=3000
   FIREBASE_PROJECT_ID=xcm-store
   STORAGE_DRIVER=local
   STORAGE_ROOT=/var/data/xcm-store
   ```
3. Run:
   ```bash
   npm install
   npm start
   ```
   > **Guardrail**: `STORAGE_ROOT` explicitly forbids `/tmp` and verifies write/read/delete persistence on startup. Files uploaded before restarts or redeployments remain intact because `/var/data/xcm-store` lives on the attached persistent disk.

---

## 5. Netlify Deployment Instructions (Ephemeral FS Warning & Persistent Solutions)

**Important Platform Verification**:
Netlify hosts static files on a global CDN and executes backend code inside stateless Netlify Functions whose local disk is **ephemeral** (wiped between function cold starts and redeployments). Writing uploaded files or `xcm-store.json` to Netlify's local filesystem will cause data loss.

This project handles Netlify properly with two persistent cloud storage adapters built into `lib/storage-adapter.js` and `netlify/functions/api.mjs`:

### Option A — Netlify + Netlify Blobs (Zero Extra Cloud Account)
1. Upload or connect the repository (or generated `dist/` bundle) to **Netlify**.
2. Keep the included `netlify.toml` (`publish = "."`, `functions = "netlify/functions"`, `/api/* -> /.netlify/functions/api`).
3. Ensure **`@netlify/blobs`** is installed or use Netlify's built-in Functions environment with `STORAGE_DRIVER=netlify-blobs` (default inside `netlify/functions/api.mjs`).
4. Set `FIREBASE_PROJECT_ID=xcm-store` in **Site configuration → Environment variables**.

### Option B — Netlify + Cloudflare R2 / AWS S3 / Backblaze B2 (Recommended for Large Media)
`lib/storage-adapter.js` includes a zero-dependency **AWS SigV4** client (`STORAGE_DRIVER=s3`):
1. Create a private bucket on Cloudflare R2, AWS S3, or Backblaze B2.
2. Add these environment variables in Netlify:
   ```bash
   STORAGE_DRIVER=s3
   S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
   S3_REGION=auto
   S3_BUCKET=xcm-store-vault
   S3_ACCESS_KEY_ID=<your-access-key>
   S3_SECRET_ACCESS_KEY=<your-secret-key>
   ```
3. Add your Netlify URL (`https://your-site.netlify.app`) to **Firebase Console → Authentication → Authorized domains**.

---

## 6. Backend API Endpoints (`lib/api-router.js`)

| Method & Route | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /api/health` | Public | Verifies server + storage persistence (`persistenceVerified`) |
| `GET /api/store/bootstrap` | Public | Loads settings, bank details, active categories, active products, approved reviews |
| `GET /api/products` & `GET /api/products/:id` | Public | Catalog filtering, search, sorting, and product detail lookup |
| `POST /api/auth/sync` & `PATCH /api/auth/profile` | Auth | Verifies Firebase ID token and syncs/updates profile & wishlist |
| `GET /api/files` | Staff | Lists stored file metadata filtered by directory category |
| `POST /api/files/upload` | Staff (or Buyer for own slip) | Multipart upload with MIME, extension, size, and magic-byte validation |
| `GET /api/files/:id` | Public or Owner/Staff | Serves public assets (with video byte-ranges) or auth-gated private slips |
| `PUT /api/files/:id` & `DELETE /api/files/:id` | Staff (or Owner on slip PUT) | Replaces or permanently deletes stored file & metadata |
| `POST /api/coupons/validate` | Public | Server-side coupon calculation (`XCM25`, `WELCOME15`, etc.) |
| `POST /api/reviews` | Auth (Verified Buyer) | Submits verified review if caller owns a `Completed` order |
| `POST /api/orders` & `GET /api/orders/mine` | Auth | Creates order with server prices & unique 8-digit code; lists buyer orders |
| `GET /api/orders/lookup/:code` | Public (8-digit sanitized) / Owner | Returns non-PII tracker view for 8-digit code or full details for owner/staff |
| `POST /api/orders/:id/slip` | Owner / Staff | Uploads private receipt image into `payment-slips` |
| `GET /api/notifications/mine`, `PATCH .../read`, `POST /api/support` | Auth | Notification inbox and support ticket alerts |
| `GET /api/seller/me`, `POST /api/seller/apply`, `/products`, `/withdrawals` | Auth / Seller | Seller application, draft product submission, and payout requests |
| `/api/admin/*` | Staff RBAC | Full orders/slip verification, products, categories, coupons, reviews, sellers, withdrawals, staff roles, bank/site settings, seed reset |

---

## 7. Security Safeguards

- **Server-Side Firebase Token Verification**: All protected routes verify the `Authorization: Bearer <idToken>` header using `firebase-admin/auth`.
- **RBAC Enforcement**: Admin actions check caller roles (`Owner`, `Super Admin`, `Admin`, `Finance Manager`, `Order Manager`, `Product Manager`, `Support Manager`, `Moderator`) server-side; owner email bootstrap requires `email_verified === true`.
- **Path Traversal Prevention & Privacy**: All disk keys resolve strictly inside `STORAGE_ROOT` (`resolved.startsWith(baseDir + path.sep)`), `/tmp` is rejected, static hosting blocks `storage/`, `lib/`, `data/`, `.env`, and API responses never leak server filesystem paths.
- **File Content Validation**: Uploaded files must match allowed extensions, MIME types, size limits (5 MB images/slips, 15 MB attachments, 50 MB videos), and binary magic bytes (PNG/JPEG/WEBP/MP4/WEBM/PDF/ZIP).
- **Private Payment Slips**: Receipt images default to `visibility: "private"` and require an authenticated `Bearer` token proving order ownership or Staff status (`fetchProtectedBlobUrl`).

---

## 8. Feature Testing Checklist

1. **Health & Persistence**:
   - Start `npm start` (`node server.js`), open `GET /api/health`, confirm `ok: true` and `persistenceVerified: true`.
2. **Storefront & Catalog**:
   - Visit `index.html`, verify categories, featured products, coupon banner (`XCM25`), reviews, and FAQ render cleanly.
   - Open `pages/products.html`, test search, category/subcategory tabs, In Stock filter, and sort order.
   - Open `pages/product-details.html`, verify gallery, specs, service package tier switching, quantity selector, wishlist toggle, video playback (if uploaded), and attachments.
3. **Firebase Authentication**:
   - Register via Email/Password on `pages/register.html` and sign in via Google on `pages/login.html`. Confirm user role syncs in top-right account menu.
4. **Cart, Checkout & 8-Digit Order Slip Upload**:
   - Add product to cart, apply coupon `XCM25` on `pages/cart.html`, proceed to `pages/checkout.html`.
   - Generate order -> confirm unique 8-digit order code & bank wire details appear.
   - Upload a PNG/JPG/WEBP receipt under 5 MB -> verify status updates to `Slip Uploaded` and redirects to `pages/track.html?code=<8-digits>`.
   - Verify non-image or >5 MB files are rejected cleanly.
   - Verify unauthenticated `GET /api/files/<slipId>` returns `401` while signed-in owner / staff renders the preview via `Blob` URL.
5. **Admin Panel & Media Vault**:
   - Sign in with an authorized Owner/Staff account and open `pages/admin.html`.
   - Open **📁 Media & Files** tab: upload a product image, a showcase `.mp4`/`.webm` video, and an attachment; preview video & image; test **Replace** and **Delete**.
   - Open **📦 Products** -> Add/Edit product -> upload image/video inline and save -> verify it appears in catalog and `product-details.html`.
   - Open **🧾 Orders & Slips** -> Inspect order -> confirm private slip preview loads -> attach Discord ticket -> Verify Payment / Mark Completed.
   - Open **⚙ Site & Themes** -> switch theme (e.g. `cyberpunk`) or toggle Maintenance Mode -> verify storefront reflects changes while Staff retains admin bypass.
   - Open **💾 Storage & Audit** -> confirm `Storage Driver`, `Persistence Verified`, and Audit Logs record admin actions.
6. **Persistence Across Restart**:
   - Stop `server.js`, restart `npm start`, reload the catalog, Media Vault, and Customer Orders — confirm all orders, products, settings, and uploaded files remain intact.
