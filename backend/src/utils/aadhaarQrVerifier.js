const crypto = require('crypto');
const fsSync = require('fs');
const fs = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const { createCanvas } = require('@napi-rs/canvas');
const jsQR = require('jsqr');
const openjpeg = require('openjpeg');
const sharp = require('sharp');
const env = require('../config/env');

let pdfjsPromise = null;
async function getPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = pathToFileURL(
        require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')
      ).href;
      return mod;
    });
  }
  return pdfjsPromise;
}

function scanRgbaForQr(rgbaBuffer, width, height) {
  const arr =
    rgbaBuffer instanceof Uint8ClampedArray
      ? rgbaBuffer
      : new Uint8ClampedArray(rgbaBuffer.buffer, rgbaBuffer.byteOffset, rgbaBuffer.byteLength);
  const result = jsQR(arr, width, height, { inversionAttempts: 'attemptBoth' });
  return result?.data ? String(result.data).trim() : null;
}

async function scanImageBufferForQr(imageBuffer) {
  const base = sharp(imageBuffer).rotate();
  const meta = await base.metadata();
  if (!meta.width || !meta.height) return null;

  // 1. Direct full-image scan
  const full = await sharp(imageBuffer)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let qr = scanRgbaForQr(full.data, full.info.width, full.info.height);
  if (qr) return qr;

  // 2. Scaled & sharpened scan across practical resampling factors
  for (const factor of [1.5, 0.75, 2]) {
    const targetW = Math.round(meta.width * factor);
    if (targetW < 120 || targetW > 2800) continue;
    const resampled = await sharp(imageBuffer)
      .rotate()
      .resize({ width: targetW })
      .sharpen()
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    qr = scanRgbaForQr(
      resampled.data,
      resampled.info.width,
      resampled.info.height
    );
    if (qr) return qr;
  }

  // 3. Quadrant crops (e-Aadhaar often places QR in one quadrant)
  const w = full.info.width;
  const h = full.info.height;
  if (w >= 200 && h >= 200) {
    const halfW = Math.floor(w * 0.6);
    const halfH = Math.floor(h * 0.6);
    const crops = [
      { left: w - halfW, top: 0, width: halfW, height: halfH },
      { left: 0, top: 0, width: halfW, height: halfH },
      { left: w - halfW, top: h - halfH, width: halfW, height: halfH },
      { left: 0, top: h - halfH, width: halfW, height: halfH },
    ];
    for (const region of crops) {
      const cropped = await sharp(imageBuffer)
        .rotate()
        .extract(region)
        .resize({ width: Math.min(region.width * 2, 1600), kernel: 'nearest' })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      qr = scanRgbaForQr(
        cropped.data,
        cropped.info.width,
        cropped.info.height
      );
      if (qr) return qr;
    }
  }

  return null;
}

const IGNORED_AADHAAR_TEXT_LINE =
  /^(government of india|unique identification|aadhaar|enrolment|enrollment|vid|download date|issue date|date of birth|dob|year of birth|yob|male|female|transgender|address|help@uidai|www\.uidai|1947|to)$/i;

function parseAadhaarPdfTextHints(rawLines) {
  const lines = rawLines
    .map((line) => String(line || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return {
      pdfTextExtracted: false,
      extractedTextName: '',
      extractedTextDob: '',
      extractedTextMaskedAadhaar: '',
    };
  }

  let extractedTextDob = '';
  let extractedTextMaskedAadhaar = '';
  let dobLineIdx = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    // Mask 12-digit Aadhaar strings in memory (retain ONLY last 4 digits)
    if (!extractedTextMaskedAadhaar) {
      const aadhaarDigitsMatch = line.match(/\b\d{4}[\s-]?\d{4}[\s-]?(\d{4})\b/);
      if (aadhaarDigitsMatch) {
        extractedTextMaskedAadhaar = `********${aadhaarDigitsMatch[1]}`;
      }
    }

    if (!extractedTextDob) {
      const dobMatch = line.match(/(?:DOB|Date of Birth)?\s*[:/-]?\s*(\d{2}[/-]\d{2}[/-]\d{4})/i);
      if (dobMatch) {
        extractedTextDob = dobMatch[1];
        dobLineIdx = i;
      } else {
        const yobMatch = line.match(/(?:Year of Birth|YOB)\s*[:/-]?\s*((?:19|20)\d{2})/i);
        if (yobMatch) {
          extractedTextDob = yobMatch[1];
          dobLineIdx = i;
        }
      }
    }
  }

  const pickCleanName = (candidate) => {
    const cleaned = String(candidate || '')
      .replace(/^name\s*[:/-]\s*/i, '')
      .replace(/[^A-Za-z.\s']/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 3 || cleaned.length > 100) return '';
    if (IGNORED_AADHAAR_TEXT_LINE.test(cleaned)) return '';
    if (/\b(?:dob|male|female|transgender|address|india|authority|aadhaar|enrolment)\b/i.test(cleaned)) {
      return '';
    }
    return cleaned;
  };

  let extractedTextName = '';
  // Check explicit "Name: ..." label first
  for (const line of lines) {
    if (/^name\s*[:/-]/i.test(line)) {
      const candidate = pickCleanName(line);
      if (candidate) {
        extractedTextName = candidate;
        break;
      }
    }
  }

  // Fallback: look right above DOB / Year of Birth line (standard e-Aadhaar card layout)
  if (!extractedTextName && dobLineIdx > 0) {
    for (let j = dobLineIdx - 1; j >= Math.max(0, dobLineIdx - 3); j -= 1) {
      const candidate = pickCleanName(lines[j]);
      if (candidate) {
        extractedTextName = candidate;
        break;
      }
    }
  }

  // Fallback: first clean alphabetic full name line before address/digits
  if (!extractedTextName) {
    for (const line of lines) {
      if (/\d/.test(line)) continue;
      const candidate = pickCleanName(line);
      if (candidate && candidate.split(' ').length >= 2) {
        extractedTextName = candidate;
        break;
      }
    }
  }

  return {
    pdfTextExtracted: true,
    extractedTextName,
    extractedTextDob,
    extractedTextMaskedAadhaar,
  };
}

async function scanPdfBufferForQrAndText(pdfBuffer) {
  const pdfjs = await getPdfJs();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBuffer),
    verbosity: 0,
  });

  try {
    const doc = await loadingTask.promise;
    const maxPages = Math.min(doc.numPages || 1, 2);

    const textLines = [];
    for (let pageNo = 1; pageNo <= maxPages; pageNo += 1) {
      const page = await doc.getPage(pageNo);
      try {
        const textContent = await page.getTextContent();
        let currentLine = '';
        for (const item of textContent?.items || []) {
          if (item?.str) currentLine += `${item.str} `;
          if (item?.hasEOL) {
            if (currentLine.trim()) textLines.push(currentLine.trim());
            currentLine = '';
          }
        }
        if (currentLine.trim()) textLines.push(currentLine.trim());
      } catch {
        // Text layer unavailable (scanned PDF)
      }
    }

    const textMeta = parseAadhaarPdfTextHints(textLines);

    for (let pageNo = 1; pageNo <= maxPages; pageNo += 1) {
      const page = await doc.getPage(pageNo);
      for (const scale of [2.5, 3.5]) {
        const viewport = page.getViewport({ scale });
        const width = Math.ceil(viewport.width);
        const height = Math.ceil(viewport.height);
        const canvas = createCanvas(width, height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        await page.render({ canvasContext: ctx, viewport }).promise;

        const imgData = ctx.getImageData(0, 0, width, height);
        const direct = scanRgbaForQr(imgData.data, width, height);
        if (direct) {
          return { qrString: direct, pdfInvalid: false, ...textMeta };
        }

        // Also scan right/bottom-left quadrants on the rasterized page
        const pngPageBuf = canvas.toBuffer('image/png');
        const qrFromRegions = await scanImageBufferForQr(pngPageBuf);
        if (qrFromRegions) {
          return { qrString: qrFromRegions, pdfInvalid: false, ...textMeta };
        }
      }
    }

    return { qrString: null, pdfInvalid: false, ...textMeta };
  } catch {
    return {
      qrString: null,
      pdfInvalid: true,
      pdfTextExtracted: false,
      extractedTextName: '',
      extractedTextDob: '',
      extractedTextMaskedAadhaar: '',
    };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

async function scanDocumentForQrAndText(buffer, mimeType) {
  if (mimeType === 'application/pdf') {
    return scanPdfBufferForQrAndText(buffer);
  }
  const qrString = await scanImageBufferForQr(buffer);
  return {
    qrString,
    pdfInvalid: false,
    pdfTextExtracted: false,
    extractedTextName: '',
    extractedTextDob: '',
    extractedTextMaskedAadhaar: '',
  };
}

async function scanQrFromDocument(buffer, mimeType) {
  const res = await scanDocumentForQrAndText(buffer, mimeType);
  return res.qrString;
}

function bigIntDecimalToBuffer(decimalString) {
  let hex = BigInt(decimalString).toString(16);
  if (hex.length % 2 !== 0) hex = `0${hex}`;
  return Buffer.from(hex, 'hex');
}

function locateEmbeddedPhotoSlice(photoChunk) {
  if (!photoChunk || photoChunk.length < 16) return null;

  // JPEG-2000 box (00 00 00 0C 6A 50)
  const jp2Idx = photoChunk.indexOf(Buffer.from([0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50]));
  if (jp2Idx !== -1) {
    return { format: 'jp2', buffer: photoChunk.subarray(jp2Idx) };
  }

  // JPEG-2000 raw codestream (FF 4F FF 51)
  const j2kIdx = photoChunk.indexOf(Buffer.from([0xff, 0x4f, 0xff, 0x51]));
  if (j2kIdx !== -1) {
    return { format: 'j2k', buffer: photoChunk.subarray(j2kIdx) };
  }

  // Standard JPEG (FF D8 FF)
  const jpgIdx = photoChunk.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
  if (jpgIdx !== -1) {
    return { format: 'jpeg', buffer: photoChunk.subarray(jpgIdx) };
  }

  // PNG (89 50 4E 47)
  const pngIdx = photoChunk.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (pngIdx !== -1) {
    return { format: 'png', buffer: photoChunk.subarray(pngIdx) };
  }

  return null;
}

async function decodeEmbeddedPhotoToPng(photoChunk) {
  const located = locateEmbeddedPhotoSlice(photoChunk);
  if (!located) return null;

  if (located.format === 'jpeg' || located.format === 'png') {
    return sharp(located.buffer).png().toBuffer();
  }

  const decoded = openjpeg(new Uint8Array(located.buffer), located.format);
  if (!decoded || !decoded.width || !decoded.height || !decoded.data?.length) {
    return null;
  }

  const pixelCount = decoded.width * decoded.height;
  const channels = Math.round(decoded.data.length / pixelCount);
  if (channels !== 1 && channels !== 3 && channels !== 4) {
    return null;
  }

  return sharp(Buffer.from(decoded.data), {
    raw: { width: decoded.width, height: decoded.height, channels },
  })
    .png()
    .toBuffer();
}

function splitSecureQrFields(decompressed) {
  // Collect delimiter offsets (0xFF) for UIDAI text header fields
  const delimiterIndices = [];
  for (let i = 0; i < decompressed.length; i += 1) {
    if (decompressed[i] === 0xff) {
      delimiterIndices.push(i);
      if (delimiterIndices.length >= 20) break;
    }
  }

  const firstField =
    delimiterIndices.length > 0
      ? decompressed.subarray(0, delimiterIndices[0]).toString('latin1')
      : '';
  const hasExplicitVersion = /^V\d+$/i.test(firstField);

  // V2/V3/V4/V5 has explicit version token at index 0 followed by 16 demographic tokens (total 17 delimiters);
  // legacy unversioned has 16 delimiters starting with indicator byte.
  const expectedTextFieldCount = hasExplicitVersion ? 17 : 16;
  if (delimiterIndices.length < expectedTextFieldCount) {
    return null;
  }

  const fields = [];
  let cursor = 0;
  for (let i = 0; i < expectedTextFieldCount; i += 1) {
    const end = delimiterIndices[i];
    fields.push(decompressed.subarray(cursor, end).toString('utf8'));
    cursor = end + 1;
  }

  const version = hasExplicitVersion ? fields[0].toUpperCase() : 'V1';
  const offset = hasExplicitVersion ? 1 : 0;
  const indicatorRaw = fields[offset];
  const emailMobileIndicator = Number(
    indicatorRaw.length === 1 && indicatorRaw.charCodeAt(0) < 48
      ? indicatorRaw.charCodeAt(0)
      : indicatorRaw
  );
  if (![0, 1, 2, 3].includes(emailMobileIndicator)) {
    return null;
  }

  // Per UIDAI spec: 3 => email(32) + mobile(32) hashes, 1 or 2 => single 32-byte hash, 0 => none
  let trailingHashBytes = 0;
  if (emailMobileIndicator === 3) trailingHashBytes = 64;
  else if (emailMobileIndicator === 1 || emailMobileIndicator === 2) {
    trailingHashBytes = 32;
  }

  const signatureLength = 256;
  const minEnd = cursor + trailingHashBytes + signatureLength;
  if (decompressed.length < minEnd) {
    return null;
  }

  const referenceId = String(fields[offset + 1] || '').trim();
  const name = String(fields[offset + 2] || '').trim();
  const dob = String(fields[offset + 3] || '').trim();
  const gender = String(fields[offset + 4] || '').trim();

  const signatureStart = decompressed.length - signatureLength;
  const photoEnd = signatureStart - trailingHashBytes;
  const photoChunk = decompressed.subarray(cursor, photoEnd);
  const signedData = decompressed.subarray(0, signatureStart);
  const signature = decompressed.subarray(signatureStart);

  // Mask Aadhaar using only last 4 digits found inside Reference ID (never storing full Aadhaar)
  const last4Match = referenceId.match(/^(\d{4})/);
  const maskedAadhaar = last4Match ? `********${last4Match[1]}` : '';

  return {
    version,
    emailMobileIndicator,
    referenceId,
    maskedAadhaar,
    name,
    dob,
    gender,
    photoChunk,
    signedData,
    signature,
  };
}

function extractX509Cn(dnText, fallbackName = '') {
  const cnMatch = String(dnText || '').match(/(?:^|\n)CN=(.+)$/m);
  if (cnMatch && cnMatch[1].trim()) return cnMatch[1].trim();
  const oMatch = String(dnText || '').match(/(?:^|\n)O=(.+)$/m);
  if (oMatch && oMatch[1].trim()) return oMatch[1].trim();
  return fallbackName;
}

function normalizeSha256Hex(rawHex) {
  return String(rawHex || '')
    .replace(/[^a-fA-F0-9]/g, '')
    .toUpperCase();
}

function parseTrustedManifest(certsDir, trustedSha256List) {
  const manifestPath = path.join(certsDir, 'trusted-certificates.json');
  const pinnedBySha = new Map();

  if (fsSync.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fsSync.readFileSync(manifestPath, 'utf8'));
      const list = Array.isArray(parsed?.certificates) ? parsed.certificates : [];
      for (const entry of list) {
        const sha = normalizeSha256Hex(entry?.sha256);
        if (!sha) continue;
        pinnedBySha.set(sha, {
          fileName: entry?.fileName ? String(entry.fileName) : '',
          purpose: String(entry?.purpose || '').trim().toLowerCase(),
          description: entry?.description ? String(entry.description) : '',
        });
      }
    } catch {
      // Malformed manifest leaves pinnedBySha empty (fail-closed)
    }
  }

  const envShaSource = Array.isArray(trustedSha256List)
    ? trustedSha256List
    : String(env.uidaiTrustedCertSha256 || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  for (const rawSha of envShaSource) {
    const sha = normalizeSha256Hex(rawSha);
    if (sha && !pinnedBySha.has(sha)) {
      pinnedBySha.set(sha, { fileName: '', purpose: 'secure_qr', description: 'Env pinned SHA-256' });
    }
  }

  return pinnedBySha;
}

function detectWrongPurposeCert(fileName, x509, pinnedMeta) {
  const token = `${fileName} ${x509.subject} ${x509.issuer}`.toLowerCase();
  if (pinnedMeta && pinnedMeta.purpose && pinnedMeta.purpose !== 'secure_qr') {
    return `Certificate purpose "${pinnedMeta.purpose}" is not valid for Aadhaar Secure QR verification.`;
  }
  if (
    token.includes('encrypt') ||
    token.includes('pid_') ||
    token.includes('auth_encrypt') ||
    token.includes('key encipherment')
  ) {
    return 'PID encryption certificates cannot be used for Aadhaar Secure QR digital signature verification.';
  }
  if (
    token.includes('offline_publickey') ||
    token.includes('offline_ekyc') ||
    token.includes('paperless') ||
    token.includes('auth_sign')
  ) {
    return 'Paperless Offline e-KYC / Auth XML certificates cannot be substituted unless explicitly published by UIDAI for Secure QR.';
  }
  if (Array.isArray(x509.keyUsage) && x509.keyUsage.length > 0) {
    const lowerUsages = x509.keyUsage.map((u) => String(u).toLowerCase());
    const hasDigSig = lowerUsages.some(
      (u) => u.includes('digital signature') || u.includes('digitalsignature')
    );
    const hasEncOnly = lowerUsages.some(
      (u) => u.includes('encipherment') && !hasDigSig
    );
    if (hasEncOnly || !hasDigSig) {
      return 'Certificate KeyUsage does not permit digital signature verification.';
    }
  }
  return '';
}

function evaluateTrustedCertificates(customDir, { trustedSha256List, now = new Date() } = {}) {
  const certsDir =
    customDir ||
    env.uidaiCertsDir ||
    path.resolve(__dirname, '../../certs/uidai');

  if (!certsDir || !fsSync.existsSync(certsDir)) {
    return { validCerts: [], rejectedCerts: [], certsDirMissing: true };
  }

  const entries = fsSync.readdirSync(certsDir, { withFileTypes: true });
  const certFiles = entries.filter(
    (entry) => entry.isFile() && /\.(cer|crt|pem)$/i.test(entry.name)
  );

  if (certFiles.length === 0) {
    return { validCerts: [], rejectedCerts: [], certsDirMissing: false };
  }

  const pinnedBySha = parseTrustedManifest(certsDir, trustedSha256List);
  const validCerts = [];
  const rejectedCerts = [];
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();

  for (const entry of certFiles) {
    const raw = fsSync.readFileSync(path.join(certsDir, entry.name));
    let x509;
    try {
      x509 = new crypto.X509Certificate(raw);
    } catch {
      rejectedCerts.push({
        fileName: entry.name,
        certificateName: entry.name,
        certificateIssuer: '',
        validFrom: null,
        validTo: null,
        status: 'Untrusted',
        reason: `Unreadable or malformed X.509 certificate file (${entry.name}).`,
      });
      continue;
    }

    const sha256 = normalizeSha256Hex(x509.fingerprint256);
    const pinnedMeta = pinnedBySha.get(sha256);
    const certName = `${entry.name} (${extractX509Cn(x509.subject, entry.name)})`;
    const certIssuer = extractX509Cn(x509.issuer, '');
    const validFromDate = x509.validFromDate || new Date(x509.validFrom);
    const validToDate = x509.validToDate || new Date(x509.validTo);
    const keyDetails = x509.publicKey?.asymmetricKeyDetails || {};
    const isRsa2048Plus =
      x509.publicKey?.asymmetricKeyType === 'rsa' &&
      Number(keyDetails.modulusLength || 0) >= 2048;

    const wrongPurposeReason = detectWrongPurposeCert(entry.name, x509, pinnedMeta);
    if (wrongPurposeReason) {
      rejectedCerts.push({
        fileName: entry.name,
        certificateName: certName,
        certificateIssuer: certIssuer,
        validFrom: validFromDate,
        validTo: validToDate,
        x509,
        status: 'Wrong Purpose',
        reason: wrongPurposeReason,
      });
      continue;
    }

    if (!pinnedMeta) {
      rejectedCerts.push({
        fileName: entry.name,
        certificateName: certName,
        certificateIssuer: certIssuer,
        validFrom: validFromDate,
        validTo: validToDate,
        x509,
        status: 'Untrusted',
        reason: `Certificate "${certName}" exists in directory but is not explicitly trusted/pinned in trusted-certificates.json.`,
      });
      continue;
    }

    if (!isRsa2048Plus) {
      rejectedCerts.push({
        fileName: entry.name,
        certificateName: certName,
        certificateIssuer: certIssuer,
        validFrom: validFromDate,
        validTo: validToDate,
        x509,
        status: 'Wrong Purpose',
        reason: `Certificate "${certName}" does not use an RSA >= 2048-bit public key.`,
      });
      continue;
    }

    if (
      Number.isNaN(validFromDate.getTime()) ||
      Number.isNaN(validToDate.getTime()) ||
      nowMs > validToDate.getTime()
    ) {
      rejectedCerts.push({
        fileName: entry.name,
        certificateName: certName,
        certificateIssuer: certIssuer,
        validFrom: validFromDate,
        validTo: validToDate,
        x509,
        status: 'Expired',
        reason: `Official UIDAI certificate "${certName}" expired on ${validToDate.toISOString().slice(0, 10)}. Configure a current non-expired Secure QR certificate.`,
      });
      continue;
    }

    if (nowMs < validFromDate.getTime()) {
      rejectedCerts.push({
        fileName: entry.name,
        certificateName: certName,
        certificateIssuer: certIssuer,
        validFrom: validFromDate,
        validTo: validToDate,
        x509,
        status: 'Not Yet Valid',
        reason: `Certificate "${certName}" is not valid until ${validFromDate.toISOString().slice(0, 10)}.`,
      });
      continue;
    }

    validCerts.push({
      fileName: entry.name,
      certificateName: certName,
      certificateIssuer: certIssuer,
      validFrom: validFromDate,
      validTo: validToDate,
      status: 'Valid',
      x509,
    });
  }

  return { validCerts, rejectedCerts, certsDirMissing: false };
}

function emptyCertMeta(status = 'Not Checked', overrides = {}) {
  return {
    certificateName: overrides.certificateName || '',
    certificateIssuer: overrides.certificateIssuer || '',
    certificateValidFrom: overrides.validFrom || null,
    certificateValidTo: overrides.validTo || null,
    certificateStatus: status,
  };
}

async function verifyUidaiSecureQrDocument(
  fileBuffer,
  mimeType,
  { certsDir, trustedSha256List, now } = {}
) {
  let scanRes = {
    qrString: null,
    pdfInvalid: false,
    pdfTextExtracted: false,
    extractedTextName: '',
    extractedTextDob: '',
    extractedTextMaskedAadhaar: '',
  };
  try {
    scanRes = await scanDocumentForQrAndText(fileBuffer, mimeType);
  } catch {
    scanRes.qrString = null;
  }

  const qrString = scanRes.qrString;
  const textHints = {
    pdfInvalid: Boolean(scanRes.pdfInvalid),
    pdfTextExtracted: Boolean(scanRes.pdfTextExtracted),
    extractedTextName: scanRes.extractedTextName || '',
    extractedTextDob: scanRes.extractedTextDob || '',
    extractedTextMaskedAadhaar: scanRes.extractedTextMaskedAadhaar || '',
  };

  if (!qrString) {
    return {
      ...textHints,
      qrDetected: false,
      qrVersion: null,
      signatureVerified: false,
      authenticityStatus: 'No QR Code',
      authenticityMessage: textHints.pdfInvalid
        ? 'Uploaded Aadhaar PDF could not be parsed cleanly. Marked for Manual Review.'
        : 'No verifiable Secure QR code was detected in the uploaded Aadhaar document. Marked for Manual Review.',
      aadhaarVerifiedName: '',
      aadhaarVerifiedDob: '',
      precheckName: textHints.extractedTextName,
      precheckDob: textHints.extractedTextDob,
      aadhaarNumberMasked: textHints.extractedTextMaskedAadhaar,
      aadhaarReferenceId: '',
      extractedPhotoPngBuffer: null,
      ...emptyCertMeta('Not Checked'),
    };
  }

  if (!/^\d{150,}$/.test(qrString)) {
    return {
      ...textHints,
      qrDetected: true,
      qrVersion: 'non-secure',
      signatureVerified: false,
      authenticityStatus: 'No QR Code',
      authenticityMessage:
        'QR code detected, but it is not a signed UIDAI Secure QR Code. Marked for Manual Review.',
      aadhaarVerifiedName: '',
      aadhaarVerifiedDob: '',
      precheckName: textHints.extractedTextName,
      precheckDob: textHints.extractedTextDob,
      aadhaarNumberMasked: textHints.extractedTextMaskedAadhaar,
      aadhaarReferenceId: '',
      extractedPhotoPngBuffer: null,
      ...emptyCertMeta('Not Checked'),
    };
  }

  let decompressed;
  try {
    const rawBytes = bigIntDecimalToBuffer(qrString);
    decompressed = zlib.gunzipSync(rawBytes);
  } catch {
    return {
      ...textHints,
      qrDetected: true,
      qrVersion: 'malformed',
      signatureVerified: false,
      authenticityStatus: 'Invalid Signature',
      authenticityMessage:
        'UIDAI Secure QR payload decompression failed or payload is corrupted.',
      aadhaarVerifiedName: '',
      aadhaarVerifiedDob: '',
      precheckName: '',
      precheckDob: '',
      aadhaarNumberMasked: textHints.extractedTextMaskedAadhaar,
      aadhaarReferenceId: '',
      extractedPhotoPngBuffer: null,
      ...emptyCertMeta('Not Checked'),
    };
  }

  const parsed = splitSecureQrFields(decompressed);
  if (!parsed) {
    return {
      ...textHints,
      qrDetected: true,
      qrVersion: 'malformed',
      signatureVerified: false,
      authenticityStatus: 'Invalid Signature',
      authenticityMessage:
        'Decoded Secure QR payload is malformed or does not match official UIDAI Secure QR binary framing.',
      aadhaarVerifiedName: '',
      aadhaarVerifiedDob: '',
      precheckName: '',
      precheckDob: '',
      aadhaarNumberMasked: textHints.extractedTextMaskedAadhaar,
      aadhaarReferenceId: '',
      extractedPhotoPngBuffer: null,
      ...emptyCertMeta('Not Checked'),
    };
  }

  let extractedPhotoPngBuffer = null;
  try {
    extractedPhotoPngBuffer = await decodeEmbeddedPhotoToPng(parsed.photoChunk);
  } catch {
    extractedPhotoPngBuffer = null;
  }

  const certCheck = evaluateTrustedCertificates(certsDir, {
    trustedSha256List,
    now,
  });

  if (certCheck.validCerts.length === 0) {
    const primaryRejected = certCheck.rejectedCerts[0] || null;
    const certStatus = primaryRejected ? primaryRejected.status : 'Missing';
    const message = primaryRejected
      ? primaryRejected.reason
      : 'No active, explicitly trusted official UIDAI Secure QR certificate (.cer/.pem) is configured. Verify QR externally using the official UIDAI QR Code Reader.';

    return {
      ...textHints,
      qrDetected: true,
      qrVersion: parsed.version,
      signatureVerified: false,
      authenticityStatus: 'Integration Required',
      authenticityMessage: message,
      aadhaarVerifiedName: '',
      aadhaarVerifiedDob: '',
      precheckName: parsed.name || textHints.extractedTextName,
      precheckDob: parsed.dob || textHints.extractedTextDob,
      aadhaarNumberMasked: parsed.maskedAadhaar || textHints.extractedTextMaskedAadhaar,
      aadhaarReferenceId: parsed.referenceId,
      extractedPhotoPngBuffer,
      ...emptyCertMeta(certStatus, primaryRejected || {}),
    };
  }

  let matchedCert = null;
  for (const cert of certCheck.validCerts) {
    try {
      const ok = crypto.verify(
        'RSA-SHA256',
        parsed.signedData,
        cert.x509.publicKey,
        parsed.signature
      );
      if (ok) {
        matchedCert = cert;
        break;
      }
    } catch {
      // Try next valid trusted cert
    }
  }

  if (!matchedCert) {
    // Check whether signature matched a pinned but expired certificate (requires cert update -> Manual Review / Pre-check)
    const expiredPinned = certCheck.rejectedCerts.filter(
      (c) => c.status === 'Expired' && c.x509
    );
    for (const expCert of expiredPinned) {
      try {
        if (
          crypto.verify(
            'RSA-SHA256',
            parsed.signedData,
            expCert.x509.publicKey,
            parsed.signature
          )
        ) {
          return {
            ...textHints,
            qrDetected: true,
            qrVersion: parsed.version,
            signatureVerified: false,
            authenticityStatus: 'Integration Required',
            authenticityMessage: expCert.reason,
            aadhaarVerifiedName: '',
            aadhaarVerifiedDob: '',
            precheckName: parsed.name || textHints.extractedTextName,
            precheckDob: parsed.dob || textHints.extractedTextDob,
            aadhaarNumberMasked: parsed.maskedAadhaar || textHints.extractedTextMaskedAadhaar,
            aadhaarReferenceId: parsed.referenceId,
            extractedPhotoPngBuffer,
            ...emptyCertMeta('Expired', expCert),
          };
        }
      } catch {
        // ignore
      }
    }

    const activeCertSummary = certCheck.validCerts[0];
    return {
      ...textHints,
      qrDetected: true,
      qrVersion: parsed.version,
      signatureVerified: false,
      authenticityStatus: 'Invalid Signature',
      authenticityMessage:
        'UIDAI Secure QR RSA-2048 digital signature verification failed against configured trusted certificates.',
      aadhaarVerifiedName: '',
      aadhaarVerifiedDob: '',
      precheckName: '',
      precheckDob: '',
      aadhaarNumberMasked: parsed.maskedAadhaar || textHints.extractedTextMaskedAadhaar,
      aadhaarReferenceId: parsed.referenceId,
      extractedPhotoPngBuffer: null,
      ...emptyCertMeta(activeCertSummary.status, activeCertSummary),
    };
  }

  return {
    ...textHints,
    qrDetected: true,
    qrVersion: parsed.version,
    signatureVerified: true,
    authenticityStatus: 'Verified',
    authenticityMessage: `UIDAI Secure QR (${parsed.version}) RSA-SHA256 digital signature verified.`,
    aadhaarVerifiedName: parsed.name,
    aadhaarVerifiedDob: parsed.dob,
    precheckName: parsed.name,
    precheckDob: parsed.dob,
    aadhaarNumberMasked: parsed.maskedAadhaar || textHints.extractedTextMaskedAadhaar,
    aadhaarReferenceId: parsed.referenceId,
    extractedPhotoPngBuffer,
    ...emptyCertMeta(matchedCert.status, matchedCert),
  };
}

/**
 * Helper exported primarily for generating valid & invalid signed Secure QR byte
 * payloads during automated tests without external dependencies.
 */
function buildSignedSecureQrPayload({
  version = 'V3',
  emailMobileIndicator = 0,
  referenceId = '123420261204101500000',
  name = 'Test Citizen',
  dob = '01-01-1990',
  gender = 'M',
  photoBuffer = Buffer.alloc(0),
  privateKeyPem,
  corruptSignature = false,
}) {
  const fields = [
    version,
    String(emailMobileIndicator),
    referenceId,
    name,
    dob,
    gender,
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ];
  const sep = Buffer.from([0xff]);
  const headerBuf = Buffer.concat(
    fields.map((f) => Buffer.concat([Buffer.from(String(f), 'utf8'), sep]))
  );
  const signedData = Buffer.concat([headerBuf, photoBuffer]);
  const signature = crypto.sign('RSA-SHA256', signedData, privateKeyPem);
  if (corruptSignature) {
    signature[0] ^= 0xff;
  }
  const fullPayload = Buffer.concat([signedData, signature]);
  const gzipped = zlib.gzipSync(fullPayload);
  return BigInt(`0x${gzipped.toString('hex')}`).toString(10);
}

async function ensureDirExists(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

module.exports = {
  scanDocumentForQrAndText,
  scanQrFromDocument,
  verifyUidaiSecureQrDocument,
  evaluateTrustedCertificates,
  buildSignedSecureQrPayload,
  ensureDirExists,
};
