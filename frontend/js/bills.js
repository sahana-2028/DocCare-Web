/**
 * DocCare Bill Management Module (frontend/js/bills.js)
 * Features: Add, View, Edit, Delete, Mark Paid (with recurring next-cycle creation),
 * Pending / Paid / Overdue tabs, Search, Filter, Sort, Optional PDF attachment.
 */

(function initBillsPage() {
  const {
    request,
    uploadWithProgress,
    validatePdfFile,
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
                : ''
            }
            ${
              b.attachedFile?.fileUrl
                ? `<a href="${escapeHtml(b.attachedFile.fileUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm" title="Open Bill PDF"><i data-lucide="file-text"></i></a>`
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

  function openAddModal() {
    document.getElementById('bill-modal-title').textContent = 'Add New Bill';
    document.getElementById('bill-form').reset();
    document.getElementById('bill-id').value = '';
    document.getElementById('bill-frequency-wrap').classList.add('hidden');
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
    document.getElementById('bill-file-input').value = '';
    openModal('bill-modal');
  }

  async function handleBillSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('bill-id').value;
    const file = document.getElementById('bill-file-input').files?.[0] || null;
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

    const saveBtn = document.getElementById('bill-save-btn');
    setButtonLoading(saveBtn, true, 'Saving bill...');

    try {
      const endpoint = id ? `/bills/${id}` : '/bills';
      const method = id ? 'PUT' : 'POST';
      const res = await uploadWithProgress(endpoint, fd, { method });
      showToast(res.message, 'success');
      closeModal('bill-modal');
      fetchBills();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(saveBtn, false);
    }
  }

  async function handleMarkPaid(b) {
    const msg = b.recurrence?.isRecurring
      ? `Mark "${b.billName}" (${formatCurrency(b.amount, b.currency)}) as Paid? Its reminders will stop and the next ${b.recurrence.frequency} bill cycle will be automatically scheduled.`
      : `Mark "${b.billName}" (${formatCurrency(b.amount, b.currency)}) as Paid? Pending reminders for this bill will be cancelled.`;

    const ok = await showConfirm({
      title: 'Confirm Bill Payment',
      message: msg,
      confirmText: 'Mark as Paid',
    });
    if (!ok) return;

    try {
      const res = await request(`/bills/${b._id}/pay`, { method: 'PUT', body: {} });
      showToast(res.message, 'success', 5000);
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

  document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuthAndInitShell({
      activeNav: 'bills',
      title: 'Bills & Payments',
      subtitle: 'Track due dates, recurring bills, and payment history',
    });
    if (!session) return;

    document.getElementById('open-add-bill-btn')?.addEventListener('click', openAddModal);
    document.getElementById('bill-form')?.addEventListener('submit', handleBillSubmit);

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
      else if (btn.dataset.action === 'edit') openEditModal(bill);
      else if (btn.dataset.action === 'delete') handleDeleteBill(bill);
    });

    fetchBills();
  });
})();
