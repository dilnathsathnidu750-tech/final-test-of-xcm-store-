// ============================================================================
// XCM STORE — Checkout, 8-Digit Order Creation & Persistent Hosting Slip Upload
// Zero Firestore / Zero Firebase Storage — Uses Server Multipart Upload API
// ============================================================================

import { auth, apiFetch } from './firebase-config.js';
import {
  getCart,
  getAppliedCoupon,
  clearCart,
} from './cart.js';

export const PAYMENT_SLIP_MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_SLIP_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

export function validatePaymentSlipFile(file) {
  if (!file) return 'Please select an image screenshot of your bank payment slip.';
  if (!ALLOWED_SLIP_TYPES.has(String(file.type || '').toLowerCase())) {
    return 'Only PNG, JPG, or WEBP receipt images are permitted.';
  }
  if (file.size > PAYMENT_SLIP_MAX_BYTES) {
    return 'Payment slip image must not exceed 5 MB.';
  }
  return null;
}

export async function placeOrder({ customerName, customerEmail, discordUsername, phone }) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in first so your order is securely bound to your account.');
  }

  const cart = getCart();
  if (cart.length === 0) {
    throw new Error('Your shopping cart is empty.');
  }

  const coupon = getAppliedCoupon();
  const data = await apiFetch('api/orders', {
    method: 'POST',
    requireAuthToken: true,
    body: {
      customerName: String(customerName || '').trim(),
      customerEmail: String(customerEmail || '').trim(),
      discordUsername: String(discordUsername || '').trim(),
      phone: String(phone || '').trim(),
      couponCode: coupon?.code || '',
      items: cart.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        selectedPackageName: i.selectedPackage?.name || '',
      })),
    },
  });

  clearCart();
  return data.order;
}

export async function uploadOrderPaymentSlip(order, file, notes = '', discordUsername = '') {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in required before uploading a payment slip.');
  }

  const validationError = validatePaymentSlipFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const formData = new FormData();
  formData.append('notes', String(notes || '').trim());
  if (discordUsername && String(discordUsername).trim()) {
    formData.append('discordUsername', String(discordUsername).trim());
  }
  formData.append('file', file);

  const data = await apiFetch(`api/orders/${encodeURIComponent(order.id)}/slip`, {
    method: 'POST',
    body: formData,
    requireAuthToken: true,
  });

  return data.order;
}
