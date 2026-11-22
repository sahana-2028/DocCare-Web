/**
 * DocCare Authentication Module (frontend/js/auth.js)
 * Powers: index.html, register.html, login.html, verify-otp.html, forgot-password.html, reset-password.html
 * Includes interactive 6-box Apple-style OTP digit input with auto-advance, backspace & paste support.
 */

(function initDocCareAuth() {
  const { request, setStoredToken, showToast, setButtonLoading, escapeHtml, renderIcons } = window.DocCareAPI;
  const CONFIG = window.DOCCARE_CONFIG;

  /**
   * 3-Level Password Strength Evaluator: Very Weak | Medium | Strong
   */
  function evaluatePasswordStrength(password) {
    if (!password) return { level: 'Very Weak', css: 'level-weak' };
    const checks = {
      minLength: password.length >= 8,
      strongLength: password.length >= 10,
      hasLower: /[a-z]/.test(password),
      hasUpper: /[A-Z]/.test(password),
      hasNumber: /\d/.test(password),
      hasSpecial: /[^A-Za-z0-9]/.test(password),
    };
    let points = 0;
    Object.values(checks).forEach((v) => {
      if (v) points += 1;
    });

    if (checks.minLength && checks.hasLower && checks.hasUpper && checks.hasNumber && checks.hasSpecial && points >= 5) {
      return { level: 'Strong', css: 'level-strong' };
    }
    if (checks.minLength && points >= 3) {
      return { level: 'Medium', css: 'level-medium' };
    }
    return { level: 'Very Weak', css: 'level-weak' };
  }

  function wirePasswordStrength(inputId, meterId, labelId) {
    const input = document.getElementById(inputId);
    const meter = document.getElementById(meterId);
    const label = document.getElementById(labelId);
    if (!input || !meter || !label) return;

    input.addEventListener('input', () => {
      const val = input.value;
      meter.classList.remove('level-weak', 'level-medium', 'level-strong');
      if (!val) {
        label.textContent = 'Enter a password (min 8 characters)';
        return;
      }
      const res = evaluatePasswordStrength(val);
      meter.classList.add(res.css);
      label.textContent = `Password Strength: ${res.level}`;
    });
  }

  function wirePasswordToggles() {
    document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = document.getElementById(btn.dataset.togglePassword);
        if (!target) return;
        const isPassword = target.type === 'password';
        target.type = isPassword ? 'text' : 'password';
        btn.innerHTML = `<i data-lucide="${isPassword ? 'eye-off' : 'eye'}"></i>`;
        renderIcons();
      });
    });
  }

  function populateCountryCodes(selectId) {
    const select = document.getElementById(selectId);
    if (!select) return;
    select.innerHTML = CONFIG.COUNTRY_CODES.map(
      (c) => `<option value="${escapeHtml(c.code)}" ${c.code === CONFIG.DEFAULT_COUNTRY_CODE ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
    ).join('');
  }

  function showFormAlert(containerId, message, type = 'error') {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!message) {
      el.classList.add('hidden');
      el.innerHTML = '';
      return;
    }
    const icon = type === 'success' ? 'check-circle-2' : type === 'warning' ? 'alert-triangle' : 'alert-circle';
    el.className = `alert alert-${type}`;
    el.innerHTML = `<i data-lucide="${icon}"></i><div>${escapeHtml(message)}</div>`;
    renderIcons();
  }

  function saveOtpContext(ctx) {
    sessionStorage.setItem('doccare_otp_context', JSON.stringify(ctx));
  }

  function loadOtpContext() {
    try {
      return JSON.parse(sessionStorage.getItem('doccare_otp_context') || 'null');
    } catch {
      return null;
    }
  }

  /**
   * Wires 6 individual tactile OTP digit boxes to stay synced with the hidden `#otp-code` input.
   */
  function wireSixDigitOtpBoxes(gridSelector, hiddenInputId) {
    const boxes = Array.from(document.querySelectorAll(`${gridSelector} .otp-digit-box`));
    const hidden = document.getElementById(hiddenInputId);
    if (!boxes.length || !hidden) return;

    function syncHidden() {
      const code = boxes.map((b) => b.value.replace(/\D/g, '').slice(0, 1)).join('');
      hidden.value = code;
      boxes.forEach((b) => b.classList.toggle('filled', b.value !== ''));
    }

    boxes.forEach((box, idx) => {
      box.addEventListener('input', (e) => {
        const digits = e.target.value.replace(/\D/g, '');
        if (digits.length > 1) {
          // User pasted or autofilled multiple digits into one box
          for (let i = 0; i < digits.length && idx + i < boxes.length; i += 1) {
            boxes[idx + i].value = digits[i];
          }
          const nextIdx = Math.min(boxes.length - 1, idx + digits.length);
          boxes[nextIdx].focus();
        } else {
          box.value = digits;
          if (digits && idx < boxes.length - 1) {
            boxes[idx + 1].focus();
          }
        }
        syncHidden();
      });

      box.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !box.value && idx > 0) {
          boxes[idx - 1].value = '';
          boxes[idx - 1].focus();
          syncHidden();
        } else if (e.key === 'ArrowLeft' && idx > 0) {
          boxes[idx - 1].focus();
        } else if (e.key === 'ArrowRight' && idx < boxes.length - 1) {
          boxes[idx + 1].focus();
        }
      });

      box.addEventListener('paste', (e) => {
        const pasted = (e.clipboardData || window.clipboardData).getData('text').replace(/\D/g, '');
        if (!pasted) return;
        e.preventDefault();
        for (let i = 0; i < boxes.length; i += 1) {
          boxes[i].value = pasted[i] || '';
        }
        const focusIdx = Math.min(boxes.length - 1, pasted.length);
        boxes[focusIdx].focus();
        syncHidden();
      });
    });

    boxes[0].focus();
  }

  /* ------------------------------------------------------------------
     0. Opening Landing Page (index.html – Style A with Welcome Popup)
     ------------------------------------------------------------------ */
  async function initLandingPage() {
    if (document.body?.dataset?.page !== 'landing') return;

    const modal = document.getElementById('welcome-modal');
    const closeBtn = document.getElementById('close-welcome-modal-btn');
    const exploreBtn = document.getElementById('explore-landing-btn');
    const triggerBtn = document.getElementById('open-welcome-popup-btn');
    const navActions = document.getElementById('landing-nav-actions');

    function closeWelcome() {
      modal?.classList.remove('open');
    }
    function openWelcome() {
      modal?.classList.add('open');
    }

    closeBtn?.addEventListener('click', closeWelcome);
    exploreBtn?.addEventListener('click', closeWelcome);
    triggerBtn?.addEventListener('click', openWelcome);
    modal?.addEventListener('click', (e) => {
      if (e.target === modal) closeWelcome();
    });

    try {
      const res = await request('/profile');
      const username = res.data?.user?.username || 'Account';
      if (navActions) {
        navActions.innerHTML = `
          <span style="font-size:0.84rem;font-weight:600;color:var(--text-secondary);">Hi, ${escapeHtml(username)}</span>
          <a href="pages/dashboard.html" class="btn btn-primary btn-sm">Open Dashboard &rarr;</a>
        `;
      }
    } catch {
      setTimeout(openWelcome, 220);
    }
  }

  /* ------------------------------------------------------------------
     1. Register Page
     ------------------------------------------------------------------ */
  function initRegisterPage() {
    const form = document.getElementById('register-form');
    if (!form) return;

    populateCountryCodes('reg-country-code');
    wirePasswordStrength('reg-password', 'reg-strength-meter', 'reg-strength-label');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showFormAlert('register-alert', '');

      const username = document.getElementById('reg-username').value.trim();
      const email = document.getElementById('reg-email').value.trim();
      const countryCode = document.getElementById('reg-country-code').value;
      const phoneNumber = document.getElementById('reg-phone').value.trim();
      const password = document.getElementById('reg-password').value;
      const confirmPassword = document.getElementById('reg-confirm-password').value;

      if (password !== confirmPassword) {
        showFormAlert('register-alert', 'Confirm password does not match your password.', 'error');
        return;
      }

      const strength = evaluatePasswordStrength(password);
      if (strength.level === 'Very Weak') {
        showFormAlert(
          'register-alert',
          'Password is Very Weak. Please use at least 8 characters with uppercase, lowercase, numbers, or symbols.',
          'error'
        );
        return;
      }

      const submitBtn = document.getElementById('register-submit-btn');
      setButtonLoading(submitBtn, true, 'Creating account...');

      try {
        const res = await request('/register', {
          method: 'POST',
          auth: false,
          body: { username, email, countryCode, phoneNumber, password, confirmPassword },
        });

        if (res.data.requiresVerification) {
          saveOtpContext({
            identifier: email,
            otpType: res.data.otpType || 'email_verification',
            delivery: res.data.delivery,
            message: res.message,
          });

          showToast(res.message, res.data.delivery?.anyDelivered ? 'success' : 'warning', 5000);
          window.location.href = 'verify-otp.html';
          return;
        }

        if (res.data.token) {
          setStoredToken(res.data.token);
        }
        showToast(res.message || 'Account created! Welcome to DocCare.', 'success');
        window.location.href = 'dashboard.html';
      } catch (err) {
        showFormAlert('register-alert', err.message, 'error');
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });
  }

  /* ------------------------------------------------------------------
     2. Login Page
     ------------------------------------------------------------------ */
  function initLoginPage() {
    const form = document.getElementById('login-form');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showFormAlert('login-alert', '');

      const identifier = document.getElementById('login-identifier').value.trim();
      const password = document.getElementById('login-password').value;

      const submitBtn = document.getElementById('login-submit-btn');
      setButtonLoading(submitBtn, true, 'Signing in...');

      try {
        const res = await request('/login', {
          method: 'POST',
          auth: false,
          body: { identifier, password },
        });

        if (res.data.requiresVerification || res.data.requiresTwoStep) {
          saveOtpContext({
            identifier: res.data.identifier || identifier,
            otpType: res.data.otpType,
            delivery: res.data.delivery,
            message: res.message,
          });
          showToast(res.message, res.data.delivery?.anyDelivered ? 'info' : 'warning', 5000);
          window.location.href = 'verify-otp.html';
          return;
        }

        if (res.data.token) {
          setStoredToken(res.data.token);
        }
        showToast('Welcome back to DocCare!', 'success');
        window.location.href = 'dashboard.html';
      } catch (err) {
        showFormAlert('login-alert', err.message, 'error');
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });
  }

  /* ------------------------------------------------------------------
     3. Verify OTP Page (6 Crisp Individual Digit Boxes)
     ------------------------------------------------------------------ */
  function initVerifyOtpPage() {
    const form = document.getElementById('verify-otp-form');
    if (!form) return;

    wireSixDigitOtpBoxes('#otp-digits-grid', 'otp-code');

    const ctx = loadOtpContext() || {};
    const params = new URLSearchParams(window.location.search);

    const identifierInput = document.getElementById('otp-identifier');
    const otpTypeInput = document.getElementById('otp-type');
    const emailPill = document.getElementById('otp-email-pill');
    const identifierGroup = document.getElementById('otp-identifier-group');

    const activeIdentifier = params.get('identifier') || ctx.identifier || '';
    const activeType = params.get('type') || ctx.otpType || 'email_verification';

    if (identifierInput) identifierInput.value = activeIdentifier;
    if (otpTypeInput) otpTypeInput.value = activeType;

    const typeTitles = {
      email_verification: 'Verify Your Email Address',
      phone_verification: 'Verify Your Phone Number',
      login_2fa: 'Two-Step Verification',
      password_reset: 'Verify Reset Code',
    };
    const titleEl = document.getElementById('otp-title');
    if (titleEl) titleEl.textContent = typeTitles[activeType] || 'Verify Your Code';

    if (activeIdentifier && emailPill) {
      emailPill.innerHTML = `<i data-lucide="mail" style="width:14px;height:14px;"></i> ${escapeHtml(activeIdentifier)}`;
      emailPill.classList.remove('hidden');
      // Hide raw input when identifier is already known (user can still click pill to edit)
      if (identifierGroup) identifierGroup.classList.add('hidden');
      emailPill.style.cursor = 'pointer';
      emailPill.title = 'Click to change email or phone';
      emailPill.addEventListener('click', () => {
        identifierGroup?.classList.remove('hidden');
        identifierInput?.focus();
      });
    }

    if (ctx.delivery && ctx.delivery.setupRequired) {
      showFormAlert(
        'otp-delivery-notice',
        `Delivery notice: ${ctx.delivery.setupHint} (OTP was not sent externally; check backend terminal console in dev mode.)`,
        'warning'
      );
    } else if (ctx.message && ctx.delivery?.anyDelivered) {
      showFormAlert('otp-delivery-notice', ctx.message, 'info');
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showFormAlert('otp-alert', '');

      const identifier = identifierInput.value.trim();
      const otp = document.getElementById('otp-code').value.trim();
      const type = otpTypeInput.value;

      if (!/^\d{6}$/.test(otp)) {
        showFormAlert('otp-alert', 'Please enter all 6 digits of your verification code.', 'error');
        return;
      }

      const submitBtn = document.getElementById('otp-submit-btn');
      setButtonLoading(submitBtn, true, 'Verifying...');

      try {
        if (type === 'password_reset') {
          const res = await request('/auth/verify-reset-otp', {
            method: 'POST',
            auth: false,
            body: { identifier, otp },
          });

          sessionStorage.setItem(
            'doccare_reset_context',
            JSON.stringify({
              identifier: res.data.identifier,
              resetToken: res.data.resetToken,
            })
          );
          sessionStorage.removeItem('doccare_otp_context');
          showToast('OTP verified. Set your new password.', 'success');
          window.location.href = 'reset-password.html';
          return;
        }

        const res = await request('/auth/verify-otp', {
          method: 'POST',
          auth: false,
          body: { identifier, otp, type },
        });

        if (res.data.token) {
          setStoredToken(res.data.token);
        }
        sessionStorage.removeItem('doccare_otp_context');
        showToast('Verification successful!', 'success');
        window.location.href = 'dashboard.html';
      } catch (err) {
        showFormAlert('otp-alert', err.message, 'error');
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });

    const resendBtn = document.getElementById('resend-otp-btn');
    resendBtn?.addEventListener('click', async () => {
      const identifier = identifierInput.value.trim();
      const type = otpTypeInput.value;
      if (!identifier) {
        identifierGroup?.classList.remove('hidden');
        showFormAlert('otp-alert', 'Enter your email or phone number first.', 'error');
        return;
      }

      setButtonLoading(resendBtn, true, 'Resending...');
      try {
        const res = await request('/auth/resend-otp', {
          method: 'POST',
          auth: false,
          body: { identifier, type },
        });

        if (res.data.delivery?.setupRequired) {
          showFormAlert(
            'otp-delivery-notice',
            `Delivery notice: ${res.data.delivery.setupHint} (OTP was not sent externally.)`,
            'warning'
          );
        } else {
          showFormAlert('otp-delivery-notice', res.message, 'success');
        }
      } catch (err) {
        showFormAlert('otp-alert', err.message, 'error');
      } finally {
        setButtonLoading(resendBtn, false);
      }
    });
  }

  /* ------------------------------------------------------------------
     4. Forgot Password Page
     ------------------------------------------------------------------ */
  function initForgotPasswordPage() {
    const form = document.getElementById('forgot-password-form');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showFormAlert('forgot-alert', '');

      const identifier = document.getElementById('forgot-identifier').value.trim();
      const submitBtn = document.getElementById('forgot-submit-btn');
      setButtonLoading(submitBtn, true, 'Sending OTP...');

      try {
        const res = await request('/auth/forgot-password', {
          method: 'POST',
          auth: false,
          body: { identifier },
        });

        saveOtpContext({
          identifier: res.data.identifier || identifier,
          otpType: 'password_reset',
          delivery: res.data.delivery,
          message: res.message,
        });

        showToast(res.message, res.data.delivery?.anyDelivered ? 'success' : 'warning', 5000);
        window.location.href = 'verify-otp.html';
      } catch (err) {
        showFormAlert('forgot-alert', err.message, 'error');
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });
  }

  /* ------------------------------------------------------------------
     5. Reset Password Page
     ------------------------------------------------------------------ */
  function initResetPasswordPage() {
    const form = document.getElementById('reset-password-form');
    if (!form) return;

    wirePasswordStrength('reset-new-password', 'reset-strength-meter', 'reset-strength-label');

    let resetCtx = null;
    try {
      resetCtx = JSON.parse(sessionStorage.getItem('doccare_reset_context') || 'null');
    } catch {
      resetCtx = null;
    }

    const identifierInput = document.getElementById('reset-identifier');
    const otpGroup = document.getElementById('reset-otp-group');

    if (resetCtx?.identifier) {
      identifierInput.value = resetCtx.identifier;
      if (resetCtx.resetToken && otpGroup) {
        otpGroup.classList.add('hidden');
      }
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showFormAlert('reset-alert', '');

      const identifier = identifierInput.value.trim();
      const otp = document.getElementById('reset-otp')?.value.trim() || '';
      const newPassword = document.getElementById('reset-new-password').value;
      const confirmPassword = document.getElementById('reset-confirm-password').value;

      if (newPassword !== confirmPassword) {
        showFormAlert('reset-alert', 'Passwords do not match.', 'error');
        return;
      }

      const submitBtn = document.getElementById('reset-submit-btn');
      setButtonLoading(submitBtn, true, 'Resetting password...');

      try {
        const res = await request('/auth/reset-password', {
          method: 'POST',
          auth: false,
          body: {
            identifier,
            resetToken: resetCtx?.resetToken || undefined,
            otp: resetCtx?.resetToken ? undefined : otp,
            newPassword,
            confirmPassword,
          },
        });

        sessionStorage.removeItem('doccare_reset_context');
        showToast(res.message, 'success');
        setTimeout(() => {
          window.location.href = 'login.html';
        }, 700);
      } catch (err) {
        showFormAlert('reset-alert', err.message, 'error');
      } finally {
        setButtonLoading(submitBtn, false);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    initLandingPage();
    wirePasswordToggles();
    initRegisterPage();
    initLoginPage();
    initVerifyOtpPage();
    initForgotPasswordPage();
    initResetPasswordPage();
    renderIcons();
  });
})();
