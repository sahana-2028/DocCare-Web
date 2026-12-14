/**
 * DocCare Document Management Module – Direction C (Wallet Cards + Table Toggle)
 * Features:
 *  - Wallet Card Grid View & Table View switcher
 *  - Add (PDF-only <= 200MB, live upload progress, OCR text & date preview)
 *  - View (with embedded PDF preview), Download, Edit, Delete, Search, Filter, Sort
 *  - Special "Under Updation" workflow & in-place Replace PDF workflow
 */

(function initDocumentsPage() {
  const {
    request,
    uploadWithProgress,
    validatePdfFile,
    buildFileViewUrl,
    requireAuthAndInitShell,
    escapeHtml,
    formatDate,
    toInputDate,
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

  let allDocuments = [];
  let selectedUploadFile = null;
  let selectedReplaceFile = null;
  let currentView = 'cards'; // 'cards' | 'table'

  function computeValidityBar(doc) {
    if (!doc.expiryDate) {
      return { percent: 100, cls: 'neutral', label: 'No expiry date' };
    }
    const now = Date.now();
    const exp = new Date(doc.expiryDate).getTime();
    const daysLeft = Math.ceil((exp - now) / (24 * 60 * 60 * 1000));

    if (daysLeft < 0) return { percent: 100, cls: 'danger', label: 'Expired' };
    if (daysLeft === 0) return { percent: 95, cls: 'danger', label: 'Expires today' };

    const start = doc.issueDate ? new Date(doc.issueDate).getTime() : new Date(doc.createdAt || now).getTime();
    const span = Math.max(exp - start, 30 * 24 * 60 * 60 * 1000);
    const pctRemaining = Math.max(8, Math.min(100, Math.round(((exp - now) / span) * 100)));

    const cls = daysLeft <= 7 ? 'danger' : daysLeft <= 30 ? 'warning' : 'healthy';
    return { percent: pctRemaining, cls, label: `${daysLeft}d left` };
  }

  async function fetchDocuments() {
    const search = document.getElementById('doc-search')?.value.trim() || '';
    const category = document.getElementById('doc-filter-category')?.value || '';
    const status = document.getElementById('doc-filter-status')?.value || '';
    const [sortBy, sortOrder] = (document.getElementById('doc-sort')?.value || 'createdAt:desc').split(':');

    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (category) params.set('category', category);
    if (status) params.set('status', status);
    if (sortBy) params.set('sortBy', sortBy);
    if (sortOrder) params.set('sortOrder', sortOrder);

    const cardsEl = document.getElementById('documents-cards-container');
    const tbody = document.getElementById('documents-table-body');
    if (cardsEl) {
      cardsEl.innerHTML = `<div class="card" style="grid-column:1/-1;"><div class="loading-state"><span class="spinner"></span><span>Loading documents...</span></div></div>`;
    }
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="6"><div class="loading-state"><span class="spinner"></span><span>Loading documents...</span></div></td></tr>`;
    }

    try {
      const res = await request(`/documents?${params.toString()}`);
      allDocuments = res.data.documents || [];
      renderDocuments();
    } catch (err) {
      if (cardsEl) cardsEl.innerHTML = `<div class="alert alert-error" style="grid-column:1/-1;">${escapeHtml(err.message)}</div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="6"><div class="alert alert-error">${escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  function renderDocuments() {
    const cardsEl = document.getElementById('documents-cards-container');
    const tableCard = document.getElementById('documents-table-card');
    const tbody = document.getElementById('documents-table-body');

    cardsEl.classList.toggle('hidden', currentView !== 'cards');
    tableCard.classList.toggle('hidden', currentView !== 'table');

    if (!allDocuments.length) {
      const emptyHtml = `
        <div class="empty-state">
          <div class="empty-state-icon"><i data-lucide="file-plus-2"></i></div>
          <h4>No documents found</h4>
          <p>Upload your personal PDF documents to store them securely on Cloudinary and track expiry reminders automatically.</p>
          <button type="button" class="btn btn-primary" data-empty-add="true">
            <i data-lucide="upload"></i> Upload Your First Document
          </button>
        </div>`;
      cardsEl.innerHTML = `<div class="card" style="grid-column:1/-1;">${emptyHtml}</div>`;
      tbody.innerHTML = `<tr><td colspan="6">${emptyHtml}</td></tr>`;
      renderIcons();
      document.querySelectorAll('[data-empty-add="true"]').forEach((b) => b.addEventListener('click', openAddModal));
      return;
    }

    // 1. Wallet Cards Grid
    cardsEl.innerHTML = allDocuments
      .map((doc) => {
        const isUnderUpdation = doc.status === 'Under Updation';
        const catCls = CAT_CLASS[doc.category] || 'cat-others';
        const catIco = CAT_ICON[doc.category] || 'file-text';
        const validity = computeValidityBar(doc);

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
              <strong>${escapeHtml(validity.label)}</strong>
            </div>
            <div class="validity-bar-track">
              <div class="validity-bar-fill ${validity.cls}" style="width:${validity.percent}%;"></div>
            </div>
            <div class="vault-doc-meta">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                ${statusBadge(doc.status)}
                ${doc.isEmergency ? '<span class="badge badge-error"><i data-lucide="shield-alert" style="width:12px;height:12px;"></i> Emergency</span>' : ''}
              </div>
              ${isUnderUpdation ? '<span style="font-size:0.74rem;color:var(--warning);font-weight:600;">Reminders paused</span>' : ''}
            </div>
            <div class="vault-doc-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-action="view" data-id="${doc._id}" title="View &amp; Preview"><i data-lucide="eye"></i> View</button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="download" data-id="${doc._id}" title="Download PDF"><i data-lucide="download"></i></button>
              <button type="button" class="btn ${doc.isEmergency ? 'btn-danger-soft' : 'btn-ghost'} btn-sm" data-action="emergency" data-id="${doc._id}" title="${doc.isEmergency ? 'Remove from Emergency Vault' : 'Add to Emergency Vault'}"><i data-lucide="shield-alert"></i></button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-id="${doc._id}" title="Edit"><i data-lucide="pencil"></i></button>
              <button type="button" class="btn ${isUnderUpdation ? 'btn-secondary' : 'btn-warning'} btn-sm" data-action="updation" data-id="${doc._id}" title="${isUnderUpdation ? 'Resume Active' : 'Under Updation'}">
                <i data-lucide="refresh-cw"></i>
              </button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="replace" data-id="${doc._id}" title="Replace PDF"><i data-lucide="file-up"></i></button>
              <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete" data-id="${doc._id}" title="Delete" style="margin-left:auto;"><i data-lucide="trash-2"></i></button>
            </div>
          </div>
        </article>`;
      })
      .join('');

    // 2. Classic Table Rows
    tbody.innerHTML = allDocuments
      .map((doc) => {
        const isUnderUpdation = doc.status === 'Under Updation';
        return `
        <tr>
          <td>
            <div class="table-title" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span>${escapeHtml(doc.documentName)}</span>
              ${doc.isEmergency ? '<span class="badge badge-error">Emergency</span>' : ''}
            </div>
            <div class="table-sub">${escapeHtml(doc.fileName || 'document.pdf')} &bull; ${formatFileSize(doc.fileSize)}</div>
          </td>
          <td><span class="badge badge-primary">${escapeHtml(doc.category)}</span></td>
          <td>${formatDate(doc.issueDate)}</td>
          <td>${doc.expiryDate ? formatDate(doc.expiryDate) : '<span style="color:var(--text-muted)">No expiry</span>'}</td>
          <td>
            ${statusBadge(doc.status)}
            ${isUnderUpdation ? '<div class="table-sub">Reminders paused</div>' : ''}
          </td>
          <td>
            <div class="actions-cell">
              <button type="button" class="btn btn-ghost btn-sm" data-action="view" data-id="${doc._id}" title="View details"><i data-lucide="eye"></i> View</button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="download" data-id="${doc._id}" title="Download PDF"><i data-lucide="download"></i></button>
              <button type="button" class="btn ${doc.isEmergency ? 'btn-danger-soft' : 'btn-ghost'} btn-sm" data-action="emergency" data-id="${doc._id}" title="${doc.isEmergency ? 'Remove from Emergency Vault' : 'Add to Emergency Vault'}"><i data-lucide="shield-alert"></i></button>
              <button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-id="${doc._id}" title="Edit details"><i data-lucide="pencil"></i></button>
              <button type="button" class="btn ${isUnderUpdation ? 'btn-secondary' : 'btn-warning'} btn-sm" data-action="updation" data-id="${doc._id}">
                <i data-lucide="refresh-cw"></i> ${isUnderUpdation ? 'Resume' : 'Under Updation'}
              </button>
              <button type="button" class="btn btn-secondary btn-sm" data-action="replace" data-id="${doc._id}"><i data-lucide="file-up"></i> Replace</button>
              <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete" data-id="${doc._id}" title="Delete"><i data-lucide="trash-2"></i></button>
            </div>
          </td>
        </tr>`;
      })
      .join('');

    renderIcons();
  }

  /* ------------------------------------------------------------------
     Add / Edit Document Modal + PDF Upload Progress + OCR Scan
     ------------------------------------------------------------------ */
  function openAddModal() {
    document.getElementById('doc-modal-title').textContent = 'Upload New Document';
    document.getElementById('doc-form').reset();
    document.getElementById('doc-id').value = '';
    document.getElementById('doc-file-section').classList.remove('hidden');
    document.getElementById('doc-file-label').textContent = 'Click or drag a PDF file here (max 200 MB)';
    document.getElementById('doc-upload-progress').classList.add('hidden');
    document.getElementById('doc-ocr-result').classList.add('hidden');
    document.getElementById('doc-scan-ocr-btn').disabled = true;
    selectedUploadFile = null;
    openModal('doc-modal');
  }

  function openEditModal(doc) {
    document.getElementById('doc-modal-title').textContent = 'Edit Document Details';
    document.getElementById('doc-id').value = doc._id;
    document.getElementById('doc-name').value = doc.documentName || '';
    document.getElementById('doc-category').value = doc.category || 'Others';
    document.getElementById('doc-description').value = doc.description || '';
    document.getElementById('doc-issue-date').value = toInputDate(doc.issueDate);
    document.getElementById('doc-expiry-date').value = toInputDate(doc.expiryDate);
    document.getElementById('doc-reminder-enabled').checked = doc.reminderConfig?.enabled !== false;
    document.getElementById('doc-is-emergency').checked = Boolean(doc.isEmergency);
    document.getElementById('doc-file-section').classList.add('hidden');
    document.getElementById('doc-upload-progress').classList.add('hidden');
    document.getElementById('doc-ocr-result').classList.add('hidden');
    selectedUploadFile = null;
    openModal('doc-modal');
  }

  async function handleOcrScan() {
    if (!selectedUploadFile) return;
    const scanBtn = document.getElementById('doc-scan-ocr-btn');
    const ocrBox = document.getElementById('doc-ocr-result');
    setButtonLoading(scanBtn, true, 'Scanning PDF...');

    try {
      const ocr = await window.DocCareOcr.extractWithFallback('/documents/extract-ocr', selectedUploadFile, {
        onProgress: (statusText) => {
          ocrBox.classList.remove('hidden');
          ocrBox.innerHTML = `
            <div class="ocr-box-header">
              <strong>PDF Text &amp; Date Extraction</strong>
              <span class="badge badge-info">scanning</span>
            </div>
            <p style="color:var(--text-secondary);margin-bottom:0;">${escapeHtml(statusText)}</p>
          `;
        },
      });

      const statusClass = ocr.status === 'extracted' ? 'badge-success' : 'badge-warning';
      const datesHtml = window.DocCareOcr.buildDetectedDatesHtml(ocr, [
        { label: 'Issue', inputId: 'doc-issue-date' },
        { label: 'Expiry', inputId: 'doc-expiry-date' },
      ]);

      ocrBox.classList.remove('hidden');
      ocrBox.innerHTML = `
        <div class="ocr-box-header">
          <strong>PDF Text &amp; Date Extraction</strong>
          <span class="badge ${statusClass}">${escapeHtml(ocr.status)}</span>
        </div>
        <p style="color:var(--text-secondary);margin-bottom:10px;">${escapeHtml(ocr.message)}</p>
        ${
          ocr.status === 'extracted'
            ? `
          <div style="display:grid;gap:6px;margin-bottom:10px;">
            <div><strong>Detected Title:</strong> ${escapeHtml(ocr.detectedDocumentName || 'None')}</div>
            <div><strong>Detected Issue Date:</strong> ${escapeHtml(ocr.detectedIssueDate || 'None')}</div>
            <div><strong>Detected Expiry / Validity Date:</strong> ${escapeHtml(ocr.detectedExpiryDate || 'None')}</div>
          </div>
          ${datesHtml}
          <button type="button" class="btn btn-secondary btn-sm" id="apply-ocr-btn">
            <i data-lucide="check"></i> Confirm &amp; Fill Detected Values
          </button>`
            : ''
        }
      `;
      renderIcons();
      window.DocCareOcr.bindDetectedDateButtons(ocrBox);

      document.getElementById('apply-ocr-btn')?.addEventListener('click', () => {
        if (ocr.detectedDocumentName && !document.getElementById('doc-name').value.trim()) {
          document.getElementById('doc-name').value = ocr.detectedDocumentName;
        }
        if (ocr.detectedIssueDate) {
          document.getElementById('doc-issue-date').value = ocr.detectedIssueDate;
        }
        if (ocr.detectedExpiryDate) {
          document.getElementById('doc-expiry-date').value = ocr.detectedExpiryDate;
        }
        showToast('Detected dates applied. Please double-check before saving.', 'success');
      });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(scanBtn, false);
    }
  }

  async function handleDocumentFormSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('doc-id').value;
    const documentName = document.getElementById('doc-name').value.trim();
    const category = document.getElementById('doc-category').value;
    const description = document.getElementById('doc-description').value.trim();
    const issueDate = document.getElementById('doc-issue-date').value;
    const expiryDate = document.getElementById('doc-expiry-date').value;
    const reminderEnabled = document.getElementById('doc-reminder-enabled').checked;
    const isEmergency = document.getElementById('doc-is-emergency').checked;

    const saveBtn = document.getElementById('doc-save-btn');

    if (id) {
      setButtonLoading(saveBtn, true, 'Saving...');
      try {
        await request(`/documents/${id}`, {
          method: 'PUT',
          body: {
            documentName,
            category,
            description,
            issueDate: issueDate || null,
            expiryDate: expiryDate || null,
            reminderEnabled,
            isEmergency,
          },
        });
        showToast('Document updated successfully.', 'success');
        closeModal('doc-modal');
        fetchDocuments();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(saveBtn, false);
      }
      return;
    }

    const check = validatePdfFile(selectedUploadFile);
    if (!check.valid) {
      showToast(check.message, 'error');
      return;
    }

    const fd = new FormData();
    fd.append('file', selectedUploadFile);
    fd.append('documentName', documentName);
    fd.append('category', category);
    fd.append('description', description);
    if (issueDate) fd.append('issueDate', issueDate);
    if (expiryDate) fd.append('expiryDate', expiryDate);
    fd.append('reminderEnabled', String(reminderEnabled));
    fd.append('isEmergency', String(isEmergency));

    const progressWrap = document.getElementById('doc-upload-progress');
    const progressFill = document.getElementById('doc-upload-fill');
    const progressPct = document.getElementById('doc-upload-pct');
    progressWrap.classList.remove('hidden');
    progressFill.style.width = '0%';
    progressPct.textContent = '0%';

    setButtonLoading(saveBtn, true, 'Uploading PDF...');
    try {
      const res = await uploadWithProgress('/documents', fd, {
        method: 'POST',
        onProgress: (pct) => {
          progressFill.style.width = `${pct}%`;
          progressPct.textContent = `${pct}%`;
        },
      });
      showToast(res.message, 'success');
      closeModal('doc-modal');
      fetchDocuments();
    } catch (err) {
      showToast(err.message, 'error', 6000);
    } finally {
      setButtonLoading(saveBtn, false);
    }
  }

  /* ------------------------------------------------------------------
     View Document Modal (with Inline PDF Preview!)
     ------------------------------------------------------------------ */
  async function openViewModal(docId) {
    const body = document.getElementById('doc-view-body');
    body.innerHTML = `<div class="loading-state"><span class="spinner"></span><span>Loading document details...</span></div>`;
    openModal('doc-view-modal');

    try {
      const res = await request(`/documents/${docId}`);
      const { document: doc, reminders } = res.data;

      const inlinePdfUrl = buildFileViewUrl('documents', doc._id);
      const downloadPdfUrl = buildFileViewUrl('documents', doc._id, { download: true });
      const originalPdfUrl = doc.originalFileUrl ? buildFileViewUrl('documents', doc._id, { version: 'original' }) : '';

      body.innerHTML = `
        <div class="detail-grid">
          <div class="detail-item"><label>Document Name</label><span>${escapeHtml(doc.documentName)}</span></div>
          <div class="detail-item"><label>Category</label><span>${escapeHtml(doc.category)}</span></div>
          <div class="detail-item"><label>Status</label><span>${statusBadge(doc.status)}</span></div>
          <div class="detail-item"><label>File Info</label><span>${escapeHtml(doc.fileName)} (${formatFileSize(doc.fileSize)})</span></div>
          <div class="detail-item"><label>Issue Date</label><span>${formatDate(doc.issueDate)}</span></div>
          <div class="detail-item"><label>Expiry Date</label><span>${formatDate(doc.expiryDate)}</span></div>
        </div>
        ${doc.description ? `<p style="margin-bottom:14px;color:var(--text-secondary);font-size:0.9rem;">${escapeHtml(doc.description)}</p>` : ''}
        ${
          doc.status === 'Under Updation'
            ? `<div class="alert alert-warning"><i data-lucide="pause-circle"></i><div>This document is <strong>Under Updation</strong>. Reminders are paused while your original file remains safely accessible until you upload the replacement PDF.</div></div>`
            : ''
        }
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px;">
          <a href="${escapeHtml(inlinePdfUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">
            <i data-lucide="external-link"></i> Open PDF in New Tab
          </a>
          <a href="${escapeHtml(downloadPdfUrl)}" class="btn btn-outline btn-sm">
            <i data-lucide="download"></i> Download PDF
          </a>
          ${
            originalPdfUrl
              ? `<a href="${escapeHtml(originalPdfUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm"><i data-lucide="file-check"></i> View Preserved Original</a>`
              : ''
          }
        </div>
        <iframe src="${escapeHtml(inlinePdfUrl)}" class="pdf-preview-frame" title="PDF Preview"></iframe>
        <h4 style="font-size:0.92rem;margin-bottom:8px;">Scheduled Reminders (${reminders.length})</h4>
        ${
          reminders.length
            ? `<div class="item-list">${reminders
                .map(
                  (r) => `<div class="item-row">
                    <div class="item-row-main">
                      <div class="item-row-title">${escapeHtml(r.reminderType.replace(/_/g, ' '))}</div>
                      <div class="item-row-meta">${formatDate(r.scheduledDate)}</div>
                    </div>
                    ${statusBadge(r.deliveryStatus)}
                  </div>`
                )
                .join('')}</div>`
            : '<p style="font-size:0.85rem;color:var(--text-secondary);">No reminders scheduled for this document.</p>'
        }
        ${
          doc.versionHistory && doc.versionHistory.length
            ? `<h4 style="font-size:0.92rem;margin:16px 0 8px;">Previous Versions (${doc.versionHistory.length})</h4>
               <div class="item-list">${doc.versionHistory
                 .map(
                   (v, idx) => `<div class="item-row">
                     <div class="item-row-main">
                       <div class="item-row-title">${escapeHtml(v.fileName || 'Previous PDF')}</div>
                       <div class="item-row-meta">Replaced ${formatDate(v.replacedAt)} &bull; ${escapeHtml(v.notes || '')}</div>
                     </div>
                     <a href="${escapeHtml(buildFileViewUrl('documents', doc._id, { versionIndex: idx }))}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">Open</a>
                   </div>`
                 )
                 .join('')}</div>`
            : ''
        }
      `;
      renderIcons();
    } catch (err) {
      body.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  }

  async function triggerDownload(docId) {
    const url = buildFileViewUrl('documents', docId, { download: true });
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async function handleUnderUpdationToggle(doc) {
    const entering = doc.status !== 'Under Updation';
    const confirmed = await showConfirm({
      title: entering ? 'Mark Document as Under Updation?' : 'Resume Active Status?',
      message: entering
        ? `Reminders for "${doc.documentName}" will be paused and your original PDF will remain accessible until you upload the replacement PDF.`
        : `Reminders for "${doc.documentName}" will be resumed and status will return to Active.`,
      confirmText: entering ? 'Mark Under Updation' : 'Resume Active',
    });
    if (!confirmed) return;

    try {
      const res = await request(`/documents/${doc._id}/under-updation`, {
        method: 'PUT',
        body: { enable: entering },
      });
      showToast(res.message, 'success');
      fetchDocuments();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function openReplaceModal(doc) {
    document.getElementById('replace-doc-form').reset();
    document.getElementById('replace-doc-id').value = doc._id;
    document.getElementById('replace-doc-title').textContent = `Replace PDF: ${doc.documentName}`;
    document.getElementById('replace-doc-name').value = doc.documentName || '';
    document.getElementById('replace-issue-date').value = toInputDate(doc.issueDate);
    document.getElementById('replace-expiry-date').value = toInputDate(doc.expiryDate);
    document.getElementById('replace-file-label').textContent = 'Select replacement PDF file (max 200 MB)';
    document.getElementById('replace-upload-progress').classList.add('hidden');
    selectedReplaceFile = null;
    openModal('replace-doc-modal');
  }

  async function handleReplaceSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('replace-doc-id').value;
    const check = validatePdfFile(selectedReplaceFile);
    if (!check.valid) {
      showToast(check.message, 'error');
      return;
    }

    const fd = new FormData();
    fd.append('file', selectedReplaceFile);
    fd.append('documentName', document.getElementById('replace-doc-name').value.trim());
    const issueDate = document.getElementById('replace-issue-date').value;
    const expiryDate = document.getElementById('replace-expiry-date').value;
    const notes = document.getElementById('replace-notes').value.trim();
    if (issueDate) fd.append('issueDate', issueDate);
    if (expiryDate) fd.append('expiryDate', expiryDate);
    if (notes) fd.append('notes', notes);

    const progressWrap = document.getElementById('replace-upload-progress');
    const progressFill = document.getElementById('replace-upload-fill');
    const progressPct = document.getElementById('replace-upload-pct');
    progressWrap.classList.remove('hidden');

    const btn = document.getElementById('replace-save-btn');
    setButtonLoading(btn, true, 'Replacing PDF...');
    try {
      const res = await uploadWithProgress(`/documents/${id}/replace`, fd, {
        method: 'PUT',
        onProgress: (pct) => {
          progressFill.style.width = `${pct}%`;
          progressPct.textContent = `${pct}%`;
        },
      });
      showToast(res.message, 'success');
      closeModal('replace-doc-modal');
      fetchDocuments();
    } catch (err) {
      showToast(`Replacement failed (original document preserved): ${err.message}`, 'error', 6000);
    } finally {
      setButtonLoading(btn, false);
    }
  }

  async function handleDelete(doc) {
    const ok = await showConfirm({
      title: 'Delete Document?',
      message: `Are you sure you want to permanently delete "${doc.documentName}" and cancel all its reminders?`,
      confirmText: 'Delete Document',
      danger: true,
    });
    if (!ok) return;

    try {
      await request(`/documents/${doc._id}`, { method: 'DELETE' });
      showToast('Document deleted successfully.', 'success');
      fetchDocuments();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function wireFileZone(zoneId, inputId, labelId, onFileSelected) {
    const zone = document.getElementById(zoneId);
    const input = document.getElementById(inputId);
    const label = document.getElementById(labelId);
    if (!zone || !input) return;

    zone.addEventListener('click', () => input.click());
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('dragover');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('dragover');
      const file = e.dataTransfer.files?.[0];
      if (file) handlePicked(file);
    });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) handlePicked(file);
    });

    function handlePicked(file) {
      const check = validatePdfFile(file);
      if (!check.valid) {
        showToast(check.message, 'error');
        input.value = '';
        return;
      }
      label.textContent = `${file.name} (${formatFileSize(file.size)})`;
      onFileSelected(file);
    }
  }

  async function handleEmergencyToggle(doc) {
    try {
      const res = await request(`/emergency/documents/${doc._id}/toggle`, {
        method: 'PATCH',
        body: { isEmergency: !doc.isEmergency },
      });
      showToast(res.message, 'success');
      fetchDocuments();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function handleActionClick(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const doc = allDocuments.find((d) => d._id === btn.dataset.id);
    if (!doc) return;

    const action = btn.dataset.action;
    if (action === 'view') openViewModal(doc._id);
    else if (action === 'download') triggerDownload(doc._id);
    else if (action === 'emergency') handleEmergencyToggle(doc);
    else if (action === 'edit') openEditModal(doc);
    else if (action === 'updation') handleUnderUpdationToggle(doc);
    else if (action === 'replace') openReplaceModal(doc);
    else if (action === 'delete') handleDelete(doc);
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuthAndInitShell({
      activeNav: 'documents',
      title: 'Documents',
      subtitle: 'Store PDFs on Cloudinary, track expirations & manage renewals',
    });
    if (!session) return;

    document.getElementById('open-add-doc-btn')?.addEventListener('click', openAddModal);
    document.getElementById('doc-form')?.addEventListener('submit', handleDocumentFormSubmit);
    document.getElementById('doc-scan-ocr-btn')?.addEventListener('click', handleOcrScan);
    document.getElementById('replace-doc-form')?.addEventListener('submit', handleReplaceSubmit);

    // Cards vs Table view switcher
    document.querySelectorAll('#doc-view-toggle .view-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#doc-view-toggle .view-toggle-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        currentView = btn.dataset.view || 'cards';
        renderDocuments();
      });
    });

    wireFileZone('doc-dropzone', 'doc-file-input', 'doc-file-label', (file) => {
      selectedUploadFile = file;
      document.getElementById('doc-scan-ocr-btn').disabled = false;
    });

    wireFileZone('replace-dropzone', 'replace-file-input', 'replace-file-label', (file) => {
      selectedReplaceFile = file;
    });

    let searchTimer = null;
    document.getElementById('doc-search')?.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(fetchDocuments, 250);
    });
    ['doc-filter-category', 'doc-filter-status', 'doc-sort'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', fetchDocuments);
    });

    document.getElementById('documents-cards-container')?.addEventListener('click', handleActionClick);
    document.getElementById('documents-table-body')?.addEventListener('click', handleActionClick);

    fetchDocuments();
  });
})();
