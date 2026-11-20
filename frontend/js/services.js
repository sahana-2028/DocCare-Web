/**
 * DocCare Service Record Management Module (frontend/js/services.js)
 */

(function initServicesPage() {
  const {
    request,
    uploadWithProgress,
    validatePdfFile,
    requireAuthAndInitShell,
    escapeHtml,
    formatDate,
    toInputDate,
    formatCurrency,
    showToast,
    showConfirm,
    openModal,
    closeModal,
    setButtonLoading,
    renderIcons,
  } = window.DocCareAPI;

  let records = [];
  let userWarranties = [];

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
                ? `<a href="${escapeHtml(r.attachedFile.fileUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm" title="Service Receipt PDF"><i data-lucide="file-text"></i></a>`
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

  function openAddModal() {
    document.getElementById('service-modal-title').textContent = 'Add Service Record';
    document.getElementById('service-form').reset();
    document.getElementById('service-id').value = '';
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
    document.getElementById('service-file-input').value = '';
    openModal('service-modal');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const id = document.getElementById('service-id').value;
    const file = document.getElementById('service-file-input').files?.[0] || null;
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

    const btn = document.getElementById('service-save-btn');
    setButtonLoading(btn, true, 'Saving...');

    try {
      const res = await uploadWithProgress(id ? `/service-records/${id}` : '/service-records', fd, {
        method: id ? 'PUT' : 'POST',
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

  document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuthAndInitShell({
      activeNav: 'services',
      title: 'Service Records',
      subtitle: 'Maintain complete maintenance logs & upcoming service schedules',
    });
    if (!session) return;

    document.getElementById('open-add-service-btn')?.addEventListener('click', openAddModal);
    document.getElementById('service-form')?.addEventListener('submit', handleSubmit);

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
      if (btn.dataset.action === 'edit') openEditModal(rec);
      else if (btn.dataset.action === 'delete') handleDelete(rec);
    });

    await loadWarrantyOptions();
    fetchServiceRecords();
  });
})();
