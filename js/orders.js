// ============================================================================
// XCM STORE — Order Lookup, 8-Digit Tracking & Customer Orders Module
// Uses Backend REST API + Firebase Authentication (Zero Firestore)
// ============================================================================

import { auth, apiFetch } from './firebase-config.js';

export async function getMyOrders() {
  if (!auth.currentUser) return [];
  const data = await apiFetch('api/orders/mine', { requireAuthToken: true });
  return data.orders || [];
}

export async function getOrderByIdOrCode(identifier) {
  const clean = String(identifier || '').trim();
  if (!clean) throw new Error('Enter an 8-digit order verification code or Order ID.');

  const data = await apiFetch(`api/orders/lookup/${encodeURIComponent(clean)}`);
  return {
    ...(data.order || {}),
    _isOwner: Boolean(data.isOwner),
  };
}
