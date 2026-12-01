// ============================================================================
// XCM STORE — Firebase Authentication Initialization & Authenticated API Helper
// Project: xcm-store (Firebase Authentication ONLY — Zero Firestore / Zero Storage)
// ============================================================================

import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import { getAnalytics, isSupported } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-analytics.js';
import { getAuth, GoogleAuthProvider } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';

// Public Firebase Web Config (Authentication + Analytics only; safe for browser clients)
export const firebaseConfig = {
  apiKey: 'AIzaSyAAZuF-wCJ5iS1ldU5keO-AMD_No5koAUU',
  authDomain: 'xcm-store.firebaseapp.com',
  projectId: 'xcm-store',
  storageBucket: 'xcm-store.firebasestorage.app',
  messagingSenderId: '473743004999',
  appId: '1:473743004999:web:880c973b669f028d306862',
  measurementId: 'G-3E228PM0SS',
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);

export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.addScope('email');
googleAuthProvider.addScope('profile');
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export let analytics = null;
if (typeof window !== 'undefined') {
  isSupported()
    .then((supported) => {
      if (supported) {
        analytics = getAnalytics(app);
      }
    })
    .catch(() => {});
}

export function apiPrefix() {
  return typeof window !== 'undefined' && window.location.pathname.includes('/pages/') ? '../' : '';
}

export async function getIdToken(forceRefresh = false) {
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken(forceRefresh);
}

export async function apiFetch(endpoint, options = {}) {
  const {
    method = 'GET',
    body = null,
    requireAuthToken = false,
    headers: customHeaders = {},
  } = options;

  const cleanEndpoint = String(endpoint || '').replace(/^\/+/, '');
  const url = `${apiPrefix()}${cleanEndpoint}`;
  const headers = { ...customHeaders };

  const token = await getIdToken(false).catch(() => null);
  if (requireAuthToken && !token) {
    throw new Error('Authentication required. Please sign in first.');
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let fetchBody = body;
  if (body && !(body instanceof FormData) && typeof body === 'object') {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }

  const res = await fetch(url, {
    method,
    headers,
    body: fetchBody,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `Request failed (${res.status})` };
  }

  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchProtectedBlobUrl(fileUrl) {
  if (!fileUrl) return '';
  if (/^(https?:|data:|blob:)/i.test(fileUrl)) return fileUrl;
  const clean = String(fileUrl).replace(/^\/+/, '');
  const resolved = `${apiPrefix()}${clean}`;
  const token = await getIdToken(false).catch(() => null);
  if (!token) return '';

  const res = await fetch(resolved, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error('Unable to load protected file.');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function checkBackendHealth() {
  try {
    return await apiFetch('api/health');
  } catch (err) {
    return {
      ok: false,
      storageDriver: 'unreachable',
      persistenceVerified: false,
      error: err?.message || 'Backend API unavailable',
    };
  }
}
