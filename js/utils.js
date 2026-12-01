// ============================================================================
// XCM STORE — Shared Utilities, Relative Path Helpers, Header/Footer & Defaults
// Uses Backend JSON Storefront API + Firebase Authentication (Zero Firestore)
// ============================================================================

import { auth, apiFetch } from './firebase-config.js';
import { onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';

export function isInsidePagesFolder() {
  return window.location.pathname.includes('/pages/');
}

export function rootPrefix() {
  return isInsidePagesFolder() ? '../' : '';
}

export function pageUrl(pageFile) {
  if (pageFile === 'index.html' || pageFile === 'home') {
    return `${rootPrefix()}index.html`;
  }
  const clean = pageFile.endsWith('.html') ? pageFile : `${pageFile}.html`;
  return isInsidePagesFolder() ? clean : `pages/${clean}`;
}

export function resolveAssetUrl(url) {
  if (!url) return `${rootPrefix()}assets/images/hero_marketplace_gaming_1794043365368.jpg`;
  if (/^(https?:|data:|blob:)/i.test(url)) return url;
  const cleaned = String(url).replace(/^\/+/, '');
  return `${rootPrefix()}${cleaned}`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatCurrency(amount) {
  return `$${Number(amount || 0).toFixed(2)}`;
}

export function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getStatusBadgeClass(status) {
  const s = String(status || '').toLowerCase();
  if (['completed', 'payment verified', 'approved', 'active'].includes(s)) return 'status-completed';
  if (['rejected', 'cancelled', 'suspended', 'expired'].includes(s)) return 'status-rejected';
  return 'status-pending';
}

export function showToast(message, type = 'info') {
  let stack = document.getElementById('xcm-toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'xcm-toast-stack';
    stack.className = 'toast-stack';
    document.body.appendChild(stack);
  }
  const item = document.createElement('div');
  item.className = `toast-item ${type}`;
  item.textContent = message;
  stack.appendChild(item);
  setTimeout(() => {
    item.remove();
  }, 4200);
}

export function showConfirmModal({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-panel" role="dialog" aria-modal="true">
        <h3 style="margin:0 0 8px;font-size:17px;">${escapeHtml(title)}</h3>
        <p class="text-muted" style="margin:0 0 20px;font-size:13px;">${escapeHtml(message)}</p>
        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-secondary btn-sm" data-action="cancel">Cancel</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'} btn-sm" data-action="confirm">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;
    const close = (val) => {
      backdrop.remove();
      resolve(val);
    };
    backdrop.querySelector('[data-action="cancel"]').addEventListener('click', () => close(false));
    backdrop.querySelector('[data-action="confirm"]').addEventListener('click', () => close(true));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close(false);
    });
    document.body.appendChild(backdrop);
  });
}

// Fallback dataset only used if offline / static preview without backend running
export const DEFAULT_STORE_DATA = {
  siteSettings: {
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
  bankDetails: {
    bankName: 'XCM Global Commerce Bank',
    accountHolder: 'XCM NETWORK DIGITAL SERVICES LLC',
    accountNumber: '9042-8812-7741-002',
    branch: 'International Tech Financial Center, Suite 400',
    paymentInstructions:
      '1. Transfer the exact order total via online banking or direct wire.\n2. Enter your unique 8-digit Order Code as the transfer reference.\n3. Upload a clear image screenshot of your bank transfer receipt.\n4. XCM Finance Staff verify payment and unlock your Discord ticket dispatch.',
    paymentDeadlineHours: 24,
  },
  categories: [
    {
      id: 'cat-gaming',
      name: 'Gaming Accounts',
      slug: 'gaming-accounts',
      icon: '🎮',
      description: 'Verified gaming accounts with full email transfer, warranties, and clean ban history.',
      order: 1,
      enabled: true,
      subcategories: [
        { id: 'sub-mc', name: 'Minecraft', slug: 'minecraft', enabled: true, order: 1 },
        { id: 'sub-gta', name: 'GTA V', slug: 'gta-v', enabled: true, order: 2 },
        { id: 'sub-rdr2', name: 'Red Dead Redemption 2', slug: 'red-dead-redemption-2', enabled: true, order: 3 },
        { id: 'sub-ark', name: 'ARK: Survival', slug: 'ark-survival', enabled: true, order: 4 },
        { id: 'sub-othergames', name: 'Other Games', slug: 'other-games', enabled: true, order: 5 },
      ],
    },
    {
      id: 'cat-discord',
      name: 'Discord Products',
      slug: 'discord-products',
      icon: '💬',
      description: 'Authentic Discord Nitro gifts, Level 3 server boost bundles, bots, and server setups.',
      order: 2,
      enabled: true,
      subcategories: [
        { id: 'sub-nitro', name: 'Discord Nitro', slug: 'discord-nitro', enabled: true, order: 1 },
        { id: 'sub-boosts', name: 'Discord Server Boosts', slug: 'discord-server-boosts', enabled: true, order: 2 },
        { id: 'sub-setup', name: 'Discord Server Setup', slug: 'discord-server-setup', enabled: true, order: 3 },
        { id: 'sub-bots', name: 'Discord Bots', slug: 'discord-bots', enabled: true, order: 4 },
        { id: 'sub-otherdiscord', name: 'Other Discord Products', slug: 'other-discord-products', enabled: true, order: 5 },
      ],
    },
    {
      id: 'cat-services',
      name: 'Digital Services',
      slug: 'digital-services',
      icon: '💻',
      description: 'Professional development, server management, graphic design, and video editing.',
      order: 3,
      enabled: true,
      subcategories: [
        { id: 'sub-srv-mgmt', name: 'Discord Server Management', slug: 'discord-server-management', enabled: true, order: 1 },
        { id: 'sub-srv-social', name: 'Social Media Management', slug: 'social-media-management', enabled: true, order: 2 },
        { id: 'sub-srv-design', name: 'Graphic Design', slug: 'graphic-design', enabled: true, order: 3 },
        { id: 'sub-srv-video', name: 'Video Editing', slug: 'video-editing', enabled: true, order: 4 },
        { id: 'sub-srv-web', name: 'Website Development', slug: 'website-development', enabled: true, order: 5 },
        { id: 'sub-srv-custom', name: 'Custom Digital Services', slug: 'custom-digital-services', enabled: true, order: 6 },
      ],
    },
    {
      id: 'cat-marketplace',
      name: 'Marketplace',
      slug: 'marketplace',
      icon: '🏪',
      description: 'Approved third-party creator listings protected by XCM manual bank escrow.',
      order: 4,
      enabled: true,
      subcategories: [
        { id: 'sub-mkt-gaming', name: 'Gaming Products', slug: 'gaming-products', enabled: true, order: 1 },
        { id: 'sub-mkt-discord', name: 'Discord Products', slug: 'discord-products', enabled: true, order: 2 },
        { id: 'sub-mkt-services', name: 'Digital Services', slug: 'digital-services', enabled: true, order: 3 },
        { id: 'sub-mkt-other', name: 'Other Digital Products', slug: 'other-digital-products', enabled: true, order: 4 },
      ],
    },
  ],
  products: [],
  coupons: [],
  reviews: [],
};

let bootstrapCachePromise = null;

export async function fetchStoreBootstrap(forceRefresh = false) {
  if (!forceRefresh && bootstrapCachePromise) {
    return bootstrapCachePromise;
  }
  bootstrapCachePromise = apiFetch('api/store/bootstrap')
    .then((data) => ({
      siteSettings: { ...DEFAULT_STORE_DATA.siteSettings, ...(data.siteSettings || {}) },
      bankDetails: { ...DEFAULT_STORE_DATA.bankDetails, ...(data.bankDetails || {}) },
      categories: Array.isArray(data.categories) && data.categories.length ? data.categories : DEFAULT_STORE_DATA.categories,
      products: Array.isArray(data.products) ? data.products : [],
      reviews: Array.isArray(data.reviews) ? data.reviews : [],
    }))
    .catch(() => ({ ...DEFAULT_STORE_DATA }));
  return bootstrapCachePromise;
}

export async function fetchSiteSettings() {
  const data = await fetchStoreBootstrap();
  return data.siteSettings;
}

export async function fetchBankDetails() {
  const data = await fetchStoreBootstrap();
  return data.bankDetails;
}

export function getCartCountFromStorage() {
  try {
    const items = JSON.parse(localStorage.getItem('xcm_cart_v1') || '[]');
    return items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);
  } catch {
    return 0;
  }
}

export function getWishlistFromStorage() {
  try {
    return JSON.parse(localStorage.getItem('xcm_wishlist_v1') || '[]');
  } catch {
    return [];
  }
}

export function updateNavbarCounters() {
  const cartEl = document.getElementById('xcm-nav-cart-count');
  const wishEl = document.getElementById('xcm-nav-wish-count');
  if (cartEl) cartEl.textContent = String(getCartCountFromStorage());
  if (wishEl) {
    const wCount = getWishlistFromStorage().length;
    wishEl.textContent = String(wCount);
    wishEl.classList.toggle('hidden', wCount === 0);
  }
}

const OWNER_EMAILS = new Set(['dilnathsathnidu750@gmail.com', 'owner@xcmnetwork.com']);
const STAFF_ROLES = new Set([
  'Owner',
  'Super Admin',
  'Admin',
  'Finance Manager',
  'Order Manager',
  'Product Manager',
  'Support Manager',
  'Moderator',
]);

async function checkIsStaffClient(firebaseUser) {
  if (!firebaseUser) return { isStaff: false, role: 'Customer', name: '' };
  try {
    const res = await apiFetch('api/auth/sync', {
      method: 'POST',
      body: {},
      requireAuthToken: true,
    });
    const prof = res.profile;
    if (prof) {
      if (Array.isArray(prof.wishlist) && prof.wishlist.length > 0 && getWishlistFromStorage().length === 0) {
        localStorage.setItem('xcm_wishlist_v1', JSON.stringify(prof.wishlist));
        updateNavbarCounters();
      }
      return {
        isStaff: STAFF_ROLES.has(prof.role),
        role: prof.role || 'Customer',
        name: prof.name || firebaseUser.displayName || firebaseUser.email || 'Member',
      };
    }
  } catch {
    // Graceful local fallback based on Firebase token email claim
  }
  const email = (firebaseUser.email || '').toLowerCase();
  const isOwner = Boolean(firebaseUser.emailVerified && OWNER_EMAILS.has(email));
  return {
    isStaff: isOwner,
    role: isOwner ? 'Owner' : 'Customer',
    name: firebaseUser.displayName || email.split('@')[0] || 'Member',
  };
}

export async function initLayout(options = {}) {
  const { activeNav = '', allowDuringMaintenance = false } = options;
  const settings = await fetchSiteSettings();

  if (settings.currentTheme && settings.currentTheme !== 'default') {
    document.documentElement.setAttribute('data-theme', settings.currentTheme);
  } else {
    document.documentElement.removeAttribute('data-theme');
  }

  const headerHost = document.getElementById('site-header');
  const footerHost = document.getElementById('site-footer');

  if (headerHost) {
    const logoSrc = `${rootPrefix()}assets/icons/xcm-logo.png`;
    headerHost.innerHTML = `
      ${
        settings.announcementText
          ? `<div class="announcement-bar" id="xcm-announcement">
              <div class="inner">
                <span class="announcement-tag">ANNOUNCEMENT</span>
                <span>${escapeHtml(settings.announcementText)}</span>
              </div>
              <button type="button" class="btn-ghost btn-sm" id="xcm-dismiss-banner" aria-label="Dismiss announcement">✕</button>
            </div>`
          : ''
      }
      <header class="site-header">
        <div class="container navbar-row">
          <a href="${pageUrl('index.html')}" class="brand-link">
            <span class="brand-logo-wrap">
              <img src="${logoSrc}" alt="XCM Store Logo" />
            </span>
            <span>
              <span class="brand-wordmark">XCM <span class="text-gradient">STORE</span></span>
              <span class="brand-sub">XCM NETWORK</span>
            </span>
          </a>

          <nav class="nav-links" aria-label="Primary">
            <a href="${pageUrl('products.html')}?category=cat-gaming" class="${activeNav === 'gaming' ? 'active' : ''}">Gaming Accounts</a>
            <a href="${pageUrl('products.html')}?category=cat-discord" class="${activeNav === 'discord' ? 'active' : ''}">Discord Products</a>
            <a href="${pageUrl('products.html')}?category=cat-services" class="${activeNav === 'services' ? 'active' : ''}">Digital Services</a>
            <a href="${pageUrl('products.html')}?category=cat-marketplace" class="${activeNav === 'marketplace' ? 'active' : ''}">Marketplace</a>
            <a href="${pageUrl('track.html')}" class="${activeNav === 'track' ? 'active' : ''}">Track Order</a>
            <a href="${pageUrl('support.html')}" class="${activeNav === 'support' ? 'active' : ''}">Support</a>
          </nav>

          <div class="nav-actions">
            <button type="button" class="icon-btn" id="xcm-search-toggle" aria-label="Search products">🔍</button>
            <a href="${pageUrl('dashboard.html')}?tab=wishlist" class="icon-btn" aria-label="Wishlist">
              ❤️ <span id="xcm-nav-wish-count" class="badge-count hidden">0</span>
            </a>

            <div class="dropdown-wrap hidden" id="xcm-notif-wrap">
              <button type="button" class="icon-btn" id="xcm-notif-toggle" aria-label="Notifications">
                🔔 <span id="xcm-nav-notif-count" class="badge-count hidden">0</span>
              </button>
              <div class="dropdown-menu hidden" id="xcm-notif-menu">
                <div class="dropdown-header" style="display:flex;justify-content:space-between;align-items:center;">
                  <strong style="font-size:12.5px;">Notifications</strong>
                  <span id="xcm-notif-summary" class="text-dim" style="font-size:11px;">0 unread</span>
                </div>
                <div id="xcm-notif-list" style="max-height:260px;overflow-y:auto;"></div>
              </div>
            </div>

            <a href="${pageUrl('cart.html')}" class="icon-btn cart-pill-btn">
              🛒 <span id="xcm-nav-cart-count">0</span>
            </a>

            <div id="xcm-auth-slot">
              <a href="${pageUrl('login.html')}" class="btn btn-primary btn-sm">Sign In</a>
            </div>

            <button type="button" class="icon-btn mobile-toggle" id="xcm-mobile-toggle" aria-label="Toggle Menu">☰</button>
          </div>
        </div>

        <div class="nav-search-bar hidden" id="xcm-search-bar">
          <form class="nav-search-form" id="xcm-nav-search-form">
            <input type="search" class="input" id="xcm-nav-search-input" placeholder="Search Minecraft, GTA V, Discord Nitro, bots, web development..." />
            <button type="submit" class="btn btn-primary btn-sm">Search</button>
          </form>
        </div>

        <nav class="mobile-menu hidden" id="xcm-mobile-menu" aria-label="Mobile Navigation">
          <a href="${pageUrl('index.html')}">Home</a>
          <a href="${pageUrl('products.html')}?category=cat-gaming">Gaming Accounts</a>
          <a href="${pageUrl('products.html')}?category=cat-discord">Discord Products</a>
          <a href="${pageUrl('products.html')}?category=cat-services">Digital Services</a>
          <a href="${pageUrl('products.html')}?category=cat-marketplace">Marketplace</a>
          <a href="${pageUrl('track.html')}">Track 8-Digit Order</a>
          <a href="${pageUrl('support.html')}">Support & Tickets</a>
          <a href="${pageUrl('seller.html')}">Seller Studio</a>
        </nav>
      </header>
    `;

    document.getElementById('xcm-dismiss-banner')?.addEventListener('click', () => {
      document.getElementById('xcm-announcement')?.remove();
    });

    document.getElementById('xcm-search-toggle')?.addEventListener('click', () => {
      document.getElementById('xcm-search-bar')?.classList.toggle('hidden');
      document.getElementById('xcm-nav-search-input')?.focus();
    });

    document.getElementById('xcm-mobile-toggle')?.addEventListener('click', () => {
      document.getElementById('xcm-mobile-menu')?.classList.toggle('hidden');
    });

    document.getElementById('xcm-nav-search-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = document.getElementById('xcm-nav-search-input').value.trim();
      window.location.href = `${pageUrl('products.html')}?search=${encodeURIComponent(q)}`;
    });

    document.getElementById('xcm-notif-toggle')?.addEventListener('click', () => {
      document.getElementById('xcm-notif-menu')?.classList.toggle('hidden');
    });
  }

  if (footerHost) {
    const logoSrc = `${rootPrefix()}assets/icons/xcm-logo.png`;
    footerHost.innerHTML = `
      <footer class="site-footer">
        <div class="trust-strip">
          <div class="container grid-4">
            <div>
              <strong style="color:#fff;">Manual Bank Escrow</strong>
              <p class="text-muted" style="margin:6px 0 0;">Direct wire transfers reconciled by authorized finance staff prior to credential dispatch.</p>
            </div>
            <div>
              <strong style="color:#fff;">Discord Ticket Verification</strong>
              <p class="text-muted" style="margin:6px 0 0;">Live identity check and direct handover inside private XCM Discord channels.</p>
            </div>
            <div>
              <strong style="color:#fff;">Replacement Warranty</strong>
              <p class="text-muted" style="margin:6px 0 0;">30-day to lifetime protection on verified gaming accounts and digital keys.</p>
            </div>
            <div>
              <strong style="color:#fff;">Persistent Media Vault</strong>
              <p class="text-muted" style="margin:6px 0 0;">Secured by Firebase Authentication and persistent server-side hosting storage.</p>
            </div>
          </div>
        </div>

        <div class="container footer-grid">
          <div>
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
              <span class="brand-logo-wrap"><img src="${logoSrc}" alt="XCM" /></span>
              <span class="brand-wordmark">XCM <span class="text-gradient">STORE</span></span>
            </div>
            <p class="text-muted" style="max-width:340px;margin:0 0 14px;">
              Official digital marketplace of XCM Network. Enterprise-grade gaming accounts, Discord Nitro & Server Boosts, digital services, and vetted creator listings.
            </p>
            <a href="${escapeHtml(settings.discordInviteUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">
              Join Official XCM Discord
            </a>
          </div>

          <div>
            <h4 class="footer-heading">Marketplace</h4>
            <ul class="footer-list">
              <li><a href="${pageUrl('products.html')}?category=cat-gaming">Gaming Accounts</a></li>
              <li><a href="${pageUrl('products.html')}?category=cat-discord">Discord Products</a></li>
              <li><a href="${pageUrl('products.html')}?category=cat-services">Digital Services</a></li>
              <li><a href="${pageUrl('products.html')}?category=cat-marketplace">Creator Marketplace</a></li>
              <li><a href="${pageUrl('seller.html')}">Become a Seller</a></li>
            </ul>
          </div>

          <div>
            <h4 class="footer-heading">Customer Tools</h4>
            <ul class="footer-list">
              <li><a href="${pageUrl('track.html')}">Track 8-Digit Order</a></li>
              <li><a href="${pageUrl('cart.html')}">Shopping Cart</a></li>
              <li><a href="${pageUrl('dashboard.html')}">Customer Dashboard</a></li>
              <li><a href="${pageUrl('support.html')}">Contact Support</a></li>
              <li><a href="${pageUrl('index.html')}#faq">FAQ & Verification</a></li>
            </ul>
          </div>

          <div>
            <h4 class="footer-heading">Compliance & Legal</h4>
            <ul class="footer-list">
              <li><a href="${pageUrl('legal.html')}?tab=terms">Terms of Service</a></li>
              <li><a href="${pageUrl('legal.html')}?tab=privacy">Privacy Policy</a></li>
              <li><a href="${pageUrl('legal.html')}?tab=refund">Refund Policy</a></li>
              <li><a href="${pageUrl('admin.html')}">Staff Admin Panel</a></li>
            </ul>
          </div>
        </div>

        <div class="container footer-bottom">
          <span>© ${new Date().getFullYear()} XCM Network · ${escapeHtml(settings.storeUrl)}</span>
          <span>Manual Bank Transfer · 8-Digit Code Verification · Firebase Auth + Server Storage</span>
        </div>
      </footer>
    `;
  }

  updateNavbarCounters();

  onAuthStateChanged(auth, async (fbUser) => {
    const authSlot = document.getElementById('xcm-auth-slot');
    const notifWrap = document.getElementById('xcm-notif-wrap');
    const profileInfo = await checkIsStaffClient(fbUser);

    if (
      settings.maintenanceMode &&
      !allowDuringMaintenance &&
      !profileInfo.isStaff &&
      !window.location.pathname.endsWith('login.html')
    ) {
      const mainEl = document.querySelector('main');
      if (mainEl) {
        mainEl.innerHTML = `
          <div class="maintenance-screen">
            <div class="card" style="max-width:480px;">
              <div style="font-size:34px;margin-bottom:10px;">🛡️</div>
              <h1 class="font-display" style="margin:0 0 8px;">Scheduled Maintenance in Progress</h1>
              <p class="text-muted" style="margin:0 0 14px;">${escapeHtml(settings.maintenanceMessage)}</p>
              <p class="font-mono text-dim" style="font-size:12px;">Estimated Return: ${escapeHtml(settings.estimatedReturnTime)}</p>
              <a href="${pageUrl('login.html')}" class="btn btn-secondary btn-sm" style="margin-top:14px;">Staff Sign-In Bypass</a>
            </div>
          </div>
        `;
      }
    }

    if (!authSlot) return;

    if (!fbUser) {
      authSlot.innerHTML = `<a href="${pageUrl('login.html')}" class="btn btn-primary btn-sm">Sign In</a>`;
      notifWrap?.classList.add('hidden');
      return;
    }

    const initial = (profileInfo.name || 'U').charAt(0).toUpperCase();
    authSlot.innerHTML = `
      <div class="dropdown-wrap">
        <button type="button" class="btn btn-secondary btn-sm" id="xcm-user-menu-btn">
          <span style="width:20px;height:20px;border-radius:999px;background:var(--gradient-fire);display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#fff;">${escapeHtml(initial)}</span>
          <span style="max-width:110px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(profileInfo.name)}</span>
          ▾
        </button>
        <div class="dropdown-menu hidden" id="xcm-user-dropdown">
          <div class="dropdown-header">
            <div style="font-weight:700;color:#fff;">${escapeHtml(profileInfo.name)}</div>
            <div class="text-dim" style="font-size:11px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(fbUser.email || '')}</div>
            <div class="text-gradient" style="font-size:10px;font-weight:800;margin-top:4px;text-transform:uppercase;">${escapeHtml(profileInfo.role)}</div>
          </div>
          <a href="${pageUrl('dashboard.html')}" class="dropdown-item">👤 My Orders & Profile</a>
          <a href="${pageUrl('track.html')}" class="dropdown-item">🔎 Track 8-Digit Order</a>
          <a href="${pageUrl('seller.html')}" class="dropdown-item">🏪 Seller Studio</a>
          ${profileInfo.isStaff ? `<a href="${pageUrl('admin.html')}" class="dropdown-item" style="color:var(--accent-gold);font-weight:600;">🛡️ XCM Admin Panel</a>` : ''}
          <button type="button" class="dropdown-item danger" id="xcm-signout-btn">🚪 Sign Out</button>
        </div>
      </div>
    `;

    document.getElementById('xcm-user-menu-btn')?.addEventListener('click', () => {
      document.getElementById('xcm-user-dropdown')?.classList.toggle('hidden');
    });

    document.getElementById('xcm-signout-btn')?.addEventListener('click', async () => {
      await signOut(auth);
      showToast('Signed out cleanly.', 'success');
      window.location.href = pageUrl('index.html');
    });

    if (notifWrap) {
      notifWrap.classList.remove('hidden');
      try {
        const res = await apiFetch('api/notifications/mine', { requireAuthToken: true });
        const items = (res.notifications || []).slice(0, 12);
        const unreadCount = items.filter((n) => !n.read).length;
        const countEl = document.getElementById('xcm-nav-notif-count');
        const summaryEl = document.getElementById('xcm-notif-summary');
        const listEl = document.getElementById('xcm-notif-list');
        if (countEl) {
          countEl.textContent = String(unreadCount);
          countEl.classList.toggle('hidden', unreadCount === 0);
        }
        if (summaryEl) summaryEl.textContent = `${unreadCount} unread`;
        if (listEl) {
          listEl.innerHTML =
            items.length === 0
              ? '<div class="text-dim" style="padding:16px;text-align:center;font-size:12px;">No notifications yet</div>'
              : items
                  .map(
                    (n) => `
                  <div class="dropdown-item" data-notif-id="${escapeHtml(n.id)}" data-link="${escapeHtml(n.link || '')}" style="flex-direction:column;align-items:flex-start;gap:3px;border-bottom:1px solid var(--border-subtle);${n.read ? '' : 'background:rgba(245,158,11,0.08);'}">
                    <strong style="color:#fff;font-size:12px;">${escapeHtml(n.title)}</strong>
                    <span class="text-muted" style="font-size:11px;">${escapeHtml(n.message)}</span>
                  </div>`
                  )
                  .join('');

          listEl.querySelectorAll('[data-notif-id]').forEach((el) => {
            el.addEventListener('click', async () => {
              const id = el.getAttribute('data-notif-id');
              const link = el.getAttribute('data-link');
              await apiFetch(`api/notifications/${encodeURIComponent(id)}/read`, {
                method: 'PATCH',
                requireAuthToken: true,
              }).catch(() => {});
              if (link) window.location.href = pageUrl(link);
            });
          });
        }
      } catch {
        // Ignore if backend temporarily offline
      }
    }
  });
}
