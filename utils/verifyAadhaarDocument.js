/**
 * Heuristic Aadhaar document check via OCR / PDF text.
 * Not a UIDAI eKYC proof — blocks obvious non-Aadhaar uploads.
 *
 * Important: OCR must never hang the upload request. Tesseract workers are
 * always terminated on timeout so nginx/proxy cuts (Axios "Network Error")
 * do not happen while recognition keeps running.
 */

const AADHAAR_KEYWORD_PATTERNS = [
  /aadhaar/i,
  /aadhar/i,
  /uidai/i,
  /unique\s*identification/i,
  /government\s+of\s+india/i,
  /govt\.?\s+of\s+india/i,
  /भारत\s*सरकार/,
  /आधार/,
  /enrolment/i,
  /enrollment/i,
  /vid\b/i,
];

const AADHAAR_NUMBER_RE = /\b(\d{4})\s?[-\s]?(\d{4})\s?[-\s]?(\d{4})\b/g;

function normalizeDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

function analyzeAadhaarText(rawText, expectedAadhaarNumber) {
  const text = String(rawText || '');
  const compact = text.replace(/\s+/g, ' ').trim();
  const digitBlob = normalizeDigits(text);

  const matchedKeywords = AADHAAR_KEYWORD_PATTERNS
    .filter((re) => re.test(compact))
    .map((re) => re.source);

  const foundNumbers = [];
  let match;
  const numberRe = new RegExp(AADHAAR_NUMBER_RE.source, 'g');
  while ((match = numberRe.exec(compact)) !== null) {
    foundNumbers.push(`${match[1]}${match[2]}${match[3]}`);
  }

  // OCR often drops spaces — also scan consecutive 12-digit runs
  const looseMatches = digitBlob.match(/\d{12}/g) || [];
  for (const n of looseMatches) {
    if (!foundNumbers.includes(n)) foundNumbers.push(n);
  }

  let score = 0;
  if (matchedKeywords.length >= 1) score += 2;
  if (matchedKeywords.length >= 2) score += 1;
  if (foundNumbers.length >= 1) score += 2;

  const expected = normalizeDigits(expectedAadhaarNumber);
  let numberMatchesProfile = false;
  if (expected.length === 12) {
    numberMatchesProfile =
      foundNumbers.includes(expected) || digitBlob.includes(expected);
    if (numberMatchesProfile) score += 3;
  }

  // Pass if we see Aadhaar markers + a 12-digit UID-style number,
  // or a strong match against the profile Aadhaar number.
  const ok =
    (matchedKeywords.length >= 1 && foundNumbers.length >= 1) ||
    numberMatchesProfile ||
    score >= 4;

  return {
    ok,
    score,
    matchedKeywords,
    foundNumbers: foundNumbers.slice(0, 5),
    numberMatchesProfile,
  };
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(label || `Timed out after ${ms}ms`)),
      ms
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function extractTextFromImage(buffer, timeoutMs) {
  const { createWorker } = require('tesseract.js');
  let worker;
  try {
    worker = await withTimeout(
      createWorker('eng', 1, { logger: () => {} }),
      Math.min(timeoutMs, 8000),
      'Aadhaar OCR worker start timed out'
    );
    const result = await withTimeout(
      worker.recognize(buffer),
      timeoutMs,
      'Aadhaar OCR timed out'
    );
    return result?.data?.text || '';
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch (_) {
        /* ignore */
      }
    }
  }
}

async function extractTextFromPdf(buffer) {
  const { PDFParse } = require('pdf-parse');
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return result?.text || '';
  } finally {
    if (typeof parser.destroy === 'function') {
      await parser.destroy();
    }
  }
}

/**
 * @param {{ buffer: Buffer, mimetype?: string, originalname?: string }} file
 * @param {{ expectedAadhaarNumber?: string, timeoutMs?: number, softOnInfraError?: boolean }} [options]
 * @returns {Promise<{ ok: boolean, message?: string, details?: object, skipped?: boolean }>}
 */
async function verifyAadhaarDocument(file, options = {}) {
  const buffer = file?.buffer;
  if (!buffer || !Buffer.isBuffer(buffer)) {
    return { ok: false, message: 'No file data to verify.' };
  }

  const mime = (file.mimetype || '').toLowerCase();
  const name = (file.originalname || '').toLowerCase();
  const isPdf = mime === 'application/pdf' || name.endsWith('.pdf');
  const isImage =
    mime.startsWith('image/') ||
    /\.(jpe?g|png)$/i.test(name);

  if (!isPdf && !isImage) {
    return {
      ok: false,
      message: 'Only JPG, PNG or PDF Aadhaar card files are allowed.',
    };
  }

  // Keep well under typical nginx/proxy 60s defaults (and Axios 60s).
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 12000;
  const softOnInfraError = options.softOnInfraError !== false;

  let text = '';
  try {
    if (isPdf) {
      text = await withTimeout(
        extractTextFromPdf(buffer),
        timeoutMs,
        'Aadhaar PDF text extract timed out'
      );
      // Scanned PDF often has little/no text — ask for a clear photo instead
      if (!String(text).trim() || String(text).trim().length < 20) {
        return {
          ok: false,
          message:
            'Could not read text from this PDF. Please upload a clear JPG/PNG photo of your Aadhaar card (front side).',
        };
      }
    } else {
      text = await extractTextFromImage(buffer, timeoutMs);
    }
  } catch (err) {
    console.error('Aadhaar OCR/verify failed:', err?.message || err);
    // Infra/timeout failures used to leave the request hanging → Axios "Network Error".
    // Soft-pass so the upload can complete; clear non-Aadhaar docs are still rejected below when OCR works.
    if (softOnInfraError) {
      return {
        ok: true,
        skipped: true,
        message: 'Aadhaar OCR skipped due to timeout/infra error',
      };
    }
    return {
      ok: false,
      message:
        'Could not verify the document. Please upload a clear, readable photo of your Aadhaar card.',
    };
  }

  const details = analyzeAadhaarText(text, options.expectedAadhaarNumber);
  if (!details.ok) {
    return {
      ok: false,
      message:
        'This does not look like an Aadhaar card. Please upload a clear photo/scan of your Aadhaar card only (not PAN, driving licence, or other documents).',
      details,
    };
  }

  return { ok: true, details };
}

module.exports = {
  verifyAadhaarDocument,
  analyzeAadhaarText,
};
