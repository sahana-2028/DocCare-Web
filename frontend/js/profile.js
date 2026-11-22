/**
 * DocCare Profile & Settings Module (frontend/js/profile.js)
 * Powers BOTH:
 *  - pages/profile.html (View profile, Edit username, Verified email/phone change, Change password)
 *  - pages/settings.html (Email/SMS/In-App toggles, Timezone, Two-Step Login, Service connection status)
 */

(function initProfileAndSettings() {
  const {
    request,
    setStoredToken,
    requireAuthAndInitShell,
    escapeHtml,
    formatDateTime,
    showToast,
    setButtonLoading,
    applyTheme,
    renderIcons,
  } = window.DocCareAPI;
  const CONFIG = window.DOCCARE_CONFIG;

  const COMMON_TIMEZONES = [
    'Asia/Kolkata',
    'UTC',
    'America/New_York',
    'America/Los_Angeles',
    'Europe/London',
    'Europe/Berlin',
    'Asia/Dubai',
    'Asia/Singapore',
    'Asia/Tokyo',
    'Australia/Sydney',
  ];

  function populateProfileUI(user) {
    const avatar = document.getElementById('profile-avatar');
    if (avatar) avatar.textContent = (user.username || 'DC').slice(0, 2).toUpperCase();

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val ?? '';
    };

    setText('profile-display-name', user.username);
    setText('profile-display-email', user.email);
    setText('profile-display-phone', user.phoneNumber);
    setText('profile-created-at', formatDateTime(user.createdAt));
    setText('profile-last-login', formatDateTime(user.security?.lastLoginAt));

    const emailBadge = document.getElementById('profile-email-badge');
    if (emailBadge) {
      emailBadge.innerHTML = user.isEmailVerified
        ? '<span class="badge badge-success">Email Verified</span>'
        : '<span class="badge badge-warning">Email Unverified</span>';
    }
    const phoneBadge = document.getElementById('profile-phone-badge');
    if (phoneBadge) {
      phoneBadge.innerHTML = user.isPhoneVerified
        ? '<span class="badge badge-success">Phone Verified</span>'
        : '<span class="badge badge-neutral">Phone Unverified</span>';
    }

    setVal('edit-username', user.username);

    const countrySelect = document.getElementById('change-phone-code');
    if (countrySelect) {
      countrySelect.innerHTML = CONFIG.COUNTRY_CODES.map(
        (c) =>
          `<option value="${escapeHtml(c.code)}" ${c.code === (user.countryCode || '+91') ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
      ).join('');
    }
  }

  function populateSettingsUI(user, serviceStatus) {
    const emailToggle = document.getElementById('pref-email');
    const inAppToggle = document.getElementById('pref-inapp');
    const twoFaToggle = document.getElementById('pref-2fa');
    const darkToggle = document.getElementById('pref-dark-mode');
    const tzSelect = document.getElementById('pref-timezone');

    if (emailToggle) emailToggle.checked = user.notificationPreferences?.email !== false;
    if (inAppToggle) inAppToggle.checked = user.notificationPreferences?.inApp !== false;
    if (twoFaToggle) twoFaToggle.checked = user.security?.twoFactorEnabled !== false;
    if (darkToggle) darkToggle.checked = user.theme === 'dark';

    if (tzSelect) {
      const list = Array.from(new Set([user.timezone || 'Asia/Kolkata', ...COMMON_TIMEZONES]));
      tzSelect.innerHTML = list
        .map((tz) => `<option value="${escapeHtml(tz)}" ${tz === user.timezone ? 'selected' : ''}>${escapeHtml(tz)}</option>`)
        .join('');
    }

    const statusPanel = document.getElementById('external-services-status');
    if (statusPanel && serviceStatus) {
      const row = (label, ok, hint) => `
        <div class="item-row">
          <div class="item-row-main">
            <div class="item-row-title">${escapeHtml(label)}</div>
            <div class="item-row-meta">${escapeHtml(ok ? 'Configured and ready' : hint)}</div>
          </div>
          <span class="badge ${ok ? 'badge-success' : 'badge-warning'}">${ok ? 'Connected' : 'Setup Needed'}</span>
        </div>`;

      statusPanel.innerHTML = `
        <div class="item-list">
          ${row('Cloudinary PDF Storage', serviceStatus.cloudinaryConfigured, 'Add CLOUDINARY_* keys to backend/.env')}
          ${row('Email Service (HTTPS / SMTP)', serviceStatus.emailConfigured, 'Add EMAIL_WEBHOOK_URL or SMTP_* keys to backend/.env')}
        </div>`;
    }
  }

  function wireProfileForms() {
    // 1. Update Username
    document.getElementById('username-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('save-username-btn');
      setButtonLoading(btn, true, 'Updating...');
      try {
        const res = await request('/profile', {
          method: 'PUT',
          body: { username: document.getElementById('edit-username').value.trim() },
        });
        populateProfileUI(res.data.user);
        showToast('Username updated successfully.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(btn, false);
      }
    });

    // 2. Request Email Change OTP
    document.getElementById('change-email-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('send-email-otp-btn');
      setButtonLoading(btn, true, 'Sending OTP...');
      try {
        const res = await request('/profile/change-email', {
          method: 'POST',
          body: { newEmail: document.getElementById('new-email-input').value.trim() },
        });
        document.getElementById('verify-email-change-box').classList.remove('hidden');
        showToast(res.message, res.data.delivery?.anyDelivered ? 'success' : 'warning', 6000);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(btn, false);
      }
    });

    document.getElementById('verify-email-change-btn')?.addEventListener('click', async () => {
      const otpInput = document.getElementById('email-change-otp');
      const otp = otpInput.value.trim();
      try {
        const res = await request('/profile/verify-email-change', { method: 'POST', body: { otp } });
        populateProfileUI(res.data.user);
        document.getElementById('verify-email-change-box').classList.add('hidden');
        otpInput.value = '';
        document.getElementById('change-email-form').reset();
        showToast(res.message, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // 3. Request Phone Change OTP (sent to current registered email)
    document.getElementById('change-phone-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('send-phone-otp-btn');
      setButtonLoading(btn, true, 'Sending OTP...');
      try {
        const res = await request('/profile/change-phone', {
          method: 'POST',
          body: {
            countryCode: document.getElementById('change-phone-code').value,
            phoneNumber: document.getElementById('new-phone-input').value.trim(),
          },
        });
        document.getElementById('verify-phone-change-box').classList.remove('hidden');
        showToast(res.message, res.data.delivery?.anyDelivered ? 'success' : 'warning', 6000);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(btn, false);
      }
    });

    document.getElementById('verify-phone-change-btn')?.addEventListener('click', async () => {
      const otpInput = document.getElementById('phone-change-otp');
      const otp = otpInput.value.trim();
      try {
        const res = await request('/profile/verify-phone-change', { method: 'POST', body: { otp } });
        populateProfileUI(res.data.user);
        document.getElementById('verify-phone-change-box').classList.add('hidden');
        otpInput.value = '';
        document.getElementById('change-phone-form').reset();
        showToast(res.message, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // 4. Change Password (Step 1: Send OTP to current registered email; Step 2: Verify OTP & save)
    document.getElementById('change-password-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = document.getElementById('current-password').value;
      const newPassword = document.getElementById('new-password').value;
      const confirmPassword = document.getElementById('confirm-new-password').value;

      if (newPassword !== confirmPassword) {
        showToast('New password and confirmation do not match.', 'error');
        return;
      }

      const btn = document.getElementById('change-password-btn');
      setButtonLoading(btn, true, 'Sending OTP...');
      try {
        const res = await request('/profile/change-password', {
          method: 'POST',
          body: { currentPassword, newPassword, confirmPassword },
        });
        document.getElementById('verify-password-change-box').classList.remove('hidden');
        showToast(res.message, res.data.delivery?.anyDelivered ? 'success' : 'warning', 6000);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(btn, false);
      }
    });

    document.getElementById('verify-password-change-btn')?.addEventListener('click', async () => {
      const otpInput = document.getElementById('password-change-otp');
      const otp = otpInput.value.trim();
      const currentPassword = document.getElementById('current-password').value;
      const newPassword = document.getElementById('new-password').value;
      const confirmPassword = document.getElementById('confirm-new-password').value;

      if (!/^\d{6}$/.test(otp)) {
        showToast('Please enter a valid 6-digit OTP.', 'error');
        return;
      }

      const btn = document.getElementById('verify-password-change-btn');
      setButtonLoading(btn, true, 'Verifying...');
      try {
        const res = await request('/profile/verify-password-change', {
          method: 'POST',
          body: { otp, currentPassword, newPassword, confirmPassword },
        });
        if (res.data?.token) setStoredToken(res.data.token);
        document.getElementById('verify-password-change-box').classList.add('hidden');
        otpInput.value = '';
        document.getElementById('change-password-form').reset();
        showToast(res.message || 'Password updated successfully.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(btn, false);
      }
    });
  }

  function wireSettingsForm() {
    // Live-preview & instant save of Dark Theme toggle
    document.getElementById('pref-dark-mode')?.addEventListener('change', async (e) => {
      const nextTheme = e.target.checked ? 'dark' : 'light';
      applyTheme(nextTheme);
      try {
        await request('/settings', {
          method: 'PUT',
          body: { theme: nextTheme },
        });
        showToast(nextTheme === 'dark' ? 'Dark theme enabled.' : 'Light theme enabled.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('settings-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('save-settings-btn');
      setButtonLoading(btn, true, 'Saving settings...');

      const selectedTheme = document.getElementById('pref-dark-mode')?.checked ? 'dark' : 'light';
      applyTheme(selectedTheme);

      try {
        const res = await request('/settings', {
          method: 'PUT',
          body: {
            notificationPreferences: {
              email: document.getElementById('pref-email').checked,
              inApp: document.getElementById('pref-inapp').checked,
            },
            timezone: document.getElementById('pref-timezone').value,
            twoFactorEnabled: document.getElementById('pref-2fa').checked,
            theme: selectedTheme,
          },
        });
        showToast('Settings saved to MongoDB successfully.', 'success');
        populateSettingsUI(res.data.user, null);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(btn, false);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const isSettingsPage = Boolean(document.getElementById('settings-form'));
    const session = await requireAuthAndInitShell({
      activeNav: isSettingsPage ? 'settings' : 'profile',
      title: isSettingsPage ? 'Settings' : 'My Profile',
      subtitle: isSettingsPage
        ? 'Notification channels, timezone, account security & service status'
        : 'Manage your username, verified email, phone number & password',
    });
    if (!session) return;

    if (isSettingsPage) {
      populateSettingsUI(session.user, session.serviceStatus);
      wireSettingsForm();
    } else {
      populateProfileUI(session.user);
      wireProfileForms();
    }
    renderIcons();
  });
})();
