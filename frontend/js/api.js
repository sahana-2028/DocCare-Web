/**
 * DocCare Shared API Client & UI Utilities (frontend/js/api.js)
 *
 * Handles:
 *  - Fetch API requests with credentials ('include' for HttpOnly cookies)
 *  - Optional Bearer token header fallback
 *  - XMLHttpRequest PDF uploads with live progress percentage
 *  - Shared SaaS Sidebar, Topbar, Global Search, Toasts & Confirm Modals
 *  - Formatting and HTML escaping helpers
 */

(function initDocCareApi(global) {
  const API_BASE = () => global.DOCCARE_CONFIG.API_BASE_URL;
  const TOKEN_KEY = 'doccare_fallback_token';

  function getStoredToken() {
    try {
      return sessionStorage.getItem(TOKEN_KEY) || '';
    } catch {
      return '';
    }
  }

  function setStoredToken(token) {
    try {
      if (token) sessionStorage.setItem(TOKEN_KEY, token);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore storage errors
    }
  }

  function clearSession() {
    setStoredToken('');
  }

  /**
   * Builds an authenticated same-origin PDF viewer/download URL routed through
   * GET /api/files/:recordType/:id so PDFs always render cleanly inline in the browser.
   */
  function buildFileViewUrl(recordType, recordId, { download = false, version = '', versionIndex = null } = {}) {
    const q = new URLSearchParams();
    if (download) q.set('download', '1');
    if (version) q.set('version', version);
    if (versionIndex !== null && versionIndex !== undefined) q.set('versionIndex', String(versionIndex));
    const token = getStoredToken();
    if (token) q.set('token', token);
    const qs = q.toString();
    return `${API_BASE()}/files/${encodeURIComponent(recordType)}/${encodeURIComponent(recordId)}${qs ? `?${qs}` : ''}`;
  }

  /**
   * Standard Fetch API wrapper returning parsed JSON or throwing a structured Error.
   */
  async function request(endpoint, { method = 'GET', body = null, headers = {}, auth = true } = {}) {
    const url = endpoint.startsWith('http') ? endpoint : `${API_BASE()}${endpoint}`;
    const reqHeaders = { ...headers };

    const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
    if (!isFormData && body !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }

    const token = getStoredToken();
    if (auth && token && !reqHeaders.Authorization) {
      reqHeaders.Authorization = `Bearer ${token}`;
    }

    let response;
    try {
      response = await fetch(url, {
        method,
        headers: reqHeaders,
        credentials: 'include', // Sends HttpOnly JWT cookie automatically
        body: body === null ? undefined : isFormData ? body : JSON.stringify(body),
      });
    } catch (networkErr) {
      const err = new Error(
        `Unable to reach the DocCare backend (${API_BASE()}). Make sure the backend server is running.`
      );
      err.code = 'NETWORK_ERROR';
      throw err;
    }

    const payload = await response.json().catch(() => ({
      success: false,
      message: `Server returned HTTP ${response.status}`,
    }));

    if (!response.ok || payload.success === false) {
      const err = new Error(payload.message || `Request failed (${response.status})`);
      err.statusCode = response.status;
      err.code = payload.code || 'API_ERROR';
      err.details = payload.details || null;
      throw err;
    }

    return payload;
  }

  /**
   * Uploads FormData using XMLHttpRequest so we can display real upload progress (0% - 100%)
   * for large PDF files up to 200 MB.
   */
  function uploadWithProgress(endpoint, formData, { method = 'POST', onProgress = null } = {}) {
    return new Promise((resolve, reject) => {
      const url = endpoint.startsWith('http') ? endpoint : `${API_BASE()}${endpoint}`;
      const xhr = new XMLHttpRequest();
      xhr.open(method, url, true);
      xhr.withCredentials = true;

      const token = getStoredToken();
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }

      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable && typeof onProgress === 'function') {
          const percent = Math.round((event.loaded / event.total) * 100);
          onProgress(percent, event.loaded, event.total);
        }
      });

      xhr.addEventListener('load', () => {
        let payload = {};
        try {
          payload = JSON.parse(xhr.responseText || '{}');
        } catch {
          payload = { success: false, message: `Server returned HTTP ${xhr.status}` };
        }

        if (xhr.status >= 200 && xhr.status < 300 && payload.success !== false) {
          resolve(payload);
        } else {
          const err = new Error(payload.message || `Upload failed (HTTP ${xhr.status})`);
          err.statusCode = xhr.status;
          err.code = payload.code || 'UPLOAD_FAILED';
          err.details = payload.details || null;
          reject(err);
        }
      });

      xhr.addEventListener('error', () => {
        reject(new Error('Network error while uploading PDF. Please check your connection and try again.'));
      });

      xhr.send(formData);
    });
  }

  /**
   * Client-side PDF validation (PDF only, maximum 200 MB).
   */
  function validatePdfFile(file) {
    if (!file) return { valid: false, message: 'Please choose a PDF file.' };
    const isPdfExt = file.name.toLowerCase().endsWith('.pdf');
    const isPdfMime = file.type === 'application/pdf' || file.type === '';
    if (!isPdfExt || !isPdfMime) {
      return { valid: false, message: 'Only PDF files (.pdf) are allowed.' };
    }
    if (file.size > global.DOCCARE_CONFIG.MAX_PDF_SIZE_BYTES) {
      return {
        valid: false,
        message: `File is too large (${formatFileSize(file.size)}). Maximum allowed size is 200 MB.`,
      };
    }
    return { valid: true };
  }

  /* ========================================================================
     Formatting & Security Helpers
     ======================================================================== */
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(dateVal) {
    if (!dateVal) return '—';
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function formatDateTime(dateVal) {
    if (!dateVal) return '—';
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function toInputDate(dateVal) {
    if (!dateVal) return '';
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  }

  function formatCurrency(amount, currency = 'INR') {
    const num = Number(amount || 0);
    try {
      return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: currency || 'INR',
        maximumFractionDigits: 2,
      }).format(num);
    } catch {
      return `${currency || 'INR'} ${num.toFixed(2)}`;
    }
  }

  function formatFileSize(bytes) {
    const n = Number(bytes || 0);
    if (n === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return `${(n / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function statusBadge(status) {
    const map = {
      Active: 'badge-success',
      Paid: 'badge-success',
      sent: 'badge-success',
      delivered: 'badge-success',
      'Under Updation': 'badge-warning',
      Pending: 'badge-warning',
      pending: 'badge-warning',
      paused: 'badge-warning',
      not_configured: 'badge-neutral',
      disabled: 'badge-neutral',
      Expired: 'badge-error',
      Overdue: 'badge-error',
      failed: 'badge-error',
      Claimed: 'badge-info',
      Archived: 'badge-neutral',
      cancelled: 'badge-neutral',
    };
    const cls = map[status] || 'badge-primary';
    return `<span class="badge ${cls}">${escapeHtml(status)}</span>`;
  }

  function renderIcons() {
    if (global.lucide && typeof global.lucide.createIcons === 'function') {
      global.lucide.createIcons();
    }
  }

  /* ========================================================================
     Toasts & Confirmation Dialogs
     ======================================================================== */
  function ensureToastContainer() {
    let container = document.getElementById('doccare-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'doccare-toast-container';
      container.className = 'toast-container';
      document.body.appendChild(container);
    }
    return container;
  }

  function showToast(message, type = 'info', durationMs = 4200) {
    const container = ensureToastContainer();
    const icons = {
      success: 'check-circle-2',
      error: 'alert-circle',
      warning: 'alert-triangle',
      info: 'info',
    };
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.innerHTML = `
      <i data-lucide="${icons[type] || 'info'}" style="width:18px;height:18px;flex-shrink:0;margin-top:2px;"></i>
      <div style="flex:1;">${escapeHtml(message)}</div>
    `;
    container.appendChild(toast);
    renderIcons();

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(20px)';
      toast.style.transition = 'all 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, durationMs);
  }

  function showConfirm({ title = 'Confirm Action', message = 'Are you sure?', confirmText = 'Confirm', danger = false }) {
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop open';
      backdrop.innerHTML = `
        <div class="modal modal-sm" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h3>${escapeHtml(title)}</h3>
            <button type="button" class="modal-close" data-action="cancel" aria-label="Close">
              <i data-lucide="x"></i>
            </button>
          </div>
          <div class="modal-body">
            <p style="color:var(--text-secondary);font-size:0.93rem;">${escapeHtml(message)}</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" data-action="cancel">Cancel</button>
            <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm">
              ${escapeHtml(confirmText)}
            </button>
          </div>
        </div>
      `;
      document.body.appendChild(backdrop);
      renderIcons();

      function cleanup(result) {
        backdrop.classList.remove('open');
        setTimeout(() => backdrop.remove(), 180);
        resolve(result);
      }

      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) cleanup(false);
        const btn = e.target.closest('[data-action]');
        if (!btn) return;
        cleanup(btn.dataset.action === 'confirm');
      });
    });
  }

  function openModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.add('open');
  }

  function closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.remove('open');
  }

  function setButtonLoading(button, isLoading, loadingText = 'Please wait...') {
    if (!button) return;
    if (isLoading) {
      button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.innerHTML = `<span class="spinner spinner-white" style="width:16px;height:16px;border-width:2px;"></span> ${escapeHtml(loadingText)}`;
    } else {
      button.disabled = false;
      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
      }
      renderIcons();
    }
  }

  function applyTheme(theme) {
    const normalized = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', normalized);
    try {
      global.localStorage.setItem('doccare_theme', normalized);
    } catch {
      // ignore storage errors
    }
    return normalized;
  }

  function getCurrentTheme() {
    try {
      const attr = document.documentElement.getAttribute('data-theme');
      if (attr === 'dark' || attr === 'light') return attr;
      return global.localStorage.getItem('doccare_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  }

  /* ========================================================================
     Authenticated App Shell (Sidebar, Topbar, Global Search, Logout)
     ======================================================================== */
  async function requireAuthAndInitShell({ activeNav, title, subtitle }) {
    let profileRes;
    try {
      profileRes = await request('/profile');
    } catch (err) {
      clearSession();
      global.location.href = 'login.html';
      return null;
    }

    const user = profileRes.data.user;
    const serviceStatus = profileRes.data.serviceStatus;

    // Sync user's saved theme preference (Dark / Light) across all pages
    if (user.theme === 'dark' || user.theme === 'light') {
      applyTheme(user.theme);
    }

    // Fetch unread notification count asynchronously for sidebar/topbar badges
    let unreadCount = 0;
    try {
      const notifRes = await request('/notifications?unreadOnly=true&limit=1');
      unreadCount = notifRes.data.unreadCount || 0;
    } catch {
      unreadCount = 0;
    }

    const navItems = [
      { id: 'dashboard', label: 'Dashboard', href: 'dashboard.html', icon: 'layout-dashboard', section: 'Workspace' },
      { id: 'documents', label: 'Documents', href: 'documents.html', icon: 'file-text', section: 'Workspace' },
      { id: 'emergency', label: 'Emergency Vault', href: 'emergency.html', icon: 'shield-alert', section: 'Workspace' },
      { id: 'bills', label: 'Bills', href: 'bills.html', icon: 'receipt', section: 'Workspace' },
      { id: 'warranties', label: 'Warranties', href: 'warranties.html', icon: 'shield-check', section: 'Workspace' },
      { id: 'services', label: 'Service Records', href: 'services.html', icon: 'wrench', section: 'Workspace' },
      { id: 'reminders', label: 'Reminders', href: 'reminders.html', icon: 'alarm-clock', section: 'Automation' },
      { id: 'notifications', label: 'Notifications', href: 'notifications.html', icon: 'bell', section: 'Automation', badge: unreadCount },
      { id: 'profile', label: 'Profile', href: 'profile.html', icon: 'user', section: 'Account' },
      { id: 'settings', label: 'Settings', href: 'settings.html', icon: 'settings', section: 'Account' },
    ];

    const initials = (user.username || 'DC').slice(0, 2).toUpperCase();

    let navHtml = '';
    let lastSection = '';
    for (const item of navItems) {
      if (item.section !== lastSection) {
        navHtml += `<div class="nav-section-label">${item.section}</div>`;
        lastSection = item.section;
      }
      const badgeHtml = item.badge > 0 ? `<span class="nav-badge" id="sidebar-unread-badge">${item.badge}</span>` : '';
      navHtml += `
        <a href="${item.href}" class="nav-link ${item.id === activeNav ? 'active' : ''}">
          <i data-lucide="${item.icon}"></i>
          <span>${item.label}</span>
          ${badgeHtml}
        </a>
      `;
    }

    const sidebarMount = document.getElementById('app-sidebar');
    if (sidebarMount) {
      sidebarMount.innerHTML = `
        <div class="sidebar-header">
          <a href="dashboard.html" class="brand-mark">
            <span class="brand-icon"><i data-lucide="file-check-2"></i></span>
            <span>DocCare</span>
          </a>
        </div>
        <nav class="sidebar-nav">${navHtml}</nav>
        <div class="sidebar-footer">
          <div class="sidebar-user-card">
            <div class="user-avatar">${escapeHtml(initials)}</div>
            <div class="sidebar-user-meta">
              <div class="sidebar-user-name">${escapeHtml(user.username)}</div>
              <div class="sidebar-user-email">${escapeHtml(user.email)}</div>
            </div>
          </div>
          <button type="button" class="btn btn-outline btn-block btn-sm" id="logout-btn">
            <i data-lucide="log-out"></i> Logout
          </button>
        </div>
      `;
    }

    const topbarMount = document.getElementById('app-topbar');
    if (topbarMount) {
      topbarMount.innerHTML = `
        <div class="topbar-left">
          <button type="button" class="mobile-menu-btn" id="mobile-menu-toggle" aria-label="Open menu">
            <i data-lucide="menu"></i>
          </button>
          <div class="page-title-group">
            <h1>${escapeHtml(title)}</h1>
            ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}
          </div>
        </div>
        <div class="topbar-right">
          <div class="global-search-wrapper">
            <i data-lucide="search" class="global-search-icon"></i>
            <input type="search" id="global-search-input" class="global-search-input" placeholder="Search docs, bills, warranties..." autocomplete="off">
            <div id="global-search-dropdown" class="search-results-dropdown hidden"></div>
          </div>
          <a href="notifications.html" class="icon-bell-btn" aria-label="Notifications">
            <i data-lucide="bell"></i>
            ${unreadCount > 0 ? `<span class="bell-dot" id="topbar-unread-badge">${unreadCount}</span>` : ''}
          </a>
        </div>
      `;
    }

    // Mobile sidebar toggle
    const sidebarEl = document.getElementById('app-sidebar');
    const overlayEl = document.getElementById('sidebar-overlay');
    const toggleBtn = document.getElementById('mobile-menu-toggle');

    function closeMobileMenu() {
      sidebarEl?.classList.remove('open');
      overlayEl?.classList.remove('open');
    }

    toggleBtn?.addEventListener('click', () => {
      sidebarEl?.classList.toggle('open');
      overlayEl?.classList.toggle('open');
    });
    overlayEl?.addEventListener('click', closeMobileMenu);

    // Logout handler
    document.getElementById('logout-btn')?.addEventListener('click', async () => {
      try {
        await request('/logout', { method: 'POST' });
      } catch {
        // proceed even if network error
      }
      clearSession();
      showToast('Logged out successfully.', 'success');
      setTimeout(() => {
        global.location.href = 'login.html';
      }, 300);
    });

    // Global Search handler
    initGlobalSearch();

    // Modal backdrop close on click outside & close buttons
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.remove('open');
      });
    });
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    renderIcons();
    return { user, serviceStatus, unreadCount };
  }

  function initGlobalSearch() {
    const input = document.getElementById('global-search-input');
    const dropdown = document.getElementById('global-search-dropdown');
    if (!input || !dropdown) return;

    let timer = null;

    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) {
        dropdown.classList.add('hidden');
        dropdown.innerHTML = '';
        return;
      }

      timer = setTimeout(async () => {
        try {
          const res = await request(`/search?q=${encodeURIComponent(q)}`);
          const d = res.data;
          if (!d.totalResults) {
            dropdown.innerHTML = `<div style="padding:14px;text-align:center;color:var(--text-secondary);font-size:0.85rem;">No records found for "${escapeHtml(q)}"</div>`;
            dropdown.classList.remove('hidden');
            return;
          }

          let html = '';
          const renderGroup = (label, items, href, nameKey, subKey) => {
            if (!items || !items.length) return;
            html += `<div class="search-result-group-title">${label}</div>`;
            items.slice(0, 4).forEach((item) => {
              html += `
                <a class="search-result-item" href="${href}?highlight=${encodeURIComponent(item._id)}">
                  <span><strong>${escapeHtml(item[nameKey])}</strong></span>
                  <span class="badge badge-neutral">${escapeHtml(item[subKey] || '')}</span>
                </a>`;
            });
          };

          renderGroup('Documents', d.documents, 'documents.html', 'documentName', 'category');
          renderGroup('Bills', d.bills, 'bills.html', 'billName', 'paymentStatus');
          renderGroup('Warranties', d.warranties, 'warranties.html', 'productName', 'status');
          renderGroup('Service Records', d.serviceRecords, 'services.html', 'productName', 'serviceCentre');

          dropdown.innerHTML = html;
          dropdown.classList.remove('hidden');
        } catch {
          dropdown.classList.add('hidden');
        }
      }, 280);
    });

    document.addEventListener('click', (e) => {
      if (!input.contains(e.target) && !dropdown.contains(e.target)) {
        dropdown.classList.add('hidden');
      }
    });
  }

  function updateUnreadBadges(count) {
    const sidebarBadge = document.getElementById('sidebar-unread-badge');
    const topbarBadge = document.getElementById('topbar-unread-badge');
    if (sidebarBadge) {
      if (count > 0) sidebarBadge.textContent = count;
      else sidebarBadge.remove();
    }
    if (topbarBadge) {
      if (count > 0) topbarBadge.textContent = count;
      else topbarBadge.remove();
    }
  }

  global.DocCareAPI = {
    request,
    uploadWithProgress,
    validatePdfFile,
    setStoredToken,
    getStoredToken,
    clearSession,
    buildFileViewUrl,
    escapeHtml,
    formatDate,
    formatDateTime,
    toInputDate,
    formatCurrency,
    formatFileSize,
    statusBadge,
    renderIcons,
    showToast,
    showConfirm,
    openModal,
    closeModal,
    setButtonLoading,
    applyTheme,
    getCurrentTheme,
    requireAuthAndInitShell,
    updateUnreadBadges,
  };
})(window);
