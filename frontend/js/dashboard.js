/**
 * DocCare Dashboard Module – Direction C (Apple Wallet Bento)
 * Fetches real user data from GET /api/dashboard.
 */

(function initDashboardPage() {
  const {
    request,
    requireAuthAndInitShell,
    escapeHtml,
    formatDate,
    formatDateTime,
    formatCurrency,
    statusBadge,
    showToast,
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

  async function loadDashboard() {
    const res = await request('/dashboard');
    const {
      stats,
      upcomingExpirations,
      pendingPayments,
      recentDocuments,
      upcomingReminders,
      recentNotifications,
    } = res.data;

    // 1. Render 4 Vibrant Apple Bento Stat Tiles
    const statsGrid = document.getElementById('dashboard-stats');
    statsGrid.innerHTML = `
      <a href="documents.html" class="bento-tile tile-blue">
        <div class="bento-tile-icon"><i data-lucide="file-text"></i></div>
        <div>
          <div class="bento-tile-label">Documents</div>
          <div class="bento-tile-value">${stats.totalDocuments}</div>
          <div class="bento-tile-sub">${stats.underUpdationCount} Under Updation</div>
        </div>
      </a>

      <a href="bills.html" class="bento-tile tile-green">
        <div class="bento-tile-icon"><i data-lucide="receipt"></i></div>
        <div>
          <div class="bento-tile-label">Bills</div>
          <div class="bento-tile-value">${stats.totalBills}</div>
          <div class="bento-tile-sub">${stats.pendingPaymentsCount} pending (${escapeHtml(formatCurrency(stats.pendingPaymentsTotal))})</div>
        </div>
      </a>

      <a href="warranties.html" class="bento-tile tile-orange">
        <div class="bento-tile-icon"><i data-lucide="shield-check"></i></div>
        <div>
          <div class="bento-tile-label">Warranties</div>
          <div class="bento-tile-value">${stats.totalWarranties}</div>
          <div class="bento-tile-sub">${stats.totalServiceRecords} service record(s)</div>
        </div>
      </a>

      <a href="reminders.html" class="bento-tile tile-coral">
        <div class="bento-tile-icon"><i data-lucide="alarm-clock"></i></div>
        <div>
          <div class="bento-tile-label">Expiring &amp; Due</div>
          <div class="bento-tile-value">${stats.upcomingExpirationsCount + stats.overdueBillsCount}</div>
          <div class="bento-tile-sub">${stats.upcomingExpirationsCount} expiring &bull; ${stats.overdueBillsCount} overdue</div>
        </div>
      </a>
    `;

    // 1b. Update Emergency Vault Dashboard Section
    const emBadge = document.getElementById('dash-emergency-status-badge');
    const emSummary = document.getElementById('dash-emergency-summary');
    const emCount = stats.emergencyDocumentsCount || 0;
    if (emBadge) {
      if (stats.emergencyShareActive) {
        emBadge.className = 'badge badge-success';
        emBadge.textContent = `PIN Protected • ${emCount} Doc(s)`;
      } else {
        emBadge.className = 'badge badge-warning';
        emBadge.textContent = `Not Shared Yet • ${emCount} Doc(s)`;
      }
    }
    if (emSummary) {
      emSummary.textContent = stats.emergencyShareActive
        ? `Active secure link shared with ${stats.emergencyTrustedEmail || 'your trusted contact'}. ${emCount} pinned emergency document(s) stay up to date automatically.`
        : `${emCount} document(s) pinned to Emergency Vault. Set a secret Family PIN and email a secure link to your trusted family member.`;
    }

    // 2. Vault Highlights (Visual Apple-Wallet Cards for Recent Documents + top Pending Bill)
    const recentDocsContainer = document.getElementById('recent-documents-list');
    if (!recentDocuments.length && !pendingPayments.length) {
      recentDocsContainer.innerHTML = `
        <div class="empty-state" style="padding:32px 16px;">
          <div class="empty-state-icon"><i data-lucide="folder-plus"></i></div>
          <h4>Your Vault is ready</h4>
          <p>Upload your first PDF document or add a bill to see visual wallet cards right here.</p>
          <a href="documents.html" class="btn btn-primary btn-sm"><i data-lucide="upload"></i> Upload Document</a>
        </div>`;
    } else {
      const docCardsHtml = recentDocuments
        .slice(0, 4)
        .map((d) => {
          const catCls = CAT_CLASS[d.category] || 'cat-others';
          const catIco = CAT_ICON[d.category] || 'file-text';
          return `
            <a href="documents.html" class="vault-doc-card" style="color:inherit;">
              <div class="vault-doc-cover ${catCls}">
                <div class="vault-doc-cover-top">
                  <span class="vault-doc-cat-pill">${escapeHtml(d.category)}</span>
                  <i data-lucide="${catIco}" style="width:18px;height:18px;opacity:0.9;"></i>
                </div>
                <div class="vault-doc-title">${escapeHtml(d.documentName)}</div>
              </div>
              <div class="vault-doc-body" style="padding:12px 14px;">
                <div class="vault-doc-meta">
                  <span>${d.expiryDate ? `Exp: ${formatDate(d.expiryDate)}` : 'No expiry'}</span>
                  ${statusBadge(d.status)}
                </div>
              </div>
            </a>`;
        })
        .join('');

      const billCardsHtml = pendingPayments
        .slice(0, Math.max(0, 4 - Math.min(recentDocuments.length, 3)))
        .map(
          (b) => `
          <a href="bills.html" class="vault-bill-mini" style="color:inherit;">
            <div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                <span style="font-weight:700;font-size:0.95rem;">${escapeHtml(b.billName)}</span>
                ${statusBadge(b.paymentStatus)}
              </div>
              <div style="font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(b.category)} &bull; Due ${formatDate(b.dueDate)}</div>
            </div>
            <div style="display:flex;align-items:baseline;justify-content:space-between;border-top:1px dashed var(--border);padding-top:10px;">
              <span style="font-size:0.76rem;color:var(--text-muted);">${b.recurrence?.isRecurring ? escapeHtml(b.recurrence.frequency) : 'One-time'}</span>
              <strong style="font-size:1.12rem;font-variant-numeric:tabular-nums;">${escapeHtml(formatCurrency(b.amount, b.currency))}</strong>
            </div>
          </a>`
        )
        .join('');

      recentDocsContainer.innerHTML = `<div class="vault-cards-grid">${docCardsHtml}${billCardsHtml}</div>`;
    }

    // 3. Upcoming Color-Dot Timeline (Combined Expirations + Due Bills)
    const upcomingFeed = [
      ...upcomingExpirations.map((item) => ({
        title: item.title,
        subtitle: item.daysLeft === 0 ? `${item.recordType} expires today` : `${item.recordType} expires in ${item.daysLeft} day(s)`,
        date: item.expiryDate,
        href: item.recordType === 'Document' ? 'documents.html' : 'warranties.html',
        dot: item.daysLeft <= 3 ? 'red' : item.daysLeft <= 7 ? 'amber' : 'blue',
      })),
      ...pendingPayments.slice(0, 5).map((b) => ({
        title: b.billName,
        subtitle: `${b.paymentStatus} • ${formatCurrency(b.amount, b.currency)} • Due ${formatDate(b.dueDate)}`,
        date: b.dueDate,
        href: 'bills.html',
        dot: b.paymentStatus === 'Overdue' ? 'red' : 'green',
      })),
    ]
      .sort((a, b) => new Date(a.date) - new Date(b.date))
      .slice(0, 6);

    const expContainer = document.getElementById('upcoming-expirations-list');
    if (!upcomingFeed.length) {
      expContainer.innerHTML = `
        <div class="empty-state" style="padding:28px 12px;">
          <p>All clear! No urgent expirations or pending bills right now.</p>
        </div>`;
    } else {
      expContainer.innerHTML = `<div class="upcoming-dot-list">${upcomingFeed
        .map(
          (u) => `
          <a href="${u.href}" class="upcoming-dot-item" style="color:inherit;">
            <span class="status-dot ${u.dot}"></span>
            <div style="min-width:0;flex:1;">
              <div class="item-row-title">${escapeHtml(u.title)}</div>
              <div class="item-row-meta">${escapeHtml(u.subtitle)}</div>
            </div>
          </a>`
        )
        .join('')}</div>`;
    }

    // 4. Pending Payments List
    const billsContainer = document.getElementById('pending-payments-list');
    if (!pendingPayments.length) {
      billsContainer.innerHTML = `
        <div class="empty-state" style="padding:26px 14px;">
          <p>All caught up! You have no pending or overdue bills.</p>
        </div>`;
    } else {
      billsContainer.innerHTML = `<div class="item-list">${pendingPayments
        .map(
          (b) => `
          <div class="item-row">
            <div class="item-row-main">
              <a href="bills.html" class="item-row-title">${escapeHtml(b.billName)}</a>
              <div class="item-row-meta">${escapeHtml(b.category)} &bull; Due ${formatDate(b.dueDate)}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-weight:700;font-size:0.93rem;font-variant-numeric:tabular-nums;">${escapeHtml(formatCurrency(b.amount, b.currency))}</div>
              ${statusBadge(b.paymentStatus)}
            </div>
          </div>`
        )
        .join('')}</div>`;
    }

    // 5. Upcoming Reminders List
    const remContainer = document.getElementById('upcoming-reminders-list');
    if (!upcomingReminders.length) {
      remContainer.innerHTML = `
        <div class="empty-state" style="padding:26px 14px;">
          <p>No upcoming reminders scheduled yet. Add documents, bills, or warranties with due dates.</p>
        </div>`;
    } else {
      remContainer.innerHTML = `<div class="item-list">${upcomingReminders
        .map(
          (r) => `
          <div class="item-row">
            <div class="item-row-main">
              <a href="reminders.html" class="item-row-title">${escapeHtml(r.title)}</a>
              <div class="item-row-meta">${escapeHtml(r.relatedRecordType)} &bull; ${formatDateTime(r.scheduledDate)}</div>
            </div>
            ${statusBadge(r.deliveryStatus)}
          </div>`
        )
        .join('')}</div>`;
    }

    // 6. Recent Notifications List
    const notifContainer = document.getElementById('recent-notifications-list');
    if (!recentNotifications.length) {
      notifContainer.innerHTML = `
        <div class="empty-state" style="padding:26px 14px;">
          <p>No notifications yet. Alerts will appear here automatically as reminders fire.</p>
        </div>`;
    } else {
      notifContainer.innerHTML = `<div class="item-list">${recentNotifications
        .map(
          (n) => `
          <div class="item-row">
            <div class="item-row-main">
              <a href="notifications.html" class="item-row-title">${escapeHtml(n.title)}</a>
              <div class="item-row-meta">${escapeHtml(n.message)}</div>
              <div class="item-row-meta" style="margin-top:3px;">${formatDateTime(n.createdAt)}</div>
            </div>
            ${n.isRead ? '<span class="badge badge-neutral">Read</span>' : '<span class="badge badge-primary">Unread</span>'}
          </div>`
        )
        .join('')}</div>`;
    }

    renderIcons();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const session = await requireAuthAndInitShell({
      activeNav: 'dashboard',
      title: 'Overview',
      subtitle: 'Personal Document, Bill & Warranty Vault',
    });
    if (!session) return;

    const greeting = document.getElementById('dashboard-welcome');
    if (greeting) {
      greeting.textContent = `Welcome back, ${session.user.username}`;
    }

    try {
      await loadDashboard();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
})();
