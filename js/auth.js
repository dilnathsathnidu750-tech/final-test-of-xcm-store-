// ============================================================================
// XCM STORE — Firebase Authentication & Backend Profile Sync Module
// Supports Email/Password + Google Sign-In + Server-Enforced RBAC
// ============================================================================

import {
  auth,
  googleAuthProvider,
  apiFetch,
} from './firebase-config.js';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  updatePassword,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';

export const OWNER_EMAILS = ['dilnathsathnidu750@gmail.com', 'owner@xcmnetwork.com'];
export const STAFF_ROLES = [
  'Owner',
  'Super Admin',
  'Admin',
  'Finance Manager',
  'Order Manager',
  'Product Manager',
  'Support Manager',
  'Moderator',
];

export function formatFirebaseAuthError(err) {
  const code = err?.code || '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/operation-not-allowed':
      return 'Enable this sign-in provider in Firebase Console (Authentication -> Sign-in method).';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completion.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Allow popups and try again.';
    case 'auth/unauthorized-domain': {
      const host = window.location.hostname || 'this domain';
      return `Domain "${host}" is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains.`;
    }
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Invalid email or password.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    default:
      return err?.message || 'Authentication failed.';
  }
}

async function syncUserProfileWithBackend(fbUser, extra = {}) {
  try {
    const res = await apiFetch('api/auth/sync', {
      method: 'POST',
      body: {
        name: extra.name || fbUser.displayName || '',
        phone: extra.phone || '',
        discordTag: extra.discordTag || '',
      },
      requireAuthToken: true,
    });
    return res.profile;
  } catch (err) {
    console.warn('Backend profile sync deferred:', err?.message || err);
    const email = (fbUser.email || '').toLowerCase();
    return {
      uid: fbUser.uid,
      email,
      name: extra.name || fbUser.displayName || email.split('@')[0] || 'Customer',
      role: fbUser.emailVerified && OWNER_EMAILS.includes(email) ? 'Owner' : 'Customer',
      status: 'active',
      phone: extra.phone || '',
      discordTag: extra.discordTag || '',
      avatarUrl: fbUser.photoURL || '',
    };
  }
}

export async function loginWithEmail(email, password) {
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    const profile = await syncUserProfileWithBackend(cred.user);
    return { user: cred.user, profile };
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function registerWithEmail({ name, email, password, phone = '', discordTag = '' }) {
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  try {
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    await updateProfile(cred.user, { displayName: name.trim() });
    const profile = await syncUserProfileWithBackend(cred.user, {
      name: name.trim(),
      phone: phone.trim(),
      discordTag: discordTag.trim(),
    });
    return { user: cred.user, profile };
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function loginWithGoogle() {
  try {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    const profile = await syncUserProfileWithBackend(cred.user);
    return { user: cred.user, profile };
  } catch (err) {
    console.warn('Google Sign-In error:', err?.code || err?.message);
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function getCurrentUserProfile(fbUser) {
  if (!fbUser) return null;
  return syncUserProfileWithBackend(fbUser);
}

export async function updateCustomerProfile({ name, phone, discordTag, newPassword }) {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in.');

  if (name && name.trim() !== user.displayName) {
    await updateProfile(user, { displayName: name.trim() });
  }
  if (newPassword) {
    if (newPassword.length < 6) {
      throw new Error('New password must be at least 6 characters.');
    }
    await updatePassword(user, newPassword);
  }

  const res = await apiFetch('api/auth/profile', {
    method: 'PATCH',
    body: {
      name: name.trim(),
      phone: phone.trim(),
      discordTag: discordTag.trim(),
    },
    requireAuthToken: true,
  });
  return res.profile;
}

export function waitForAuthReady() {
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(auth, (user) => {
      unsub();
      resolve(user);
    });
  });
}
