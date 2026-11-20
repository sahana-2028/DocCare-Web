/**
 * DocCare Notification Centre Module (frontend/js/notifications.js)
 * Features: View all, View unread, Mark read, Mark all read, Delete,
 * Navigate to related record, Exact date/time and honest per-channel delivery tracking.
 */

(function initNotificationsPage() {
  const {
    request,
    requireAuthAndInitShell,
    updateUnreadBadges,
    escapeHtml,
    formatDateTime,
    statusBadge,
    showToast,
    showConfirm,
    renderIcons,
  } = window.DocCareAPI;

  let unreadOnly = false;
  let notifications = [];

  const RECORD_ROUTES = {
    Document: 'documents.html',
    Bill: 'bills.html',
    Warranty: 'warranties.html',
    ServiceRecord: 'services.html',
  };

  const TYPE_ICONS = {
    document_expiry: 'file-clock',
    bill_due: 'receipt',
    warranty_expiry: 'shield-alert',
    service_due: 'wrench',
    security: 'lock',
    system: 'bell',
  };

  async function fetchNotifications() {
    const list = document.getElementById('notifications-list');
    list.innerHTML = `<div class="loading-state"><span class="spinner"></span><span>Loading notifications...</span></div>`;

    try {
      const res = await request(`/notifications?unreadOnly=${unreadOnly}`);
      notifications = res.data.notifications || [];
      const unreadCount = res.data.unreadCount || 0;
      updateUnreadBadges(unreadCount);
      document.getElementById('notif-unread-pill').textContent = `${unreadCount} unread`;
      renderList();
    } catch (err) {
      list.innerHTML = `<div class="alert alert-error" style="margin:20px;">${escapeHtml(err.message)}</div>`;
    }
  }

  function renderList() {
    const list = document.getElementById('notifications-list');
    if (!notifications.length) {
      list.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon"><i data-lucide="bell-off"></i></div>
          <h4>${unreadOnly ? 'No unread notifications' : 'Your Notification Centre is empty'}</h4>
          <p>When your scheduled reminders or account security alerts trigger, they will appear here with channel delivery status.</p>
        </div>`;
      renderIcons();
      return;
    }

    list.innerHTML = notifications
      .map((n) => {
        const icon = TYPE_ICONS[n.notificationType] || 'bell';
        const relatedType = n.relatedRecord?.recordType;
        const relatedHref = relatedType && RECORD_ROUTES[relatedType] ? RECORD_ROUTES[relatedType] : null;
        const ds = n.deliveryStatus || {};

        return `
        <div class="notification-item ${n.isRead ? '' : 'unread'}">
          <div class="notification-icon"><i data-lucide="${icon}"></i></div>
          <div class="notification-body">
            <div class="notification-title">${escapeHtml(n.title)}</div>
            <div class="notification-msg">${escapeHtml(n.message)}</div>
            <div class="notification-meta">
              <span>${formatDateTime(n.createdAt)}</span>
              <span>&bull;</span>
              <span>In-App: ${statusBadge(ds.inApp?.status || 'delivered')}</span>
              ${ds.email && ds.email.status !== 'not_applicable' ? `<span>Email: ${statusBadge(ds.email.status)}</span>` : ''}
              ${ds.sms && ds.sms.status !== 'not_applicable' ? `<span>SMS: ${statusBadge(ds.sms.status)}</span>` : ''}
            </div>
          </div>
          <div class="actions-cell">
            ${relatedHref ? `<a href="${relatedHref}" class="btn btn-secondary btn-sm">Open ${escapeHtml(relatedType)}</a>` : ''}
            ${!n.isRead ? `<button type="button" class="btn btn-outline btn-sm" data-action="read" data-id="${n._id}">Mark Read</button>` : ''}
            <button type="button" class="btn btn-danger-soft btn-sm" data-action="delete" data-id="${n._id}" title="Delete">
              <i data-lucide="trash-2"></i>
            </button>
          </div>
        </div>`;
      })
      .join('');

    renderIcons();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuthAndInitShell({
      activeNav: 'notifications',
      title: 'Notification Centre',
      subtitle: 'All reminder alerts, security notices, and channel delivery statuses',
    });
    if (!session) return;

    document.querySelectorAll('#notif-tabs .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#notif-tabs .tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        unreadOnly = btn.dataset.filter === 'unread';
        fetchNotifications();
      });
    });

    document.getElementById('mark-all-read-btn')?.addEventListener('click', async () => {
      try {
        await request('/notifications/read-all', { method: 'PUT' });
        showToast('All notifications marked as read.', 'success');
        fetchNotifications();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('notifications-list')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const id = btn.dataset.id;

      if (btn.dataset.action === 'read') {
        try {
          await request(`/notifications/${id}/read`, { method: 'PUT' });
          fetchNotifications();
        } catch (err) {
          showToast(err.message, 'error');
        }
      } else if (btn.dataset.action === 'delete') {
        const ok = await showConfirm({
          title: 'Delete Notification?',
          message: 'Remove this notification from your history?',
          confirmText: 'Delete',
          danger: true,
        });
        if (!ok) return;
        try {
          await request(`/notifications/${id}`, { method: 'DELETE' });
          showToast('Notification deleted.', 'success');
          fetchNotifications();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });

    fetchNotifications();
  });
})();
