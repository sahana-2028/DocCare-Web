/**
 * DocCare Service Record Management Module (frontend/js/services.js)
 * Features: Add, Edit, Delete, PDF OCR auto-extraction, Search, Filter, Warranty linking.
 */

(function initServicesPage() {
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
    showToast,
    showConfirm,
    openModal,
    closeModal,
    setButtonLoading,
    renderIcons,
  } = window.DocCareAPI;

  let records = [];
  let userWarranties = [];
  let selectedServiceFile = null;

  async function loadWarrantyOptions() {
    try {
      const res = await request('/warranties?limit=100');
      userWarranties = res.data.warranties || [];
      const select = document.getElementById('service-warranty-id');
      if (select) {
        select.innerHTML =
          `<option value="">None (Standalone Service)</option>` +
          userWarranties
            .map(
              (w) =>
                `<option value="${w._id}">${escapeHtml(w.productName)}${w.brand ? ` (${escapeHtml(w.brand)})` : ''}</option>`
            )
            .join('');
      }
    } catch {
      // optional
    }
  }

  async function fetchServiceRecords() {
    const search = document.getElementById('service-search')?.value.trim() || '';
    const hasNext = document.getElementById('service-filter-next')?.value || '';

    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (hasNext === 'true') params.set('hasNextService', 'true');

    const tbody = document.getElementById('services-table-body');
    tbody.innerHTML = `<tr><td colspan="6"><div class="loading-state"><span class="spinner"></span><span>Loading service records...</span></div></td></tr>`;

    try {
      const res = await request(`/service-records?${params.toString()}`);
      records = res.data.serviceRecords || [];
      const sum = res.data.summary || {};
      document.getElementById('services-total-count').textContent = sum.totalRecords ?? records.length;
      document.getElementById('services-total-spent').textContent = formatCurrency(sum.totalSpent ?? 0);
      renderTable();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6"><div class="alert alert-error">${escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  function renderTable() {
    const tbody = document.getElementById('services-table-body');
    if (!records.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6">
            <div class="empty-state">
              <div class="empty-state-icon"><i data-lucide="wrench"></i></div>
              <h4>No service records found</h4>
              <p>Log maintenance visits, service centres, costs, and upcoming service dates for your devices and appliances.</p>
              <button type="button" class="btn btn-primary" id="empty-add-service-btn">
                <i data-lucide="plus"></i> Add Service Record
              </button>
            </div>
          </td>
        </tr>`;
      renderIcons();
      document.getElementById('empty-add-service-btn')?.addEventListener('click', openAddModal);
      return;
    }

    tbody.innerHTML = records
      .map(
        (r) => `
      <tr>
        <td>
          <div class="table-title">${escapeHtml(r.productName)}</div>
          <div class="table-sub">${escapeHtml(r.description)}</div>
        </td>
        <td>${escapeHtml(r.serviceCentre)}</td>
        <td>${formatDate(r.serviceDate)}</td>
        <td style="font-weight:700;">${escapeHtml(formatCurrency(r.amountPaid))}</td>
        <td>${r.nextServiceDate ? `<span class="badge badge-info">${formatDate(r.nextServiceDate)}</span>` : '<span style="color:var(--text-muted)">—</span>'}</td>
        <td>
          <div class="actions-cell">
            ${
              r.attachedFile?.fileUrl
                ? `<button type="button" class="btn btn-ghost btn-sm" data-action="view-pdf" data-id="${r._id}" title="View Service Receipt PDF"><i data-lucide="eye"></i> View</button>`
                : ''
            }
            <button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-id="${r._id}" title="Edit"><i data-lucide="pencil"></i></button>
            <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete" data-id="${r._id}" title="Delete"><i data-lucide="trash-2"></i></button>
          </div>
        </td>
      </tr>`
      )
      .join('');

    renderIcons();
  }

  function resetServicePdfUi() {
    selectedServiceFile = null;
    const input = document.getElementById('service-file-input');
    if (input) input.value = '';
    const label = document.getElementById('service-file-label');
    if (label) label.textContent = 'Click or drag a Service Receipt PDF here to attach & auto-extract details';
    const scanBtn = document.getElementById('service-scan-ocr-btn');
    if (scanBtn) scanBtn.disabled = true;
    document.getElementById('service-ocr-result')?.classList.add('hidden');
    document.getElementById('service-upload-progress')?.classList.add('hidden');
  }

  function openAddModal() {
    document.getElementById('service-modal-title').textContent = 'Add Service Record';
    document.getElementById('service-form').reset();
    document.getElementById('service-id').value = '';
    resetServicePdfUi();
    openModal('service-modal');
  }

  function openEditModal(r) {
    document.getElementById('service-modal-title').textContent = 'Edit Service Record';
    document.getElementById('service-id').value = r._id;
    document.getElementById('service-product').value = r.productName || '';
    document.getElementById('service-warranty-id').value = r.relatedWarrantyId?._id || r.relatedWarrantyId || '';
    document.getElementById('service-date').value = toInputDate(r.serviceDate);
    document.getElementById('service-centre').value = r.serviceCentre || '';
    document.getElementById('service-amount').value = r.amountPaid ?? 0;
    document.getElementById('service-next-date').value = toInputDate(r.nextServiceDate);
    document.getElementById('service-description').value = r.description || '';
    resetServicePdfUi();
    openModal('service-modal');
  }

  async function handleServiceOcrScan() {
    if (!selectedServiceFile) return;
    const scanBtn = document.getElementById('service-scan-ocr-btn');
    const ocrBox = document.getElementById('service-ocr-result');
    setButtonLoading(scanBtn, true, 'Scanning Service PDF...');

    try {
      const ocr = await window.DocCareOcr.extractWithFallback('/service-records/extract-ocr', selectedServiceFile, {
        onProgress: (statusText) => {
          ocrBox.classList.remove('hidden');
          ocrBox.innerHTML = `
            <div class="ocr-box-header">
              <strong>Service PDF Text &amp; Detail Extraction</strong>
              <span class="badge badge-info">scanning</span>
            </div>
            <p style="color:var(--text-secondary);margin-bottom:0;">${escapeHtml(statusText)}</p>
          `;
        },
      });

      const statusClass = ocr.status === 'extracted' ? 'badge-success' : 'badge-warning';
      const datesHtml = window.DocCareOcr.buildDetectedDatesHtml(ocr, [
        { label: 'Service Date', inputId: 'service-date' },
        { label: 'Next Service', inputId: 'service-next-date' },
      ]);

      ocrBox.classList.remove('hidden');
      ocrBox.innerHTML = `
        <div class="ocr-box-header">
          <strong>Service PDF Text &amp; Detail Extraction</strong>
          <span class="badge ${statusClass}">${escapeHtml(ocr.status)}</span>
        </div>
        <p style="color:var(--text-secondary);margin-bottom:10px;">${escapeHtml(ocr.message)}</p>
        ${
          ocr.status === 'extracted'
            ? `
          <div style="display:grid;gap:6px;margin-bottom:10px;">
            <div><strong>Detected Product:</strong> ${escapeHtml(ocr.detectedProductName || 'None')}</div>
            <div><strong>Detected Service Centre:</strong> ${escapeHtml(ocr.detectedServiceCentre || 'None')}</div>
            <div><strong>Service Date:</strong> ${escapeHtml(ocr.detectedServiceDate || 'None')}</div>
            <div><strong>Next Service Date:</strong> ${escapeHtml(ocr.detectedNextServiceDate || 'None')}</div>
            <div><strong>Amount Paid:</strong> ${ocr.detectedAmountPaid !== null && ocr.detectedAmountPaid !== undefined ? escapeHtml(formatCurrency(ocr.detectedAmountPaid)) : 'None'}</div>
            ${ocr.detectedDescription ? `<div><strong>Work / Notes:</strong> ${escapeHtml(ocr.detectedDescription)}</div>` : ''}
          </div>
          ${datesHtml}
          <button type="button" class="btn btn-secondary btn-sm" id="apply-service-ocr-btn">
            <i data-lucide="check"></i> Confirm &amp; Fill Detected Values
          </button>`
            : ''
        }
      `;
      renderIcons();
      window.DocCareOcr.bindDetectedDateButtons(ocrBox);

      document.getElementById('apply-service-ocr-btn')?.addEventListener('click', () => {
        if (ocr.detectedProductName) document.getElementById('service-product').value = ocr.detectedProductName;
        if (ocr.detectedServiceCentre) document.getElementById('service-centre').value = ocr.detectedServiceCentre;
        if (ocr.detectedServiceDate) document.getElementById('service-date').value = ocr.detectedServiceDate;
        if (ocr.detectedNextServiceDate) document.getElementById('service-next-date').value = ocr.detectedNextServiceDate;
        if (ocr.detectedAmountPaid !== null && ocr.detectedAmountPaid !== undefined) {
          document.getElementById('service-amount').value = ocr.detectedAmountPaid;
        }
        if (ocr.detectedDescription) {
          document.getElementById('service-description').value = ocr.detectedDescription;
        }
        showToast('Detected service details filled. Please double-check before saving.', 'success');
      });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(scanBtn, false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('service-id').value;
    const file = selectedServiceFile || document.getElementById('service-file-input').files?.[0] || null;
    if (file) {
      const check = validatePdfFile(file);
      if (!check.valid) {
        showToast(check.message, 'error');
        return;
      }
    }

    const fd = new FormData();
    fd.append('productName', document.getElementById('service-product').value.trim());
    fd.append('relatedWarrantyId', document.getElementById('service-warranty-id').value);
    fd.append('serviceDate', document.getElementById('service-date').value);
    fd.append('serviceCentre', document.getElementById('service-centre').value.trim());
    fd.append('amountPaid', document.getElementById('service-amount').value || '0');
    const nextDate = document.getElementById('service-next-date').value;
    fd.append('nextServiceDate', nextDate);
    fd.append('description', document.getElementById('service-description').value.trim());
    if (file) fd.append('file', file);

    const progressWrap = document.getElementById('service-upload-progress');
    const progressFill = document.getElementById('service-upload-fill');
    const progressPct = document.getElementById('service-upload-pct');
    if (file && progressWrap) {
      progressWrap.classList.remove('hidden');
      progressFill.style.width = '0%';
      progressPct.textContent = '0%';
    }

    const btn = document.getElementById('service-save-btn');
    setButtonLoading(btn, true, 'Saving...');

    try {
      const res = await uploadWithProgress(id ? `/service-records/${id}` : '/service-records', fd, {
        method: id ? 'PUT' : 'POST',
        onProgress: (pct) => {
          if (file && progressFill && progressPct) {
            progressFill.style.width = `${pct}%`;
            progressPct.textContent = `${pct}%`;
          }
        },
      });
      showToast(res.message, 'success');
      closeModal('service-modal');
      fetchServiceRecords();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  }

  function openServicePdfModal(r) {
    const titleEl = document.getElementById('service-view-title');
    const body = document.getElementById('service-view-body');
    const inlineUrl = buildFileViewUrl('service-records', r._id);
    const downloadUrl = buildFileViewUrl('service-records', r._id, { download: true });

    if (titleEl) titleEl.textContent = `${r.productName} – Service Receipt Preview`;
    body.innerHTML = `
      <div class="detail-grid">
        <div class="detail-item"><label>Product</label><span>${escapeHtml(r.productName)}</span></div>
        <div class="detail-item"><label>Service Centre</label><span>${escapeHtml(r.serviceCentre)}</span></div>
        <div class="detail-item"><label>Service Date</label><span>${formatDate(r.serviceDate)}</span></div>
        <div class="detail-item"><label>Amount Paid</label><span>${escapeHtml(formatCurrency(r.amountPaid))}</span></div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
        <a href="${escapeHtml(inlineUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">
          <i data-lucide="external-link"></i> Open PDF in New Tab
        </a>
        <a href="${escapeHtml(downloadUrl)}" class="btn btn-outline btn-sm">
          <i data-lucide="download"></i> Download PDF
        </a>
      </div>
      <iframe src="${escapeHtml(inlineUrl)}" class="pdf-preview-frame" title="Service Receipt PDF Preview"></iframe>
    `;
    openModal('service-view-modal');
    renderIcons();
  }

  async function handleDelete(r) {
    const ok = await showConfirm({
      title: 'Delete Service Record?',
      message: `Delete service record for "${r.productName}" at "${r.serviceCentre}"?`,
      confirmText: 'Delete Record',
      danger: true,
    });
    if (!ok) return;

    try {
      await request(`/service-records/${r._id}`, { method: 'DELETE' });
      showToast('Service record deleted.', 'success');
      fetchServiceRecords();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function wireServiceDropzone() {
    const zone = document.getElementById('service-dropzone');
    const input = document.getElementById('service-file-input');
    const label = document.getElementById('service-file-label');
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
      selectedServiceFile = file;
      label.textContent = `${file.name} (${formatFileSize(file.size)})`;
      document.getElementById('service-scan-ocr-btn').disabled = false;
      document.getElementById('service-ocr-result')?.classList.add('hidden');
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuthAndInitShell({
      activeNav: 'services',
      title: 'Service Records',
      subtitle: 'Maintain complete maintenance logs, PDF OCR extraction & upcoming service schedules',
    });
    if (!session) return;

    document.getElementById('open-add-service-btn')?.addEventListener('click', openAddModal);
    document.getElementById('service-form')?.addEventListener('submit', handleSubmit);
    document.getElementById('service-scan-ocr-btn')?.addEventListener('click', handleServiceOcrScan);
    wireServiceDropzone();

    let timer = null;
    document.getElementById('service-search')?.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(fetchServiceRecords, 250);
    });
    document.getElementById('service-filter-next')?.addEventListener('change', fetchServiceRecords);

    document.getElementById('services-table-body')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const rec = records.find((x) => x._id === btn.dataset.id);
      if (!rec) return;
      if (btn.dataset.action === 'view-pdf') openServicePdfModal(rec);
      else if (btn.dataset.action === 'edit') openEditModal(rec);
      else if (btn.dataset.action === 'delete') handleDelete(rec);
    });

    await loadWarrantyOptions();
    fetchServiceRecords();
  });
})();
