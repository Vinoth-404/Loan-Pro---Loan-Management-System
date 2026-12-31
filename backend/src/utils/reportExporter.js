const zlib = require('zlib');

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizePdfText(value) {
  return String(value ?? '')
    .replace(/₹/g, 'INR ')
    .replace(/€/g, 'EUR ')
    .replace(/£/g, 'GBP ')
    .replace(/–|—/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function sanitizePdfSegment(value) {
  return String(value ?? '')
    .replace(/€/g, 'EUR ')
    .replace(/£/g, 'GBP ')
    .replace(/–|—/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function truncateText(value, maxChars) {
  const str = String(value ?? '');
  if (str.length <= maxChars) return str;
  if (maxChars <= 3) return str.slice(0, maxChars);
  return `${str.slice(0, maxChars - 3)}...`;
}

// Approximate Helvetica glyph width ratio relative to font size
function estimateCharWidthRatio(ch, isBold = false) {
  if (ch === '₹') return 0.56;
  if (ch === ' ') return 0.28;
  if ('ilI.,:;|!`\'"'.includes(ch)) return isBold ? 0.29 : 0.26;
  if ('fjrt()-/[]{}'.includes(ch)) return isBold ? 0.36 : 0.33;
  if ('mwMW@%&'.includes(ch)) return isBold ? 0.84 : 0.79;
  if ('ABCDEFGHKNOPQRSTUVXYZ'.includes(ch)) return isBold ? 0.72 : 0.67;
  if (ch >= '0' && ch <= '9') return 0.556;
  return isBold ? 0.54 : 0.5;
}

function measureTextWidth(text, fontSize, isBold = false) {
  const str = String(text ?? '');
  let total = 0;
  for (let i = 0; i < str.length; i += 1) {
    total += estimateCharWidthRatio(str[i], isBold) * fontSize;
  }
  return total;
}

function wrapPdfText(text, maxWidthPt, fontSize, isBold = false) {
  const raw = String(text ?? '').trim();
  if (!raw) return ['-'];

  const paragraphs = raw.split(/\r?\n/);
  const lines = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measureTextWidth(candidate, fontSize, isBold) <= maxWidthPt) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          current = '';
        }
        if (measureTextWidth(word, fontSize, isBold) <= maxWidthPt) {
          current = word;
        } else {
          let chunk = '';
          for (const ch of word) {
            if (measureTextWidth(chunk + ch, fontSize, isBold) <= maxWidthPt) {
              chunk += ch;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : ['-'];
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngToPdfImage(pngBuffer) {
  const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (pngBuffer.length < 24 || !pngBuffer.subarray(0, 8).equals(PNG_SIG)) {
    return null;
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 2;
  let interlace = 0;
  let palette = null;
  let transparency = null;
  const idatChunks = [];

  while (offset + 8 <= pngBuffer.length) {
    const len = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > pngBuffer.length) break;

    const chunkData = pngBuffer.subarray(dataStart, dataEnd);
    if (type === 'IHDR' && len >= 13) {
      width = chunkData.readUInt32BE(0);
      height = chunkData.readUInt32BE(4);
      bitDepth = chunkData[8];
      colorType = chunkData[9];
      interlace = chunkData[12];
    } else if (type === 'PLTE') {
      palette = chunkData;
    } else if (type === 'tRNS') {
      transparency = chunkData;
    } else if (type === 'IDAT') {
      idatChunks.push(chunkData);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (
    !width ||
    !height ||
    bitDepth !== 8 ||
    interlace !== 0 ||
    idatChunks.length === 0 ||
    ![0, 2, 3, 4, 6].includes(colorType)
  ) {
    return null;
  }

  const samplesPerPixel =
    colorType === 0
      ? 1
      : colorType === 2
        ? 3
        : colorType === 3
          ? 1
          : colorType === 4
            ? 2
            : 4;
  const bpp = samplesPerPixel;
  const stride = width * bpp;
  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  if (inflated.length < height * (stride + 1)) {
    return null;
  }

  const rawPixels = Buffer.alloc(height * stride);
  for (let row = 0; row < height; row += 1) {
    const filterType = inflated[row * (stride + 1)];
    const srcStart = row * (stride + 1) + 1;
    const dstOffset = row * stride;
    const prevRowOffset = (row - 1) * stride;

    for (let x = 0; x < stride; x += 1) {
      const val = inflated[srcStart + x];
      const a = x >= bpp ? rawPixels[dstOffset + x - bpp] : 0;
      const b = row > 0 ? rawPixels[prevRowOffset + x] : 0;
      const c = row > 0 && x >= bpp ? rawPixels[prevRowOffset + x - bpp] : 0;

      let recon = val;
      if (filterType === 1) recon = (val + a) & 0xff;
      else if (filterType === 2) recon = (val + b) & 0xff;
      else if (filterType === 3) recon = (val + Math.floor((a + b) / 2)) & 0xff;
      else if (filterType === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;
      rawPixels[dstOffset + x] = recon;
    }
  }

  if (colorType === 2) {
    return {
      width,
      height,
      colorSpace: '/DeviceRGB',
      filter: '/FlateDecode',
      data: zlib.deflateSync(rawPixels),
      alphaData: null,
    };
  }

  if (colorType === 0) {
    return {
      width,
      height,
      colorSpace: '/DeviceGray',
      filter: '/FlateDecode',
      data: zlib.deflateSync(rawPixels),
      alphaData: null,
    };
  }

  const pixelCount = width * height;
  const rgbBuf = Buffer.alloc(pixelCount * 3);
  const alphaBuf = Buffer.alloc(pixelCount);
  let hasNonOpaqueAlpha = false;

  if (colorType === 3 && palette) {
    for (let i = 0; i < pixelCount; i += 1) {
      const idx = rawPixels[i];
      const pOff = idx * 3;
      rgbBuf[i * 3] = pOff + 2 < palette.length ? palette[pOff] : 0;
      rgbBuf[i * 3 + 1] = pOff + 2 < palette.length ? palette[pOff + 1] : 0;
      rgbBuf[i * 3 + 2] = pOff + 2 < palette.length ? palette[pOff + 2] : 0;
      const a =
        transparency && idx < transparency.length ? transparency[idx] : 255;
      alphaBuf[i] = a;
      if (a < 255) hasNonOpaqueAlpha = true;
    }
  } else if (colorType === 4) {
    for (let i = 0; i < pixelCount; i += 1) {
      const g = rawPixels[i * 2];
      const a = rawPixels[i * 2 + 1];
      rgbBuf[i * 3] = g;
      rgbBuf[i * 3 + 1] = g;
      rgbBuf[i * 3 + 2] = g;
      alphaBuf[i] = a;
      if (a < 255) hasNonOpaqueAlpha = true;
    }
  } else if (colorType === 6) {
    for (let i = 0; i < pixelCount; i += 1) {
      rgbBuf[i * 3] = rawPixels[i * 4];
      rgbBuf[i * 3 + 1] = rawPixels[i * 4 + 1];
      rgbBuf[i * 3 + 2] = rawPixels[i * 4 + 2];
      const a = rawPixels[i * 4 + 3];
      alphaBuf[i] = a;
      if (a < 255) hasNonOpaqueAlpha = true;
    }
  } else {
    return null;
  }

  return {
    width,
    height,
    colorSpace: '/DeviceRGB',
    filter: '/FlateDecode',
    data: zlib.deflateSync(rgbBuf),
    alphaData: hasNonOpaqueAlpha ? zlib.deflateSync(alphaBuf) : null,
  };
}

function decodeJpegToPdfImage(jpegBuffer) {
  if (jpegBuffer.length < 4 || jpegBuffer[0] !== 0xff || jpegBuffer[1] !== 0xd8) {
    return null;
  }
  let pos = 2;
  while (pos + 4 < jpegBuffer.length) {
    if (jpegBuffer[pos] !== 0xff) {
      pos += 1;
      continue;
    }
    const marker = jpegBuffer[pos + 1];
    pos += 2;
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (pos + 2 > jpegBuffer.length) break;
    const segLen = jpegBuffer.readUInt16BE(pos);
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isSof && pos + 8 <= jpegBuffer.length) {
      const height = jpegBuffer.readUInt16BE(pos + 3);
      const width = jpegBuffer.readUInt16BE(pos + 5);
      const components = jpegBuffer[pos + 7];
      const colorSpace =
        components === 1
          ? '/DeviceGray'
          : components === 4
            ? '/DeviceCMYK'
            : '/DeviceRGB';
      if (!width || !height) return null;
      return {
        width,
        height,
        colorSpace,
        filter: '/DCTDecode',
        data: jpegBuffer,
        alphaData: null,
      };
    }
    pos += segLen;
  }
  return null;
}

function extractPdfImageFromDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl
    .trim()
    .match(/^data:(image\/(?:png|jpeg|jpg));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;

  try {
    const mime = match[1].toLowerCase();
    const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (mime === 'image/png') return decodePngToPdfImage(buf);
    return decodeJpegToPdfImage(buf);
  } catch {
    return null;
  }
}

/**
 * Emit text operators supporting Helvetica + crisp Type3 vector Rupee glyph ('r' -> U+20B9).
 */
function emitTextOps({
  text,
  x,
  y,
  boxWidth = 0,
  align = 'left',
  fontSize = 8,
  isBold = false,
  rgb = [0.067, 0.094, 0.153],
}) {
  const str = String(text ?? '');
  const ops = [];
  const totalWidth = measureTextWidth(str, fontSize, isBold);

  let startX = x;
  if (align === 'right' && boxWidth > 0) {
    startX = x + Math.max(0, boxWidth - totalWidth);
  } else if (align === 'center' && boxWidth > 0) {
    startX = x + Math.max(0, (boxWidth - totalWidth) / 2);
  }

  const [r, g, b] = rgb;
  ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
  ops.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG`);

  const fontName = isBold ? '/F2' : '/F1';

  if (!str.includes('₹')) {
    ops.push(`BT ${fontName} ${fontSize} Tf ${startX.toFixed(2)} ${y.toFixed(2)} Td`);
    ops.push(`(${sanitizePdfSegment(str)}) Tj ET`);
    return ops;
  }

  // Split around '₹' so Type3 Rupee font (/F3) and Helvetica mix seamlessly
  const parts = str.split(/(₹)/);
  let cursorX = startX;
  for (const part of parts) {
    if (!part) continue;
    if (part === '₹') {
      ops.push(`BT /F3 ${fontSize} Tf ${cursorX.toFixed(2)} ${y.toFixed(2)} Td (r) Tj ET`);
      cursorX += 0.56 * fontSize;
    } else {
      ops.push(
        `BT ${fontName} ${fontSize} Tf ${cursorX.toFixed(2)} ${y.toFixed(2)} Td (${sanitizePdfSegment(part)}) Tj ET`
      );
      cursorX += measureTextWidth(part, fontSize, isBold);
    }
  }
  return ops;
}

/**
 * Generate a native SpreadsheetML (.xls) XML workbook opening directly in
 * Excel, LibreOffice Calc, and Google Sheets without external dependencies.
 */
function buildExcelXml({
  title,
  companyName = 'Loan Pro Management',
  branchName = '',
  generatedAt = '',
  filterSummary = 'None',
  summaryPairs = [],
  columns = [],
  rows = [],
}) {
  const colCount = Math.max(columns.length, 2);
  const colWidths = columns
    .map(() => '<Column ss:AutoFitWidth="1" ss:Width="130"/>')
    .join('\n      ');
  const displayCompany = branchName ? `${companyName} (${branchName})` : companyName;

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"',
    ' xmlns:o="urn:schemas-microsoft-com:office:office"',
    ' xmlns:x="urn:schemas-microsoft-com:office:excel"',
    ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">',
    '  <Styles>',
    '    <Style ss:ID="Title"><Font ss:Bold="1" ss:Size="14"/></Style>',
    '    <Style ss:ID="Meta"><Font ss:Size="10" ss:Color="#4B5563"/></Style>',
    '    <Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#17253B" ss:Pattern="Solid"/></Style>',
    '    <Style ss:ID="SummaryLabel"><Font ss:Bold="1"/><Interior ss:Color="#F3F4F6" ss:Pattern="Solid"/></Style>',
    '    <Style ss:ID="SummaryVal"><Interior ss:Color="#F9FAFB" ss:Pattern="Solid"/></Style>',
    '  </Styles>',
    '  <Worksheet ss:Name="Report">',
    '    <Table>',
    `      ${colWidths}`,
    `      <Row><Cell ss:MergeAcross="${colCount - 1}" ss:StyleID="Title"><Data ss:Type="String">${escapeXml(`${displayCompany} - ${title}`)}</Data></Cell></Row>`,
    `      <Row><Cell ss:MergeAcross="${colCount - 1}" ss:StyleID="Meta"><Data ss:Type="String">${escapeXml(`Filters: ${filterSummary} | Generated: ${generatedAt}`)}</Data></Cell></Row>`,
    '      <Row/>',
  ];

  if (summaryPairs.length > 0) {
    for (const pair of summaryPairs) {
      lines.push(
        `      <Row><Cell ss:StyleID="SummaryLabel"><Data ss:Type="String">${escapeXml(pair.label)}</Data></Cell><Cell ss:StyleID="SummaryVal"><Data ss:Type="String">${escapeXml(pair.value)}</Data></Cell></Row>`
      );
    }
    lines.push('      <Row/>');
  }

  if (columns.length > 0) {
    const headerCells = columns
      .map(
        (col) =>
          `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(col.label)}</Data></Cell>`
      )
      .join('');
    lines.push(`      <Row>${headerCells}</Row>`);

    for (const row of rows) {
      const cells = columns
        .map((col) => {
          const val = row[col.excelKey || col.exportKey || col.key];
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<Cell><Data ss:Type="Number">${val}</Data></Cell>`;
          }
          return `<Cell><Data ss:Type="String">${escapeXml(val ?? '-')}</Data></Cell>`;
        })
        .join('');
      lines.push(`      <Row>${cells}</Row>`);
    }
  }

  lines.push('    </Table>', '  </Worksheet>', '</Workbook>');
  return Buffer.from(lines.join('\n'), 'utf8');
}

/**
 * Legacy helper retained for Customer Receipt & Loan Statement PDFs.
 */
function assemblePdfDocument(pageStreams, pageWidth = 842, pageHeight = 595) {
  const objects = [];
  const addObj = (content) => {
    objects.push(content);
    return objects.length;
  };

  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pagesObjId = addObj('');

  const pageIds = [];
  for (const streamBody of pageStreams) {
    const len = Buffer.byteLength(streamBody, 'latin1');
    const contentId = addObj(
      `<< /Length ${len} >>\nstream\n${streamBody}\nendstream`
    );
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesObjId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[pagesObjId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesObjId} 0 R >>`);

  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  let currentOffset = Buffer.byteLength(chunks[0], 'latin1');

  objects.forEach((body, idx) => {
    const entry = `${idx + 1} 0 obj\n${body}\nendobj\n`;
    offsets.push(currentOffset);
    chunks.push(entry);
    currentOffset += Buffer.byteLength(entry, 'latin1');
  });

  const xrefStart = currentOffset;
  chunks.push(`xref\n0 ${objects.length + 1}\n`);
  chunks.push('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i += 1) {
    chunks.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  chunks.push(
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF`
  );

  return Buffer.from(chunks.join(''), 'latin1');
}

/**
 * Assemble valid binary PDF 1.4 objects cleanly (supports Helvetica, Type3 Rupee, and Image XObjects).
 */
function compilePdf14Document({ pageStreams, logoImage = null }) {
  const PAGE_W = 842;
  const PAGE_H = 595;

  const binaryEntries = new Map();
  const objects = [];
  const addObj = (body, binaryParts = null) => {
    objects.push(body);
    const id = objects.length;
    if (binaryParts) {
      binaryEntries.set(id, binaryParts);
    }
    return id;
  };

  const fontRegularId = addObj(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  );
  const fontBoldId = addObj(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'
  );

  // Type3 crisp vector Indian Rupee glyph (char code 114 'r' -> U+20B9)
  const rupeeProc =
    '560 0 40 -20 520 730 d1\n' +
    '68 w 0 J 1 j\n' +
    '45 684 m 515 684 l S\n' +
    '45 502 m 475 502 l S\n' +
    '155 684 m 290 684 365 620 365 510 c 365 395 290 335 155 335 c 80 335 l S\n' +
    '115 335 m 390 12 l S';
  const rupeeProcId = addObj(
    `<< /Length ${Buffer.byteLength(rupeeProc, 'latin1')} >>\nstream\n${rupeeProc}\nendstream`
  );

  const rupeeCmap =
    '/CIDInit /ProcSet findresource begin\n' +
    '12 dict begin\n' +
    'begincmap\n' +
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
    '/CMapName /Rupee-UCS def\n' +
    '/CMapType 2 def\n' +
    '1 begincodespacerange\n<00> <FF>\nendcodespacerange\n' +
    '1 beginbfchar\n<72> <20B9>\nendbfchar\n' +
    'endcmap\n' +
    'CMapName currentdict /CMap defineresource pop\n' +
    'end\nend';
  const rupeeCmapId = addObj(
    `<< /Length ${Buffer.byteLength(rupeeCmap, 'latin1')} >>\nstream\n${rupeeCmap}\nendstream`
  );

  const fontRupeeId = addObj(
    `<< /Type /Font /Subtype /Type3 /FontBBox [0 -40 560 750] /FontMatrix [0.001 0 0 0.001 0 0] /CharProcs << /rupee ${rupeeProcId} 0 R >> /Encoding << /Type /Encoding /Differences [114 /rupee] >> /FirstChar 114 /LastChar 114 /Widths [560] /ToUnicode ${rupeeCmapId} 0 R >>`
  );

  let logoImageObjId = null;
  if (logoImage) {
    let smaskId = null;
    if (logoImage.alphaData) {
      smaskId = addObj(null, {
        header: `<< /Type /XObject /Subtype /Image /Width ${logoImage.width} /Height ${logoImage.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${logoImage.alphaData.length} >>\nstream\n`,
        data: logoImage.alphaData,
        footer: '\nendstream',
      });
    }
    const smaskPart = smaskId ? ` /SMask ${smaskId} 0 R` : '';
    logoImageObjId = addObj(null, {
      header: `<< /Type /XObject /Subtype /Image /Width ${logoImage.width} /Height ${logoImage.height} /ColorSpace ${logoImage.colorSpace} /BitsPerComponent 8 /Filter ${logoImage.filter}${smaskPart} /Length ${logoImage.data.length} >>\nstream\n`,
      data: logoImage.data,
      footer: '\nendstream',
    });
  }

  const pagesObjId = addObj('');
  const xObjectDict = logoImageObjId
    ? ` /XObject << /Im1 ${logoImageObjId} 0 R >>`
    : '';

  const pageIds = [];
  for (const streamBody of pageStreams) {
    const len = Buffer.byteLength(streamBody, 'latin1');
    const contentId = addObj(
      `<< /Length ${len} >>\nstream\n${streamBody}\nendstream`
    );
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesObjId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R /F3 ${fontRupeeId} 0 R >>${xObjectDict} >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[pagesObjId - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesObjId} 0 R >>`);

  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const offsets = [0];
  let currentOffset = chunks[0].length;

  for (let i = 0; i < objects.length; i += 1) {
    const id = i + 1;
    offsets.push(currentOffset);
    const bin = binaryEntries.get(id);
    if (bin) {
      const prefix = Buffer.from(`${id} 0 obj\n${bin.header}`, 'latin1');
      const suffix = Buffer.from(`${bin.footer}\nendobj\n`, 'latin1');
      chunks.push(prefix, bin.data, suffix);
      currentOffset += prefix.length + bin.data.length + suffix.length;
    } else {
      const entry = Buffer.from(`${id} 0 obj\n${objects[i]}\nendobj\n`, 'latin1');
      chunks.push(entry);
      currentOffset += entry.length;
    }
  }

  const xrefStart = currentOffset;
  const xrefLines = [
    `xref\n0 ${objects.length + 1}\n`,
    '0000000000 65535 f \n',
  ];
  for (let i = 1; i <= objects.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  xrefLines.push(
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF`
  );
  chunks.push(Buffer.from(xrefLines.join(''), 'latin1'));

  return Buffer.concat(chunks);
}

function prepareTableSection(sectionSpec, usableWidth) {
  const columns = Array.isArray(sectionSpec.columns) ? sectionSpec.columns : [];
  const rows = Array.isArray(sectionSpec.rows) ? sectionSpec.rows : [];
  const ROW_FONT_SIZE = 7.2;
  const ROW_LINE_H = 9.5;
  const CELL_PAD_X = 4;
  const CELL_PAD_Y = 4.5;
  const headerFontSize = 7.2;

  const defaultWidth = usableWidth / Math.max(columns.length, 1);
  const rawWidths = columns.map((c) => Number(c.width) || defaultWidth);
  const rawTotal = rawWidths.reduce((a, b) => a + b, 0) || usableWidth;
  const colWidths = rawWidths.map((w) => (w / rawTotal) * usableWidth);
  const colXs = [];
  let runX = 36; // MARGIN_X
  for (const w of colWidths) {
    colXs.push(runX);
    runX += w;
  }

  const headerLinesByCol = columns.map((col, idx) =>
    wrapPdfText(
      col.label,
      Math.max(16, colWidths[idx] - CELL_PAD_X * 2),
      headerFontSize,
      true
    )
  );
  const maxHeaderLines = Math.max(1, ...headerLinesByCol.map((arr) => arr.length));
  const tableHeaderHeight = Math.max(22, maxHeaderLines * 9.5 + 8);

  const preparedRows = rows.map((row) => {
    const cellLines = columns.map((col, idx) => {
      const rawVal = row[col.exportKey || col.key];
      const strVal =
        rawVal === null || rawVal === undefined || rawVal === '' ? '-' : String(rawVal);
      return wrapPdfText(
        strVal,
        Math.max(16, colWidths[idx] - CELL_PAD_X * 2),
        ROW_FONT_SIZE,
        Boolean(col.bold)
      );
    });
    const maxLines = Math.max(1, ...cellLines.map((arr) => arr.length));
    const height = Math.max(19, maxLines * ROW_LINE_H + CELL_PAD_Y * 2);
    return { row, cellLines, height };
  });

  return {
    sectionTitle: sectionSpec.sectionTitle || 'DETAILED REPORT',
    countLabel:
      sectionSpec.countLabel || `Total Records in Scope: ${rows.length}`,
    columns,
    rows,
    totalsRow: sectionSpec.totalsRow || null,
    emptyMessage:
      sectionSpec.emptyMessage || 'No records match the selected reporting criteria.',
    colWidths,
    colXs,
    headerFontSize,
    headerLinesByCol,
    tableHeaderHeight,
    preparedRows,
  };
}

/**
 * Generate an official corporate financial institution PDF 1.4 document in A4 landscape
 * with company logo, branch & contact metadata, structured executive summary, proportional columns,
 * word wrapping, repeating page & table headers, totals row, confidentiality notice & Page X of Y.
 */
function buildCorporatePdfBuffer({
  title = 'FINANCIAL REPORT',
  subtitle = 'Operational Financial Statement',
  companyProfile = {},
  companyName = 'Loan Pro Management',
  generatedAt = '',
  metaItems = [],
  summaryPairs = [],
  sectionTitle = 'DETAILED REPORT',
  columns = [],
  rows = [],
  totalsRow = null,
  emptyMessage = 'No records match the selected reporting criteria.',
  sections = null,
  footerNotice = 'Confidential — For Authorized Financial & Internal Management Use Only',
}) {
  const PAGE_W = 842;
  const PAGE_H = 595;
  const MARGIN_X = 36;
  const USABLE_W = PAGE_W - MARGIN_X * 2; // 770 pt
  const BOTTOM_LIMIT = 48;
  const ROW_FONT_SIZE = 7.2;
  const ROW_LINE_H = 9.5;
  const CELL_PAD_X = 4;
  const CELL_PAD_Y = 4.5;
  const MIN_ROW_H = 19;
  const SECTION_GAP = 14;
  const SECTION_HEAD_H = 10;
  const TOTALS_H = 22;
  const EMPTY_H = 30;
  const MASTHEAD_TOP_GAP = 10;
  const MASTHEAD_BOTTOM_GAP = 8;
  const META_MARGIN_BOTTOM = 12;
  const SUMMARY_TITLE_H = 10;
  const SUMMARY_MARGIN_BOTTOM = 14;
  const CONT_HEADER_H = 32;

  const resolvedCompanyName =
    companyProfile.companyName || companyName || 'Loan Pro Management';
  const resolvedBranchName = String(companyProfile.branchName || '').trim();
  const resolvedAddress = String(companyProfile.address || '').trim();
  const normalizedSummaryPairs = Array.isArray(summaryPairs)
    ? summaryPairs
        .map((pair) =>
          Array.isArray(pair) ? { label: pair[0], value: pair[1] } : pair
        )
        .filter((pair) => pair && pair.label)
    : [];
  const contactParts = [];
  if (resolvedBranchName) {
    contactParts.push(`Branch: ${resolvedBranchName}`);
  }
  if (companyProfile.mobileNumber) {
    contactParts.push(`Phone: ${String(companyProfile.mobileNumber).trim()}`);
  }
  if (companyProfile.email) {
    contactParts.push(`Email: ${String(companyProfile.email).trim()}`);
  }
  const contactLine = contactParts.join('  |  ');
  const contactLines = contactLine
    ? wrapPdfText(contactLine, 410, 7.5, false).slice(0, 2)
    : [];
  const logoImage = extractPdfImageFromDataUrl(companyProfile.logoDataUrl);

  const normalizedSections =
    Array.isArray(sections) && sections.length > 0
      ? sections.map((sec) => prepareTableSection(sec, USABLE_W))
      : [
          prepareTableSection(
            {
              sectionTitle,
              columns,
              rows,
              totalsRow,
              emptyMessage,
            },
            USABLE_W
          ),
        ];

  // Exact Page 1 header & summary block heights matching rendered coordinates
  const addressLines = resolvedAddress
    ? wrapPdfText(resolvedAddress, 410, 7.5, false).slice(0, 2)
    : [];
  const headerTextBlockH =
    16 + addressLines.length * 10 + contactLines.length * 10;
  const mastheadHeight = Math.max(logoImage ? 42 : 34, headerTextBlockH + 8);
  const metaStripHeight = metaItems.length > 0 ? 22 : 0;

  const summaryCols = 3;
  const summaryRowCount = Math.ceil(normalizedSummaryPairs.length / summaryCols);
  const summaryCellW = USABLE_W / summaryCols;
  const summaryCellH = 26;
  const summaryBlockH =
    normalizedSummaryPairs.length > 0
      ? SUMMARY_TITLE_H + summaryRowCount * summaryCellH + SUMMARY_MARGIN_BOTTOM
      : 0;

  const page1TopY =
    PAGE_H -
    32 -
    MASTHEAD_TOP_GAP -
    mastheadHeight -
    MASTHEAD_BOTTOM_GAP -
    (metaStripHeight ? metaStripHeight + META_MARGIN_BOTTOM : 0) -
    summaryBlockH;
  const contTopY = PAGE_H - 32 - CONT_HEADER_H;

  const sliceOversizedRow = (entry, maxBodyHeight) => {
    const fitLines = Math.max(
      1,
      Math.floor((maxBodyHeight - CELL_PAD_Y * 2) / ROW_LINE_H)
    );
    const totalLines = Math.max(1, ...entry.cellLines.map((l) => l.length));
    if (totalLines <= fitLines) {
      return { head: entry, tail: null };
    }
    const headCellLines = entry.cellLines.map((lines) =>
      lines.slice(0, fitLines)
    );
    const tailCellLines = entry.cellLines.map((lines) =>
      lines.slice(fitLines)
    );
    const headMaxLines = Math.max(
      1,
      ...headCellLines.map((arr) => arr.length)
    );
    const tailMaxLines = Math.max(
      1,
      ...tailCellLines.map((arr) => arr.length)
    );
    return {
      head: {
        row: entry.row,
        cellLines: headCellLines,
        height: Math.max(MIN_ROW_H, headMaxLines * ROW_LINE_H + CELL_PAD_Y * 2),
      },
      tail: {
        row: entry.row,
        cellLines: tailCellLines,
        height: Math.max(MIN_ROW_H, tailMaxLines * ROW_LINE_H + CELL_PAD_Y * 2),
      },
    };
  };

  // Paginate across one or more prepared sections cleanly without overflowing bounds
  const pages = [];
  let currentPage = { blocks: [] };
  let yCursor = page1TopY;

  const pushPage = () => {
    pages.push(currentPage);
    currentPage = { blocks: [] };
    yCursor = contTopY;
  };

  const hasContentOnCurrentPage = () =>
    currentPage.blocks.length > 0 || pages.length === 0;

  for (let sIdx = 0; sIdx < normalizedSections.length; sIdx += 1) {
    const sec = normalizedSections[sIdx];
    const headerOverhead = SECTION_HEAD_H + sec.tableHeaderHeight;
    const maxContBodyH = Math.max(
      MIN_ROW_H,
      contTopY - headerOverhead - BOTTOM_LIMIT
    );

    if (sec.preparedRows.length === 0) {
      const blockGap = currentPage.blocks.length > 0 ? SECTION_GAP : 0;
      const needed = blockGap + headerOverhead + EMPTY_H;
      if (yCursor - needed < BOTTOM_LIMIT && hasContentOnCurrentPage()) {
        pushPage();
      }
      const appliedGap = currentPage.blocks.length > 0 ? SECTION_GAP : 0;
      currentPage.blocks.push({
        section: sec,
        rows: [],
        includeTotals: false,
      });
      yCursor -= appliedGap + headerOverhead + EMPTY_H;
      continue;
    }

    let rIdx = 0;
    let pendingRow = null;

    while (rIdx < sec.preparedRows.length || pendingRow !== null) {
      const currentEntry = pendingRow || sec.preparedRows[rIdx];
      let blockGap = currentPage.blocks.length > 0 ? SECTION_GAP : 0;
      let availForBody =
        yCursor - blockGap - headerOverhead - BOTTOM_LIMIT;

      const minSliverForOversized = Math.max(
        36,
        ROW_LINE_H * 2 + CELL_PAD_Y * 2
      );
      const needsPageBreakBeforeStart =
        currentEntry.height <= maxContBodyH
          ? availForBody < currentEntry.height
          : availForBody < minSliverForOversized;

      if (needsPageBreakBeforeStart && hasContentOnCurrentPage()) {
        pushPage();
        blockGap = 0;
        availForBody = yCursor - headerOverhead - BOTTOM_LIMIT;
      }

      yCursor -= blockGap + headerOverhead;
      const chunkRows = [];

      while (rIdx < sec.preparedRows.length || pendingRow !== null) {
        const candidate = pendingRow || sec.preparedRows[rIdx];
        const remainingBudget = yCursor - BOTTOM_LIMIT;
        const isLastRow =
          !pendingRow && rIdx === sec.preparedRows.length - 1;
        const neededForTotals =
          sec.totalsRow && isLastRow && candidate.height <= maxContBodyH
            ? TOTALS_H
            : 0;

        if (candidate.height > maxContBodyH) {
          // Oversized single row exceeding a full fresh page: slice cleanly across page boundaries
          const sliceBudget = remainingBudget;
          if (sliceBudget < MIN_ROW_H && chunkRows.length > 0) {
            break;
          }
          const { head, tail } = sliceOversizedRow(
            candidate,
            Math.max(MIN_ROW_H, sliceBudget)
          );
          chunkRows.push(head);
          yCursor -= head.height;
          if (tail) {
            pendingRow = tail;
            break;
          }
          pendingRow = null;
          rIdx += 1;
          continue;
        }

        if (remainingBudget - candidate.height - neededForTotals < 0) {
          if (chunkRows.length > 0) {
            break;
          }
          // Even an atomic row at top of a single chunk only runs when it fits availForBody
          if (remainingBudget < candidate.height) {
            break;
          }
        }

        chunkRows.push(candidate);
        yCursor -= candidate.height;
        pendingRow = null;
        rIdx += 1;
      }

      const isLastDataChunk =
        rIdx >= sec.preparedRows.length && pendingRow === null;
      const canFitTotals =
        Boolean(sec.totalsRow) &&
        isLastDataChunk &&
        yCursor - TOTALS_H >= BOTTOM_LIMIT;

      currentPage.blocks.push({
        section: sec,
        rows: chunkRows,
        includeTotals: canFitTotals,
      });

      if (canFitTotals) {
        yCursor -= TOTALS_H;
      } else if (Boolean(sec.totalsRow) && isLastDataChunk) {
        pushPage();
        yCursor -= headerOverhead + TOTALS_H;
        currentPage.blocks.push({
          section: sec,
          rows: [],
          includeTotals: true,
        });
      }
    }
  }

  if (currentPage.blocks.length > 0 || pages.length === 0) {
    pages.push(currentPage);
  }

  const totalPages = pages.length;
  const DARK_SLATE = [0.09, 0.145, 0.231]; // #17253B
  const INK = [0.067, 0.094, 0.153]; // #111827
  const MUTED = [0.294, 0.333, 0.388]; // #4B5563
  const SUBTLE_TEXT = [0.392, 0.455, 0.545]; // #64748B
  const WHITE = [1, 1, 1];

  const drawTableHeader = (ops, sec, topY) => {
    const headerBottom = topY - sec.tableHeaderHeight;
    ops.push(`${DARK_SLATE[0]} ${DARK_SLATE[1]} ${DARK_SLATE[2]} rg`);
    ops.push(
      `${MARGIN_X} ${headerBottom.toFixed(2)} ${USABLE_W} ${sec.tableHeaderHeight} re f`
    );

    sec.columns.forEach((col, cIdx) => {
      if (cIdx > 0) {
        ops.push('0.200 0.255 0.333 RG 0.5 w');
        ops.push(
          `${sec.colXs[cIdx].toFixed(2)} ${headerBottom.toFixed(2)} m ${sec.colXs[cIdx].toFixed(2)} ${topY.toFixed(2)} l S`
        );
      }
      const lines = sec.headerLinesByCol[cIdx];
      const cellW = sec.colWidths[cIdx] - CELL_PAD_X * 2;
      const align = col.align || 'left';
      const totalTextH = lines.length * 9.2;
      let lineY = topY - (sec.tableHeaderHeight - totalTextH) / 2 - 7;

      lines.forEach((line) => {
        ops.push(
          ...emitTextOps({
            text: line,
            x: sec.colXs[cIdx] + CELL_PAD_X,
            y: lineY,
            boxWidth: cellW,
            align,
            fontSize: sec.headerFontSize,
            isBold: true,
            rgb: WHITE,
          })
        );
        lineY -= 9.2;
      });
    });
    return headerBottom;
  };

  const displayTitleCompany = resolvedBranchName
    ? `${resolvedCompanyName} (${resolvedBranchName})`
    : resolvedCompanyName;

  const pageStreams = pages.map((pagePlan, pageIdx) => {
    const ops = [];
    let y = PAGE_H - 32;

    if (pageIdx === 0) {
      ops.push(`${DARK_SLATE[0]} ${DARK_SLATE[1]} ${DARK_SLATE[2]} rg`);
      ops.push(`${MARGIN_X} ${(y - 2.5).toFixed(2)} ${USABLE_W} 2.5 re f`);
      y -= 10;

      const mastheadTopY = y;
      let leftTextX = MARGIN_X;

      if (logoImage) {
        const boxSize = 36;
        const scale = Math.min(boxSize / logoImage.width, boxSize / logoImage.height);
        const drawW = logoImage.width * scale;
        const drawH = logoImage.height * scale;
        const imgX = MARGIN_X + (boxSize - drawW) / 2;
        const imgY = mastheadTopY - boxSize + (boxSize - drawH) / 2 - 2;
        ops.push(
          `q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${imgX.toFixed(2)} ${imgY.toFixed(2)} cm /Im1 Do Q`
        );
        leftTextX = MARGIN_X + boxSize + 10;
      }

      let leftY = mastheadTopY - 11;
      ops.push(
        ...emitTextOps({
          text: resolvedCompanyName,
          x: leftTextX,
          y: leftY,
          fontSize: 13,
          isBold: true,
          rgb: INK,
        })
      );
      leftY -= 12;

      for (const addrLine of addressLines) {
        ops.push(
          ...emitTextOps({
            text: addrLine,
            x: leftTextX,
            y: leftY,
            fontSize: 7.5,
            isBold: false,
            rgb: MUTED,
          })
        );
        leftY -= 10;
      }

      for (const cLine of contactLines) {
        ops.push(
          ...emitTextOps({
            text: cLine,
            x: leftTextX,
            y: leftY,
            fontSize: 7.5,
            isBold: false,
            rgb: MUTED,
          })
        );
        leftY -= 10;
      }

      ops.push(
        ...emitTextOps({
          text: title,
          x: MARGIN_X + USABLE_W - 300,
          y: mastheadTopY - 11,
          boxWidth: 300,
          align: 'right',
          fontSize: 13.5,
          isBold: true,
          rgb: DARK_SLATE,
        })
      );
      if (subtitle) {
        ops.push(
          ...emitTextOps({
            text: subtitle,
            x: MARGIN_X + USABLE_W - 300,
            y: mastheadTopY - 22,
            boxWidth: 300,
            align: 'right',
            fontSize: 8,
            isBold: false,
            rgb: MUTED,
          })
        );
      }
      if (generatedAt) {
        ops.push(
          ...emitTextOps({
            text: `Generated On: ${generatedAt}`,
            x: MARGIN_X + USABLE_W - 300,
            y: mastheadTopY - 33,
            boxWidth: 300,
            align: 'right',
            fontSize: 7.5,
            isBold: false,
            rgb: SUBTLE_TEXT,
          })
        );
      }

      y = mastheadTopY - mastheadHeight;
      ops.push('0.80 0.83 0.88 RG 0.6 w');
      ops.push(
        `${MARGIN_X} ${y.toFixed(2)} m ${(MARGIN_X + USABLE_W).toFixed(2)} ${y.toFixed(2)} l S`
      );
      y -= 8;

      if (metaItems.length > 0) {
        const stripBottom = y - metaStripHeight;
        ops.push('0.973 0.980 0.988 rg');
        ops.push(
          `${MARGIN_X} ${stripBottom.toFixed(2)} ${USABLE_W} ${metaStripHeight} re f`
        );
        ops.push('0.85 0.88 0.92 RG 0.5 w');
        ops.push(
          `${MARGIN_X} ${stripBottom.toFixed(2)} ${USABLE_W} ${metaStripHeight} re S`
        );

        const slotW = USABLE_W / metaItems.length;
        metaItems.forEach((item, mIdx) => {
          const sx = MARGIN_X + mIdx * slotW + 8;
          if (mIdx > 0) {
            ops.push('0.85 0.88 0.92 RG 0.4 w');
            ops.push(
              `${(MARGIN_X + mIdx * slotW).toFixed(2)} ${(stripBottom + 4).toFixed(2)} m ${(MARGIN_X + mIdx * slotW).toFixed(2)} ${(y - 4).toFixed(2)} l S`
            );
          }
          const labelStr = `${item.label}:`;
          const labelW = measureTextWidth(labelStr, 7.2, true);
          const maxValChars = Math.max(12, Math.floor((slotW - labelW - 20) / 3.9));
          ops.push(
            ...emitTextOps({
              text: labelStr,
              x: sx,
              y: stripBottom + 7.5,
              fontSize: 7.2,
              isBold: true,
              rgb: MUTED,
            })
          );
          ops.push(
            ...emitTextOps({
              text: truncateText(item.value, maxValChars),
              x: sx + labelW + 5,
              y: stripBottom + 7.5,
              fontSize: 7.2,
              isBold: false,
              rgb: INK,
            })
          );
        });
        y = stripBottom - 12;
      }

      if (normalizedSummaryPairs.length > 0) {
        ops.push(
          ...emitTextOps({
            text: 'EXECUTIVE SUMMARY',
            x: MARGIN_X,
            y: y - 4,
            fontSize: 8.5,
            isBold: true,
            rgb: DARK_SLATE,
          })
        );
        y -= 10;

        const gridTopY = y;
        const gridH = summaryRowCount * summaryCellH;
        const gridBottomY = gridTopY - gridH;

        for (let r = 0; r < summaryRowCount; r += 1) {
          const rowTop = gridTopY - r * summaryCellH;
          const rowBottom = rowTop - summaryCellH;

          for (let c = 0; c < summaryCols; c += 1) {
            const pairIdx = r * summaryCols + c;
            const cx = MARGIN_X + c * summaryCellW;
            ops.push(r % 2 === 0 ? '0.992 0.994 0.997 rg' : '1 1 1 rg');
            ops.push(
              `${cx.toFixed(2)} ${rowBottom.toFixed(2)} ${summaryCellW.toFixed(2)} ${summaryCellH} re f`
            );

            const pair = normalizedSummaryPairs[pairIdx];
            if (pair) {
              ops.push(
                ...emitTextOps({
                  text: String(pair.label || '').toUpperCase(),
                  x: cx + 8,
                  y: rowTop - 9.5,
                  fontSize: 6.5,
                  isBold: true,
                  rgb: SUBTLE_TEXT,
                })
              );
              ops.push(
                ...emitTextOps({
                  text: String(pair.value ?? '-'),
                  x: cx + 8,
                  y: rowBottom + 5.5,
                  fontSize: 9.5,
                  isBold: true,
                  rgb: INK,
                })
              );
            }
          }
        }

        ops.push('0.80 0.84 0.88 RG 0.6 w');
        ops.push(
          `${MARGIN_X} ${gridBottomY.toFixed(2)} ${USABLE_W} ${gridH.toFixed(2)} re S`
        );
        for (let c = 1; c < summaryCols; c += 1) {
          const vx = MARGIN_X + c * summaryCellW;
          ops.push(
            `${vx.toFixed(2)} ${gridBottomY.toFixed(2)} m ${vx.toFixed(2)} ${gridTopY.toFixed(2)} l S`
          );
        }
        for (let r = 1; r < summaryRowCount; r += 1) {
          const hy = gridTopY - r * summaryCellH;
          ops.push(
            `${MARGIN_X} ${hy.toFixed(2)} m ${(MARGIN_X + USABLE_W).toFixed(2)} ${hy.toFixed(2)} l S`
          );
        }
        y = gridBottomY - 14;
      }
    } else {
      ops.push(`${DARK_SLATE[0]} ${DARK_SLATE[1]} ${DARK_SLATE[2]} rg`);
      ops.push(`${MARGIN_X} ${(y - 2).toFixed(2)} ${USABLE_W} 2 re f`);
      y -= 14;

      ops.push(
        ...emitTextOps({
          text: `${displayTitleCompany}  —  ${title}`,
          x: MARGIN_X,
          y,
          fontSize: 9.5,
          isBold: true,
          rgb: DARK_SLATE,
        })
      );
      ops.push(
        ...emitTextOps({
          text: `Continuation (Page ${pageIdx + 1} of ${totalPages})`,
          x: MARGIN_X + USABLE_W - 180,
          y,
          boxWidth: 180,
          align: 'right',
          fontSize: 7.5,
          isBold: false,
          rgb: SUBTLE_TEXT,
        })
      );
      y -= 8;
      ops.push('0.80 0.83 0.88 RG 0.5 w');
      ops.push(
        `${MARGIN_X} ${y.toFixed(2)} m ${(MARGIN_X + USABLE_W).toFixed(2)} ${y.toFixed(2)} l S`
      );
      y -= 10;
    }

    pagePlan.blocks.forEach((block, blockIdx) => {
      const sec = block.section;
      if (blockIdx > 0) {
        y -= 14;
      }

      ops.push(
        ...emitTextOps({
          text: sec.sectionTitle,
          x: MARGIN_X,
          y: y - 4,
          fontSize: 8.5,
          isBold: true,
          rgb: DARK_SLATE,
        })
      );
      ops.push(
        ...emitTextOps({
          text: sec.countLabel,
          x: MARGIN_X + USABLE_W - 200,
          y: y - 4,
          boxWidth: 200,
          align: 'right',
          fontSize: 7.2,
          isBold: false,
          rgb: SUBTLE_TEXT,
        })
      );
      y -= 10;

      const tableTopY = y;
      y = drawTableHeader(ops, sec, tableTopY);

      if (block.rows.length === 0 && !block.includeTotals) {
        const emptyH = 30;
        const emptyBottom = y - emptyH;
        ops.push('0.99 0.99 0.99 rg');
        ops.push(
          `${MARGIN_X} ${emptyBottom.toFixed(2)} ${USABLE_W} ${emptyH} re f`
        );
        ops.push('0.82 0.85 0.89 RG 0.5 w');
        ops.push(
          `${MARGIN_X} ${emptyBottom.toFixed(2)} ${USABLE_W} ${emptyH} re S`
        );
        ops.push(
          ...emitTextOps({
            text: sec.emptyMessage,
            x: MARGIN_X,
            y: emptyBottom + 11,
            boxWidth: USABLE_W,
            align: 'center',
            fontSize: 8.2,
            isBold: false,
            rgb: MUTED,
          })
        );
        y = emptyBottom;
      } else {
        block.rows.forEach((entry, rIdx) => {
          const rowTop = y;
          const rowBottom = y - entry.height;
          if (rIdx % 2 === 1) {
            ops.push('0.973 0.980 0.988 rg');
            ops.push(
              `${MARGIN_X} ${rowBottom.toFixed(2)} ${USABLE_W} ${entry.height.toFixed(2)} re f`
            );
          }

          sec.columns.forEach((col, cIdx) => {
            const lines = entry.cellLines[cIdx];
            const innerW = sec.colWidths[cIdx] - CELL_PAD_X * 2;
            const align = col.align || 'left';
            const blockH = lines.length * ROW_LINE_H;
            let textY =
              rowTop - (entry.height - blockH) / 2 - ROW_FONT_SIZE + 0.8;

            lines.forEach((line) => {
              ops.push(
                ...emitTextOps({
                  text: line,
                  x: sec.colXs[cIdx] + CELL_PAD_X,
                  y: textY,
                  boxWidth: innerW,
                  align,
                  fontSize: ROW_FONT_SIZE,
                  isBold: Boolean(col.bold),
                  rgb: col.muted ? MUTED : INK,
                })
              );
              textY -= ROW_LINE_H;
            });
          });

          ops.push('0.886 0.906 0.933 RG 0.45 w');
          ops.push(
            `${MARGIN_X} ${rowBottom.toFixed(2)} m ${(MARGIN_X + USABLE_W).toFixed(2)} ${rowBottom.toFixed(2)} l S`
          );
          for (let cIdx = 1; cIdx < sec.columns.length; cIdx += 1) {
            const vx = sec.colXs[cIdx];
            ops.push(
              `${vx.toFixed(2)} ${rowBottom.toFixed(2)} m ${vx.toFixed(2)} ${rowTop.toFixed(2)} l S`
            );
          }
          y = rowBottom;
        });

        if (block.includeTotals && sec.totalsRow) {
          const totH = 22;
          const totBottom = y - totH;
          ops.push('0.945 0.961 0.976 rg');
          ops.push(
            `${MARGIN_X} ${totBottom.toFixed(2)} ${USABLE_W} ${totH} re f`
          );

          if (sec.totalsRow.totalLabel) {
            ops.push(
              ...emitTextOps({
                text: String(sec.totalsRow.totalLabel),
                x: sec.colXs[0] + CELL_PAD_X,
                y: totBottom + 7.5,
                fontSize: 7.4,
                isBold: true,
                rgb: DARK_SLATE,
              })
            );
          }

          sec.columns.forEach((col, cIdx) => {
            const val = sec.totalsRow[col.exportKey || col.key];
            if (val === undefined || val === null || val === '') return;
            const innerW = sec.colWidths[cIdx] - CELL_PAD_X * 2;
            ops.push(
              ...emitTextOps({
                text: String(val),
                x: sec.colXs[cIdx] + CELL_PAD_X,
                y: totBottom + 7.5,
                boxWidth: innerW,
                align: col.align || 'left',
                fontSize: 7.4,
                isBold: true,
                rgb: DARK_SLATE,
              })
            );
          });

          ops.push('0.70 0.75 0.82 RG 0.7 w');
          ops.push(
            `${MARGIN_X} ${totBottom.toFixed(2)} m ${(MARGIN_X + USABLE_W).toFixed(2)} ${totBottom.toFixed(2)} l S`
          );
          y = totBottom;
        }

        ops.push('0.78 0.82 0.87 RG 0.6 w');
        ops.push(
          `${MARGIN_X} ${y.toFixed(2)} ${USABLE_W} ${(tableTopY - y).toFixed(2)} re S`
        );
      }
    });

    // Official Corporate Footer
    ops.push('0.80 0.84 0.88 RG 0.5 w');
    ops.push(`${MARGIN_X} 38 m ${(MARGIN_X + USABLE_W).toFixed(2)} 38 l S`);

    const footerParts = [resolvedCompanyName, footerNotice];
    if (generatedAt) footerParts.push(`Generated: ${generatedAt}`);
    ops.push(
      ...emitTextOps({
        text: truncateText(footerParts.join('  |  '), 145),
        x: MARGIN_X,
        y: 25,
        fontSize: 7,
        isBold: false,
        rgb: SUBTLE_TEXT,
      })
    );
    ops.push(
      ...emitTextOps({
        text: `Page ${pageIdx + 1} of ${totalPages}`,
        x: MARGIN_X + USABLE_W - 120,
        y: 25,
        boxWidth: 120,
        align: 'right',
        fontSize: 7.2,
        isBold: true,
        rgb: DARK_SLATE,
      })
    );

    return ops.join('\n');
  });

  return compilePdf14Document({ pageStreams, logoImage });
}

/**
 * Generate a valid binary PDF 1.4 document in A4 landscape layout using the
 * unified company-branded institutional template.
 */
function buildPdfBuffer(options) {
  const {
    title,
    subtitle,
    companyProfile,
    companyName = 'Loan Pro Management',
    generatedAt = '',
    filterSummary = 'All',
    metaItems = [],
    summaryPairs = [],
    sectionTitle = 'DETAILED REPORT',
    columns = [],
    rows = [],
    totalsRow = null,
    emptyMessage = 'No records match the selected filters.',
    sections = null,
    footerNotice,
  } = options || {};

  const resolvedMeta =
    Array.isArray(metaItems) && metaItems.length > 0
      ? metaItems
      : [{ label: 'Filters', value: filterSummary || 'All Dates' }];

  return buildCorporatePdfBuffer({
    title: String(title || 'FINANCIAL REPORT').toUpperCase(),
    subtitle: subtitle || 'Operational Financial Statement',
    companyProfile: companyProfile || { companyName },
    companyName,
    generatedAt,
    metaItems: resolvedMeta,
    summaryPairs,
    sectionTitle,
    columns,
    rows,
    totalsRow,
    emptyMessage,
    sections,
    footerNotice,
  });
}

module.exports = {
  buildExcelXml,
  buildPdfBuffer,
  buildCorporatePdfBuffer,
  assemblePdfDocument,
  sanitizePdfText,
  truncateText,
};
