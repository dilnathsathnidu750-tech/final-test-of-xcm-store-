// ============================================================================
// XCM STORE — Categories, Products, Search, Wishlist & Reviews Module
// Uses Backend JSON Storefront API + Hosting Media Vault (Zero Firestore)
// ============================================================================

import { auth, apiFetch } from './firebase-config.js';
import {
  DEFAULT_STORE_DATA,
  escapeHtml,
  fetchStoreBootstrap,
  formatCurrency,
  pageUrl,
  resolveAssetUrl,
  showToast,
  updateNavbarCounters,
  getWishlistFromStorage,
} from './utils.js';
import { addToCart } from './cart.js';

export async function loadCategories() {
  const data = await fetchStoreBootstrap();
  return data.categories || DEFAULT_STORE_DATA.categories;
}

export async function loadProducts(filters = {}) {
  const params = new URLSearchParams();
  if (filters.featured) params.set('featured', 'true');
  if (filters.categoryId && filters.categoryId !== 'all') params.set('categoryId', filters.categoryId);
  if (filters.subcategoryId && filters.subcategoryId !== 'all') params.set('subcategoryId', filters.subcategoryId);
  if (filters.inStockOnly) params.set('inStockOnly', 'true');
  if (filters.search) params.set('search', filters.search.trim());
  if (filters.sortBy) params.set('sortBy', filters.sortBy);

  const qs = params.toString();
  const data = await apiFetch(`api/products${qs ? `?${qs}` : ''}`);
  return data.products || [];
}

export async function loadProductById(productId) {
  if (!productId) return null;
  try {
    const data = await apiFetch(`api/products/${encodeURIComponent(productId)}`);
    return data.product || null;
  } catch {
    return null;
  }
}

export async function loadProductReviews(productId = null) {
  if (productId) {
    try {
      const data = await apiFetch(`api/products/${encodeURIComponent(productId)}`);
      return data.reviews || [];
    } catch {
      return [];
    }
  }
  const boot = await fetchStoreBootstrap();
  return boot.reviews || [];
}

export async function submitProductReview({ productId, rating, comment }) {
  if (!auth.currentUser) {
    throw new Error('Please sign in to submit a verified review.');
  }
  const data = await apiFetch('api/reviews', {
    method: 'POST',
    body: { productId, rating: Number(rating), comment: String(comment || '').trim() },
    requireAuthToken: true,
  });
  return data.review;
}

export function isInWishlist(productId) {
  return getWishlistFromStorage().includes(productId);
}

export async function toggleWishlist(productId) {
  const list = getWishlistFromStorage();
  const idx = list.indexOf(productId);
  let next;
  if (idx >= 0) {
    next = list.filter((id) => id !== productId);
    showToast('Removed from wishlist.', 'info');
  } else {
    next = [...list, productId];
    showToast('Saved to wishlist.', 'success');
  }
  localStorage.setItem('xcm_wishlist_v1', JSON.stringify(next));
  updateNavbarCounters();

  if (auth.currentUser) {
    apiFetch('api/auth/profile', {
      method: 'PATCH',
      body: { wishlist: next },
      requireAuthToken: true,
    }).catch(() => {});
  }
  return next;
}

export function renderProductCardHtml(prod) {
  const unitPrice = prod.discountPrice && prod.discountPrice < prod.originalPrice
    ? prod.discountPrice
    : prod.originalPrice;
  const hasDiscount = prod.discountPrice && prod.discountPrice < prod.originalPrice;
  const imgUrl = resolveAssetUrl((prod.images && prod.images[0]) || '');
  const fav = isInWishlist(prod.id);
  const detailHref = `${pageUrl('product-details.html')}?id=${encodeURIComponent(prod.id)}`;

  return `
    <article class="product-card" data-product-id="${escapeHtml(prod.id)}">
      <div class="product-thumb-wrap">
        <a href="${detailHref}" style="display:block;width:100%;height:100%;">
          <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(prod.name)}" loading="lazy" />
        </a>
        <button type="button" class="wishlist-btn ${fav ? 'active' : ''}" data-wishlist-id="${escapeHtml(prod.id)}" aria-label="Toggle wishlist">
          ${fav ? '♥' : '♡'}
        </button>
        ${
          hasDiscount
            ? `<span class="discount-badge">Save ${formatCurrency(prod.originalPrice - prod.discountPrice)}</span>`
            : ''
        }
      </div>
      <div class="product-body">
        <div class="product-meta">
          <span>${escapeHtml(prod.sellerName || 'XCM Network Official')}</span>
          <span>·</span>
          <span>${Number(prod.stockQuantity || 0) > 0 ? `${prod.stockQuantity} in stock` : 'Made to Order'}</span>
          <span>·</span>
          <span class="text-gold">★ ${Number(prod.rating || 5).toFixed(1)}</span>
        </div>
        <h3 class="product-title">
          <a href="${detailHref}">${escapeHtml(prod.name)}</a>
        </h3>
        <div class="product-footer">
          <div>
            <span class="price-current">${formatCurrency(unitPrice)}</span>
            ${hasDiscount ? `<span class="price-old">${formatCurrency(prod.originalPrice)}</span>` : ''}
            <div class="text-dim" style="font-size:10.5px;">${escapeHtml(prod.warranty || 'XCM Warranty')}</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-secondary btn-sm" data-add-cart="${escapeHtml(prod.id)}" title="Add to cart">🛒</button>
            <button type="button" class="btn btn-primary btn-sm" data-buy-now="${escapeHtml(prod.id)}">Buy</button>
          </div>
        </div>
      </div>
    </article>
  `;
}

export function bindProductCardEvents(containerEl, productsList) {
  if (!containerEl) return;
  const byId = new Map(productsList.map((p) => [p.id, p]));

  containerEl.querySelectorAll('[data-wishlist-id]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = btn.getAttribute('data-wishlist-id');
      const next = await toggleWishlist(id);
      const isFav = next.includes(id);
      btn.classList.toggle('active', isFav);
      btn.textContent = isFav ? '♥' : '♡';
    });
  });

  containerEl.querySelectorAll('[data-add-cart]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const prod = byId.get(btn.getAttribute('data-add-cart'));
      if (prod) {
        addToCart(prod, 1);
      }
    });
  });

  containerEl.querySelectorAll('[data-buy-now]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const prod = byId.get(btn.getAttribute('data-buy-now'));
      if (prod) {
        addToCart(prod, 1);
        window.location.href = pageUrl('checkout.html');
      }
    });
  });
}
