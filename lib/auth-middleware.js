// ============================================================================
// XCM STORE — Firebase Authentication Token Verification & Server RBAC
// Uses firebase-admin verifyIdToken() (no IAM or service account keys needed).
// ============================================================================

import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export const OWNER_EMAILS = new Set([
  'dilnathsathnidu750@gmail.com',
  'owner@xcmnetwork.com',
]);

export const STAFF_ROLES = new Set([
  'Owner',
  'Super Admin',
  'Admin',
  'Finance Manager',
  'Order Manager',
  'Product Manager',
  'Support Manager',
  'Moderator',
]);

export const SUPER_ADMIN_ROLES = new Set(['Owner', 'Super Admin', 'Admin']);
export const FINANCE_ROLES = new Set(['Owner', 'Super Admin', 'Admin', 'Finance Manager']);
export const ORDER_STAFF_ROLES = new Set([
  'Owner',
  'Super Admin',
  'Admin',
  'Finance Manager',
  'Order Manager',
  'Support Manager',
]);
export const PRODUCT_STAFF_ROLES = new Set([
  'Owner',
  'Super Admin',
  'Admin',
  'Product Manager',
  'Moderator',
]);

function getAdminAuth() {
  const projectId = process.env.FIREBASE_PROJECT_ID || 'xcm-store';
  const adminApp = getApps().length ? getApp() : initializeApp({ projectId });
  return getAuth(adminApp);
}

export async function verifyOptionalAuth(req, jsonDb) {
  const header = req.headers['authorization'] || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;

  const decoded = await getAdminAuth().verifyIdToken(token);
  const email = String(decoded.email || '').toLowerCase().trim();
  const db = await jsonDb.read();
  const matchedUser = (db.users || []).find(
    (u) => u.uid === decoded.uid || u.id === decoded.uid || (email && u.email?.toLowerCase() === email)
  );

  let role = matchedUser?.role || 'Customer';
  if (decoded.email_verified && OWNER_EMAILS.has(email)) {
    role = 'Owner';
  }

  return {
    uid: decoded.uid,
    email,
    emailVerified: Boolean(decoded.email_verified),
    name: matchedUser?.name || decoded.name || (email ? email.split('@')[0] : 'Member'),
    avatarUrl: decoded.picture || matchedUser?.avatarUrl || '',
    role,
    status: matchedUser?.status || 'active',
    isStaff: STAFF_ROLES.has(role),
  };
}

export async function requireAuth(req, jsonDb) {
  const user = await verifyOptionalAuth(req, jsonDb);
  if (!user) {
    const err = new Error('Authentication required. Provide a valid Firebase Bearer token.');
    err.statusCode = 401;
    throw err;
  }
  if (user.status === 'suspended') {
    const err = new Error('This account is currently suspended.');
    err.statusCode = 403;
    throw err;
  }
  return user;
}

export async function requireStaff(req, jsonDb, allowedRoles = STAFF_ROLES) {
  const user = await requireAuth(req, jsonDb);
  if (!allowedRoles.has(user.role)) {
    const err = new Error('Forbidden: Authorized administrator permissions required.');
    err.statusCode = 403;
    throw err;
  }
  return user;
}
