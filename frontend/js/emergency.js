/**
 * DocCare Emergency Medical & ID Vault Module (Owner View)
 * Powers pages/emergency.html:
 *  - Manage Emergency Medical ID Card (Blood group, allergies, medical notes, trusted contact)
 *  - Set Secret Family PIN & Email Link ONLY (never PIN) to Trusted Member
 *  - Reset leaked PIN (immediately invalidates old link + old PIN and sends new link)
 *  - Render offline scannable QR Code locally in browser
 *  - Pin/Unpin existing documents to Emergency Vault (always stays synced to shared link)
 */

(function initEmergencyVaultPage() {
  const {
    request,
    buildFileViewUrl,
    requireAuthAndInitShell,
    escapeHtml,
    formatDate,
    formatDateTime,
    formatFileSize,
    statusBadge,
    showToast,
    showConfirm,
    openModal,
    closeModal,
    setButtonLoading,
    renderIcons,
  } = window.DocCareAPI;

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

  let state = {
    emergencyVault: {},
    emergencyDocuments: [],
    allDocuments: [],
    lastShareUrl: '',
  };

  function renderQrCode(url) {
    const container = document.getElementById('ev-qr-container');
    if (!container) return;
    container.innerHTML = '';
    if (!url) return;

    try {
      if (typeof window.qrcode === 'function') {
        const qr = window.qrcode(0, 'M');
        qr.addData(url);
        qr.make();
        container.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
        const svg = container.querySelector('svg');
        if (svg) {
          svg.setAttribute('width', '128');
          svg.setAttribute('height', '128');
          svg.style.display = 'block';
        }
        return;
      }
    } catch {
      // fallback below
    }
    container.innerHTML = `<div style="font-size:0.75rem;color:var(--text-secondary);text-align:center;padding:12px;">Copy the secure link above to share.</div>`;
  }

  function renderVaultState() {
    const ev = state.emergencyVault || {};
    const docs = state.emergencyDocuments || [];

    // Status Banner
    const statusBadgeEl = document.getElementById('ev-status-badge');
    const statusDescEl = document.getElementById('ev-status-desc');
    if (statusBadgeEl) {
      if (ev.shareTokenActive) {
        statusBadgeEl.className = 'badge badge-success';
        statusBadgeEl.textContent = 'PIN Protected • Active';
      } else {
        statusBadgeEl.className = 'badge badge-warning';
        statusBadgeEl.textContent = 'Not Shared Yet';
      }
    }
    if (statusDescEl) {
      statusDescEl.textContent = ev.shareTokenActive
        ? `Your Emergency Vault is live for ${ev.trustedContactEmail || 'your trusted contact'}. Any document pinned below automatically updates on their saved link.`
        : 'Pin critical medical & identity PDFs below, set a secret Family PIN, and email the secure link to your trusted family member.';
    }

    // Active Panel vs Setup Form
    const activePanel = document.getElementById('ev-active-panel');
    const accessForm = document.getElementById('ev-access-form');
    const resetNotice = document.getElementById('ev-reset-notice');
    const cancelResetBtn = document.getElementById('ev-cancel-reset-btn');
    const submitBtn = document.getElementById('ev-setup-submit-btn');

    if (ev.shareTokenActive) {
      activePanel.classList.remove('hidden');
      accessForm.classList.add('hidden');
      resetNotice.classList.add('hidden');
      cancelResetBtn.classList.add('hidden');

      document.getElementById('ev-active-email').textContent = ev.trustedContactEmail || '—';
      document.getElementById('ev-pin-updated-at').textContent = ev.pinUpdatedAt ? formatDateTime(ev.pinUpdatedAt) : '—';

      const expiryPill = document.getElementById('ev-expiry-pill');
      if (expiryPill) {
        expiryPill.textContent = ev.shareExpiresAt
          ? `Expires ${formatDateTime(ev.shareExpiresAt)}`
          : 'Active Until Revoked';
      }

      const shareBox = document.getElementById('ev-generated-share-box');
      if (state.lastShareUrl) {
        shareBox.classList.remove('hidden');
        document.getElementById('ev-share-url-input').value = state.lastShareUrl;
        renderQrCode(state.lastShareUrl);
      } else {
        shareBox.classList.add('hidden');
      }
    } else {
      activePanel.classList.add('hidden');
      accessForm.classList.remove('hidden');
      resetNotice.classList.add('hidden');
      cancelResetBtn.classList.add('hidden');
      if (submitBtn) {
        submitBtn.innerHTML = '<i data-lucide="send"></i> Set Secret PIN &amp; Email Link + QR';
      }
    }

    // Populate Form Defaults
    document.getElementById('ev-trusted-name').value = ev.trustedContactName || '';
    document.getElementById('ev-trusted-email').value = ev.trustedContactEmail || '';
    document.getElementById('ev-blood-group').value = ev.bloodGroup || '';
    document.getElementById('ev-contact-relation').value = ev.trustedContactRelation || '';
    document.getElementById('ev-contact-phone').value = ev.trustedContactPhone || '';
    document.getElementById('ev-allergies').value = ev.allergies || '';
    document.getElementById('ev-medical-notes').value = ev.medicalNotes || '';

    // Pinned Emergency Documents
    document.getElementById('ev-doc-count').textContent = docs.length;
    const grid = document.getElementById('ev-documents-grid');

    if (!docs.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;padding:32px 16px;">
          <div class="empty-state-icon" style="background:var(--error-bg);color:var(--error);"><i data-lucide="shield-alert"></i></div>
          <h4>No Emergency Documents Pinned Yet</h4>
          <p>Mark any uploaded PDF (such as Health Insurance, Aadhaar, Passport, or Medical Reports) as <strong>Add to Emergency</strong> so your family can access it immediately.</p>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:12px;">
            <button type="button" class="btn btn-primary btn-sm" id="ev-empty-pin-btn"><i data-lucide="folder-plus"></i> Pin Existing Documents</button>
            <a href="documents.html" class="btn btn-secondary btn-sm"><i data-lucide="upload"></i> Upload New Document</a>
          </div>
        </div>`;
      document.getElementById('ev-empty-pin-btn')?.addEventListener('click', () => {
        renderAllDocsPicker();
        openModal('ev-pin-docs-modal');
      });
    } else {
      grid.innerHTML = docs
        .map((doc) => {
          const catCls = CAT_CLASS[doc.category] || 'cat-others';
          const catIco = CAT_ICON[doc.category] || 'file-text';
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
                <div class="vault-doc-actions">
                  <button type="button" class="btn btn-secondary btn-sm" data-ev-action="view" data-id="${doc._id}"><i data-lucide="eye"></i> View</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-ev-action="download" data-id="${doc._id}" title="Download"><i data-lucide="download"></i></button>
                  <button type="button" class="btn btn-danger-soft btn-sm" data-ev-action="unpin" data-id="${doc._id}" style="margin-left:auto;" title="Remove from Emergency Vault">
                    <i data-lucide="shield-off"></i> Remove
                  </button>
                </div>
              </div>
            </article>`;
        })
        .join('');
    }

    renderIcons();
  }

  function renderAllDocsPicker() {
    const list = document.getElementById('ev-all-docs-list');
    if (!list) return;
    if (!state.allDocuments.length) {
      list.innerHTML = `
        <div class="empty-state" style="padding:24px;">
          <p>You haven't uploaded any documents yet. Go to <strong>Documents</strong> to upload your first PDF.</p>
          <a href="documents.html" class="btn btn-primary btn-sm" style="margin-top:10px;">Go to Documents</a>
        </div>`;
      return;
    }

    list.innerHTML = state.allDocuments
      .map(
        (doc) => `
        <div class="item-row">
          <div class="item-row-main">
            <div class="item-row-title" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span>${escapeHtml(doc.documentName)}</span>
              <span class="badge badge-primary">${escapeHtml(doc.category)}</span>
              ${doc.isEmergency ? '<span class="badge badge-error">In Emergency Vault</span>' : ''}
            </div>
            <div class="item-row-meta">${escapeHtml(doc.fileName || 'document.pdf')} &bull; ${formatFileSize(doc.fileSize)}</div>
          </div>
          <label class="switch">
            <input type="checkbox" data-pin-toggle-id="${doc._id}" ${doc.isEmergency ? 'checked' : ''}>
            <span class="switch-slider"></span>
          </label>
        </div>`
      )
      .join('');
  }

  async function loadEmergencyVault() {
    try {
      const res = await request('/emergency');
      state.emergencyVault = res.data.emergencyVault || {};
      state.emergencyDocuments = res.data.emergencyDocuments || [];
      state.allDocuments = res.data.allDocuments || [];
      renderVaultState();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function openDocumentPreview(docId) {
    const body = document.getElementById('ev-preview-body');
    const titleEl = document.getElementById('ev-preview-title');
    body.innerHTML = '<div class="loading-state"><span class="spinner"></span><span>Loading preview...</span></div>';
    openModal('ev-preview-modal');

    try {
      const res = await request(`/documents/${docId}/download`);
      const d = res.data;
      const inlineUrl = buildFileViewUrl('documents', docId);
      const downloadUrl = buildFileViewUrl('documents', docId, { download: true });
      titleEl.textContent = d.documentName || 'Document Preview';
      body.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
          <span style="font-size:0.86rem;color:var(--text-secondary);">${escapeHtml(d.fileName)} &bull; ${formatFileSize(d.fileSize)}</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="${escapeHtml(inlineUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">
              <i data-lucide="external-link"></i> Open in New Tab
            </a>
            <a href="${escapeHtml(downloadUrl)}" class="btn btn-primary btn-sm">
              <i data-lucide="download"></i> Download PDF
            </a>
          </div>
        </div>
        <iframe src="${escapeHtml(inlineUrl)}" class="pdf-preview-frame" title="Emergency PDF Preview"></iframe>`;
      renderIcons();
    } catch (err) {
      body.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  }

  async function downloadDoc(docId) {
    const url = buildFileViewUrl('documents', docId, { download: true });
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async function toggleEmergency(docId, nextVal) {
    try {
      const res = await request(`/emergency/documents/${docId}/toggle`, {
        method: 'PATCH',
        body: { isEmergency: nextVal },
      });
      showToast(res.message, 'success');
      await loadEmergencyVault();
      renderAllDocsPicker();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function wireEvents() {
    // Open Pin Existing Docs modal
    document.getElementById('open-pin-docs-modal-btn')?.addEventListener('click', () => {
      renderAllDocsPicker();
      openModal('ev-pin-docs-modal');
    });

    // Pin/unpin toggles inside modal
    document.getElementById('ev-all-docs-list')?.addEventListener('change', (e) => {
      const input = e.target.closest('[data-pin-toggle-id]');
      if (!input) return;
      toggleEmergency(input.dataset.pinToggleId, input.checked);
    });

    // Card action buttons (view / download / unpin)
    document.getElementById('ev-documents-grid')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ev-action]');
      if (!btn) return;
      const id = btn.dataset.id;
      const action = btn.dataset.evAction;
      if (action === 'view') openDocumentPreview(id);
      else if (action === 'download') downloadDoc(id);
      else if (action === 'unpin') toggleEmergency(id, false);
    });

    // Save Medical ID Card
    document.getElementById('ev-medical-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('ev-save-medical-btn');
      setButtonLoading(btn, true, 'Saving...');
      try {
        const res = await request('/emergency/medical-info', {
          method: 'PUT',
          body: {
            bloodGroup: document.getElementById('ev-blood-group').value,
            trustedContactRelation: document.getElementById('ev-contact-relation').value.trim(),
            trustedContactPhone: document.getElementById('ev-contact-phone').value.trim(),
            allergies: document.getElementById('ev-allergies').value.trim(),
            medicalNotes: document.getElementById('ev-medical-notes').value.trim(),
          },
        });
        state.emergencyVault = res.data.emergencyVault || state.emergencyVault;
        showToast(res.message, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(btn, false);
      }
    });

    // Set Secret PIN & Email Link (or Reset Leaked PIN & Send New Link)
    document.getElementById('ev-access-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pin = document.getElementById('ev-pin-input').value.trim();
      const trustedName = document.getElementById('ev-trusted-name').value.trim();
      const trustedEmail = document.getElementById('ev-trusted-email').value.trim();
      const expiryOption = document.getElementById('ev-expiry-select').value;

      if (!/^\d{4,6}$/.test(pin)) {
        showToast('Secret Family PIN must be 4 to 6 numeric digits.', 'error');
        return;
      }

      const btn = document.getElementById('ev-setup-submit-btn');
      setButtonLoading(btn, true, 'Generating link & emailing...');
      try {
        const res = await request('/emergency/setup-access', {
          method: 'POST',
          body: { pin, trustedName, trustedEmail, expiryOption },
        });
        state.emergencyVault = res.data.emergencyVault || {};
        state.lastShareUrl = res.data.shareUrl || '';
        document.getElementById('ev-pin-input').value = '';
        renderVaultState();
        showToast(res.message, res.data.emailDelivery?.delivered ? 'success' : 'warning', 7000);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(btn, false);
      }
    });

    // Show "Reset Leaked PIN" mode
    document.getElementById('ev-show-reset-btn')?.addEventListener('click', () => {
      document.getElementById('ev-access-form').classList.remove('hidden');
      document.getElementById('ev-reset-notice').classList.remove('hidden');
      document.getElementById('ev-cancel-reset-btn').classList.remove('hidden');
      const btn = document.getElementById('ev-setup-submit-btn');
      btn.innerHTML = '<i data-lucide="refresh-cw"></i> Save New PIN &amp; Email New Link + QR';
      document.getElementById('ev-pin-input').value = '';
      document.getElementById('ev-pin-input').focus();
      renderIcons();
    });

    document.getElementById('ev-cancel-reset-btn')?.addEventListener('click', () => {
      document.getElementById('ev-access-form').classList.add('hidden');
      document.getElementById('ev-reset-notice').classList.add('hidden');
      document.getElementById('ev-cancel-reset-btn').classList.add('hidden');
    });

    // Copy Link button
    document.getElementById('ev-copy-link-btn')?.addEventListener('click', async () => {
      const val = document.getElementById('ev-share-url-input').value;
      if (!val) return;
      try {
        await navigator.clipboard.writeText(val);
        showToast('Emergency Vault link copied! Remember to share your secret PIN separately.', 'success');
      } catch {
        document.getElementById('ev-share-url-input').select();
        document.execCommand('copy');
        showToast('Emergency Vault link copied.', 'success');
      }
    });

    // Revoke Link button
    document.getElementById('ev-revoke-btn')?.addEventListener('click', async () => {
      const ok = await showConfirm({
        title: 'Revoke Emergency Vault Link?',
        message: 'Your trusted member will immediately lose access using the previous link until you issue a new PIN & link.',
        confirmText: 'Revoke Now',
        danger: true,
      });
      if (!ok) return;

      try {
        const res = await request('/emergency/revoke', { method: 'DELETE' });
        state.emergencyVault = res.data.emergencyVault || {};
        state.lastShareUrl = '';
        renderVaultState();
        showToast(res.message, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuthAndInitShell({
      activeNav: 'emergency',
      title: 'Emergency Vault',
      subtitle: 'PIN-protected medical & critical IDs for trusted family members',
    });
    if (!session) return;

    wireEvents();
    await loadEmergencyVault();
  });
})();
