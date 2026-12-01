// ============================================================================
// XCM STORE — Persistent Shopping Cart & Server-Validated Coupon Module
// ============================================================================

import { apiFetch } from './firebase-config.js';
import {
  showToast,
  updateNavbarCounters,
} from './utils.js';

const CART_KEY = 'xcm_cart_v1';
const COUPON_KEY = 'xcm_applied_coupon_v1';

export function getCart() {
  try {
    return JSON.parse(localStorage.getItem(CART_KEY) || '[]');
  } catch {
    return [];
  }
}

export function saveCart(items) {
  localStorage.setItem(CART_KEY, JSON.stringify(items));
  updateNavbarCounters();
}

export function addToCart(product, quantity = 1, selectedPackage = null) {
  const items = getCart();
  const unitPrice = selectedPackage
    ? Number(selectedPackage.price)
    : Number(product.discountPrice || product.originalPrice || 0);

  const existing = items.find(
    (i) => i.productId === product.id && (i.selectedPackage?.name || '') === (selectedPackage?.name || '')
  );

  if (existing) {
    existing.quantity += quantity;
  } else {
    items.push({
      productId: product.id,
      name: product.name,
      categoryId: product.categoryId,
      sellerId: product.sellerId || 'xcm-official',
      sellerName: product.sellerName || 'XCM Network Official',
      isMarketplace: Boolean(product.isMarketplace),
      image: (product.images && product.images[0]) || 'assets/images/hero_marketplace_gaming_1794043365368.jpg',
      warranty: product.warranty || '30-Day Replacement Warranty',
      unitPrice,
      originalPrice: Number(product.originalPrice || unitPrice),
      quantity,
      selectedPackage,
    });
  }

  saveCart(items);
  showToast(`Added "${product.name}" to cart.`, 'success');
}

export function updateCartQuantity(productId, packageName, quantity) {
  let items = getCart();
  if (quantity <= 0) {
    items = items.filter(
      (i) => !(i.productId === productId && (i.selectedPackage?.name || '') === (packageName || ''))
    );
  } else {
    items = items.map((i) =>
      i.productId === productId && (i.selectedPackage?.name || '') === (packageName || '')
        ? { ...i, quantity: Math.min(20, quantity) }
        : i
    );
  }
  saveCart(items);
  return items;
}

export function removeFromCart(productId, packageName = '') {
  const items = getCart().filter(
    (i) => !(i.productId === productId && (i.selectedPackage?.name || '') === (packageName || ''))
  );
  saveCart(items);
  return items;
}

export function clearCart() {
  localStorage.removeItem(CART_KEY);
  localStorage.removeItem(COUPON_KEY);
  updateNavbarCounters();
}

export function getAppliedCoupon() {
  try {
    return JSON.parse(localStorage.getItem(COUPON_KEY) || 'null');
  } catch {
    return null;
  }
}

export function removeAppliedCoupon() {
  localStorage.removeItem(COUPON_KEY);
}

export function calculateCartTotals(items = getCart(), coupon = getAppliedCoupon()) {
  const originalTotal = Number(
    items.reduce((sum, item) => sum + Number(item.unitPrice) * Number(item.quantity), 0).toFixed(2)
  );
  let discountAmount = 0;

  if (coupon && originalTotal > 0) {
    if (coupon.type === 'percentage') {
      discountAmount = Number(((originalTotal * Number(coupon.value)) / 100).toFixed(2));
    } else {
      discountAmount = Number(Math.min(originalTotal, Number(coupon.value)).toFixed(2));
    }
  }

  const finalTotal = Number(Math.max(0, originalTotal - discountAmount).toFixed(2));
  return { originalTotal, discountAmount, finalTotal };
}

export async function validateAndApplyCoupon(code) {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) {
    throw new Error('Please enter a coupon code.');
  }
  const items = getCart();
  const { originalTotal } = calculateCartTotals(items, null);
  const categoryIds = items.map((i) => i.categoryId).filter(Boolean);

  const data = await apiFetch('api/coupons/validate', {
    method: 'POST',
    body: {
      code: cleanCode,
      subtotal: originalTotal,
      categoryIds,
    },
  });
  localStorage.setItem(COUPON_KEY, JSON.stringify(data.coupon));
  return data.coupon;
}
