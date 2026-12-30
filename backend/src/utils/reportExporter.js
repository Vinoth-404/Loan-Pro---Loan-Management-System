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

/**
 * Generate a native SpreadsheetML (.xls) XML workbook opening directly in
 * Excel, LibreOffice Calc, and Google Sheets without external dependencies.
 */
function buildExcelXml({
  title,
  companyName = 'Loan Pro Management',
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
    '    <Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#111111" ss:Pattern="Solid"/></Style>',
    '    <Style ss:ID="SummaryLabel"><Font ss:Bold="1"/><Interior ss:Color="#F3F4F6" ss:Pattern="Solid"/></Style>',
    '    <Style ss:ID="SummaryVal"><Interior ss:Color="#F9FAFB" ss:Pattern="Solid"/></Style>',
    '  </Styles>',
    '  <Worksheet ss:Name="Report">',
    '    <Table>',
    `      ${colWidths}`,
    `      <Row><Cell ss:MergeAcross="${colCount - 1}" ss:StyleID="Title"><Data ss:Type="String">${escapeXml(`${companyName} - ${title}`)}</Data></Cell></Row>`,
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
          const val = row[col.key];
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<Cell><Data ss:Type="Number">${val}</Data></Cell>`;
          }
          return `<Cell><Data ss:Type="String">${escapeXml(val ?? '—')}</Data></Cell>`;
        })
        .join('');
      lines.push(`      <Row>${cells}</Row>`);
    }
  }

  lines.push('    </Table>', '  </Worksheet>', '</Workbook>');
  return Buffer.from(lines.join('\n'), 'utf8');
}

/**
 * Generate a valid binary PDF 1.4 document in A4 landscape layout using built-in
 * Helvetica fonts with header, filter summary, KPI strip, and paginated tables.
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

function buildPdfBuffer({
  title,
  companyName = 'Loan Pro Management',
  generatedAt = '',
  filterSummary = 'All',
  summaryPairs = [],
  columns = [],
  rows = [],
}) {
  const PAGE_W = 842;
  const PAGE_H = 595;
  const MARGIN_X = 36;
  const USABLE_W = PAGE_W - MARGIN_X * 2;
  const ROWS_PER_PAGE = 22;

  const pageChunks = [];
  if (rows.length === 0) {
    pageChunks.push([]);
  } else {
    for (let i = 0; i < rows.length; i += ROWS_PER_PAGE) {
      pageChunks.push(rows.slice(i, i + ROWS_PER_PAGE));
    }
  }

  const colCount = Math.max(columns.length, 1);
  const colW = USABLE_W / colCount;
  const maxCharsPerCell = Math.max(8, Math.floor((colW - 8) / 4.8));

  const pageStreams = pageChunks.map((chunkRows, pageIdx) => {
    const ops = [];
    let y = PAGE_H - 40;

    // Header
    ops.push('BT /F2 13 Tf');
    ops.push(`${MARGIN_X} ${y} Td`);
    ops.push(`(${sanitizePdfText(`${companyName} - ${title}`)}) Tj ET`);
    y -= 16;

    ops.push('BT /F1 8.5 Tf');
    ops.push(`${MARGIN_X} ${y} Td`);
    ops.push(
      `(${sanitizePdfText(`Filters: ${truncateText(filterSummary, 130)} | Generated: ${generatedAt}`)}) Tj ET`
    );
    y -= 14;

    if (pageIdx === 0 && summaryPairs.length > 0) {
      const summaryLine = summaryPairs
        .map((p) => `${p.label}: ${String(p.value ?? '').replace(/₹/g, 'INR ')}`)
        .join('   |   ');
      ops.push('0.96 g');
      ops.push(`${MARGIN_X} ${y - 16} ${USABLE_W} 20 re f`);
      ops.push('0 g');
      ops.push('BT /F2 8.5 Tf');
      ops.push(`${MARGIN_X + 6} ${y - 10} Td`);
      ops.push(`(${sanitizePdfText(truncateText(summaryLine, 145))}) Tj ET`);
      y -= 28;
    } else {
      y -= 6;
    }

    // Table Header
    if (columns.length > 0) {
      ops.push('0.07 g');
      ops.push(`${MARGIN_X} ${y - 20} ${USABLE_W} 20 re f`);
      ops.push('1 g');
      columns.forEach((col, cIdx) => {
        const x = MARGIN_X + cIdx * colW + 4;
        ops.push('BT /F2 8.5 Tf');
        ops.push(`${x.toFixed(1)} ${y - 13} Td`);
        ops.push(`(${sanitizePdfText(truncateText(col.label, maxCharsPerCell))}) Tj ET`);
      });
      ops.push('0 g');
      y -= 20;

      if (chunkRows.length === 0) {
        ops.push('BT /F1 9 Tf');
        ops.push(`${MARGIN_X + 6} ${y - 18} Td`);
        ops.push('(No records match the selected filters.) Tj ET');
      } else {
        chunkRows.forEach((row, rIdx) => {
          const rowTop = y;
          const rowBottom = y - 18;
          if (rIdx % 2 === 1) {
            ops.push('0.98 g');
            ops.push(`${MARGIN_X} ${rowBottom} ${USABLE_W} 18 re f`);
            ops.push('0 g');
          }
          ops.push('0.88 G 0.5 w');
          ops.push(`${MARGIN_X} ${rowBottom} m ${MARGIN_X + USABLE_W} ${rowBottom} l S`);
          columns.forEach((col, cIdx) => {
            const x = MARGIN_X + cIdx * colW + 4;
            const rawVal = row[col.exportKey || col.key];
            ops.push('BT /F1 8 Tf');
            ops.push(`${x.toFixed(1)} ${rowTop - 12} Td`);
            ops.push(
              `(${sanitizePdfText(truncateText(rawVal ?? '-', maxCharsPerCell))}) Tj ET`
            );
          });
          y -= 18;
        });
      }
    }

    // Footer
    ops.push('BT /F1 8 Tf');
    ops.push(`${MARGIN_X} 24 Td`);
    ops.push(
      `(${sanitizePdfText(`Page ${pageIdx + 1} of ${pageChunks.length}`)}) Tj ET`
    );

    return ops.join('\n');
  });

  return assemblePdfDocument(pageStreams, PAGE_W, PAGE_H);
}

module.exports = {
  buildExcelXml,
  buildPdfBuffer,
  assemblePdfDocument,
  sanitizePdfText,
  truncateText,
};
