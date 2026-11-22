/**
 * ============================================================================
 * DocCare Frontend Configuration (frontend/js/config.js)
 * ============================================================================
 *
 * WHERE TO EDIT WHEN CONNECTING FRONTEND & BACKEND:
 *
 * 1. Unified Deployment (RECOMMENDED - e.g. Google Cloud Run or http://localhost:5000):
 *    When Express serves the frontend and API from the SAME domain,
 *    leave `CUSTOM_API_BASE_URL` as an empty string `""`.
 *    DocCare will automatically call `/api` on the current website URL!
 *
 * 2. Separate Frontend Hosting (e.g. VS Code Live Server on port 5500,
 *    Netlify, Firebase Hosting, or GitHub Pages):
 *    Set `CUSTOM_API_BASE_URL` to your deployed backend URL + `/api`.
 *    Example: "https://your-doccare-service-xyz.a.run.app/api"
 *
 * NOTE: Never use localhost URLs in production!
 */

(function initDocCareConfig(global) {
  // Apply saved theme immediately before paint to avoid light/dark flash
  try {
    const savedTheme = global.localStorage && global.localStorage.getItem('doccare_theme');
    if (savedTheme === 'dark' || savedTheme === 'light') {
      document.documentElement.setAttribute('data-theme', savedTheme);
    }
  } catch {
    // ignore storage errors
  }

  // OPTIONAL: Set this ONLY if your frontend is hosted on a DIFFERENT domain than your backend.
  // Example: const CUSTOM_API_BASE_URL = 'https://doccare-xxxxx.a.run.app/api';
  const CUSTOM_API_BASE_URL = '';

  function resolveApiBaseUrl() {
    if (CUSTOM_API_BASE_URL && CUSTOM_API_BASE_URL.trim() !== '') {
      return CUSTOM_API_BASE_URL.trim().replace(/\/$/, '');
    }

    const { protocol, hostname, port, origin } = global.location;

    // If opened directly from disk (file://) or VS Code Live Server (5500 / 3000 / 8080)
    if (protocol === 'file:') {
      return 'http://localhost:5000/api';
    }

    const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1';
    if (isLocalHost && port && port !== '5000') {
      return `http://${hostname}:5000/api`;
    }

    // Same-origin deployment (Express serving frontend + /api on Cloud Run or localhost:5000)
    return `${origin}/api`;
  }

  global.DOCCARE_CONFIG = {
    APP_NAME: 'DocCare',
    API_BASE_URL: resolveApiBaseUrl(),
    MAX_PDF_SIZE_BYTES: 200 * 1024 * 1024, // 200 MB
    MAX_PDF_SIZE_MB: 200,
    DEFAULT_COUNTRY_CODE: '+91',
    DEFAULT_TIMEZONE: 'Asia/Kolkata',
    COUNTRY_CODES: [
      { code: '+91', label: 'India (+91)' },
      { code: '+1', label: 'USA / Canada (+1)' },
      { code: '+44', label: 'United Kingdom (+44)' },
      { code: '+61', label: 'Australia (+61)' },
      { code: '+971', label: 'UAE (+971)' },
      { code: '+65', label: 'Singapore (+65)' },
      { code: '+49', label: 'Germany (+49)' },
      { code: '+81', label: 'Japan (+81)' },
    ],
    DOCUMENT_CATEGORIES: ['Government', 'Educational', 'Financial', 'Medical', 'Personal', 'Others'],
    BILL_CATEGORIES: [
      'Electricity',
      'Water',
      'Internet & Phone',
      'Rent / Mortgage',
      'Credit Card',
      'Insurance',
      'Subscription',
      'Healthcare',
      'Gas',
      'Others',
    ],
    WARRANTY_CATEGORIES: [
      'Electronics',
      'Home Appliances',
      'Automotive',
      'Gadgets',
      'Furniture',
      'Others',
    ],
  };
})(window);
