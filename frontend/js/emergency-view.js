/**
 * DocCare Public Emergency Vault Viewer (frontend/js/emergency-view.js)
 * Standalone page for trusted family members — NO DocCare login required!
 * Protected strictly by secret URL token + secret Family PIN.
 */

(function initEmergencyPublicViewer() {
  const {
    request,
    escapeHtml,
    formatDate,
    formatDateTime,
    formatFileSize,
    statusBadge,
    setButtonLoading,
    applyTheme,
    getCurrentTheme,
    renderIcons,
  } = window.DocCareAPI;
  const API_BASE = window.DOCCARE_CONFIG.API_BASE_URL;

  const CAT_CLASS = {
    Government: 'cat-government',
    Educational: 'cat-educational',
    Financial: 'cat-financial',
    Medical: 'cat-medical',
    Personal: 'cat-personal',
    Others: 'cat-others',
  };

  const CAT_ICON = {
    Government: 'landmark',
    Educational: 'graduation-cap',
    Financial: 'wallet',
    Medical: 'heart-pulse',
    Personal: 'id-card',
    Others: 'file-text',
  };

  const params = new URLSearchParams(window.location.search);
  const rawToken = (params.get('token') || '').trim();
  let activeViewToken = '';
  let unlockedDocs = [];

  function showOnly(sectionId) {
    ['ev-public-loading', 'ev-public-error', 'ev-pin-lock-card', 'ev-unlocked-view'].forEach((id) => {
      document.getElementById(id)?.classList.toggle('hidden', id !== sectionId);
    });
    document.getElementById('ev-relock-btn')?.classList.toggle('hidden', sectionId !== 'ev-unlocked-view');
    renderIcons();
  }

  function showError(msg) {
    document.getElementById('ev-public-error-msg').textContent = msg;
    showOnly('ev-public-error');
  }

  function buildDocFileUrl(docId, download = false) {
    const q = new URLSearchParams({ viewToken: activeViewToken });
    if (download) q.set('download', '1');
    return `${API_BASE}/emergency/shared/${encodeURIComponent(rawToken)}/documents/${encodeURIComponent(docId)}/file?${q.toString()}`;
  }

  function openPdfModal(doc) {
    const modal = document.getElementById('ev-public-pdf-modal');
    const titleEl = document.getElementById('ev-public-pdf-title');
    const bodyEl = document.getElementById('ev-public-pdf-body');

    const inlineUrl = buildDocFileUrl(doc._id, false);
    const downloadUrl = buildDocFileUrl(doc._id, true);

    titleEl.textContent = doc.documentName || 'Emergency Document';
    bodyEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <span style="font-size:0.86rem;color:var(--text-secondary);">${escapeHtml(doc.fileName || 'document.pdf')} &bull; ${formatFileSize(doc.fileSize)}</span>
        <div style="display:flex;gap:8px;">
          <a href="${escapeHtml(inlineUrl)}" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">Open in New Tab</a>
          <a href="${escapeHtml(downloadUrl)}" class="btn btn-primary btn-sm"><i data-lucide="download"></i> Download PDF</a>
        </div>
      </div>
      <div class="pdf-preview-frame">
        <iframe src="${escapeHtml(inlineUrl)}" title="Emergency PDF Preview"></iframe>
      </div>`;

    modal.classList.add('open');
    renderIcons();
  }

  function renderUnlockedVault(data) {
    const mi = data.medicalInfo || {};
    unlockedDocs = data.documents || [];
    activeViewToken = data.viewToken || '';

    document.getElementById('ev-view-owner-name').textContent = `${data.ownerName || 'Vault Owner'}'s Emergency Vault`;
    document.getElementById('ev-view-owner-phone').textContent = data.ownerPhone ? `Owner Phone: ${data.ownerPhone}` : '';
    document.getElementById('ev-view-blood-pill').textContent = mi.bloodGroup ? `Blood Group: ${mi.bloodGroup}` : 'Blood Group: Not Set';
    document.getElementById('ev-view-allergies').textContent = mi.allergies || 'None listed';
    document.getElementById('ev-view-notes').textContent = mi.medicalNotes || 'No extra medical notes listed';

    const contactSummary = [mi.trustedContactName, mi.trustedContactRelation ? `(${mi.trustedContactRelation})` : '', mi.trustedContactPhone]
      .filter(Boolean)
      .join(' ');
    document.getElementById('ev-view-contact').textContent = contactSummary || 'Not listed';

    const callBtn = document.getElementById('ev-view-call-btn');
    if (mi.trustedContactPhone && callBtn) {
      callBtn.href = `tel:${mi.trustedContactPhone.replace(/\s+/g, '')}`;
      callBtn.classList.remove('hidden');
    } else if (callBtn) {
      callBtn.classList.add('hidden');
    }

    document.getElementById('ev-view-doc-count').textContent = unlockedDocs.length;
    const grid = document.getElementById('ev-view-docs-grid');

    if (!unlockedDocs.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;padding:32px 16px;">
          <p>The vault owner has not pinned any Emergency PDF documents yet.</p>
        </div>`;
    } else {
      grid.innerHTML = unlockedDocs
        .map((doc) => {
          const catCls = CAT_CLASS[doc.category] || 'cat-others';
          const catIco = CAT_ICON[doc.category] || 'file-text';
          const dlUrl = buildDocFileUrl(doc._id, true);
          return `
            <article class="vault-doc-card">
              <div class="vault-doc-cover ${catCls}">
                <div class="vault-doc-cover-top">
                  <span class="vault-doc-cat-pill">${escapeHtml(doc.category)}</span>
                  <i data-lucide="${catIco}" style="width:19px;height:19px;opacity:0.92;"></i>
                </div>
                <div class="vault-doc-title">${escapeHtml(doc.documentName)}</div>
              </div>
              <div class="vault-doc-body">
                <div class="vault-doc-meta">
                  <span>${escapeHtml(doc.fileName || 'document.pdf')}</span>
                  <span>${formatFileSize(doc.fileSize)}</span>
                </div>
                <div class="vault-doc-meta">
                  <span>${doc.expiryDate ? `Expires ${formatDate(doc.expiryDate)}` : `Issued ${formatDate(doc.issueDate)}`}</span>
                  ${statusBadge(doc.status)}
                </div>
                ${doc.description ? `<p style="font-size:0.82rem;color:var(--text-secondary);margin-top:4px;">${escapeHtml(doc.description)}</p>` : ''}
                <div class="vault-doc-actions">
                  <button type="button" class="btn btn-primary btn-sm" data-public-view="${doc._id}">
                    <i data-lucide="eye"></i> View PDF
                  </button>
                  <a href="${escapeHtml(dlUrl)}" class="btn btn-secondary btn-sm">
                    <i data-lucide="download"></i> Download
                  </a>
                </div>
              </div>
            </article>`;
        })
        .join('');
    }

    showOnly('ev-unlocked-view');
  }

  async function verifyLinkStatus() {
    if (!rawToken) {
      showError('No emergency access token was found in this link. Please open the full link sent to your email.');
      return;
    }

    try {
      const res = await request(`/emergency/shared/${encodeURIComponent(rawToken)}/status`, { auth: false });
      const d = res.data;
      document.getElementById('ev-lock-owner-title').textContent = `${d.ownerName || 'DocCare'}'s Emergency Vault`;
      document.getElementById('ev-lock-expiry-note').textContent = d.shareExpiresAt
        ? `Link valid until ${formatDateTime(d.shareExpiresAt)}`
        : 'Protected link • Active until revoked by owner';
      showOnly('ev-pin-lock-card');
      document.getElementById('ev-unlock-pin')?.focus();
    } catch (err) {
      showError(err.message || 'This emergency vault link is invalid, expired, or has been revoked.');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const themeBtn = document.getElementById('ev-public-theme-btn');
    function syncThemeIcon() {
      if (!themeBtn) return;
      const isDark = getCurrentTheme() === 'dark';
      themeBtn.innerHTML = `<i data-lucide="${isDark ? 'sun' : 'moon'}"></i>`;
      renderIcons();
    }
    syncThemeIcon();
    themeBtn?.addEventListener('click', () => {
      applyTheme(getCurrentTheme() === 'dark' ? 'light' : 'dark');
      syncThemeIcon();
    });

    // Unlock with Secret Family PIN
    document.getElementById('ev-unlock-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const alertBox = document.getElementById('ev-unlock-alert');
      alertBox.classList.add('hidden');

      const pin = document.getElementById('ev-unlock-pin').value.trim();
      if (!/^\d{4,6}$/.test(pin)) {
        alertBox.textContent = 'Please enter a valid 4 to 6 digit numeric PIN.';
        alertBox.classList.remove('hidden');
        return;
      }

      const btn = document.getElementById('ev-unlock-btn');
      setButtonLoading(btn, true, 'Unlocking...');
      try {
        const res = await request(`/emergency/shared/${encodeURIComponent(rawToken)}/unlock`, {
          method: 'POST',
          auth: false,
          body: { pin },
        });
        document.getElementById('ev-unlock-pin').value = '';
        renderUnlockedVault(res.data);
      } catch (err) {
        alertBox.textContent = err.message;
        alertBox.classList.remove('hidden');
      } finally {
        setButtonLoading(btn, false);
      }
    });

    // Re-lock button
    document.getElementById('ev-relock-btn')?.addEventListener('click', () => {
      activeViewToken = '';
      unlockedDocs = [];
      showOnly('ev-pin-lock-card');
      document.getElementById('ev-unlock-pin')?.focus();
    });

    // View PDF button inside unlocked grid
    document.getElementById('ev-view-docs-grid')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-public-view]');
      if (!btn) return;
      const doc = unlockedDocs.find((d) => d._id === btn.dataset.publicView);
      if (doc) openPdfModal(doc);
    });

    // Modal close handlers
    const pdfModal = document.getElementById('ev-public-pdf-modal');
    document.getElementById('ev-public-pdf-close')?.addEventListener('click', () => pdfModal.classList.remove('open'));
    pdfModal?.addEventListener('click', (e) => {
      if (e.target === pdfModal) pdfModal.classList.remove('open');
    });

    verifyLinkStatus();
  });
})();
