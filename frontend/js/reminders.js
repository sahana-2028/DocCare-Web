/**
 * DocCare Reminders Engine UI Module (frontend/js/reminders.js)
 */

(function initRemindersPage() {
  const {
    request,
    requireAuthAndInitShell,
    escapeHtml,
    formatDateTime,
    statusBadge,
    showToast,
    showConfirm,
    openModal,
    closeModal,
    setButtonLoading,
    renderIcons,
  } = window.DocCareAPI;

  let reminders = [];

  async function fetchReminders() {
    const status = document.getElementById('rem-filter-status')?.value || '';
    const recordType = document.getElementById('rem-filter-type')?.value || '';
    const search = document.getElementById('rem-search')?.value.trim() || '';

    const params = new URLSearchParams();
    if (status) params.set('deliveryStatus', status);
    if (recordType) params.set('relatedRecordType', recordType);
    if (search) params.set('search', search);

    const tbody = document.getElementById('reminders-table-body');
    tbody.innerHTML = `<tr><td colspan="6"><div class="loading-state"><span class="spinner"></span><span>Loading reminders...</span></div></td></tr>`;

    try {
      const res = await request(`/reminders?${params.toString()}`);
      reminders = res.data.reminders || [];
      const sum = res.data.summary || {};
      document.getElementById('rem-stat-pending').textContent = sum.pending ?? 0;
      document.getElementById('rem-stat-sent').textContent = sum.sent ?? 0;
      document.getElementById('rem-stat-paused').textContent = sum.paused ?? 0;
      document.getElementById('rem-stat-failed').textContent = sum.failed ?? 0;
      renderTable();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6"><div class="alert alert-error">${escapeHtml(err.message)}</div></td></tr>`;
    }
  }

  function renderTable() {
    const tbody = document.getElementById('reminders-table-body');
    if (!reminders.length) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6">
            <div class="empty-state">
              <div class="empty-state-icon"><i data-lucide="alarm-clock"></i></div>
              <h4>No reminders found</h4>
              <p>DocCare automatically schedules reminders 10, 7, 5, 3, 2, 1 days before and on due/expiry dates, or you can add custom reminders here.</p>
              <button type="button" class="btn btn-primary" id="empty-add-rem-btn">
                <i data-lucide="plus"></i> Create Custom Reminder
              </button>
            </div>
          </td>
        </tr>`;
      renderIcons();
      document.getElementById('empty-add-rem-btn')?.addEventListener('click', openAddModal);
      return;
    }

    tbody.innerHTML = reminders
      .map(
        (r) => `
      <tr>
        <td>
          <div class="table-title">${escapeHtml(r.title)}</div>
          <div class="table-sub">${escapeHtml(r.message)}</div>
        </td>
        <td><span class="badge badge-primary">${escapeHtml(r.relatedRecordType)}</span></td>
        <td>${escapeHtml((r.reminderType || 'custom').replace(/_/g, ' '))}</td>
        <td>
          <div>${formatDateTime(r.scheduledDate)}</div>
          ${r.sentDate ? `<div class="table-sub">Sent ${formatDateTime(r.sentDate)}</div>` : ''}
        </td>
        <td>
          ${statusBadge(r.deliveryStatus)}
          ${r.failureReason ? `<div class="table-sub" style="color:var(--error);">${escapeHtml(r.failureReason)}</div>` : ''}
        </td>
        <td>
          <div class="actions-cell">
            ${
              r.deliveryStatus === 'pending'
                ? `<button type="button" class="btn btn-warning btn-sm" data-action="pause" data-id="${r._id}">Pause</button>`
                : r.deliveryStatus === 'paused'
                  ? `<button type="button" class="btn btn-secondary btn-sm" data-action="resume" data-id="${r._id}">Resume</button>`
                  : ''
            }
            <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete" data-id="${r._id}" title="Delete">
              <i data-lucide="trash-2"></i>
            </button>
          </div>
        </td>
      </tr>`
      )
      .join('');

    renderIcons();
  }

  function openAddModal() {
    document.getElementById('reminder-form').reset();
    openModal('reminder-modal');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const btn = document.getElementById('rem-save-btn');
    setButtonLoading(btn, true, 'Scheduling...');

    try {
      const res = await request('/reminders', {
        method: 'POST',
        body: {
          title: document.getElementById('rem-title').value.trim(),
          message: document.getElementById('rem-message').value.trim(),
          scheduledDate: document.getElementById('rem-scheduled-date').value,
          notificationChannel: document.getElementById('rem-channel').value,
          relatedRecordType: 'Custom',
          reminderType: 'custom',
        },
      });
      showToast(res.message, 'success');
      closeModal('reminder-modal');
      fetchReminders();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  }

  async function handleProcessDueNow() {
    const btn = document.getElementById('process-due-btn');
    setButtonLoading(btn, true, 'Checking due reminders...');
    try {
      const res = await request('/reminders/process-due', { method: 'POST' });
      const s = res.data.reminderSummary;
      showToast(
        `Checked ${s.checked} due reminder(s): ${s.sent} sent, ${s.failed} failed, ${s.paused} paused, ${s.cancelled} cancelled.`,
        s.failed > 0 ? 'warning' : 'success',
        5500
      );
      fetchReminders();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuthAndInitShell({
      activeNav: 'reminders',
      title: 'Reminder Engine',
      subtitle: 'Persistent MongoDB-scheduled alerts (10, 7, 5, 3, 2, 1 & 0 days before due dates)',
    });
    if (!session) return;

    document.getElementById('open-add-rem-btn')?.addEventListener('click', openAddModal);
    document.getElementById('process-due-btn')?.addEventListener('click', handleProcessDueNow);
    document.getElementById('reminder-form')?.addEventListener('submit', handleSubmit);

    let timer = null;
    document.getElementById('rem-search')?.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(fetchReminders, 250);
    });
    ['rem-filter-status', 'rem-filter-type'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', fetchReminders);
    });

    document.getElementById('reminders-table-body')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const id = btn.dataset.id;
      const action = btn.dataset.action;

      if (action === 'pause' || action === 'resume') {
        try {
          await request(`/reminders/${id}`, {
            method: 'PUT',
            body: { deliveryStatus: action === 'pause' ? 'paused' : 'pending' },
          });
          showToast(`Reminder ${action === 'pause' ? 'paused' : 'resumed'}.`, 'success');
          fetchReminders();
        } catch (err) {
          showToast(err.message, 'error');
        }
      } else if (action === 'delete') {
        const ok = await showConfirm({
          title: 'Delete Reminder?',
          message: 'Remove this scheduled reminder permanently?',
          confirmText: 'Delete',
          danger: true,
        });
        if (!ok) return;
        try {
          await request(`/reminders/${id}`, { method: 'DELETE' });
          showToast('Reminder deleted.', 'success');
          fetchReminders();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });

    fetchReminders();
  });
})();
