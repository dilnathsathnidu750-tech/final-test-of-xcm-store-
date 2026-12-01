// ============================================================================
// XCM STORE — RBAC Admin Dashboard Controller (Vanilla ES6+ & Hosting Storage)
// Uses Firebase Authentication + Server API + Persistent Hosting File Storage
// ============================================================================

import {
  auth,
  apiFetch,
  fetchProtectedBlobUrl,
  checkBackendHealth,
} from './firebase-config.js';
import {
  getCurrentUserProfile,
  STAFF_ROLES,
} from './auth.js';
import {
  DEFAULT_STORE_DATA,
  escapeHtml,
  formatBytes,
  formatCurrency,
  formatDate,
  getStatusBadgeClass,
  initLayout,
  pageUrl,
  resolveAssetUrl,
  showConfirmModal,
  showToast,
} from './utils.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';

const CURATED_IMAGES = [
  { label: 'Minecraft Account', url: 'assets/images/product_minecraft_account_1794043365430.jpg' },
  { label: 'Discord Nitro', url: 'assets/images/product_discord_nitro_1794043366446.jpg' },
  { label: 'GTA V Account', url: 'assets/images/product_gta_v_account_1794043367273.jpg' },
  { label: 'Server Setup Service', url: 'assets/images/product_server_setup_service_1794043367242.jpg' },
  { label: 'Marketplace Hero', url: 'assets/images/hero_marketplace_gaming_1794043365368.jpg' },
];

const ORDER_STATUSES = [
  'Pending Payment',
  'Slip Uploaded',
  'Under Review',
  'Payment Verified',
  'Discord Verification',
  'Processing',
  'Completed',
  'Rejected',
  'Cancelled',
  'Refunded',
];

const state = {
  tab: new URLSearchParams(window.location.search).get('tab') || 'dashboard',
  user: null,
  profile: null,
  orders: [],
  products: [],
  categories: [],
  coupons: [],
  reviews: [],
  users: [],
  sellers: [],
  withdrawals: [],
  auditLogs: [],
  files: [],
  siteSettings: { ...DEFAULT_STORE_DATA.siteSettings },
  bankDetails: { ...DEFAULT_STORE_DATA.bankDetails },
  storageStatus: { driver: 'local', persistenceVerified: false },
  orderFilter: 'all',
  orderSearch: '',
  productSearch: '',
  fileFilter: 'all',
  selectedOrderId: null,
};

async function loadAllAdminData() {
  const data = await apiFetch('api/admin/overview', { requireAuthToken: true });
  state.orders = data.orders || [];
  state.products = data.products || [];
  state.categories = data.categories || [];
  state.coupons = data.coupons || [];
  state.reviews = data.reviews || [];
  state.users = data.users || [];
  state.sellers = data.sellers || [];
  state.withdrawals = data.withdrawals || [];
  state.auditLogs = data.auditLogs || [];
  state.files = data.files || [];
  if (data.siteSettings) state.siteSettings = { ...DEFAULT_STORE_DATA.siteSettings, ...data.siteSettings };
  if (data.bankDetails) state.bankDetails = { ...DEFAULT_STORE_DATA.bankDetails, ...data.bankDetails };
  if (data.storageStatus) state.storageStatus = data.storageStatus;
}

function renderSidebar() {
  const tabs = [
    { id: 'dashboard', label: '📊 Overview' },
    { id: 'orders', label: '🧾 Orders & Slips' },
    { id: 'products', label: '📦 Products' },
    { id: 'files', label: '📁 Media & Files' },
    { id: 'categories', label: '🗂 Categories' },
    { id: 'coupons', label: '🏷 Coupons' },
    { id: 'reviews', label: '⭐ Reviews' },
    { id: 'sellers', label: '🏪 Sellers & Payouts' },
    { id: 'staff', label: '🛡 Staff & RBAC' },
    { id: 'bank', label: '🏦 Bank Details' },
    { id: 'settings', label: '⚙ Site & Themes' },
    { id: 'storage', label: '💾 Storage & Audit' },
  ];

  return `
    <aside class="dashboard-sidebar" aria-label="Admin Navigation">
      <div class="sidebar-section-title">XCM Admin Console</div>
      ${tabs
        .map(
          (t) => `
        <button type="button" class="sidebar-btn ${state.tab === t.id ? 'active' : ''}" data-admin-tab="${t.id}">
          ${t.label}
        </button>`
        )
        .join('')}
    </aside>
  `;
}

function renderOverviewTab() {
  const totalRevenue = state.orders
    .filter((o) => !['Rejected', 'Cancelled', 'Refunded'].includes(o.status))
    .reduce((sum, o) => sum + Number(o.finalPrice || 0), 0);
  const pendingSlips = state.orders.filter((o) => ['Slip Uploaded', 'Under Review'].includes(o.status)).length;
  const activeProds = state.products.filter((p) => p.status === 'active').length;
  const storedFiles = state.files.length;

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:20px;">
      <div>
        <h1 class="font-display" style="margin:0;font-size:24px;">Operations Overview</h1>
        <p class="text-muted" style="margin:4px 0 0;font-size:12.5px;">Signed in as ${escapeHtml(state.profile?.email || '')} (${escapeHtml(state.profile?.role || 'Staff')})</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-secondary btn-sm" id="admin-refresh-btn">🔄 Refresh Store Data</button>
        <button type="button" class="btn btn-primary btn-sm" id="admin-seed-btn">🌱 Reset Default Catalog</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Gross Order Volume</div>
        <div class="kpi-value text-emerald">${formatCurrency(totalRevenue)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Slips Awaiting Review</div>
        <div class="kpi-value text-gold">${pendingSlips}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Active Products</div>
        <div class="kpi-value">${activeProds}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Hosted Vault Files</div>
        <div class="kpi-value">${storedFiles}</div>
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 12px;font-size:15px;">Recent Orders Requiring Action</h3>
      ${
        state.orders.length === 0
          ? '<p class="text-muted" style="margin:0;">No orders recorded yet.</p>'
          : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>8-Digit Code</th>
                <th>Customer</th>
                <th>Total</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${state.orders
                .slice(0, 6)
                .map(
                  (o) => `
                <tr>
                  <td class="font-mono text-gold"><strong>${escapeHtml(o.orderCode)}</strong></td>
                  <td>${escapeHtml(o.customerName)}<div class="text-dim" style="font-size:11px;">${escapeHtml(o.customerEmail)}</div></td>
                  <td class="font-mono">${formatCurrency(o.finalPrice)}</td>
                  <td><span class="status-badge ${getStatusBadgeClass(o.status)}">${escapeHtml(o.status)}</span></td>
                  <td><button type="button" class="btn btn-secondary btn-sm" data-inspect-order="${escapeHtml(o.id)}">Inspect</button></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`
      }
    </div>
  `;
}

function renderOrdersTab() {
  const filtered = state.orders.filter((o) => {
    if (state.orderFilter !== 'all' && o.status !== state.orderFilter) return false;
    if (state.orderSearch.trim()) {
      const q = state.orderSearch.trim().toLowerCase();
      return (
        String(o.orderCode || '').toLowerCase().includes(q) ||
        String(o.customerEmail || '').toLowerCase().includes(q) ||
        String(o.buyerUid || '').toLowerCase().includes(q) ||
        String(o.customerName || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const selected = state.selectedOrderId
    ? state.orders.find((o) => o.id === state.selectedOrderId)
    : null;

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:18px;">
      <div>
        <h1 class="font-display" style="margin:0;font-size:24px;">Orders & Manual Bank Slip Verification</h1>
        <p class="text-muted" style="margin:4px 0 0;font-size:12.5px;">Verify uploaded bank slips against 8-digit order codes, attach Discord tickets, and finalize fulfillment.</p>
      </div>
    </div>

    <div class="card" style="margin-bottom:18px;display:flex;gap:12px;flex-wrap:wrap;align-items:center;">
      <input type="search" class="input" id="admin-order-search" value="${escapeHtml(state.orderSearch)}" placeholder="Search 8-digit code, email, or buyerUid..." style="max-width:320px;" />
      <select class="select" id="admin-order-filter" style="max-width:220px;">
        <option value="all" ${state.orderFilter === 'all' ? 'selected' : ''}>All Statuses</option>
        ${ORDER_STATUSES.map((s) => `<option value="${s}" ${state.orderFilter === s ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
    </div>

    <div class="table-wrap" style="margin-bottom:22px;">
      <table class="data-table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Buyer / UID</th>
            <th>Total</th>
            <th>Receipt Ref</th>
            <th>Status</th>
            <th>Created</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${
            filtered.length === 0
              ? '<tr><td colspan="7" class="text-muted" style="text-align:center;padding:24px;">No matching orders found.</td></tr>'
              : filtered
                  .map(
                    (o) => `
              <tr>
                <td class="font-mono text-gold"><strong>${escapeHtml(o.orderCode)}</strong></td>
                <td>
                  <strong>${escapeHtml(o.customerName)}</strong>
                  <div class="text-dim" style="font-size:11px;">${escapeHtml(o.customerEmail)}</div>
                  <div class="font-mono text-dim" style="font-size:10px;">UID: ${escapeHtml(o.buyerUid || o.customerId || '—')}</div>
                </td>
                <td class="font-mono">${formatCurrency(o.finalPrice)}</td>
                <td class="font-mono" style="font-size:11px;max-width:180px;word-break:break-all;">
                  ${o.paymentSlipFileId ? escapeHtml(o.paymentSlipFileId) : o.paymentSlipUrl ? 'Uploaded' : '<span class="text-dim">No slip uploaded</span>'}
                </td>
                <td><span class="status-badge ${getStatusBadgeClass(o.status)}">${escapeHtml(o.status)}</span></td>
                <td style="font-size:11.5px;">${formatDate(o.createdAt)}</td>
                <td>
                  <button type="button" class="btn btn-primary btn-sm" data-inspect-order="${escapeHtml(o.id)}">Manage</button>
                </td>
              </tr>`
                  )
                  .join('')
          }
        </tbody>
      </table>
    </div>

    ${
      selected
        ? `
      <div class="card" id="order-inspector-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
          <h3 style="margin:0;">Inspecting Order <span class="font-mono text-gold">#${escapeHtml(selected.orderCode)}</span></h3>
          <button type="button" class="btn btn-ghost btn-sm" id="close-order-inspector">✕ Close</button>
        </div>
        <div class="grid-2">
          <div>
            <h4 style="margin:0 0 10px;font-size:13px;">Bank Receipt & Storage Metadata</h4>
            <p class="text-dim font-mono" style="font-size:11px;word-break:break-all;">
              File Reference: ${escapeHtml(selected.paymentSlipFileId || 'Not uploaded yet')}
            </p>
            ${
              selected.paymentSlipUrl
                ? `<div id="admin-slip-loading" class="text-dim" style="font-size:12px;">Authenticating private slip preview...</div>
                   <img id="admin-slip-preview" alt="Payment Slip" class="slip-preview-img hidden" />`
                : '<div class="alert alert-warning">Customer has not uploaded a receipt image yet.</div>'
            }
            ${
              Array.isArray(selected.paymentSlipHistory) && selected.paymentSlipHistory.length > 0
                ? `<div style="margin-top:12px;">
                    <strong style="font-size:12px;">Receipt History (${selected.paymentSlipHistory.length})</strong>
                    <ul style="margin:6px 0 0;padding-left:16px;font-size:11.5px;" class="text-muted">
                      ${selected.paymentSlipHistory
                        .map((h) => `<li>${escapeHtml(h.fileName || h.id)} · ${formatDate(h.uploadedAt)} (${escapeHtml(h.mimeType || 'image/*')})</li>`)
                        .join('')}
                    </ul>
                  </div>`
                : ''
            }
          </div>

          <form id="admin-order-action-form" style="display:flex;flex-direction:column;gap:12px;">
            <div class="form-group">
              <label class="form-label">Order Status</label>
              <select class="select" name="status">
                ${ORDER_STATUSES.map((s) => `<option value="${s}" ${selected.status === s ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Discord Ticket Number</label>
              <input type="text" class="input" name="discordTicketNumber" value="${escapeHtml(selected.discordTicketNumber || '')}" placeholder="e.g. XCM-1042" />
            </div>
            <div class="form-group">
              <label class="form-label">Customer Update / Verification Note</label>
              <input type="text" class="input" name="notes" placeholder="e.g. Wire payment confirmed; ticket opened." />
            </div>
            <div class="form-group">
              <label class="form-label">Internal Staff Notes</label>
              <textarea class="textarea" name="internalAdminNotes" rows="2">${escapeHtml(selected.internalAdminNotes || '')}</textarea>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-success btn-sm" id="quick-verify-pay-btn">✓ Verify Bank Payment</button>
              <button type="button" class="btn btn-danger btn-sm" id="quick-reject-pay-btn">✕ Reject Payment</button>
              <button type="submit" class="btn btn-primary btn-sm">Save Status Update</button>
            </div>
          </form>
        </div>
      </div>`
        : ''
    }
  `;
}

function renderProductsTab() {
  const filtered = state.products.filter((p) => {
    if (!state.productSearch.trim()) return true;
    const q = state.productSearch.trim().toLowerCase();
    return p.name.toLowerCase().includes(q) || String(p.sellerName || '').toLowerCase().includes(q);
  });

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:18px;">
      <div>
        <h1 class="font-display" style="margin:0;font-size:24px;">Product Catalog Management</h1>
        <p class="text-muted" style="margin:4px 0 0;font-size:12.5px;">Add or update gaming accounts, Discord products, digital services, and marketplace listings with hosted media.</p>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="open-new-product-btn">+ Add Product</button>
    </div>

    <div class="card" style="margin-bottom:18px;">
      <input type="search" class="input" id="admin-product-search" value="${escapeHtml(state.productSearch)}" placeholder="Search products..." style="max-width:320px;" />
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Product</th>
            <th>Category</th>
            <th>Price</th>
            <th>Stock</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map(
              (p) => `
            <tr>
              <td>
                <div style="display:flex;align-items:center;gap:10px;">
                  <img src="${escapeHtml(resolveAssetUrl(p.images?.[0]))}" alt="" style="width:44px;height:36px;object-fit:cover;border-radius:6px;" />
                  <div>
                    <strong>${escapeHtml(p.name)}</strong>
                    <div class="text-dim" style="font-size:11px;">${escapeHtml(p.sellerName || 'XCM Official')}${(p.videos?.length || 0) > 0 ? ' · 🎬 Video' : ''}${(p.attachments?.length || 0) > 0 ? ' · 📎 Attachment' : ''}</div>
                  </div>
                </div>
              </td>
              <td>${escapeHtml(p.categoryId)}</td>
              <td class="font-mono">${formatCurrency(p.discountPrice || p.originalPrice)}</td>
              <td class="font-mono">${Number(p.stockQuantity || 0)}</td>
              <td><span class="status-badge ${getStatusBadgeClass(p.status)}">${escapeHtml(p.status)}</span></td>
              <td style="display:flex;gap:6px;">
                <button type="button" class="btn btn-secondary btn-sm" data-edit-product="${escapeHtml(p.id)}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-delete-product="${escapeHtml(p.id)}">Delete</button>
              </td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderFilesTab() {
  const filtered = state.files.filter((f) => {
    if (state.fileFilter === 'all') return true;
    return f.category === state.fileFilter;
  });

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:18px;">
      <div>
        <h1 class="font-display" style="margin:0;font-size:24px;">Persistent Media & File Vault</h1>
        <p class="text-muted" style="margin:4px 0 0;font-size:12.5px;">Upload, preview, replace, and delete product images, showcase videos, user attachments, and private payment slips.</p>
      </div>
    </div>

    <div class="grid-2" style="margin-bottom:20px;">
      <div class="card">
        <h3 style="margin:0 0 12px;font-size:15px;">Upload New File to Persistent Hosting Storage</h3>
        <form id="admin-file-upload-form" style="display:flex;flex-direction:column;gap:12px;">
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label">Directory Category</label>
              <select class="select" name="category" id="admin-upload-cat">
                <option value="product-images">product-images (PNG/JPG/WEBP ≤ 5 MB)</option>
                <option value="videos">videos (MP4/WEBM ≤ 50 MB)</option>
                <option value="attachments">attachments (PDF/TXT/ZIP/IMG ≤ 15 MB)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Access Visibility</label>
              <select class="select" name="visibility">
                <option value="public">Public (Storefront Asset)</option>
                <option value="private">Private (Auth/Staff Only)</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Select File</label>
            <input type="file" class="input" name="file" id="admin-upload-input" required />
          </div>
          <div class="form-group">
            <label class="form-label">Linked Product / Entity ID (Optional)</label>
            <input type="text" class="input font-mono" name="linkedEntityId" placeholder="e.g. prod-mc-cape" />
          </div>
          <button type="submit" class="btn btn-primary btn-sm" id="admin-upload-submit" style="align-self:flex-start;">Upload to Hosting Vault →</button>
        </form>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;font-size:15px;">Directory Breakdown</h3>
        <div class="grid-2" style="gap:10px;">
          <div style="padding:12px;border-radius:10px;background:#0d0d11;border:1px solid var(--border-subtle);">
            <div class="text-dim" style="font-size:11px;">PRODUCT IMAGES</div>
            <strong style="font-size:20px;">${state.files.filter((f) => f.category === 'product-images').length}</strong>
          </div>
          <div style="padding:12px;border-radius:10px;background:#0d0d11;border:1px solid var(--border-subtle);">
            <div class="text-dim" style="font-size:11px;">VIDEOS</div>
            <strong style="font-size:20px;">${state.files.filter((f) => f.category === 'videos').length}</strong>
          </div>
          <div style="padding:12px;border-radius:10px;background:#0d0d11;border:1px solid var(--border-subtle);">
            <div class="text-dim" style="font-size:11px;">ATTACHMENTS</div>
            <strong style="font-size:20px;">${state.files.filter((f) => f.category === 'attachments').length}</strong>
          </div>
          <div style="padding:12px;border-radius:10px;background:#0d0d11;border:1px solid var(--border-subtle);">
            <div class="text-dim" style="font-size:11px;">PAYMENT SLIPS</div>
            <strong style="font-size:20px;">${state.files.filter((f) => f.category === 'payment-slips').length}</strong>
          </div>
        </div>
        <div style="margin-top:14px;">
          <label class="form-label" style="display:block;margin-bottom:6px;">Filter Directory</label>
          <select class="select" id="admin-file-filter">
            <option value="all" ${state.fileFilter === 'all' ? 'selected' : ''}>All Directories (${state.files.length})</option>
            <option value="product-images" ${state.fileFilter === 'product-images' ? 'selected' : ''}>product-images</option>
            <option value="videos" ${state.fileFilter === 'videos' ? 'selected' : ''}>videos</option>
            <option value="attachments" ${state.fileFilter === 'attachments' ? 'selected' : ''}>attachments</option>
            <option value="payment-slips" ${state.fileFilter === 'payment-slips' ? 'selected' : ''}>payment-slips</option>
          </select>
        </div>
      </div>
    </div>

    <div class="grid-2">
      ${
        filtered.length === 0
          ? '<div class="card text-muted">No files stored in this directory yet.</div>'
          : filtered
              .map((f) => {
                const isPublicImg = f.visibility === 'public' && String(f.mimeType || '').startsWith('image/');
                const isPublicVid = f.visibility === 'public' && String(f.mimeType || '').startsWith('video/');
                const resolved = resolveAssetUrl(f.url);
                return `
                  <div class="card" style="display:flex;flex-direction:column;gap:10px;">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
                      <div>
                        <strong style="word-break:break-all;">${escapeHtml(f.originalName)}</strong>
                        <div class="text-dim" style="font-size:11px;">
                          <span class="font-mono text-gold">${escapeHtml(f.category)}</span> · ${formatBytes(f.sizeBytes)} · ${escapeHtml(f.visibility)}
                        </div>
                      </div>
                      <span class="status-badge ${f.visibility === 'private' ? 'status-pending' : 'status-completed'}">${escapeHtml(f.mimeType)}</span>
                    </div>

                    ${
                      isPublicImg
                        ? `<img src="${escapeHtml(resolved)}" alt="${escapeHtml(f.originalName)}" style="width:100%;max-height:180px;object-fit:cover;border-radius:8px;border:1px solid var(--border-subtle);" />`
                        : isPublicVid
                          ? `<video controls preload="metadata" src="${escapeHtml(resolved)}" style="width:100%;max-height:200px;border-radius:8px;background:#000;"></video>`
                          : f.visibility === 'private' && String(f.mimeType || '').startsWith('image/')
                            ? `<div class="text-dim" style="font-size:11.5px;">Private image — <button type="button" class="btn btn-ghost btn-sm" data-preview-private-file="${escapeHtml(f.url)}">Open Protected Preview</button></div>`
                            : ''
                    }

                    <div class="font-mono text-dim" style="font-size:11px;word-break:break-all;">URL: ${escapeHtml(f.url)}</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;">
                      <button type="button" class="btn btn-secondary btn-sm" data-copy-file-url="${escapeHtml(f.url)}">Copy URL</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-replace-file="${escapeHtml(f.id)}">Replace</button>
                      <button type="button" class="btn btn-danger btn-sm" data-delete-file="${escapeHtml(f.id)}">Delete</button>
                    </div>
                  </div>
                `;
              })
              .join('')
      }
    </div>
  `;
}

function renderCategoriesTab() {
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px;">
      <div>
        <h1 class="font-display" style="margin:0;font-size:24px;">Category Taxonomy</h1>
        <p class="text-muted" style="margin:4px 0 0;font-size:12.5px;">Manage primary categories and nested subcategories.</p>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <h3 style="margin:0 0 14px;font-size:15px;">Add / Update Category</h3>
        <form id="admin-category-form" style="display:flex;flex-direction:column;gap:12px;">
          <div class="form-group">
            <label class="form-label">Category Name</label>
            <input type="text" class="input" name="name" required placeholder="e.g. Cloud Hosting" />
          </div>
          <div class="form-group">
            <label class="form-label">Category ID (Optional slug ID)</label>
            <input type="text" class="input" name="id" placeholder="cat-hosting" />
          </div>
          <div class="form-group">
            <label class="form-label">Description</label>
            <textarea class="textarea" name="description" rows="2" required></textarea>
          </div>
          <button type="submit" class="btn btn-primary btn-sm">Save Category</button>
        </form>
      </div>

      <div class="card">
        <h3 style="margin:0 0 14px;font-size:15px;">Configured Categories (${state.categories.length})</h3>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${state.categories
            .map(
              (c) => `
            <div style="padding:12px;border:1px solid var(--border-subtle);border-radius:10px;display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div>
                <strong>${escapeHtml(c.name)}</strong>
                <div class="text-dim" style="font-size:11px;">ID: ${escapeHtml(c.id)} · ${(c.subcategories || []).length} subcategories</div>
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-secondary btn-sm" data-toggle-cat="${escapeHtml(c.id)}">${c.enabled !== false ? 'Disable' : 'Enable'}</button>
                <button type="button" class="btn btn-danger btn-sm" data-delete-cat="${escapeHtml(c.id)}">Delete</button>
              </div>
            </div>`
            )
            .join('')}
        </div>
      </div>
    </div>
  `;
}

function renderCouponsTab() {
  return `
    <div style="margin-bottom:18px;">
      <h1 class="font-display" style="margin:0;font-size:24px;">Coupons & Promotions</h1>
    </div>
    <div class="grid-2">
      <div class="card">
        <h3 style="margin:0 0 14px;font-size:15px;">Create Coupon</h3>
        <form id="admin-coupon-form" style="display:flex;flex-direction:column;gap:12px;">
          <div class="form-group">
            <label class="form-label">Code</label>
            <input type="text" class="input font-mono" name="code" required placeholder="SUMMER30" />
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label">Discount Type</label>
              <select class="select" name="type">
                <option value="percentage">Percentage (%)</option>
                <option value="fixed">Fixed USD ($)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Value</label>
              <input type="number" step="0.01" class="input" name="value" required value="15" />
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label class="form-label">Min Purchase ($)</label>
              <input type="number" step="0.01" class="input" name="minPurchase" value="0" />
            </div>
            <div class="form-group">
              <label class="form-label">Expiry Date</label>
              <input type="date" class="input" name="expiryDate" value="2027-12-31" />
            </div>
          </div>
          <button type="submit" class="btn btn-primary btn-sm">Create Coupon</button>
        </form>
      </div>

      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Code</th><th>Discount</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${state.coupons
              .map(
                (c) => `
              <tr>
                <td class="font-mono text-gold"><strong>${escapeHtml(c.code)}</strong></td>
                <td>${c.type === 'percentage' ? `${c.value}%` : formatCurrency(c.value)}</td>
                <td><span class="status-badge ${c.active ? 'status-active' : 'status-rejected'}">${c.active ? 'Active' : 'Disabled'}</span></td>
                <td style="display:flex;gap:6px;">
                  <button type="button" class="btn btn-secondary btn-sm" data-toggle-coupon="${escapeHtml(c.id)}">${c.active ? 'Disable' : 'Enable'}</button>
                  <button type="button" class="btn btn-danger btn-sm" data-delete-coupon="${escapeHtml(c.id)}">Delete</button>
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderReviewsTab() {
  return `
    <div style="margin-bottom:18px;">
      <h1 class="font-display" style="margin:0;font-size:24px;">Customer Reviews Moderation</h1>
    </div>
    <div class="grid-2">
      ${state.reviews
        .map(
          (r) => `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong>${escapeHtml(r.userName)} · <span class="text-gold">${'★'.repeat(Number(r.rating || 5))}</span></strong>
            <span class="status-badge ${getStatusBadgeClass(r.status)}">${escapeHtml(r.status)}</span>
          </div>
          <div class="text-dim" style="font-size:11.5px;margin-bottom:8px;">${escapeHtml(r.productName)}</div>
          <p style="margin:0 0 12px;font-size:13px;">"${escapeHtml(r.comment)}"</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-success btn-sm" data-review-status="${escapeHtml(r.id)}:approved">Approve</button>
            <button type="button" class="btn btn-danger btn-sm" data-review-status="${escapeHtml(r.id)}:rejected">Reject</button>
            <button type="button" class="btn btn-secondary btn-sm" data-pin-review="${escapeHtml(r.id)}">${r.isPinned ? 'Unpin' : 'Pin'}</button>
          </div>
        </div>`
        )
        .join('')}
    </div>
  `;
}

function renderSellersTab() {
  return `
    <div style="margin-bottom:18px;">
      <h1 class="font-display" style="margin:0;font-size:24px;">Marketplace Sellers & Commission Withdrawals</h1>
    </div>
    <div class="grid-2">
      <div class="card">
        <h3 style="margin:0 0 12px;font-size:15px;">Registered Sellers (${state.sellers.length})</h3>
        ${
          state.sellers.length === 0
            ? '<p class="text-muted">No seller applications yet.</p>'
            : state.sellers
                .map(
                  (s) => `
            <div style="padding:12px;border:1px solid var(--border-subtle);border-radius:10px;margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>${escapeHtml(s.storeName)}</strong>
                <span class="status-badge ${getStatusBadgeClass(s.status)}">${escapeHtml(s.status)}</span>
              </div>
              <p class="text-muted" style="font-size:12px;margin:6px 0;">Balance: ${formatCurrency(s.balance)} · Pending: ${formatCurrency(s.pendingBalance)} · Rate: ${Number(s.commissionRate || 10)}%</p>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-success btn-sm" data-seller-status="${escapeHtml(s.userId)}:approved">Approve</button>
                <button type="button" class="btn btn-danger btn-sm" data-seller-status="${escapeHtml(s.userId)}:suspended">Suspend</button>
              </div>
            </div>`
                )
                .join('')
        }
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;font-size:15px;">Payout Withdrawal Requests (${state.withdrawals.length})</h3>
        ${
          state.withdrawals.length === 0
            ? '<p class="text-muted">No payout requests yet.</p>'
            : state.withdrawals
                .map(
                  (w) => `
            <div style="padding:12px;border:1px solid var(--border-subtle);border-radius:10px;margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>${escapeHtml(w.sellerName)} — ${formatCurrency(w.amount)}</strong>
                <span class="status-badge ${getStatusBadgeClass(w.status)}">${escapeHtml(w.status)}</span>
              </div>
              <p class="text-dim" style="font-size:11.5px;margin:6px 0;">${escapeHtml(w.bankDetails)}</p>
              ${
                w.status === 'pending'
                  ? `<div style="display:flex;gap:6px;">
                      <button type="button" class="btn btn-success btn-sm" data-withdrawal-action="${escapeHtml(w.id)}:approved">Approve Payout</button>
                      <button type="button" class="btn btn-danger btn-sm" data-withdrawal-action="${escapeHtml(w.id)}:rejected">Reject</button>
                    </div>`
                  : ''
              }
            </div>`
                )
                .join('')
        }
      </div>
    </div>
  `;
}

function renderStaffTab() {
  const allRoles = ['Customer', 'Seller', ...STAFF_ROLES];
  return `
    <div style="margin-bottom:18px;">
      <h1 class="font-display" style="margin:0;font-size:24px;">Staff Roles & Access Control (RBAC)</h1>
      <p class="text-muted" style="margin:4px 0 0;font-size:12.5px;">Authoritative roles verified server-side alongside Firebase Authentication ID tokens.</p>
    </div>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr><th>Name</th><th>Email</th><th>UID</th><th>Role</th><th>Status</th><th>Update</th></tr>
        </thead>
        <tbody>
          ${
            state.users.length === 0
              ? '<tr><td colspan="6" class="text-muted" style="text-align:center;padding:20px;">No registered users synced yet.</td></tr>'
              : state.users
                  .map(
                    (u) => `
                <tr>
                  <td><strong>${escapeHtml(u.name)}</strong></td>
                  <td>${escapeHtml(u.email)}</td>
                  <td class="font-mono text-dim" style="font-size:11px;">${escapeHtml(u.uid || u.id)}</td>
                  <td>
                    <select class="select" data-role-select="${escapeHtml(u.uid || u.id)}" style="padding:6px 10px;font-size:12px;">
                      ${allRoles.map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}
                    </select>
                  </td>
                  <td><span class="status-badge ${getStatusBadgeClass(u.status || 'active')}">${escapeHtml(u.status || 'active')}</span></td>
                  <td>
                    <button type="button" class="btn btn-primary btn-sm" data-save-role="${escapeHtml(u.uid || u.id)}">Apply</button>
                  </td>
                </tr>`
                  )
                  .join('')
          }
        </tbody>
      </table>
    </div>
  `;
}

function renderBankTab() {
  const b = state.bankDetails;
  return `
    <div style="margin-bottom:18px;">
      <h1 class="font-display" style="margin:0;font-size:24px;">Bank Transfer Configuration</h1>
      <p class="text-muted" style="margin:4px 0 0;font-size:12.5px;">Displayed to buyers at checkout inside bank payment instructions.</p>
    </div>
    <div class="card" style="max-width:680px;">
      <form id="admin-bank-form" style="display:flex;flex-direction:column;gap:14px;">
        <div class="form-group">
          <label class="form-label">Bank Name</label>
          <input type="text" class="input" name="bankName" value="${escapeHtml(b.bankName)}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Account Holder</label>
          <input type="text" class="input" name="accountHolder" value="${escapeHtml(b.accountHolder)}" required />
        </div>
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label">Account Number</label>
            <input type="text" class="input font-mono" name="accountNumber" value="${escapeHtml(b.accountNumber)}" required />
          </div>
          <div class="form-group">
            <label class="form-label">Payment Deadline (Hours)</label>
            <input type="number" class="input" name="paymentDeadlineHours" value="${Number(b.paymentDeadlineHours || 24)}" required />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Branch / Routing Details</label>
          <input type="text" class="input" name="branch" value="${escapeHtml(b.branch)}" required />
        </div>
        <div class="form-group">
          <label class="form-label">Transfer Instructions</label>
          <textarea class="textarea" name="paymentInstructions" rows="4" required>${escapeHtml(b.paymentInstructions)}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-sm" style="align-self:flex-start;">Save Bank Details</button>
      </form>
    </div>
  `;
}

function renderSettingsTab() {
  const s = state.siteSettings;
  return `
    <div style="margin-bottom:18px;">
      <h1 class="font-display" style="margin:0;font-size:24px;">Website Settings, Commission & Themes</h1>
    </div>
    <div class="card" style="max-width:700px;">
      <form id="admin-settings-form" style="display:flex;flex-direction:column;gap:14px;">
        <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
          <input type="checkbox" name="maintenanceMode" ${s.maintenanceMode ? 'checked' : ''} />
          <strong>Enable Storefront Maintenance Mode (Staff Bypass Preserved)</strong>
        </label>
        <div class="form-group">
          <label class="form-label">Maintenance Message</label>
          <textarea class="textarea" name="maintenanceMessage" rows="2">${escapeHtml(s.maintenanceMessage)}</textarea>
        </div>
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label">Estimated Return Time</label>
            <input type="text" class="input" name="estimatedReturnTime" value="${escapeHtml(s.estimatedReturnTime)}" />
          </div>
          <div class="form-group">
            <label class="form-label">Marketplace Commission (%)</label>
            <input type="number" min="0" max="50" class="input" name="marketplaceCommissionPercent" value="${Number(s.marketplaceCommissionPercent || 10)}" />
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Top Announcement Banner Text</label>
          <input type="text" class="input" name="announcementText" value="${escapeHtml(s.announcementText)}" />
        </div>
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label">Official Discord Invite URL</label>
            <input type="url" class="input" name="discordInviteUrl" value="${escapeHtml(s.discordInviteUrl)}" />
          </div>
          <div class="form-group">
            <label class="form-label">Store Theme</label>
            <select class="select" name="currentTheme">
              <option value="default" ${s.currentTheme === 'default' ? 'selected' : ''}>Default Fiery Crystalline</option>
              <option value="cyberpunk" ${s.currentTheme === 'cyberpunk' ? 'selected' : ''}>Cyberpunk Neon</option>
              <option value="christmas" ${s.currentTheme === 'christmas' ? 'selected' : ''}>Christmas Festive</option>
              <option value="halloween" ${s.currentTheme === 'halloween' ? 'selected' : ''}>Halloween Ember</option>
            </select>
          </div>
        </div>
        <button type="submit" class="btn btn-primary btn-sm" style="align-self:flex-start;">Save Website Settings</button>
      </form>
    </div>
  `;
}

function renderStorageTab() {
  const withBuyerUid = state.orders.filter((o) => Boolean(o.buyerUid)).length;
  const slipsUploaded = state.orders.filter((o) => Boolean(o.paymentSlipFileId || o.paymentSlipUrl)).length;

  return `
    <div style="margin-bottom:18px;">
      <h1 class="font-display" style="margin:0;font-size:24px;">Hosting Storage Diagnostics & Audit Trail</h1>
      <p class="text-muted" style="margin:4px 0 0;font-size:12.5px;">Persistent server storage verification and immutable administrative audit log (Firestore removed).</p>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Storage Driver</div>
        <div class="kpi-value text-gold" style="font-size:18px;">${escapeHtml(state.storageStatus.driver || 'local')}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Persistence Verified</div>
        <div class="kpi-value ${state.storageStatus.persistenceVerified ? 'text-emerald' : 'text-rose'}" id="diag-persist-status" style="font-size:18px;">
          ${state.storageStatus.persistenceVerified ? 'Writable & Active' : 'Check Config'}
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Orders With buyerUid</div>
        <div class="kpi-value text-emerald">${withBuyerUid} / ${state.orders.length}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Vault Slips</div>
        <div class="kpi-value">${slipsUploaded}</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:18px;">
      <h3 style="margin:0 0 8px;font-size:15px;">Storage & Security Safeguards</h3>
      <p class="text-muted" style="margin:0;font-size:13px;">
        All application state resides in a structured JSON store while binary uploads are partitioned by directory category (<code>product-images</code>, <code>videos</code>, <code>payment-slips</code>, <code>attachments</code>) using magic-byte validation, strict size limits, Firebase ID token verification, and zero client exposure of server filesystem paths.
      </p>
    </div>

    <div class="card">
      <h3 style="margin:0 0 10px;font-size:15px;">Immutable Admin Audit Logs</h3>
      <div style="max-height:320px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;">
        ${
          state.auditLogs.length === 0
            ? '<p class="text-muted">No audit logs recorded yet.</p>'
            : state.auditLogs
                .map(
                  (l) => `
            <div style="padding:10px;border:1px solid var(--border-subtle);border-radius:8px;font-size:12px;">
              <strong>${escapeHtml(l.action)}</strong> · <span class="text-dim">${formatDate(l.timestamp)}</span> · <span class="text-gold">${escapeHtml(l.actorEmail || l.actorId || '')}</span>
              <div class="text-muted">${escapeHtml(l.details)}</div>
            </div>`
                )
                .join('')
        }
      </div>
    </div>
  `;
}

function openProductEditorModal(existingProd = null) {
  const p = existingProd || {
    id: `prod-${Date.now()}`,
    name: '',
    categoryId: state.categories[0]?.id || 'cat-gaming',
    subcategoryId: state.categories[0]?.subcategories?.[0]?.id || 'sub-mc',
    originalPrice: 29.99,
    discountPrice: '',
    stockQuantity: 10,
    warranty: '30-Day Full Replacement Warranty',
    productType: 'account',
    status: 'active',
    featured: false,
    description: '',
    images: [CURATED_IMAGES[0].url],
    videos: [],
    attachments: [],
  };

  let uploadedImgUrl = p.images?.[0] || CURATED_IMAGES[0].url;
  let uploadedVideoUrl = p.videos?.[0] || '';
  let uploadedAttachmentUrl = p.attachments?.[0] || '';

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-panel" style="max-width:680px;max-height:92vh;overflow-y:auto;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <h3 style="margin:0;">${existingProd ? 'Edit Product' : 'Create Product'}</h3>
        <button type="button" class="btn btn-ghost btn-sm" id="close-prod-modal">✕</button>
      </div>
      <form id="prod-modal-form" style="display:flex;flex-direction:column;gap:12px;">
        <div class="form-group">
          <label class="form-label">Product Name</label>
          <input type="text" class="input" name="name" value="${escapeHtml(p.name)}" required />
        </div>
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label">Category</label>
            <select class="select" name="categoryId">
              ${state.categories.map((c) => `<option value="${escapeHtml(c.id)}" ${p.categoryId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Product Type</label>
            <select class="select" name="productType">
              <option value="account" ${p.productType === 'account' ? 'selected' : ''}>Gaming Account</option>
              <option value="digital_key" ${p.productType === 'digital_key' ? 'selected' : ''}>Digital Key / Nitro</option>
              <option value="service" ${p.productType === 'service' ? 'selected' : ''}>Digital Service</option>
              <option value="subscription" ${p.productType === 'subscription' ? 'selected' : ''}>Subscription</option>
            </select>
          </div>
        </div>
        <div class="grid-3">
          <div class="form-group">
            <label class="form-label">Original Price ($)</label>
            <input type="number" step="0.01" class="input" name="originalPrice" value="${Number(p.originalPrice || 0)}" required />
          </div>
          <div class="form-group">
            <label class="form-label">Discount Price ($)</label>
            <input type="number" step="0.01" class="input" name="discountPrice" value="${p.discountPrice || ''}" />
          </div>
          <div class="form-group">
            <label class="form-label">Stock Qty</label>
            <input type="number" class="input" name="stockQuantity" value="${Number(p.stockQuantity || 0)}" required />
          </div>
        </div>
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label">Visibility Status</label>
            <select class="select" name="status">
              <option value="active" ${p.status === 'active' ? 'selected' : ''}>Active</option>
              <option value="draft" ${p.status === 'draft' ? 'selected' : ''}>Draft</option>
              <option value="archived" ${p.status === 'archived' ? 'selected' : ''}>Archived</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Curated Image Preset</label>
            <select class="select" name="presetImg" id="modal-preset-img">
              ${CURATED_IMAGES.map((img) => `<option value="${img.url}" ${uploadedImgUrl === img.url ? 'selected' : ''}>${img.label}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Primary Image URL (Auto-filled when uploading image)</label>
          <input type="text" class="input font-mono" name="imageUrl" id="modal-image-url" value="${escapeHtml(uploadedImgUrl)}" />
        </div>
        <div class="grid-3" style="gap:10px;">
          <div class="form-group">
            <label class="form-label">Upload Image (&le; 5MB)</label>
            <input type="file" class="input" id="modal-upload-image" accept="image/png,image/jpeg,image/webp" />
          </div>
          <div class="form-group">
            <label class="form-label">Upload Video (&le; 50MB)</label>
            <input type="file" class="input" id="modal-upload-video" accept="video/mp4,video/webm" />
          </div>
          <div class="form-group">
            <label class="form-label">Attachment (&le; 15MB)</label>
            <input type="file" class="input" id="modal-upload-attach" />
          </div>
        </div>
        <div id="modal-media-status" class="text-dim font-mono" style="font-size:11px;">
          Video: ${escapeHtml(uploadedVideoUrl || 'None')} · Attachment: ${escapeHtml(uploadedAttachmentUrl || 'None')}
        </div>
        <div class="form-group">
          <label class="form-label">Warranty Label</label>
          <input type="text" class="input" name="warranty" value="${escapeHtml(p.warranty || '30-Day Full Replacement Warranty')}" />
        </div>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" name="featured" ${p.featured ? 'checked' : ''} />
          <span>Feature on Storefront Homepage</span>
        </label>
        <div class="form-group">
          <label class="form-label">Description</label>
          <textarea class="textarea" name="description" rows="3" required>${escapeHtml(p.description || '')}</textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:6px;">
          <button type="button" class="btn btn-secondary btn-sm" id="cancel-prod-modal">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">Save Product</button>
        </div>
      </form>
    </div>
  `;

  backdrop.querySelector('#close-prod-modal').addEventListener('click', () => backdrop.remove());
  backdrop.querySelector('#cancel-prod-modal').addEventListener('click', () => backdrop.remove());

  backdrop.querySelector('#modal-preset-img').addEventListener('change', (e) => {
    backdrop.querySelector('#modal-image-url').value = e.target.value;
  });

  async function uploadInlineMedia(file, category) {
    if (!file) return null;
    const fd = new FormData();
    fd.append('category', category);
    fd.append('visibility', 'public');
    fd.append('linkedEntityId', p.id);
    fd.append('file', file);
    const res = await apiFetch('api/files/upload', {
      method: 'POST',
      body: fd,
      requireAuthToken: true,
    });
    return res.file;
  }

  function updateMediaStatusText() {
    backdrop.querySelector('#modal-media-status').textContent =
      `Video: ${uploadedVideoUrl || 'None'} · Attachment: ${uploadedAttachmentUrl || 'None'}`;
  }

  backdrop.querySelector('#modal-upload-image').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const uploaded = await uploadInlineMedia(f, 'product-images');
      uploadedImgUrl = uploaded.url;
      backdrop.querySelector('#modal-image-url').value = uploaded.url;
      showToast('Product image uploaded to persistent vault.', 'success');
    } catch (err) {
      showToast(err.message || 'Image upload failed.', 'error');
    }
  });

  backdrop.querySelector('#modal-upload-video').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const uploaded = await uploadInlineMedia(f, 'videos');
      uploadedVideoUrl = uploaded.url;
      updateMediaStatusText();
      showToast('Product video uploaded to persistent vault.', 'success');
    } catch (err) {
      showToast(err.message || 'Video upload failed.', 'error');
    }
  });

  backdrop.querySelector('#modal-upload-attach').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const uploaded = await uploadInlineMedia(f, 'attachments');
      uploadedAttachmentUrl = uploaded.url;
      updateMediaStatusText();
      showToast('Product attachment uploaded to persistent vault.', 'success');
    } catch (err) {
      showToast(err.message || 'Attachment upload failed.', 'error');
    }
  });

  backdrop.querySelector('#prod-modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const chosenImg = String(fd.get('imageUrl') || '').trim() || String(fd.get('presetImg'));
    const discRaw = String(fd.get('discountPrice') || '').trim();
    const payload = {
      id: p.id,
      name: String(fd.get('name')).trim(),
      categoryId: String(fd.get('categoryId')),
      subcategoryId: p.subcategoryId || 'sub-mc',
      originalPrice: Number(fd.get('originalPrice')),
      discountPrice: discRaw ? Number(discRaw) : null,
      stockQuantity: Number(fd.get('stockQuantity')),
      warranty: String(fd.get('warranty')).trim(),
      productType: String(fd.get('productType')),
      status: String(fd.get('status')),
      featured: fd.get('featured') === 'on',
      description: String(fd.get('description')).trim(),
      images: [chosenImg],
      videos: uploadedVideoUrl ? [uploadedVideoUrl] : [],
      attachments: uploadedAttachmentUrl ? [uploadedAttachmentUrl] : [],
    };

    try {
      await apiFetch('api/admin/products', {
        method: 'POST',
        body: payload,
        requireAuthToken: true,
      });
      showToast('Product saved to persistent storage.', 'success');
      backdrop.remove();
      await loadAllAdminData();
      renderAdminShell();
    } catch (err) {
      showToast(err.message || 'Failed to save product.', 'error');
    }
  });

  document.body.appendChild(backdrop);
}

function renderActiveTabContent() {
  switch (state.tab) {
    case 'orders':
      return renderOrdersTab();
    case 'products':
      return renderProductsTab();
    case 'files':
      return renderFilesTab();
    case 'categories':
      return renderCategoriesTab();
    case 'coupons':
      return renderCouponsTab();
    case 'reviews':
      return renderReviewsTab();
    case 'sellers':
      return renderSellersTab();
    case 'staff':
      return renderStaffTab();
    case 'bank':
      return renderBankTab();
    case 'settings':
      return renderSettingsTab();
    case 'storage':
    case 'firebase':
      return renderStorageTab();
    default:
      return renderOverviewTab();
  }
}

function bindAdminEvents() {
  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tab = btn.getAttribute('data-admin-tab');
      const url = new URL(window.location.href);
      url.searchParams.set('tab', state.tab);
      window.history.replaceState({}, '', url);
      renderAdminShell();
    });
  });

  document.getElementById('admin-refresh-btn')?.addEventListener('click', async () => {
    await loadAllAdminData();
    showToast('Store data refreshed.', 'success');
    renderAdminShell();
  });

  document.getElementById('admin-seed-btn')?.addEventListener('click', async () => {
    const ok = await showConfirmModal({
      title: 'Reset Default Catalog',
      message: 'Restore default categories, flagship products, coupons, and reviews in the JSON database?',
      confirmLabel: 'Restore Defaults',
    });
    if (!ok) return;
    try {
      await apiFetch('api/admin/seed', { method: 'POST', requireAuthToken: true });
      await loadAllAdminData();
      showToast('Default store catalog restored.', 'success');
      renderAdminShell();
    } catch (err) {
      showToast(err.message || 'Reset requires Super Admin / Owner permissions.', 'error');
    }
  });

  document.getElementById('admin-order-search')?.addEventListener('input', (e) => {
    state.orderSearch = e.target.value;
    renderAdminShell();
  });

  document.getElementById('admin-order-filter')?.addEventListener('change', (e) => {
    state.orderFilter = e.target.value;
    renderAdminShell();
  });

  document.querySelectorAll('[data-inspect-order]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedOrderId = btn.getAttribute('data-inspect-order');
      state.tab = 'orders';
      renderAdminShell();
    });
  });

  document.getElementById('close-order-inspector')?.addEventListener('click', () => {
    state.selectedOrderId = null;
    renderAdminShell();
  });

  // Load authenticated private slip preview if order selected
  if (state.tab === 'orders' && state.selectedOrderId) {
    const selected = state.orders.find((o) => o.id === state.selectedOrderId);
    const slipImg = document.getElementById('admin-slip-preview');
    const slipLoad = document.getElementById('admin-slip-loading');
    if (selected?.paymentSlipUrl && slipImg) {
      fetchProtectedBlobUrl(selected.paymentSlipUrl)
        .then((blobUrl) => {
          if (blobUrl) {
            slipImg.src = blobUrl;
            slipImg.classList.remove('hidden');
          }
          slipLoad?.remove();
        })
        .catch(() => {
          if (slipLoad) slipLoad.textContent = 'Could not load protected payment slip preview.';
        });
    }
  }

  async function submitOrderVerification(approved) {
    const order = state.orders.find((o) => o.id === state.selectedOrderId);
    if (!order) return;
    const notesInput = document.querySelector('#admin-order-action-form [name="notes"]');
    const ticketInput = document.querySelector('#admin-order-action-form [name="discordTicketNumber"]');
    try {
      await apiFetch(`api/admin/orders/${encodeURIComponent(order.id)}/verify`, {
        method: 'POST',
        requireAuthToken: true,
        body: {
          decision: approved ? 'approve' : 'reject',
          notes: notesInput ? notesInput.value.trim() : '',
          discordTicketNumber: ticketInput ? ticketInput.value.trim() : '',
        },
      });
      showToast(approved ? 'Payment verified.' : 'Payment rejected.', 'success');
      await loadAllAdminData();
      renderAdminShell();
    } catch (err) {
      showToast(err.message || 'Failed to verify payment.', 'error');
    }
  }

  document.getElementById('quick-verify-pay-btn')?.addEventListener('click', () => submitOrderVerification(true));
  document.getElementById('quick-reject-pay-btn')?.addEventListener('click', () => submitOrderVerification(false));

  document.getElementById('admin-order-action-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const order = state.orders.find((o) => o.id === state.selectedOrderId);
    if (!order) return;
    const fd = new FormData(e.target);
    const status = String(fd.get('status'));
    try {
      await apiFetch(`api/admin/orders/${encodeURIComponent(order.id)}`, {
        method: 'PUT',
        requireAuthToken: true,
        body: {
          status,
          discordTicketNumber: String(fd.get('discordTicketNumber')).trim(),
          notes: String(fd.get('notes')).trim(),
          internalAdminNotes: String(fd.get('internalAdminNotes')).trim(),
        },
      });
      showToast(`Order #${order.orderCode} updated to ${status}.`, 'success');
      await loadAllAdminData();
      renderAdminShell();
    } catch (err) {
      showToast(err.message || 'Order update failed.', 'error');
    }
  });

  document.getElementById('admin-product-search')?.addEventListener('input', (e) => {
    state.productSearch = e.target.value;
    renderAdminShell();
  });

  document.getElementById('open-new-product-btn')?.addEventListener('click', () => openProductEditorModal(null));

  document.querySelectorAll('[data-edit-product]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prod = state.products.find((p) => p.id === btn.getAttribute('data-edit-product'));
      if (prod) openProductEditorModal(prod);
    });
  });

  document.querySelectorAll('[data-delete-product]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-delete-product');
      const ok = await showConfirmModal({
        title: 'Delete Product',
        message: 'Remove this product permanently from the store database?',
        confirmLabel: 'Delete Product',
        danger: true,
      });
      if (!ok) return;
      try {
        await apiFetch(`api/admin/products/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          requireAuthToken: true,
        });
        showToast('Product deleted.', 'success');
        await loadAllAdminData();
        renderAdminShell();
      } catch (err) {
        showToast(err.message || 'Delete failed.', 'error');
      }
    });
  });

  // Files Vault Handlers
  document.getElementById('admin-file-filter')?.addEventListener('change', (e) => {
    state.fileFilter = e.target.value;
    renderAdminShell();
  });

  document.getElementById('admin-file-upload-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = document.getElementById('admin-upload-submit');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Uploading...';
    try {
      const fd = new FormData(form);
      await apiFetch('api/files/upload', {
        method: 'POST',
        body: fd,
        requireAuthToken: true,
      });
      showToast('File stored securely in persistent hosting directory.', 'success');
      await loadAllAdminData();
      renderAdminShell();
    } catch (err) {
      showToast(err.message || 'File upload failed.', 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Upload to Hosting Vault →';
    }
  });

  document.querySelectorAll('[data-copy-file-url]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = btn.getAttribute('data-copy-file-url');
      try {
        await navigator.clipboard.writeText(url);
        showToast('File URL copied!', 'success');
      } catch {
        showToast(url, 'info');
      }
    });
  });

  document.querySelectorAll('[data-preview-private-file]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const fileUrl = btn.getAttribute('data-preview-private-file');
      try {
        const blobUrl = await fetchProtectedBlobUrl(fileUrl);
        if (!blobUrl) return;
        const modal = document.createElement('div');
        modal.className = 'modal-backdrop';
        modal.innerHTML = `
          <div class="modal-panel" style="max-width:600px;text-align:center;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
              <strong>Protected File Preview</strong>
              <button type="button" class="btn btn-ghost btn-sm" id="close-priv-preview">✕</button>
            </div>
            <img src="${blobUrl}" alt="Protected file" style="max-height:70vh;margin:0 auto;border-radius:10px;" />
          </div>
        `;
        modal.querySelector('#close-priv-preview').addEventListener('click', () => {
          URL.revokeObjectURL(blobUrl);
          modal.remove();
        });
        document.body.appendChild(modal);
      } catch (err) {
        showToast(err.message || 'Could not load private file.', 'error');
      }
    });
  });

  document.querySelectorAll('[data-replace-file]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fileId = btn.getAttribute('data-replace-file');
      const input = document.createElement('input');
      input.type = 'file';
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        const fd = new FormData();
        fd.append('file', file);
        try {
          await apiFetch(`api/files/${encodeURIComponent(fileId)}`, {
            method: 'PUT',
            body: fd,
            requireAuthToken: true,
          });
          showToast('File replaced in persistent storage.', 'success');
          await loadAllAdminData();
          renderAdminShell();
        } catch (err) {
          showToast(err.message || 'File replacement failed.', 'error');
        }
      });
      input.click();
    });
  });

  document.querySelectorAll('[data-delete-file]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const fileId = btn.getAttribute('data-delete-file');
      const ok = await showConfirmModal({
        title: 'Delete Stored File',
        message: 'Permanently delete this file from hosting server storage and its JSON metadata record?',
        confirmLabel: 'Delete File',
        danger: true,
      });
      if (!ok) return;
      try {
        await apiFetch(`api/files/${encodeURIComponent(fileId)}`, {
          method: 'DELETE',
          requireAuthToken: true,
        });
        showToast('File deleted from server storage.', 'success');
        await loadAllAdminData();
        renderAdminShell();
      } catch (err) {
        showToast(err.message || 'Failed to delete file.', 'error');
      }
    });
  });

  document.getElementById('admin-category-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiFetch('api/admin/categories', {
        method: 'POST',
        requireAuthToken: true,
        body: {
          name: String(fd.get('name')).trim(),
          id: String(fd.get('id') || '').trim(),
          description: String(fd.get('description')).trim(),
        },
      });
      showToast('Category saved.', 'success');
      await loadAllAdminData();
      renderAdminShell();
    } catch (err) {
      showToast(err.message || 'Category save failed.', 'error');
    }
  });

  document.querySelectorAll('[data-toggle-cat]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const cat = state.categories.find((c) => c.id === btn.getAttribute('data-toggle-cat'));
      if (!cat) return;
      await apiFetch(`api/admin/categories/${encodeURIComponent(cat.id)}`, {
        method: 'PUT',
        requireAuthToken: true,
        body: { enabled: cat.enabled === false },
      });
      await loadAllAdminData();
      renderAdminShell();
    });
  });

  document.querySelectorAll('[data-delete-cat]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-delete-cat');
      const ok = await showConfirmModal({
        title: 'Delete Category',
        message: `Delete category "${id}"?`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      await apiFetch(`api/admin/categories/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        requireAuthToken: true,
      });
      await loadAllAdminData();
      renderAdminShell();
    });
  });

  document.getElementById('admin-coupon-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiFetch('api/admin/coupons', {
        method: 'POST',
        requireAuthToken: true,
        body: {
          code: String(fd.get('code')).trim().toUpperCase(),
          type: String(fd.get('type')),
          value: Number(fd.get('value')),
          minPurchase: Number(fd.get('minPurchase') || 0),
          expiryDate: String(fd.get('expiryDate')),
        },
      });
      showToast('Coupon created.', 'success');
      await loadAllAdminData();
      renderAdminShell();
    } catch (err) {
      showToast(err.message || 'Failed to create coupon.', 'error');
    }
  });

  document.querySelectorAll('[data-toggle-coupon]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const c = state.coupons.find((x) => x.id === btn.getAttribute('data-toggle-coupon'));
      if (!c) return;
      await apiFetch(`api/admin/coupons/${encodeURIComponent(c.id)}`, {
        method: 'PUT',
        requireAuthToken: true,
        body: { active: !c.active },
      });
      await loadAllAdminData();
      renderAdminShell();
    });
  });

  document.querySelectorAll('[data-delete-coupon]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await apiFetch(`api/admin/coupons/${encodeURIComponent(btn.getAttribute('data-delete-coupon'))}`, {
        method: 'DELETE',
        requireAuthToken: true,
      });
      await loadAllAdminData();
      renderAdminShell();
    });
  });

  document.querySelectorAll('[data-review-status]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [id, status] = btn.getAttribute('data-review-status').split(':');
      await apiFetch(`api/admin/reviews/${encodeURIComponent(id)}`, {
        method: 'PUT',
        requireAuthToken: true,
        body: { status },
      });
      await loadAllAdminData();
      renderAdminShell();
    });
  });

  document.querySelectorAll('[data-pin-review]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rev = state.reviews.find((r) => r.id === btn.getAttribute('data-pin-review'));
      if (!rev) return;
      await apiFetch(`api/admin/reviews/${encodeURIComponent(rev.id)}`, {
        method: 'PUT',
        requireAuthToken: true,
        body: { isPinned: !rev.isPinned },
      });
      await loadAllAdminData();
      renderAdminShell();
    });
  });

  document.querySelectorAll('[data-seller-status]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [uid, status] = btn.getAttribute('data-seller-status').split(':');
      await apiFetch(`api/admin/sellers/${encodeURIComponent(uid)}`, {
        method: 'PUT',
        requireAuthToken: true,
        body: { status },
      });
      showToast(`Seller status updated to ${status}.`, 'success');
      await loadAllAdminData();
      renderAdminShell();
    });
  });

  document.querySelectorAll('[data-withdrawal-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [withdrawalId, decision] = btn.getAttribute('data-withdrawal-action').split(':');
      try {
        await apiFetch(`api/admin/withdrawals/${encodeURIComponent(withdrawalId)}`, {
          method: 'POST',
          requireAuthToken: true,
          body: { status: decision },
        });
        showToast(`Withdrawal ${decision}.`, 'success');
        await loadAllAdminData();
        renderAdminShell();
      } catch (err) {
        showToast(err.message || 'Action failed.', 'error');
      }
    });
  });

  document.querySelectorAll('[data-save-role]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const uid = btn.getAttribute('data-save-role');
      const select = document.querySelector(`[data-role-select="${uid}"]`);
      const role = select ? select.value : 'Customer';
      try {
        await apiFetch(`api/admin/users/${encodeURIComponent(uid)}/role`, {
          method: 'PUT',
          requireAuthToken: true,
          body: { role },
        });
        showToast(`Role updated to ${role}.`, 'success');
        await loadAllAdminData();
        renderAdminShell();
      } catch (err) {
        showToast(err.message || 'Failed to update staff role.', 'error');
      }
    });
  });

  document.getElementById('admin-bank-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await apiFetch('api/admin/settings/bank', {
        method: 'PUT',
        requireAuthToken: true,
        body: {
          bankName: String(fd.get('bankName')).trim(),
          accountHolder: String(fd.get('accountHolder')).trim(),
          accountNumber: String(fd.get('accountNumber')).trim(),
          branch: String(fd.get('branch')).trim(),
          paymentDeadlineHours: Number(fd.get('paymentDeadlineHours') || 24),
          paymentInstructions: String(fd.get('paymentInstructions')).trim(),
        },
      });
      state.bankDetails = res.bankDetails;
      showToast('Bank transfer details updated.', 'success');
    } catch (err) {
      showToast(err.message || 'Failed to save bank details.', 'error');
    }
  });

  document.getElementById('admin-settings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await apiFetch('api/admin/settings/site', {
        method: 'PUT',
        requireAuthToken: true,
        body: {
          maintenanceMode: fd.get('maintenanceMode') === 'on',
          maintenanceMessage: String(fd.get('maintenanceMessage')).trim(),
          estimatedReturnTime: String(fd.get('estimatedReturnTime')).trim(),
          marketplaceCommissionPercent: Number(fd.get('marketplaceCommissionPercent') || 10),
          announcementText: String(fd.get('announcementText')).trim(),
          discordInviteUrl: String(fd.get('discordInviteUrl')).trim(),
          currentTheme: String(fd.get('currentTheme') || 'default'),
        },
      });
      state.siteSettings = res.siteSettings;
      showToast('Site settings & theme saved.', 'success');
      initLayout({ allowDuringMaintenance: true });
    } catch (err) {
      showToast(err.message || 'Failed to save site settings.', 'error');
    }
  });

  if (state.tab === 'storage' || state.tab === 'firebase') {
    checkBackendHealth().then((h) => {
      const el = document.getElementById('diag-persist-status');
      if (el) {
        el.textContent = h.persistenceVerified ? 'Writable & Active' : 'Unavailable';
        el.className = `kpi-value ${h.persistenceVerified ? 'text-emerald' : 'text-rose'}`;
      }
    });
  }
}

function renderAdminShell() {
  const host = document.getElementById('admin-root');
  if (!host) return;
  host.innerHTML = `
    <div class="dashboard-shell">
      ${renderSidebar()}
      <section class="dashboard-main">
        ${renderActiveTabContent()}
      </section>
    </div>
  `;
  bindAdminEvents();
}

export function initAdminPage() {
  initLayout({ allowDuringMaintenance: true });
  const host = document.getElementById('admin-root');

  onAuthStateChanged(auth, async (fbUser) => {
    if (!fbUser) {
      host.innerHTML = `
        <div class="container" style="padding:72px 24px;text-align:center;">
          <div class="card" style="max-width:460px;margin:0 auto;">
            <h2 class="font-display">Admin Authentication Required</h2>
            <p class="text-muted">Sign in with an authorized XCM Staff or Owner account to access the Admin Dashboard.</p>
            <a href="${pageUrl('login.html')}?redirect=admin.html" class="btn btn-primary">Sign In</a>
          </div>
        </div>
      `;
      return;
    }

    state.user = fbUser;
    state.profile = await getCurrentUserProfile(fbUser);

    if (!STAFF_ROLES.includes(state.profile.role)) {
      host.innerHTML = `
        <div class="container" style="padding:72px 24px;text-align:center;">
          <div class="card" style="max-width:500px;margin:0 auto;">
            <h2 class="font-display text-rose">Access Denied</h2>
            <p class="text-muted">Your account (${escapeHtml(state.profile.email)}) holds role "${escapeHtml(state.profile.role)}". Staff or Owner privileges are required.</p>
            <a href="${pageUrl('index.html')}" class="btn btn-secondary">Return to Storefront</a>
          </div>
        </div>
      `;
      return;
    }

    try {
      await loadAllAdminData();
      renderAdminShell();
    } catch (err) {
      host.innerHTML = `
        <div class="container" style="padding:72px 24px;text-align:center;">
          <div class="card" style="max-width:500px;margin:0 auto;">
            <h2 class="font-display text-rose">Admin Console Error</h2>
            <p class="text-muted">${escapeHtml(err.message || 'Unable to verify admin authorization.')}</p>
            <a href="${pageUrl('index.html')}" class="btn btn-secondary">Return to Storefront</a>
          </div>
        </div>
      `;
    }
  });
}
