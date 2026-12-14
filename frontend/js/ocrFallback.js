/**
 * DocCare Browser Scanned-PDF OCR Helper (frontend/js/ocrFallback.js)
 *
 * 1. Sends the PDF to the DocCare backend first (instant <1s extraction for digital text PDFs).
 * 2. If the backend reports `no_text_detected` (scanned / camera-photo PDF), automatically
 *    renders up to 3 pages in-browser using PDF.js, enhances contrast for camera photos,
 *    runs Tesseract.js image OCR in a Web Worker, and sends the recognized text back to
 *    DocCare's upgraded date/field analyzer — zero API keys and zero server RAM spikes.
 * 3. Renders clickable detected-date chips so users can assign ANY extracted date even if
 *    a scanned document uses non-standard labels or no labels at all.
 */

(function initDocCareOcr(global) {
  const PDFJS_URLS = [
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
    'https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.min.js',
  ];
  const PDFJS_WORKER_URL =
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
  const TESSERACT_URLS = [
    'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
    'https://unpkg.com/tesseract.js@5/dist/tesseract.min.js',
  ];

  const MAX_OCR_PAGES = 3;
  const loadedScripts = new Map();

  function loadScriptOnce(urls) {
    const key = urls[0];
    if (loadedScripts.has(key)) return loadedScripts.get(key);

    const promise = (async () => {
      let lastErr = null;
      for (const src of urls) {
        try {
          await new Promise((resolve, reject) => {
            const existing = document.querySelector(`script[src="${src}"]`);
            if (existing) {
              if (existing.dataset.loaded === '1') return resolve();
              existing.addEventListener('load', () => resolve(), { once: true });
              existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
              return;
            }
            const script = document.createElement('script');
            script.src = src;
            script.async = true;
            script.crossOrigin = 'anonymous';
            script.onload = () => {
              script.dataset.loaded = '1';
              resolve();
            };
            script.onerror = () => reject(new Error(`Failed to load ${src}`));
            document.head.appendChild(script);
          });
          return;
        } catch (err) {
          lastErr = err;
        }
      }
      loadedScripts.delete(key);
      throw lastErr || new Error('Could not load browser OCR libraries.');
    })();

    loadedScripts.set(key, promise);
    return promise;
  }

  /**
   * Mild grayscale + contrast stretch on rendered canvas to sharpen camera-scanned documents.
   */
  function enhanceCanvasForOcr(canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;

    let minLum = 255;
    let maxLum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
    }

    const range = Math.max(1, maxLum - minLum);
    const contrast = 1.25;

    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      // Normalize dynamic range and apply gentle contrast boost
      let norm = ((lum - minLum) / range) * 255;
      norm = (norm - 128) * contrast + 128;
      const clamped = norm < 0 ? 0 : norm > 255 ? 255 : norm;
      data[i] = clamped;
      data[i + 1] = clamped;
      data[i + 2] = clamped;
    }

    ctx.putImageData(imgData, 0, 0);
  }

  /**
   * Renders scanned PDF pages via PDF.js and runs Tesseract.js image OCR in-browser.
   */
  async function extractScannedPdfTextInBrowser(file, onProgress) {
    const report = (msg) => {
      if (typeof onProgress === 'function') onProgress(msg);
    };

    report('Scanned PDF detected — loading image OCR engine...');
    await loadScriptOnce(PDFJS_URLS);
    await loadScriptOnce(TESSERACT_URLS);

    if (!global.pdfjsLib || !global.Tesseract) {
      throw new Error('Browser OCR libraries did not initialize properly.');
    }

    global.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;

    const arrayBuffer = await file.arrayBuffer();
    const pdfDoc = await global.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const totalPages = Math.min(pdfDoc.numPages || 1, MAX_OCR_PAGES);

    let currentPage = 1;
    const worker = await global.Tesseract.createWorker('eng', 1, {
      logger: (m) => {
        if (m && m.status === 'recognizing text' && typeof m.progress === 'number') {
          const pct = Math.round(m.progress * 100);
          report(`Reading scanned page ${currentPage} of ${totalPages} (${pct}%)...`);
        } else if (m && m.status === 'loading language traineddata') {
          report('Downloading OCR language model (one-time, cached in browser)...');
        }
      },
    });

    const pageTexts = [];
    try {
      for (let p = 1; p <= totalPages; p += 1) {
        currentPage = p;
        report(`Rendering scanned page ${p} of ${totalPages}...`);
        const page = await pdfDoc.getPage(p);
        // Scale to ~2.2x while capping huge camera scans around 2200px wide for speed & memory safety
        const baseViewport = page.getViewport({ scale: 1 });
        const desiredScale = Math.min(2.4, Math.max(1.5, 1800 / Math.max(baseViewport.width, 1)));
        const viewport = page.getViewport({ scale: desiredScale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        await page.render({ canvasContext: ctx, viewport }).promise;

        enhanceCanvasForOcr(canvas);

        report(`Reading scanned page ${p} of ${totalPages} (0%)...`);
        const result = await worker.recognize(canvas);
        const txt = (result?.data?.text || '').trim();
        if (txt) pageTexts.push(txt);

        // Release canvas memory promptly
        canvas.width = 0;
        canvas.height = 0;
      }
    } finally {
      await worker.terminate();
      if (typeof pdfDoc.destroy === 'function') {
        await pdfDoc.destroy();
      }
    }

    return pageTexts.join('\n\n').trim();
  }

  /**
   * Main entry point for Documents, Bills, Warranties, and Service Records pages.
   * Runs fast backend extraction first, and seamlessly switches to browser image OCR
   * whenever the uploaded PDF is a scanned/camera-photo PDF.
   */
  async function extractWithFallback(endpoint, file, { onProgress = null } = {}) {
    const { request } = global.DocCareAPI;

    const fd = new FormData();
    fd.append('file', file);

    const initialRes = await request(endpoint, { method: 'POST', body: fd });
    const initialOcr = initialRes?.data?.ocr;

    if (!initialOcr || initialOcr.status !== 'no_text_detected') {
      return initialOcr;
    }

    try {
      const scannedText = await extractScannedPdfTextInBrowser(file, onProgress);
      if (!scannedText || scannedText.trim().length < 4) {
        return {
          ...initialOcr,
          message:
            'Image OCR ran on this scanned PDF, but no clear readable text was found (the photo may be blurry or dark). Please enter the details manually below.',
        };
      }

      if (typeof onProgress === 'function') {
        onProgress('Extracting dates and document details from scanned text...');
      }

      const analyzedRes = await request(endpoint, {
        method: 'POST',
        body: {
          extractedText: scannedText,
          method: 'browser-tesseract-ocr',
        },
      });
      return analyzedRes?.data?.ocr || initialOcr;
    } catch (ocrErr) {
      return {
        ...initialOcr,
        message: `Scanned PDF detected, and browser image OCR could not finish (${ocrErr.message}). Please enter the details manually below.`,
      };
    }
  }

  /**
   * Renders interactive chips for ALL dates detected in a PDF so users can assign
   * any date to any form field with a single click—even when labels are non-standard.
   *
   * @param {object} ocr - OCR payload returned by backend
   * @param {Array<{ label: string, inputId: string }>} targets - Form date fields to assign to
   * @returns {string} HTML markup
   */
  function buildDetectedDatesHtml(ocr, targets = []) {
    const { escapeHtml } = global.DocCareAPI;
    const details =
      Array.isArray(ocr?.detectedDateDetails) && ocr.detectedDateDetails.length > 0
        ? ocr.detectedDateDetails
        : (ocr?.detectedDates || []).map((iso) => ({ iso, raw: iso, label: '', isDob: false }));

    if (!details.length || !targets.length) return '';

    const rows = details
      .map((item) => {
        const cleanLabel = (item.label || '').replace(/\s+/g, ' ').trim();
        const hint = item.isDob
          ? 'DOB'
          : cleanLabel && cleanLabel.toLowerCase() !== String(item.raw || '').toLowerCase()
          ? cleanLabel.slice(0, 34)
          : '';
        const buttons = targets
          .map(
            (t) =>
              `<button type="button" class="btn btn-outline btn-xs doccare-date-assign-btn" data-iso="${escapeHtml(item.iso)}" data-target-id="${escapeHtml(t.inputId)}" data-target-label="${escapeHtml(t.label)}" style="padding:2px 8px;font-size:11.5px;">Set ${escapeHtml(t.label)}</button>`
          )
          .join(' ');
        return `
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:var(--surface);">
            <div style="font-size:12.5px;">
              <strong>${escapeHtml(item.iso)}</strong>
              ${hint ? `<span style="color:var(--text-secondary);margin-left:6px;font-size:11.5px;">(${escapeHtml(hint)})</span>` : ''}
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:4px;">${buttons}</div>
          </div>
        `;
      })
      .join('');

    return `
      <div style="margin:10px 0;">
        <div style="font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">
          All Dates Found in PDF (click to assign to any field):
        </div>
        <div style="display:grid;gap:6px;">${rows}</div>
      </div>
    `;
  }

  function bindDetectedDateButtons(container) {
    if (!container) return;
    const { showToast } = global.DocCareAPI;
    container.querySelectorAll('.doccare-date-assign-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const iso = btn.getAttribute('data-iso');
        const targetId = btn.getAttribute('data-target-id');
        const targetLabel = btn.getAttribute('data-target-label') || 'Date';
        const input = document.getElementById(targetId);
        if (input && iso) {
          input.value = iso;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          showToast(`Set ${targetLabel} to ${iso}`, 'success');
        }
      });
    });
  }

  global.DocCareOcr = {
    extractWithFallback,
    buildDetectedDatesHtml,
    bindDetectedDateButtons,
  };
})(window);
