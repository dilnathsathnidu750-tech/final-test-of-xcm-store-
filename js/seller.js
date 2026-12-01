// ============================================================================
// XCM STORE — Marketplace Seller Studio & Commission Balance Module
// Uses Backend Seller API + Firebase Authentication (Zero Firestore)
// ============================================================================

import { auth, apiFetch } from './firebase-config.js';
import {
  DEFAULT_STORE_DATA,
  escapeHtml,
  fetchSiteSettings,
  formatCurrency,
  formatDate,
  getStatusBadgeClass,
  initLayout,
  pageUrl,
  showToast,
} from './utils.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';

export function initSellerPage() {
  initLayout({});
  const host = document.getElementById('seller-root');

  onAuthStateChanged(auth, async (fbUser) => {
    if (!fbUser) {
      host.innerHTML = `
        <div class="container" style="padding:72px 24px;text-align:center;">
          <div class="card" style="max-width:460px;margin:0 auto;">
            <h2 class="font-display">Sign In Required</h2>
            <p class="text-muted">Sign in with your XCM account to apply or manage your Marketplace Seller Studio.</p>
            <a href="${pageUrl('login.html')}?redirect=seller.html" class="btn btn-primary">Sign In</a>
          </div>
        </div>
      `;
      return;
    }

    await renderSellerWorkspace(fbUser);
  });

  async function renderSellerWorkspace(fbUser) {
    const settings = await fetchSiteSettings();
    let sellerProfile = null;
    let myProducts = [];
    let myWithdrawals = [];

    try {
      const data = await apiFetch('api/seller/me', { requireAuthToken: true });
      sellerProfile = data.profile || null;
      myProducts = data.products || [];
      myWithdrawals = data.withdrawals || [];
    } catch (err) {
      showToast(err.message || 'Unable to load seller studio data.', 'error');
    }

    if (!sellerProfile) {
      host.innerHTML = `
        <div class="container" style="padding:48px 24px;">
          <div class="card" style="max-width:560px;margin:0 auto;">
            <h1 class="font-display" style="margin:0 0 8px;">Join XCM Marketplace Sellers</h1>
            <p class="text-muted" style="margin:0 0 18px;">
              Sell verified digital templates, game items, bots, or custom services. Platform commission rate: <strong>${Number(settings.marketplaceCommissionPercent || 10)}%</strong>.
            </p>
            <form id="seller-apply-form" style="display:flex;flex-direction:column;gap:14px;">
              <div class="form-group">
                <label class="form-label">Store / Creator Name</label>
                <input type="text" class="input" name="storeName" required placeholder="VortexDesign Studio" />
              </div>
              <div class="form-group">
                <label class="form-label">Specialization Bio</label>
                <textarea class="textarea" name="bio" rows="3" required placeholder="Describe the digital assets or services you sell..."></textarea>
              </div>
              <button type="submit" class="btn btn-primary">Submit Seller Application</button>
            </form>
          </div>
        </div>
      `;

      document.getElementById('seller-apply-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch('api/seller/apply', {
            method: 'POST',
            requireAuthToken: true,
            body: {
              storeName: String(fd.get('storeName')).trim(),
              bio: String(fd.get('bio')).trim(),
            },
          });
          showToast('Seller application submitted for moderator review.', 'success');
          renderSellerWorkspace(fbUser);
        } catch (err) {
          showToast(err.message || 'Unable to submit application.', 'error');
        }
      });
      return;
    }

    const marketplaceSubs =
      DEFAULT_STORE_DATA.categories.find((c) => c.id === 'cat-marketplace')?.subcategories || [];

    host.innerHTML = `
      <div class="container" style="padding:36px 24px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:22px;">
          <div>
            <h1 class="font-display" style="margin:0;">${escapeHtml(sellerProfile.storeName)} — Seller Studio</h1>
            <p class="text-muted" style="margin:4px 0 0;">Status: <span class="status-badge ${getStatusBadgeClass(sellerProfile.status)}">${escapeHtml(sellerProfile.status)}</span> · Commission Fee: ${Number(sellerProfile.commissionRate || 10)}%</p>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Available Balance</div>
            <div class="kpi-value text-emerald">${formatCurrency(sellerProfile.balance)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Pending Escrow</div>
            <div class="kpi-value text-gold">${formatCurrency(sellerProfile.pendingBalance)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Total Withdrawn</div>
            <div class="kpi-value">${formatCurrency(sellerProfile.totalWithdrawn)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">My Listings</div>
            <div class="kpi-value">${myProducts.length}</div>
          </div>
        </div>

        <div class="grid-2">
          <div class="card">
            <h3 style="margin:0 0 14px;">Publish Marketplace Product (Admin Reviewed)</h3>
            <form id="seller-create-product-form" style="display:flex;flex-direction:column;gap:12px;">
              <div class="form-group">
                <label class="form-label">Listing Title</label>
                <input type="text" class="input" name="name" required placeholder="Custom Animated Discord Pack" />
              </div>
              <div class="grid-2">
                <div class="form-group">
                  <label class="form-label">Subcategory</label>
                  <select class="select" name="subcategoryId">
                    ${marketplaceSubs.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
                  </select>
                </div>
                <div class="form-group">
                  <label class="form-label">Price ($)</label>
                  <input type="number" step="0.01" min="1" class="input" name="originalPrice" required />
                </div>
              </div>
              <div class="form-group">
                <label class="form-label">Description</label>
                <textarea class="textarea" name="description" rows="3" required></textarea>
              </div>
              <button type="submit" class="btn btn-primary btn-sm" ${sellerProfile.status !== 'approved' ? 'disabled' : ''}>
                ${sellerProfile.status === 'approved' ? 'Submit Listing for Review' : 'Approval Pending'}
              </button>
            </form>
          </div>

          <div class="card">
            <h3 style="margin:0 0 14px;">Request Payout Withdrawal</h3>
            <form id="seller-withdraw-form" style="display:flex;flex-direction:column;gap:12px;margin-bottom:18px;">
              <div class="form-group">
                <label class="form-label">Amount ($)</label>
                <input type="number" step="0.01" min="5" class="input" name="amount" required />
              </div>
              <div class="form-group">
                <label class="form-label">Bank Account / Wire Details</label>
                <input type="text" class="input" name="bankDetails" required placeholder="Bank Name, Account #, Account Holder" />
              </div>
              <button type="submit" class="btn btn-secondary btn-sm">Request Payout</button>
            </form>

            <h4 style="margin:0 0 8px;font-size:13px;">Withdrawal History</h4>
            ${
              myWithdrawals.length === 0
                ? '<p class="text-dim" style="font-size:12px;">No withdrawal requests submitted yet.</p>'
                : myWithdrawals
                    .map(
                      (w) => `
                <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border-subtle);font-size:12px;">
                  <span>${formatCurrency(w.amount)} · ${formatDate(w.requestedAt)}</span>
                  <span class="status-badge ${getStatusBadgeClass(w.status)}">${escapeHtml(w.status)}</span>
                </div>`
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    `;

    document.getElementById('seller-create-product-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await apiFetch('api/seller/products', {
          method: 'POST',
          requireAuthToken: true,
          body: {
            name: String(fd.get('name')).trim(),
            subcategoryId: String(fd.get('subcategoryId')),
            originalPrice: Number(fd.get('originalPrice')),
            description: String(fd.get('description')).trim(),
          },
        });
        showToast('Marketplace product submitted for Admin approval.', 'success');
        renderSellerWorkspace(fbUser);
      } catch (err) {
        showToast(err.message || 'Could not submit product.', 'error');
      }
    });

    document.getElementById('seller-withdraw-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const amount = Number(fd.get('amount'));
      if (amount > Number(sellerProfile.balance || 0)) {
        showToast('Amount exceeds your available balance.', 'error');
        return;
      }
      try {
        await apiFetch('api/seller/withdrawals', {
          method: 'POST',
          requireAuthToken: true,
          body: {
            amount,
            bankDetails: String(fd.get('bankDetails')).trim(),
          },
        });
        showToast('Withdrawal request submitted for finance approval.', 'success');
        renderSellerWorkspace(fbUser);
      } catch (err) {
        showToast(err.message || 'Withdrawal request failed.', 'error');
      }
    });
  }
}
