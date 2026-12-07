const { AppError } = require('./validation');

const FIXED_SCALE = 10n ** 18n;
const RATE_SCALE = 10000n; // 4 decimal places on interest rate %
const PAISE_SCALE = 100n; // 2 decimal places for INR monetary amounts

function parseDecimalToScaledBigInt(rawValue, decimals, fieldLabel = 'Value') {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    throw new AppError(`${fieldLabel} is required.`, 400);
  }

  const str = String(rawValue).trim().replace(/,/g, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(str)) {
    throw new AppError(`${fieldLabel} must be a valid decimal number.`, 400);
  }
  if (str.startsWith('-')) {
    throw new AppError(`${fieldLabel} cannot be negative.`, 400);
  }

  const [intPart, fracPart = ''] = str.split('.');
  if (fracPart.length > decimals) {
    throw new AppError(
      `${fieldLabel} supports at most ${decimals} decimal place(s).`,
      400
    );
  }

  const paddedFrac = fracPart.padEnd(decimals, '0');
  const scaleFactor = 10n ** BigInt(decimals);
  return BigInt(intPart) * scaleFactor + BigInt(paddedFrac || '0');
}

function formatScaledBigInt(value, decimals) {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const scale = 10n ** BigInt(decimals);
  const intPart = abs / scale;
  const fracPart = (abs % scale).toString().padStart(decimals, '0');
  return `${negative ? '-' : ''}${intPart.toString()}.${fracPart}`;
}

function formatPaise(paise) {
  return formatScaledBigInt(paise, 2);
}

function paiseToNumber(paise) {
  return Number(formatPaise(paise));
}

function roundHalfUpBigInt(numerator, denominator) {
  if (denominator <= 0n) {
    throw new AppError('Division by zero in financial calculation.', 400);
  }
  if (numerator >= 0n) {
    return (numerator * 2n + denominator) / (2n * denominator);
  }
  const absNum = -numerator;
  return -((absNum * 2n + denominator) / (2n * denominator));
}

function powScaledFixed(baseScaled, exponent, scale) {
  let result = scale;
  let base = baseScaled;
  let exp = BigInt(exponent);
  while (exp > 0n) {
    if (exp & 1n) {
      result = roundHalfUpBigInt(result * base, scale);
    }
    exp >>= 1n;
    if (exp > 0n) {
      base = roundHalfUpBigInt(base * base, scale);
    }
  }
  return result;
}

function parseYmdDate(ymd, fieldLabel = 'Date') {
  const str = String(ymd || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    throw new AppError(`${fieldLabel} must be in YYYY-MM-DD format.`, 400);
  }
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new AppError(`${fieldLabel} is not a valid calendar date.`, 400);
  }
  return { y, m, d, ymd: str };
}

function formatUtcDate({ y, m, d }) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function addDaysYmd(ymd, days) {
  const { y, m, d } = parseYmdDate(ymd);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return formatUtcDate({
    y: dt.getUTCFullYear(),
    m: dt.getUTCMonth() + 1,
    d: dt.getUTCDate(),
  });
}

function addMonthsYmdClamped(ymd, monthsToAdd) {
  const { y, m, d } = parseYmdDate(ymd);
  const totalMonths = y * 12 + (m - 1) + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = totalMonths % 12; // 0-11
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonthIndex + 1, 0)
  ).getUTCDate();
  const targetDay = Math.min(d, lastDayOfTargetMonth);
  return formatUtcDate({
    y: targetYear,
    m: targetMonthIndex + 1,
    d: targetDay,
  });
}

function normalizeInterestType(raw) {
  const token = String(raw || '').trim().toUpperCase();
  if (token === 'FLAT') return 'Flat';
  if (token === 'REDUCING_BALANCE' || token === 'REDUCING BALANCE') {
    return 'Reducing Balance';
  }
  throw new AppError(
    'Interest Type must be either Flat or Reducing Balance.',
    400
  );
}

function normalizeInterestRatePeriod(raw) {
  const token = String(raw || '').trim().toLowerCase();
  if (token === 'daily') return 'Daily';
  if (token === 'monthly') return 'Monthly';
  if (token === 'yearly') return 'Yearly';
  throw new AppError(
    'Interest Rate Period must be Daily, Monthly, or Yearly.',
    400
  );
}

function normalizeRepaymentFrequency(raw) {
  const token = String(raw || '').trim().toUpperCase();
  if (token === 'DAILY' || token === '1') return 'DAILY';
  if (token === 'WEEKLY' || token === '7') return 'WEEKLY';
  if (token === 'MONTHLY' || token === '30') return 'MONTHLY';
  throw new AppError(
    'Repayment Frequency must be Daily, Weekly, or Monthly.',
    400
  );
}

function getPeriodsPerYear(freqCode) {
  if (freqCode === 'DAILY') return 365n;
  if (freqCode === 'WEEKLY') return 52n;
  return 12n;
}

function getInterestPeriodMultiplierToAnnual(period) {
  if (period === 'Daily') return 365n;
  if (period === 'Monthly') return 12n;
  return 1n;
}

/**
 * Compute rational periodic interest rate: rateNum / rateDen
 * Example: 12% Yearly with Monthly repayment -> 120000 / 12000000 = 1/100 (0.01) exact.
 */
function getPeriodicRateFraction(rateBpsScaled, ratePeriod, freqCode) {
  const periodAnnual = getInterestPeriodMultiplierToAnnual(ratePeriod);
  const periodsYear = getPeriodsPerYear(freqCode);
  const rateNum = rateBpsScaled * periodAnnual;
  const rateDen = 100n * RATE_SCALE * periodsYear;
  return { rateNum, rateDen };
}

function computeInstallmentDueDate(firstRepaymentDate, freqCode, indexZeroBased) {
  if (freqCode === 'DAILY') {
    return addDaysYmd(firstRepaymentDate, indexZeroBased);
  }
  if (freqCode === 'WEEKLY') {
    return addDaysYmd(firstRepaymentDate, indexZeroBased * 7);
  }
  return addMonthsYmdClamped(firstRepaymentDate, indexZeroBased);
}

function computeProcessingFee({
  principalPaise,
  processingFeeType = 'percentage',
  processingFeeRate = '0',
}) {
  const normalizedType =
    String(processingFeeType || 'percentage').trim().toLowerCase() === 'flat'
      ? 'flat'
      : 'percentage';

  const scaledValue = parseDecimalToScaledBigInt(
    processingFeeRate === undefined || processingFeeRate === null || processingFeeRate === ''
      ? '0'
      : processingFeeRate,
    normalizedType === 'flat' ? 2 : 4,
    'Processing Fee'
  );

  let feePaise = 0n;
  if (normalizedType === 'flat') {
    feePaise = scaledValue;
  } else {
    if (scaledValue > 100n * RATE_SCALE) {
      throw new AppError('Processing fee percentage cannot exceed 100%.', 400);
    }
    feePaise = roundHalfUpBigInt(principalPaise * scaledValue, 100n * RATE_SCALE);
  }

  if (feePaise >= principalPaise) {
    throw new AppError(
      'Processing fee must be less than the principal amount.',
      400
    );
  }

  return {
    processingFeeType: normalizedType,
    processingFeeRateDecimal: formatScaledBigInt(
      scaledValue,
      normalizedType === 'flat' ? 2 : 4
    ),
    processingFeePaise: feePaise,
    processingFeeAmountDecimal: formatPaise(feePaise),
    processingFeeAmount: paiseToNumber(feePaise),
  };
}

function computeLoanSchedule({
  principalAmount,
  interestType,
  interestRate,
  interestRatePeriod = 'Yearly',
  repaymentFrequency,
  numberOfInstallments,
  loanStartDate,
  firstRepaymentDate,
  processingFeeType = 'percentage',
  processingFeeRate = '0',
}) {
  const principalPaise = parseDecimalToScaledBigInt(
    principalAmount,
    2,
    'Principal Amount'
  );
  if (principalPaise <= 0n) {
    throw new AppError('Principal Amount must be greater than zero.', 400);
  }

  const normalizedInterestType = normalizeInterestType(interestType);
  const normalizedPeriod = normalizeInterestRatePeriod(interestRatePeriod);
  const normalizedFrequency = normalizeRepaymentFrequency(repaymentFrequency);

  const rateBpsScaled = parseDecimalToScaledBigInt(
    interestRate,
    4,
    'Interest Rate'
  );
  if (rateBpsScaled > 1000n * RATE_SCALE) {
    throw new AppError('Interest Rate is unrealistically high.', 400);
  }

  const n = Number(numberOfInstallments);
  if (!Number.isInteger(n) || n < 1 || n > 3650) {
    throw new AppError(
      'Number of Installments must be an integer between 1 and 3650.',
      400
    );
  }

  const start = parseYmdDate(loanStartDate, 'Loan Start Date');
  const firstRepay = parseYmdDate(firstRepaymentDate, 'First Repayment Date');
  if (firstRepay.ymd < start.ymd) {
    throw new AppError(
      'First Repayment Date cannot be earlier than Loan Start Date.',
      400
    );
  }

  const feeSummary = computeProcessingFee({
    principalPaise,
    processingFeeType,
    processingFeeRate,
  });

  const { rateNum, rateDen } = getPeriodicRateFraction(
    rateBpsScaled,
    normalizedPeriod,
    normalizedFrequency
  );
  const nBig = BigInt(n);
  const installments = [];

  if (normalizedInterestType === 'Flat' || rateNum === 0n) {
    const totalInterestPaise =
      rateNum === 0n
        ? 0n
        : roundHalfUpBigInt(principalPaise * rateNum * nBig, rateDen);

    const basePrincipal = principalPaise / nBig;
    const principalRemainder = principalPaise % nBig;
    const baseInterest = totalInterestPaise / nBig;
    const interestRemainder = totalInterestPaise % nBig;

    let remainingPrincipal = principalPaise;
    for (let i = 1; i <= n; i++) {
      const isLast = i === n;
      const principalDue = basePrincipal + (isLast ? principalRemainder : 0n);
      const interestDue = baseInterest + (isLast ? interestRemainder : 0n);
      const totalDue = principalDue + interestDue;
      const openingPrincipal = remainingPrincipal;
      const closingPrincipal = openingPrincipal - principalDue;
      remainingPrincipal = closingPrincipal;

      const dueDate = computeInstallmentDueDate(
        firstRepay.ymd,
        normalizedFrequency,
        i - 1
      );

      installments.push({
        installmentNumber: i,
        dueDate,
        openingPrincipalPaise: openingPrincipal,
        principalDuePaise: principalDue,
        interestDuePaise: interestDue,
        totalDuePaise: totalDue,
        closingPrincipalPaise: closingPrincipal,
        openingPrincipal: formatPaise(openingPrincipal),
        principalDue: formatPaise(principalDue),
        interestDue: formatPaise(interestDue),
        totalDue: formatPaise(totalDue),
        closingPrincipal: formatPaise(closingPrincipal),
      });
    }
  } else {
    // Reducing Balance (Fixed EMI computed strictly with BigInt fixed-point scaling)
    const rScaled = roundHalfUpBigInt(rateNum * FIXED_SCALE, rateDen);
    const onePlusRScaled = FIXED_SCALE + rScaled;
    const powFactor = powScaledFixed(onePlusRScaled, n, FIXED_SCALE);
    const emiNumerator = principalPaise * rScaled * powFactor;
    const emiDenominator = (powFactor - FIXED_SCALE) * FIXED_SCALE;
    const emiPaise =
      emiDenominator > 0n
        ? roundHalfUpBigInt(emiNumerator, emiDenominator)
        : principalPaise;

    let remainingPrincipal = principalPaise;
    for (let i = 1; i <= n; i++) {
      const openingPrincipal = remainingPrincipal;
      const interestDue = roundHalfUpBigInt(
        openingPrincipal * rateNum,
        rateDen
      );

      let principalDue;
      if (i === n) {
        principalDue = remainingPrincipal;
      } else {
        principalDue = emiPaise - interestDue;
        if (principalDue < 0n) principalDue = 0n;
        if (principalDue > remainingPrincipal) principalDue = remainingPrincipal;
      }

      const totalDue = principalDue + interestDue;
      const closingPrincipal = openingPrincipal - principalDue;
      remainingPrincipal = closingPrincipal;

      const dueDate = computeInstallmentDueDate(
        firstRepay.ymd,
        normalizedFrequency,
        i - 1
      );

      installments.push({
        installmentNumber: i,
        dueDate,
        openingPrincipalPaise: openingPrincipal,
        principalDuePaise: principalDue,
        interestDuePaise: interestDue,
        totalDuePaise: totalDue,
        closingPrincipalPaise: closingPrincipal,
        openingPrincipal: formatPaise(openingPrincipal),
        principalDue: formatPaise(principalDue),
        interestDue: formatPaise(interestDue),
        totalDue: formatPaise(totalDue),
        closingPrincipal: formatPaise(closingPrincipal),
      });
    }
  }

  const totalInterestPaise = installments.reduce(
    (sum, item) => sum + item.interestDuePaise,
    0n
  );
  const totalPayablePaise = principalPaise + totalInterestPaise;
  const maturityDate = installments[installments.length - 1].dueDate;
  const firstInstallmentTotalPaise = installments[0].totalDuePaise;

  return {
    principalPaise,
    totalInterestPaise,
    totalPayablePaise,
    firstInstallmentTotalPaise,
    principalAmountDecimal: formatPaise(principalPaise),
    principalAmount: paiseToNumber(principalPaise),
    interestType: normalizedInterestType,
    interestRateDecimal: formatScaledBigInt(rateBpsScaled, 4),
    interestRate: Number(formatScaledBigInt(rateBpsScaled, 4)),
    interestRatePeriod: normalizedPeriod,
    repaymentFrequencyCode: normalizedFrequency,
    numberOfInstallments: n,
    loanStartDate: start.ymd,
    firstRepaymentDate: firstRepay.ymd,
    maturityDate,
    totalInterestDecimal: formatPaise(totalInterestPaise),
    totalInterest: paiseToNumber(totalInterestPaise),
    totalPayableDecimal: formatPaise(totalPayablePaise),
    totalPayable: paiseToNumber(totalPayablePaise),
    installmentAmountDecimal: formatPaise(firstInstallmentTotalPaise),
    installmentAmount: paiseToNumber(firstInstallmentTotalPaise),
    ...feeSummary,
    installments,
  };
}

module.exports = {
  parseDecimalToScaledBigInt,
  formatScaledBigInt,
  formatPaise,
  paiseToNumber,
  parseYmdDate,
  addDaysYmd,
  addMonthsYmdClamped,
  normalizeInterestType,
  normalizeInterestRatePeriod,
  normalizeRepaymentFrequency,
  computeProcessingFee,
  computeLoanSchedule,
};
