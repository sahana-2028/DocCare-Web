/**
 * DocCare Bill Management Module (frontend/js/bills.js)
 * Features: Add, View, Edit, Delete, PDF OCR auto-extraction, Mark Paid (removes pending bill & cancels reminders),
 * Optional manual Next Cycle scheduling for recurring bills, Pending / Paid / Overdue tabs, Search, Filter, Sort.
 */

(function initBillsPage() {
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

  let bills = [];
  let activeTabStatus = ''; // '', 'Pending', 'Overdue', 'Paid'
  let selectedBillFile = null;

  async function fetchBills() {
    const search = document.getElementById('bill-search')?.value.trim() || '';
    const category = document.getElementById('bill-filter-category')?.value || '';
    const [sortBy, sortOrder] = (document.getElementById('bill-sort')?.value || 'dueDate:asc').split(':');

    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (category) params.set('category', category);
    if (activeTabStatus) params.set('paymentStatus', activeTabStatus);
    if (sortBy) params.set('sortBy', sortBy);
    if (sortOrder) params.set('sortOrder', sortOrder);

    const tbody = document.getElementById('bills-table-body');
    tbody.innerHTML = `<tr><td colspan="6"><div class="loading-state"><span class="spinner"></span><span>Loading bills...</span></div></td></tr>`;

    try {
      const res = await request(`/bills?${params.toString()}`);
      bills = res.data.bills || [];
      renderSummary(res.data.summary);
      renderTable();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6"><div class="alert alert-error">${escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  function renderSummary(summary) {
    if (!summary) return;
    document.getElementById('bills-pending-count').textContent = summary.pendingCount;
    document.getElementById('bills-pending-total').textContent = formatCurrency(summary.pendingTotal);
    document.getElementById('bills-overdue-count').textContent = summary.overdueCount;
    document.getElementById('bills-overdue-total').textContent = formatCurrency(summary.overdueTotal);
    document.getElementById('bills-paid-count').textContent = summary.paidCount;
    document.getElementById('bills-paid-total').textContent = formatCurrency(summary.paidTotal);
  }

  function renderTable() {
    const tbody = document.getElementById('bills-table-body');
    if (!bills.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6">
            <div class="empty-state">
              <div class="empty-state-icon"><i data-lucide="receipt"></i></div>
              <h4>No bills found</h4>
              <p>Track one-time and recurring utility, rent, credit card, or subscription bills with automatic reminders.</p>
              <button type="button" class="btn btn-primary" id="empty-add-bill-btn">
                <i data-lucide="plus"></i> Add Bill
              </button>
            </div>
          </td>
        </tr>`;
      renderIcons();
      document.getElementById('empty-add-bill-btn')?.addEventListener('click', openAddModal);
      return;
    }

    tbody.innerHTML = bills
      .map(
        (b) => `
      <tr>
        <td>
          <div class="table-title">${escapeHtml(b.billName)}</div>
          <div class="table-sub">
            ${b.recurrence?.isRecurring ? `<span class="badge badge-info" style="font-size:0.7rem;">Recurring &bull; ${escapeHtml(b.recurrence.frequency)}</span>` : 'One-time bill'}
            ${b.attachedFile?.fileUrl ? ' &bull; PDF attached' : ''}
          </div>
        </td>
        <td><span class="badge badge-primary">${escapeHtml(b.category)}</span></td>
        <td style="font-weight:700;">${escapeHtml(formatCurrency(b.amount, b.currency))}</td>
        <td>
          <div>${formatDate(b.dueDate)}</div>
          ${b.paymentDate ? `<div class="table-sub">Paid ${formatDate(b.paymentDate)}</div>` : ''}
        </td>
        <td>${statusBadge(b.paymentStatus)}</td>
        <td>
          <div class="actions-cell">
            ${
              b.paymentStatus !== 'Paid'
                ? `<button type="button" class="btn btn-success btn-sm" data-action="pay" data-id="${b._id}">
                     <i data-lucide="check-circle"></i> Mark Paid
                   </button>`
                : b.recurrence?.isRecurring
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-action="next-cycle" data-id="${b._id}" title="Schedule next recurring bill">
                       <i data-lucide="calendar-plus"></i> Next Cycle
                     </button>`
                  : ''
            }
            ${
              b.attachedFile?.fileUrl
                ? `<button type="button" class="btn btn-ghost btn-sm" data-action="view-pdf" data-id="${b._id}" title="View Bill PDF"><i data-lucide="eye"></i> View</button>`
                : ''
            }
            <button type="button" class="btn btn-ghost btn-sm" data-action="edit" data-id="${b._id}" title="Edit"><i data-lucide="pencil"></i></button>
            <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete" data-id="${b._id}" title="Delete"><i data-lucide="trash-2"></i></button>
          </div>
        </td>
      </tr>`
      )
      .join('');

    renderIcons();
  }

  function resetBillPdfUi() {
    selectedBillFile = null;
    const input = document.getElementById('bill-file-input');
    if (input) input.value = '';
    const label = document.getElementById('bill-file-label');
    if (label) label.textContent = 'Click or drag a Bill PDF here to attach & auto-extract details';
    const scanBtn = document.getElementById('bill-scan-ocr-btn');
    if (scanBtn) scanBtn.disabled = true;
    document.getElementById('bill-ocr-result')?.classList.add('hidden');
    document.getElementById('bill-upload-progress')?.classList.add('hidden');
  }

  function openAddModal() {
    document.getElementById('bill-modal-title').textContent = 'Add New Bill';
    document.getElementById('bill-form').reset();
    document.getElementById('bill-id').value = '';
    document.getElementById('bill-frequency-wrap').classList.add('hidden');
    resetBillPdfUi();
    openModal('bill-modal');
  }

  function openEditModal(b) {
    document.getElementById('bill-modal-title').textContent = 'Edit Bill';
    document.getElementById('bill-id').value = b._id;
    document.getElementById('bill-name').value = b.billName || '';
    document.getElementById('bill-category').value = b.category || 'Others';
    document.getElementById('bill-amount').value = b.amount ?? '';
    document.getElementById('bill-due-date').value = toInputDate(b.dueDate);
    document.getElementById('bill-recurring').checked = Boolean(b.recurrence?.isRecurring);
    document.getElementById('bill-frequency').value = b.recurrence?.frequency && b.recurrence.frequency !== 'None' ? b.recurrence.frequency : 'Monthly';
    document.getElementById('bill-frequency-wrap').classList.toggle('hidden', !b.recurrence?.isRecurring);
    document.getElementById('bill-description').value = b.description || '';
    resetBillPdfUi();
    openModal('bill-modal');
  }

  async function handleBillOcrScan() {
    if (!selectedBillFile) return;
    const scanBtn = document.getElementById('bill-scan-ocr-btn');
    const ocrBox = document.getElementById('bill-ocr-result');
    setButtonLoading(scanBtn, true, 'Scanning Bill PDF...');

    try {
      const ocr = await window.DocCareOcr.extractWithFallback('/bills/extract-ocr', selectedBillFile, {
        onProgress: (statusText) => {
          ocrBox.classList.remove('hidden');
          ocrBox.innerHTML = `
            <div class="ocr-box-header">
              <strong>Bill PDF Text &amp; Detail Extraction</strong>
              <span class="badge badge-info">scanning</span>
            </div>
            <p style="color:var(--text-secondary);margin-bottom:0;">${escapeHtml(statusText)}</p>
          `;
        },
      });

      const statusClass = ocr.status === 'extracted' ? 'badge-success' : 'badge-warning';
      const datesHtml = window.DocCareOcr.buildDetectedDatesHtml(ocr, [
        { label: 'Due Date', inputId: 'bill-due-date' },
      ]);

      ocrBox.classList.remove('hidden');
      ocrBox.innerHTML = `
        <div class="ocr-box-header">
          <strong>Bill PDF Text &amp; Detail Extraction</strong>
          <span class="badge ${statusClass}">${escapeHtml(ocr.status)}</span>
        </div>
        <p style="color:var(--text-secondary);margin-bottom:10px;">${escapeHtml(ocr.message)}</p>
        ${
          ocr.status === 'extracted'
            ? `
          <div style="display:grid;gap:6px;margin-bottom:10px;">
            <div><strong>Detected Bill Name:</strong> ${escapeHtml(ocr.detectedBillName || 'None')}</div>
            <div><strong>Detected Category:</strong> ${escapeHtml(ocr.detectedCategory || 'None')}</div>
            <div><strong>Detected Amount:</strong> ${ocr.detectedAmount !== null && ocr.detectedAmount !== undefined ? escapeHtml(formatCurrency(ocr.detectedAmount)) : 'None'}</div>
            <div><strong>Detected Due Date:</strong> ${escapeHtml(ocr.detectedDueDate || 'None')}</div>
            ${ocr.detectedNotes ? `<div><strong>Detected Reference:</strong> ${escapeHtml(ocr.detectedNotes)}</div>` : ''}
          </div>
          ${datesHtml}
          <button type="button" class="btn btn-secondary btn-sm" id="apply-bill-ocr-btn">
            <i data-lucide="check"></i> Confirm &amp; Fill Detected Values
          </button>`
            : ''
        }
      `;
      renderIcons();
      window.DocCareOcr.bindDetectedDateButtons(ocrBox);

      document.getElementById('apply-bill-ocr-btn')?.addEventListener('click', () => {
        if (ocr.detectedBillName) document.getElementById('bill-name').value = ocr.detectedBillName;
        if (ocr.detectedCategory) document.getElementById('bill-category').value = ocr.detectedCategory;
        if (ocr.detectedAmount !== null && ocr.detectedAmount !== undefined) {
          document.getElementById('bill-amount').value = ocr.detectedAmount;
        }
        if (ocr.detectedDueDate) document.getElementById('bill-due-date').value = ocr.detectedDueDate;
        if (ocr.detectedNotes && !document.getElementById('bill-description').value.trim()) {
          document.getElementById('bill-description').value = ocr.detectedNotes;
        }
        showToast('Detected bill details filled. Please double-check before saving.', 'success');
      });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(scanBtn, false);
    }
  }

  async function handleBillSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('bill-id').value;
    const file = selectedBillFile || document.getElementById('bill-file-input').files?.[0] || null;
    if (file) {
      const check = validatePdfFile(file);
      if (!check.valid) {
        showToast(check.message, 'error');
        return;
      }
    }

    const isRecurring = document.getElementById('bill-recurring').checked;
    const frequency = isRecurring ? document.getElementById('bill-frequency').value : 'None';

    const fd = new FormData();
    fd.append('billName', document.getElementById('bill-name').value.trim());
    fd.append('category', document.getElementById('bill-category').value);
    fd.append('amount', document.getElementById('bill-amount').value);
    fd.append('dueDate', document.getElementById('bill-due-date').value);
    fd.append('isRecurring', String(isRecurring));
    fd.append('frequency', frequency);
    fd.append('description', document.getElementById('bill-description').value.trim());
    if (file) fd.append('file', file);

    const progressWrap = document.getElementById('bill-upload-progress');
    const progressFill = document.getElementById('bill-upload-fill');
    const progressPct = document.getElementById('bill-upload-pct');
    if (file && progressWrap) {
      progressWrap.classList.remove('hidden');
      progressFill.style.width = '0%';
      progressPct.textContent = '0%';
    }

    const saveBtn = document.getElementById('bill-save-btn');
    setButtonLoading(saveBtn, true, 'Saving bill...');

    try {
      const endpoint = id ? `/bills/${id}` : '/bills';
      const method = id ? 'PUT' : 'POST';
      const res = await uploadWithProgress(endpoint, fd, {
        method,
        onProgress: (pct) => {
          if (file && progressFill && progressPct) {
            progressFill.style.width = `${pct}%`;
            progressPct.textContent = `${pct}%`;
          }
        },
      });
      showToast(res.message, 'success');
      closeModal('bill-modal');
      fetchBills();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(saveBtn, false);
    }
  }

  function openBillPdfModal(b) {
    const titleEl = document.getElementById('bill-view-title');
    const body = document.getElementById('bill-view-body');
    const inlineUrl = buildFileViewUrl('bills', b._id);
    const downloadUrl = buildFileViewUrl('bills', b._id, { download: true });

    if (titleEl) titleEl.textContent = `${b.billName} – PDF Preview`;
    body.innerHTML = `
      <div class="detail-grid">
        <div class="detail-item"><label>Bill Name</label><span>${escapeHtml(b.billName)}</span></div>
        <div class="detail-item"><label>Category</label><span>${escapeHtml(b.category)}</span></div>
        <div class="detail-item"><label>Amount</label><span>${escapeHtml(formatCurrency(b.amount, b.currency))}</span></div>
        <div class="detail-item"><label>Due Date</label><span>${formatDate(b.dueDate)}</span></div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
        <a href="${escapeHtml(inlineUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">
          <i data-lucide="external-link"></i> Open PDF in New Tab
        </a>
        <a href="${escapeHtml(downloadUrl)}" class="btn btn-outline btn-sm">
          <i data-lucide="download"></i> Download PDF
        </a>
      </div>
      <iframe src="${escapeHtml(inlineUrl)}" class="pdf-preview-frame" title="Bill PDF Preview"></iframe>
    `;
    openModal('bill-view-modal');
    renderIcons();
  }

  async function handleMarkPaid(b) {
    const ok = await showConfirm({
      title: 'Confirm Bill Payment',
      message: `Mark "${b.billName}" (${formatCurrency(b.amount, b.currency)}) as Paid? This will remove it from pending bills and stop its reminders.`,
      confirmText: 'Mark as Paid',
    });
    if (!ok) return;

    try {
      const res = await request(`/bills/${b._id}/pay`, {
        method: 'PUT',
        body: { createNextCycle: false },
      });
      showToast(res.message, 'success', 4500);
      fetchBills();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleScheduleNextCycle(b) {
    const ok = await showConfirm({
      title: 'Schedule Next Billing Cycle?',
      message: `Create the next ${b.recurrence?.frequency || 'recurring'} pending bill for "${b.billName}" (${formatCurrency(b.amount, b.currency)})?`,
      confirmText: 'Schedule Next Cycle',
    });
    if (!ok) return;

    try {
      const res = await request(`/bills/${b._id}/next-cycle`, { method: 'POST', body: {} });
      showToast(res.message, 'success', 4500);
      fetchBills();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleDeleteBill(b) {
    const ok = await showConfirm({
      title: 'Delete Bill?',
      message: `Delete "${b.billName}" and cancel its scheduled reminders?`,
      confirmText: 'Delete Bill',
      danger: true,
    });
    if (!ok) return;

    try {
      await request(`/bills/${b._id}`, { method: 'DELETE' });
      showToast('Bill deleted successfully.', 'success');
      fetchBills();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function wireBillDropzone() {
    const zone = document.getElementById('bill-dropzone');
    const input = document.getElementById('bill-file-input');
    const label = document.getElementById('bill-file-label');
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
      selectedBillFile = file;
      label.textContent = `${file.name} (${formatFileSize(file.size)})`;
      document.getElementById('bill-scan-ocr-btn').disabled = false;
      document.getElementById('bill-ocr-result')?.classList.add('hidden');
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuthAndInitShell({
      activeNav: 'bills',
      title: 'Bills & Payments',
      subtitle: 'Track due dates, PDF bills with OCR extraction, and payment history',
    });
    if (!session) return;

    document.getElementById('open-add-bill-btn')?.addEventListener('click', openAddModal);
    document.getElementById('bill-form')?.addEventListener('submit', handleBillSubmit);
    document.getElementById('bill-scan-ocr-btn')?.addEventListener('click', handleBillOcrScan);
    wireBillDropzone();

    document.getElementById('bill-recurring')?.addEventListener('change', (e) => {
      document.getElementById('bill-frequency-wrap').classList.toggle('hidden', !e.target.checked);
    });

    // Status tabs
    document.querySelectorAll('#bill-status-tabs .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#bill-status-tabs .tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        activeTabStatus = btn.dataset.status || '';
        fetchBills();
      });
    });

    let searchTimer = null;
    document.getElementById('bill-search')?.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(fetchBills, 250);
    });
    ['bill-filter-category', 'bill-sort'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', fetchBills);
    });

    document.getElementById('bills-table-body')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const bill = bills.find((x) => x._id === btn.dataset.id);
      if (!bill) return;

      if (btn.dataset.action === 'pay') handleMarkPaid(bill);
      else if (btn.dataset.action === 'next-cycle') handleScheduleNextCycle(bill);
      else if (btn.dataset.action === 'view-pdf') openBillPdfModal(bill);
      else if (btn.dataset.action === 'edit') openEditModal(bill);
      else if (btn.dataset.action === 'delete') handleDeleteBill(bill);
    });

    fetchBills();
  });
})();
