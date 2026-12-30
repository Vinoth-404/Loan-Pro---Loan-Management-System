const {
  assemblePdfDocument,
  sanitizePdfText,
  truncateText,
} = require('./reportExporter');
const { getKolkataTodayYmd } = require('./kolkataTime');

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN_X = 40;
const USABLE_W = PAGE_W - MARGIN_X * 2;

function formatInr(amount) {
  const num = Number(amount || 0);
  const formatted = num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `INR ${formatted}`;
}

function drawText(ops, { x, y, text, size = 9.5, bold = false, gray = 0 }) {
  ops.push(`${gray} g`);
  ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf`);
  ops.push(`${x.toFixed(1)} ${y.toFixed(1)} Td`);
  ops.push(`(${sanitizePdfText(text)}) Tj ET`);
}

function drawRect(ops, { x, y, w, h, fillGray = null, strokeGray = null, lineWidth = 0.6 }) {
  if (fillGray !== null) {
    ops.push(`${fillGray} g`);
    ops.push(`${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`);
  }
  if (strokeGray !== null) {
    ops.push(`${strokeGray} G ${lineWidth} w`);
    ops.push(`${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re S`);
  }
  ops.push('0 g');
}

function drawLine(ops, { x1, y1, x2, y2, gray = 0.85, width = 0.6 }) {
  ops.push(`${gray} G ${width} w`);
  ops.push(`${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S`);
}

/**
 * Generates an official A4 portrait payment receipt PDF buffer for one confirmed payment.
 */
function buildPaymentReceiptPdfBuffer({ receipt, company = {} }) {
  const ops = [];
  const companyName = company.companyName || receipt.companyName || 'Loan Pro Management';
  const branchText = [company.branchName, company.mobileNumber, company.email]
    .filter(Boolean)
    .join(' | ');
  const generatedYmd = getKolkataTodayYmd();

  // Top Header Band
  drawRect(ops, { x: MARGIN_X, y: PAGE_H - 96, w: USABLE_W, h: 62, fillGray: 0.07 });
  drawText(ops, {
    x: MARGIN_X + 16,
    y: PAGE_H - 58,
    text: truncateText(companyName, 60),
    size: 15,
    bold: true,
    gray: 1,
  });
  drawText(ops, {
    x: MARGIN_X + 16,
    y: PAGE_H - 76,
    text: truncateText(branchText || company.address || 'Official Payment Receipt', 78),
    size: 8.5,
    gray: 0.85,
  });
  drawText(ops, {
    x: MARGIN_X + USABLE_W - 140,
    y: PAGE_H - 58,
    text: 'PAYMENT RECEIPT',
    size: 11,
    bold: true,
    gray: 1,
  });
  drawText(ops, {
    x: MARGIN_X + USABLE_W - 140,
    y: PAGE_H - 76,
    text: `Status: ${receipt.paymentStatus || 'Confirmed'}`,
    size: 8.5,
    gray: 0.85,
  });

  let y = PAGE_H - 122;

  // Highlighted Amount Paid Card
  drawRect(ops, { x: MARGIN_X, y: y - 54, w: USABLE_W, h: 54, fillGray: 0.96, strokeGray: 0.85 });
  drawText(ops, { x: MARGIN_X + 16, y: y - 20, text: 'AMOUNT RECEIVED', size: 8, bold: true, gray: 0.4 });
  drawText(ops, {
    x: MARGIN_X + 16,
    y: y - 40,
    text: formatInr(receipt.paymentAmount),
    size: 16,
    bold: true,
    gray: 0.05,
  });
  drawText(ops, { x: MARGIN_X + 300, y: y - 20, text: 'RECEIPT NUMBER', size: 8, bold: true, gray: 0.4 });
  drawText(ops, {
    x: MARGIN_X + 300,
    y: y - 40,
    text: receipt.receiptNumber || '-',
    size: 12,
    bold: true,
    gray: 0.05,
  });

  y -= 78;

  const details = [
    ['Customer Name', `${receipt.customerName || '-'} (${receipt.customerCode || '-'})`],
    ['Customer Mobile', receipt.customerMobile || '-'],
    ['Loan Number', receipt.loanCode || '-'],
    ['Installment Number', `#${receipt.installmentNumber || '-'}`],
    ['Payment Date', receipt.paymentDate || '-'],
    ['Payment Method', receipt.paymentMethod || '-'],
    ['Transaction Reference', receipt.transactionReference || 'N/A'],
    ['Principal Component', formatInr(receipt.principalPaid)],
    ['Interest Component', formatInr(receipt.interestPaid)],
    ['Penalty Component', formatInr(receipt.penaltyPaid)],
    ['Remaining Installment Balance', formatInr(receipt.remainingInstallmentBalance)],
    ['Outstanding Balance After Payment', formatInr(receipt.remainingLoanBalance)],
    ['Recorded By', receipt.recordedByName || 'System'],
  ];

  drawText(ops, { x: MARGIN_X, y, text: 'RECEIPT DETAILS', size: 9.5, bold: true, gray: 0.25 });
  y -= 10;
  drawLine(ops, { x1: MARGIN_X, y1: y, x2: MARGIN_X + USABLE_W, y2: y, gray: 0.15, width: 1 });
  y -= 8;

  details.forEach(([label, value], index) => {
    const rowH = 26;
    const rowBottom = y - rowH;
    if (index % 2 === 0) {
      drawRect(ops, { x: MARGIN_X, y: rowBottom, w: USABLE_W, h: rowH, fillGray: 0.98 });
    }
    drawLine(ops, { x1: MARGIN_X, y1: rowBottom, x2: MARGIN_X + USABLE_W, y2: rowBottom, gray: 0.9 });
    drawText(ops, {
      x: MARGIN_X + 10,
      y: rowBottom + 9,
      text: label,
      size: 9,
      bold: true,
      gray: 0.32,
    });
    drawText(ops, {
      x: MARGIN_X + 230,
      y: rowBottom + 9,
      text: truncateText(value ?? '-', 52),
      size: 9.5,
      bold: label.includes('Outstanding') || label.includes('Receipt'),
      gray: 0.05,
    });
    y = rowBottom;
  });

  if (company.address) {
    y -= 24;
    drawText(ops, {
      x: MARGIN_X,
      y,
      text: truncateText(`Registered Office: ${company.address}`, 95),
      size: 8.5,
      gray: 0.45,
    });
  }

  drawLine(ops, { x1: MARGIN_X, y1: 48, x2: MARGIN_X + USABLE_W, y2: 48, gray: 0.85 });
  drawText(ops, {
    x: MARGIN_X,
    y: 32,
    text: `Generated on ${generatedYmd} (Asia/Kolkata) | Computer-generated confirmed payment receipt.`,
    size: 8,
    gray: 0.45,
  });

  return assemblePdfDocument([ops.join('\n')], PAGE_W, PAGE_H);
}

/**
 * Generates an A4 portrait Loan Account Statement PDF buffer with loan summary,
 * full repayment schedule, and confirmed payment history.
 */
function buildLoanStatementPdfBuffer({ detail, payments = [], company = {} }) {
  const loan = detail?.loan || {};
  const customer = detail?.customer || {};
  const schedules = Array.isArray(detail?.repaymentSchedule) ? detail.repaymentSchedule : [];
  const companyName = company.companyName || 'Loan Pro Management';
  const generatedYmd = getKolkataTodayYmd();

  const totalPayable = Number(loan.totalPayable || 0);
  const totalRepaid = Math.max(0, Number(loan.totalPaid ?? (totalPayable - Number(loan.outstandingAmount || 0))));
  const outstanding = Number(loan.outstandingAmount || 0);
  const overdue = Number(loan.overdueAmount || 0);

  const pageStreams = [];
  let ops = [];
  let y = PAGE_H - 42;

  const startNewPage = () => {
    pageStreams.push(ops);
    ops = [];
    y = PAGE_H - 44;
    drawText(ops, {
      x: MARGIN_X,
      y,
      text: `${truncateText(companyName, 45)} | Loan Statement: ${loan.loanCode || '-'} (cont.)`,
      size: 9,
      bold: true,
      gray: 0.3,
    });
    y -= 10;
    drawLine(ops, { x1: MARGIN_X, y1: y, x2: MARGIN_X + USABLE_W, y2: y, gray: 0.8 });
    y -= 18;
  };

  const ensureSpace = (neededHeight) => {
    if (y - neededHeight < 64) {
      startNewPage();
    }
  };

  // Page 1 Header Band
  drawRect(ops, { x: MARGIN_X, y: y - 54, w: USABLE_W, h: 54, fillGray: 0.07 });
  drawText(ops, {
    x: MARGIN_X + 14,
    y: y - 22,
    text: truncateText(companyName, 52),
    size: 14,
    bold: true,
    gray: 1,
  });
  drawText(ops, {
    x: MARGIN_X + 14,
    y: y - 40,
    text: 'LOAN ACCOUNT STATEMENT',
    size: 9.5,
    bold: true,
    gray: 0.88,
  });
  drawText(ops, {
    x: MARGIN_X + USABLE_W - 155,
    y: y - 22,
    text: `Loan: ${loan.loanCode || '-'}`,
    size: 10.5,
    bold: true,
    gray: 1,
  });
  drawText(ops, {
    x: MARGIN_X + USABLE_W - 155,
    y: y - 40,
    text: `Status: ${loan.status || '-'}`,
    size: 8.5,
    gray: 0.85,
  });
  y -= 72;

  // Customer & Loan Summary Box
  const addressParts = [
    customer.doorNumber,
    customer.street,
    customer.areaVillage,
    customer.city,
    customer.state,
    customer.pinCode,
  ].filter(Boolean);

  drawRect(ops, { x: MARGIN_X, y: y - 108, w: USABLE_W, h: 108, fillGray: 0.97, strokeGray: 0.85 });
  const leftPairs = [
    ['Customer Name', `${customer.fullName || loan.customerName || '-'} (${customer.customerCode || loan.customerCode || '-'})`],
    ['Mobile Number', customer.mobileNumber || loan.customerMobile || '-'],
    ['Address', addressParts.length > 0 ? addressParts.join(', ') : '-'],
    ['Loan Type', loan.loanTypeName || '-'],
    ['Interest Rate', `${Number(loan.interestRate || 0)}% (${loan.interestTypeName || '-'})`],
  ];
  const rightPairs = [
    ['Principal Amount', formatInr(loan.principalAmount)],
    ['Total Payable', formatInr(totalPayable)],
    ['Total Repaid', formatInr(totalRepaid)],
    ['Outstanding Balance', formatInr(outstanding)],
    ['Overdue Amount', formatInr(overdue)],
  ];

  leftPairs.forEach(([k, v], i) => {
    const rowY = y - 18 - i * 19;
    drawText(ops, { x: MARGIN_X + 10, y: rowY, text: `${k}:`, size: 8, bold: true, gray: 0.4 });
    drawText(ops, { x: MARGIN_X + 86, y: rowY, text: truncateText(v, 36), size: 8.2, gray: 0.1 });
  });
  rightPairs.forEach(([k, v], i) => {
    const rowY = y - 18 - i * 19;
    drawText(ops, { x: MARGIN_X + 295, y: rowY, text: `${k}:`, size: 8, bold: true, gray: 0.4 });
    drawText(ops, { x: MARGIN_X + 392, y: rowY, text: truncateText(v, 24), size: 8.5, bold: true, gray: 0.05 });
  });

  y -= 124;
  drawText(ops, {
    x: MARGIN_X,
    y,
    text: `Frequency: ${loan.repaymentFrequencyName || '-'}   |   Start Date: ${loan.loanStartDate || '-'}   |   Maturity Date: ${loan.maturityDate || '-'}   |   Installments: ${loan.numberOfInstallments || schedules.length}`,
    size: 8,
    gray: 0.35,
  });
  y -= 20;

  // Section 1: Repayment Schedule
  const schedCols = [
    { label: '#', w: 32, get: (s) => `#${s.installmentNumber}` },
    { label: 'Due Date', w: 68, get: (s) => s.dueDate || '-' },
    { label: 'Principal', w: 72, get: (s) => formatInr(s.principalDue) },
    { label: 'Interest', w: 68, get: (s) => formatInr(s.interestDue) },
    { label: 'Total EMI', w: 75, get: (s) => formatInr(s.totalDue) },
    { label: 'Paid', w: 72, get: (s) => formatInr(s.amountPaid) },
    { label: 'Remaining', w: 72, get: (s) => formatInr(s.remainingAmount) },
    { label: 'Status', w: 56, get: (s) => s.status || '-' },
  ];

  const drawScheduleHeader = () => {
    ensureSpace(44);
    drawText(ops, { x: MARGIN_X, y, text: 'REPAYMENT SCHEDULE', size: 9.5, bold: true, gray: 0.15 });
    y -= 12;
    drawRect(ops, { x: MARGIN_X, y: y - 18, w: USABLE_W, h: 18, fillGray: 0.1 });
    let cx = MARGIN_X + 4;
    schedCols.forEach((c) => {
      drawText(ops, { x: cx, y: y - 12, text: c.label, size: 7.5, bold: true, gray: 1 });
      cx += c.w;
    });
    y -= 18;
  };

  drawScheduleHeader();

  if (schedules.length === 0) {
    drawText(ops, { x: MARGIN_X + 6, y: y - 16, text: 'No repayment schedule entries.', size: 8.5, gray: 0.4 });
    y -= 24;
  } else {
    schedules.forEach((s, idx) => {
      if (y - 20 < 64) {
        startNewPage();
        drawScheduleHeader();
      }
      const rowBottom = y - 17;
      if (idx % 2 === 1) {
        drawRect(ops, { x: MARGIN_X, y: rowBottom, w: USABLE_W, h: 17, fillGray: 0.98 });
      }
      drawLine(ops, { x1: MARGIN_X, y1: rowBottom, x2: MARGIN_X + USABLE_W, y2: rowBottom, gray: 0.9 });
      let cx = MARGIN_X + 4;
      schedCols.forEach((c) => {
        drawText(ops, {
          x: cx,
          y: rowBottom + 5,
          text: truncateText(c.get(s), Math.max(6, Math.floor(c.w / 4.5))),
          size: 7.3,
          gray: 0.12,
        });
        cx += c.w;
      });
      y = rowBottom;
    });
  }

  y -= 22;

  // Section 2: Confirmed Payment History
  const payCols = [
    { label: 'Receipt No', w: 105, get: (p) => p.receiptNumber || '-' },
    { label: 'Date', w: 72, get: (p) => p.paymentDate || '-' },
    { label: 'Inst', w: 36, get: (p) => `#${p.installmentNumber || '-'}` },
    { label: 'Method', w: 72, get: (p) => p.paymentMethod || '-' },
    { label: 'Amount Paid', w: 105, get: (p) => formatInr(p.paymentAmount) },
    { label: 'Balance After', w: 125, get: (p) => formatInr(p.remainingLoanBalance) },
  ];

  const drawPaymentsHeader = () => {
    ensureSpace(44);
    drawText(ops, { x: MARGIN_X, y, text: 'CONFIRMED PAYMENT HISTORY', size: 9.5, bold: true, gray: 0.15 });
    y -= 12;
    drawRect(ops, { x: MARGIN_X, y: y - 18, w: USABLE_W, h: 18, fillGray: 0.1 });
    let cx = MARGIN_X + 4;
    payCols.forEach((c) => {
      drawText(ops, { x: cx, y: y - 12, text: c.label, size: 7.5, bold: true, gray: 1 });
      cx += c.w;
    });
    y -= 18;
  };

  drawPaymentsHeader();

  if (payments.length === 0) {
    drawText(ops, { x: MARGIN_X + 6, y: y - 16, text: 'No confirmed payments recorded for this loan yet.', size: 8.5, gray: 0.4 });
    y -= 24;
  } else {
    payments.forEach((p, idx) => {
      if (y - 20 < 64) {
        startNewPage();
        drawPaymentsHeader();
      }
      const rowBottom = y - 17;
      if (idx % 2 === 1) {
        drawRect(ops, { x: MARGIN_X, y: rowBottom, w: USABLE_W, h: 17, fillGray: 0.98 });
      }
      drawLine(ops, { x1: MARGIN_X, y1: rowBottom, x2: MARGIN_X + USABLE_W, y2: rowBottom, gray: 0.9 });
      let cx = MARGIN_X + 4;
      payCols.forEach((c) => {
        drawText(ops, {
          x: cx,
          y: rowBottom + 5,
          text: truncateText(c.get(p), Math.max(6, Math.floor(c.w / 4.5))),
          size: 7.5,
          gray: 0.12,
        });
        cx += c.w;
      });
      y = rowBottom;
    });
  }

  pageStreams.push(ops);

  const finalizedStreams = pageStreams.map((streamOps, pageIdx) => {
    const withFooter = [...streamOps];
    drawLine(withFooter, { x1: MARGIN_X, y1: 42, x2: MARGIN_X + USABLE_W, y2: 42, gray: 0.85 });
    drawText(withFooter, {
      x: MARGIN_X,
      y: 28,
      text: `Generated on ${generatedYmd} (Asia/Kolkata) | Page ${pageIdx + 1} of ${pageStreams.length}`,
      size: 7.8,
      gray: 0.45,
    });
    return withFooter.join('\n');
  });

  return assemblePdfDocument(finalizedStreams, PAGE_W, PAGE_H);
}

module.exports = {
  buildPaymentReceiptPdfBuffer,
  buildLoanStatementPdfBuffer,
};
