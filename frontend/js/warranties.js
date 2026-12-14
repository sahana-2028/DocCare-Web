/**
 * DocCare Warranty Management Module (frontend/js/warranties.js)
 * Features: Add, View (with linked service history), Edit, Delete, PDF OCR auto-extraction,
 * Search, Filter, Active / Expired / Upcoming Expirations views, Invoice/Warranty PDF attachment.
 */

(function initWarrantiesPage() {
  const {
    request,
    uploadWithProgress,
    validatePdfFile,
    buildFileViewUrl,
    requireAuthAndInitShell,
    escapeHtml,
    formatDate,
    toInputDate,
    formatCurrency,
    formatFileSize,
    statusBadge,
    showToast,
    showConfirm,
    openModal,
    closeModal,
    setButtonLoading,
    renderIcons,
  } = window.DocCareAPI;

  let warranties = [];
  let activeTab = ''; // '', 'Active', 'upcoming', 'Expired'
  let selectedWarrantyFile = null;

  async function fetchWarranties() {
    const search = document.getElementById('warranty-search')?.value.trim() || '';
    const category = document.getElementById('warranty-filter-category')?.value || '';

    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (category) params.set('category', category);
    if (activeTab === 'upcoming') {
      params.set('view', 'upcoming');
    } else if (activeTab) {
      params.set('status', activeTab);
    }

    const tbody = document.getElementById('warranties-table-body');
    tbody.innerHTML = `<tr><td colspan="6"><div class="loading-state"><span class="spinner"></span><span>Loading warranties...</span></div></td></tr>`;

    try {
      const res = await request(`/warranties?${params.toString()}`);
      warranties = res.data.warranties || [];
      const sum = res.data.summary || {};
      document.getElementById('warranties-active-count').textContent = sum.activeCount ?? 0;
      document.getElementById('warranties-upcoming-count').textContent = sum.upcomingCount ?? 0;
      document.getElementById('warranties-expired-count').textContent = sum.expiredCount ?? 0;
      renderTable();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6"><div class="alert alert-error">${escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  function renderTable() {
    const tbody = document.getElementById('warranties-table-body');
    if (!warranties.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6">
            <div class="empty-state">
              <div class="empty-state-icon"><i data-lucide="shield-check"></i></div>
              <h4>No warranties found</h4>
              <p>Keep all product warranty cards and invoices organized so you never miss a warranty claim window.</p>
              <button type="button" class="btn btn-primary" id="empty-add-warranty-btn">
                <i data-lucide="plus"></i> Add Warranty
              </button>
            </div>
          </td>
        </tr>`;
      renderIcons();
      document.getElementById('empty-add-warranty-btn')?.addEventListener('click', openAddModal);
      return;
    }

    tbody.innerHTML = warranties
      .map(
        (w) => `
      <tr>
        <td>
          <div class="table-title">${escapeHtml(w.productName)}</div>
          <div class="table-sub">${escapeHtml(w.brand || 'Unbranded')} &bull; ${escapeHtml(w.category)}</div>
        </td>
        <td>${formatDate(w.purchaseDate)}</td>
        <td>${formatDate(w.warrantyStartDate)}</td>
        <td>${formatDate(w.warrantyEndDate)}</td>
        <td>${statusBadge(w.status)}</td>
        <td>
          <div class="actions-cell">
            <button type="button" class="btn btn-ghost btn-sm" data-action="view" data-id="${w._id}"><i data-lucide="eye"></i> View</button>
            ${
              w.attachedFile?.fileUrl
                ? `<a href="${escapeHtml(buildFileViewUrl('warranties', w._id))}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm" title="Open Invoice / Warranty PDF"><i data-lucide="file-text"></i></a>`
                : ''
            }
            <button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-id="${w._id}" title="Edit"><i data-lucide="pencil"></i></button>
            <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete" data-id="${w._id}" title="Delete"><i data-lucide="trash-2"></i></button>
          </div>
        </td>
      </tr>`
      )
      .join('');

    renderIcons();
  }

  function resetWarrantyPdfUi() {
    selectedWarrantyFile = null;
    const input = document.getElementById('warranty-file-input');
    if (input) input.value = '';
    const label = document.getElementById('warranty-file-label');
    if (label) label.textContent = 'Click or drag a Warranty / Invoice PDF here to attach & auto-extract details';
    const scanBtn = document.getElementById('warranty-scan-ocr-btn');
    if (scanBtn) scanBtn.disabled = true;
    document.getElementById('warranty-ocr-result')?.classList.add('hidden');
    document.getElementById('warranty-upload-progress')?.classList.add('hidden');
  }

  function openAddModal() {
    document.getElementById('warranty-modal-title').textContent = 'Add New Warranty';
    document.getElementById('warranty-form').reset();
    document.getElementById('warranty-id').value = '';
    resetWarrantyPdfUi();
    openModal('warranty-modal');
  }

  function openEditModal(w) {
    document.getElementById('warranty-modal-title').textContent = 'Edit Warranty';
    document.getElementById('warranty-id').value = w._id;
    document.getElementById('warranty-product').value = w.productName || '';
    document.getElementById('warranty-brand').value = w.brand || '';
    document.getElementById('warranty-category').value = w.category || 'Electronics';
    document.getElementById('warranty-purchase-date').value = toInputDate(w.purchaseDate);
    document.getElementById('warranty-start-date').value = toInputDate(w.warrantyStartDate);
    document.getElementById('warranty-end-date').value = toInputDate(w.warrantyEndDate);
    document.getElementById('warranty-status').value = w.status || 'Active';
    document.getElementById('warranty-description').value = w.description || '';
    resetWarrantyPdfUi();
    openModal('warranty-modal');
  }

  async function handleWarrantyOcrScan() {
    if (!selectedWarrantyFile) return;
    const scanBtn = document.getElementById('warranty-scan-ocr-btn');
    const ocrBox = document.getElementById('warranty-ocr-result');
    setButtonLoading(scanBtn, true, 'Scanning Warranty PDF...');

    try {
      const ocr = await window.DocCareOcr.extractWithFallback('/warranties/extract-ocr', selectedWarrantyFile, {
        onProgress: (statusText) => {
          ocrBox.classList.remove('hidden');
          ocrBox.innerHTML = `
            <div class="ocr-box-header">
              <strong>Warranty PDF Text &amp; Detail Extraction</strong>
              <span class="badge badge-info">scanning</span>
            </div>
            <p style="color:var(--text-secondary);margin-bottom:0;">${escapeHtml(statusText)}</p>
          `;
        },
      });

      const statusClass = ocr.status === 'extracted' ? 'badge-success' : 'badge-warning';
      const datesHtml = window.DocCareOcr.buildDetectedDatesHtml(ocr, [
        { label: 'Purchase', inputId: 'warranty-purchase-date' },
        { label: 'Start', inputId: 'warranty-start-date' },
        { label: 'End', inputId: 'warranty-end-date' },
      ]);

      ocrBox.classList.remove('hidden');
      ocrBox.innerHTML = `
        <div class="ocr-box-header">
          <strong>Warranty PDF Text &amp; Detail Extraction</strong>
          <span class="badge ${statusClass}">${escapeHtml(ocr.status)}</span>
        </div>
        <p style="color:var(--text-secondary);margin-bottom:10px;">${escapeHtml(ocr.message)}</p>
        ${
          ocr.status === 'extracted'
            ? `
          <div style="display:grid;gap:6px;margin-bottom:10px;">
            <div><strong>Detected Product:</strong> ${escapeHtml(ocr.detectedProductName || 'None')}</div>
            <div><strong>Detected Brand:</strong> ${escapeHtml(ocr.detectedBrand || 'None')}</div>
            <div><strong>Detected Category:</strong> ${escapeHtml(ocr.detectedCategory || 'None')}</div>
            <div><strong>Purchase Date:</strong> ${escapeHtml(ocr.detectedPurchaseDate || 'None')}</div>
            <div><strong>Warranty Start Date:</strong> ${escapeHtml(ocr.detectedWarrantyStartDate || 'None')}</div>
            <div><strong>Warranty End Date:</strong> ${escapeHtml(ocr.detectedWarrantyEndDate || 'None')}</div>
            ${ocr.detectedNotes ? `<div><strong>Serial / Model:</strong> ${escapeHtml(ocr.detectedNotes)}</div>` : ''}
          </div>
          ${datesHtml}
          <button type="button" class="btn btn-secondary btn-sm" id="apply-warranty-ocr-btn">
            <i data-lucide="check"></i> Confirm &amp; Fill Detected Values
          </button>`
            : ''
        }
      `;
      renderIcons();
      window.DocCareOcr.bindDetectedDateButtons(ocrBox);

      document.getElementById('apply-warranty-ocr-btn')?.addEventListener('click', () => {
        if (ocr.detectedProductName) document.getElementById('warranty-product').value = ocr.detectedProductName;
        if (ocr.detectedBrand) document.getElementById('warranty-brand').value = ocr.detectedBrand;
        if (ocr.detectedCategory) document.getElementById('warranty-category').value = ocr.detectedCategory;
        if (ocr.detectedPurchaseDate) document.getElementById('warranty-purchase-date').value = ocr.detectedPurchaseDate;
        if (ocr.detectedWarrantyStartDate) document.getElementById('warranty-start-date').value = ocr.detectedWarrantyStartDate;
        if (ocr.detectedWarrantyEndDate) document.getElementById('warranty-end-date').value = ocr.detectedWarrantyEndDate;
        if (ocr.detectedNotes && !document.getElementById('warranty-description').value.trim()) {
          document.getElementById('warranty-description').value = ocr.detectedNotes;
        }
        showToast('Detected warranty details filled. Please double-check before saving.', 'success');
      });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(scanBtn, false);
    }
  }

  async function openViewModal(id) {
    const body = document.getElementById('warranty-view-body');
    body.innerHTML = `<div class="loading-state"><span class="spinner"></span><span>Loading warranty details...</span></div>`;
    openModal('warranty-view-modal');

    try {
      const res = await request(`/warranties/${id}`);
      const { warranty: w, serviceHistory } = res.data;

      const inlinePdfUrl = w.attachedFile?.fileUrl ? buildFileViewUrl('warranties', w._id) : '';
      const downloadPdfUrl = w.attachedFile?.fileUrl ? buildFileViewUrl('warranties', w._id, { download: true }) : '';

      body.innerHTML = `
        <div class="detail-grid">
          <div class="detail-item"><label>Product</label><span>${escapeHtml(w.productName)}</span></div>
          <div class="detail-item"><label>Brand</label><span>${escapeHtml(w.brand || '—')}</span></div>
          <div class="detail-item"><label>Purchase Date</label><span>${formatDate(w.purchaseDate)}</span></div>
          <div class="detail-item"><label>Status</label><span>${statusBadge(w.status)}</span></div>
          <div class="detail-item"><label>Warranty Start</label><span>${formatDate(w.warrantyStartDate)}</span></div>
          <div class="detail-item"><label>Warranty End</label><span>${formatDate(w.warrantyEndDate)}</span></div>
        </div>
        ${w.description ? `<p style="color:var(--text-secondary);font-size:0.9rem;margin-bottom:14px;">${escapeHtml(w.description)}</p>` : ''}
        ${
          inlinePdfUrl
            ? `<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
                 <a href="${escapeHtml(inlinePdfUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm"><i data-lucide="external-link"></i> Open PDF in New Tab</a>
                 <a href="${escapeHtml(downloadPdfUrl)}" class="btn btn-outline btn-sm"><i data-lucide="download"></i> Download PDF</a>
               </div>
               <iframe src="${escapeHtml(inlinePdfUrl)}" class="pdf-preview-frame" title="Warranty PDF Preview"></iframe>`
            : ''
        }
        <h4 style="font-size:0.92rem;margin-bottom:8px;">Linked Service History (${serviceHistory.length})</h4>
        ${
          serviceHistory.length
            ? `<div class="item-list">${serviceHistory
                .map(
                  (s) => `<div class="item-row">
                    <div class="item-row-main">
                      <div class="item-row-title">${escapeHtml(s.serviceCentre)} &bull; ${formatDate(s.serviceDate)}</div>
                      <div class="item-row-meta">${escapeHtml(s.description)}</div>
                    </div>
                    <strong>${escapeHtml(formatCurrency(s.amountPaid))}</strong>
                  </div>`
                )
                .join('')}</div>`
            : '<p style="font-size:0.85rem;color:var(--text-secondary);">No service records linked to this warranty yet.</p>'
        }
      `;
      renderIcons();
    } catch (err) {
      body.innerHTML = `<div class="alert alert-error">${escapeHtml(err.message)}</div>`;
    }
  }

  async function handleWarrantySubmit(e) {
    e.preventDefault();
    const id = document.getElementById('warranty-id').value;
    const file = selectedWarrantyFile || document.getElementById('warranty-file-input').files?.[0] || null;
    if (file) {
      const check = validatePdfFile(file);
      if (!check.valid) {
        showToast(check.message, 'error');
        return;
      }
    }

    const fd = new FormData();
    fd.append('productName', document.getElementById('warranty-product').value.trim());
    fd.append('brand', document.getElementById('warranty-brand').value.trim());
    fd.append('category', document.getElementById('warranty-category').value);
    const purchaseDate = document.getElementById('warranty-purchase-date').value;
    if (purchaseDate) fd.append('purchaseDate', purchaseDate);
    fd.append('warrantyStartDate', document.getElementById('warranty-start-date').value);
    fd.append('warrantyEndDate', document.getElementById('warranty-end-date').value);
    fd.append('status', document.getElementById('warranty-status').value);
    fd.append('description', document.getElementById('warranty-description').value.trim());
    if (file) fd.append('file', file);

    const progressWrap = document.getElementById('warranty-upload-progress');
    const progressFill = document.getElementById('warranty-upload-fill');
    const progressPct = document.getElementById('warranty-upload-pct');
    if (file && progressWrap) {
      progressWrap.classList.remove('hidden');
      progressFill.style.width = '0%';
      progressPct.textContent = '0%';
    }

    const btn = document.getElementById('warranty-save-btn');
    setButtonLoading(btn, true, 'Saving...');

    try {
      const res = await uploadWithProgress(id ? `/warranties/${id}` : '/warranties', fd, {
        method: id ? 'PUT' : 'POST',
        onProgress: (pct) => {
          if (file && progressFill && progressPct) {
            progressFill.style.width = `${pct}%`;
            progressPct.textContent = `${pct}%`;
          }
        },
      });
      showToast(res.message, 'success');
      closeModal('warranty-modal');
      fetchWarranties();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  }

  async function handleDelete(w) {
    const ok = await showConfirm({
      title: 'Delete Warranty?',
      message: `Delete warranty for "${w.productName}" and cancel its expiry reminders?`,
      confirmText: 'Delete Warranty',
      danger: true,
    });
    if (!ok) return;

    try {
      await request(`/warranties/${w._id}`, { method: 'DELETE' });
      showToast('Warranty deleted successfully.', 'success');
      fetchWarranties();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function wireWarrantyDropzone() {
    const zone = document.getElementById('warranty-dropzone');
    const input = document.getElementById('warranty-file-input');
    const label = document.getElementById('warranty-file-label');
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
      if (file) onFilePicked(file);
    });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) onFilePicked(file);
    });

    function onFilePicked(file) {
      const check = validatePdfFile(file);
      if (!check.valid) {
        showToast(check.message, 'error');
        input.value = '';
        return;
      }
      selectedWarrantyFile = file;
      label.textContent = `${file.name} (${formatFileSize(file.size)})`;
      document.getElementById('warranty-scan-ocr-btn').disabled = false;
      document.getElementById('warranty-ocr-result')?.classList.add('hidden');
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuthAndInitShell({
      activeNav: 'warranties',
      title: 'Warranties',
      subtitle: 'Monitor active coverage, upcoming expirations, and warranty invoices with OCR',
    });
    if (!session) return;

    document.getElementById('open-add-warranty-btn')?.addEventListener('click', openAddModal);
    document.getElementById('warranty-form')?.addEventListener('submit', handleWarrantySubmit);
    document.getElementById('warranty-scan-ocr-btn')?.addEventListener('click', handleWarrantyOcrScan);
    wireWarrantyDropzone();

    document.querySelectorAll('#warranty-tabs .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#warranty-tabs .tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        activeTab = btn.dataset.tab || '';
        fetchWarranties();
      });
    });

    let timer = null;
    document.getElementById('warranty-search')?.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(fetchWarranties, 250);
    });
    document.getElementById('warranty-filter-category')?.addEventListener('change', fetchWarranties);

    document.getElementById('warranties-table-body')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const w = warranties.find((x) => x._id === btn.dataset.id);
      if (!w) return;
      if (btn.dataset.action === 'view') openViewModal(w._id);
      else if (btn.dataset.action === 'edit') openEditModal(w);
      else if (btn.dataset.action === 'delete') handleDelete(w);
    });

    fetchWarranties();
  });
})();
