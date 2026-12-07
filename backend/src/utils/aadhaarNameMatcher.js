const HONORIFICS = new Set([
  'mr',
  'mrs',
  'ms',
  'miss',
  'dr',
  'prof',
  'shri',
  'smt',
  'kumari',
  'km',
  'sri',
  'mohd',
  'md',
]);

function normalizeNameForComparison(rawName) {
  const cleaned = String(rawName || '')
    .toLowerCase()
    .replace(/[.,/'`_-]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

  if (!cleaned) return '';

  const tokens = cleaned.split(' ');
  while (tokens.length > 1 && HONORIFICS.has(tokens[0])) {
    tokens.shift();
  }
  return tokens.join(' ');
}

function levenshteinDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = prev[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + cost);
      diag = temp;
    }
  }
  return prev[b.length];
}

function charSimilarity(a, b) {
  const maxLen = Math.max(a.length, b.length);
  if (!maxLen) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

function areTokensReorderedExact(tokensA, tokensB) {
  if (tokensA.length !== tokensB.length || tokensA.length < 2) return false;
  const sortedA = [...tokensA].sort();
  const sortedB = [...tokensB].sort();
  return sortedA.every((tok, idx) => tok.length >= 2 && tok === sortedB[idx]);
}

function computeTokenPartialMatch(tokensA, tokensB) {
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let exactOverlap = 0;
  for (const tok of setA) {
    if (tok.length >= 2 && setB.has(tok)) exactOverlap += 1;
  }

  let initialMatchCount = 0;
  for (const tA of tokensA) {
    for (const tB of tokensB) {
      if (
        (tA.length === 1 && tB.startsWith(tA)) ||
        (tB.length === 1 && tA.startsWith(tB))
      ) {
        initialMatchCount += 1;
        break;
      }
    }
  }

  const unionSize = new Set([...tokensA, ...tokensB]).size || 1;
  const jaccard = (exactOverlap + initialMatchCount * 0.5) / unionSize;
  return { exactOverlap, initialMatchCount, jaccard };
}

function compareAadhaarNames(aadhaarVerifiedName, customerRegisteredName) {
  const normAadhaar = normalizeNameForComparison(aadhaarVerifiedName);
  const normCustomer = normalizeNameForComparison(customerRegisteredName);

  if (!normAadhaar || !normCustomer) {
    return {
      aadhaarNormalized: normAadhaar,
      customerNormalized: normCustomer,
      status: 'Uncertain',
      score: 0,
      reason: 'Aadhaar name or registered customer name is unavailable for comparison.',
    };
  }

  if (normAadhaar === normCustomer) {
    return {
      aadhaarNormalized: normAadhaar,
      customerNormalized: normCustomer,
      status: 'Matched',
      score: 1,
      reason: 'Normalized Aadhaar name matches registered customer name exactly.',
    };
  }

  const tokensA = normAadhaar.split(' ');
  const tokensB = normCustomer.split(' ');

  if (areTokensReorderedExact(tokensA, tokensB)) {
    return {
      aadhaarNormalized: normAadhaar,
      customerNormalized: normCustomer,
      status: 'Matched',
      score: 0.95,
      reason: 'Normalized name tokens match after reordering.',
    };
  }

  const sim = charSimilarity(normAadhaar, normCustomer);
  const { exactOverlap, initialMatchCount, jaccard } = computeTokenPartialMatch(
    tokensA,
    tokensB
  );
  const score = Number(Math.max(sim, jaccard).toFixed(4));

  // Partial overlap / initials expansion / minor spelling variance -> Manual Review
  if (
    sim >= 0.7 ||
    (exactOverlap >= 1 && (jaccard >= 0.5 || initialMatchCount >= 1))
  ) {
    return {
      aadhaarNormalized: normAadhaar,
      customerNormalized: normCustomer,
      status: 'Uncertain',
      score,
      reason:
        'Partial or formatted name similarity detected; Admin review required.',
    };
  }

  return {
    aadhaarNormalized: normAadhaar,
    customerNormalized: normCustomer,
    status: 'Mismatch',
    score,
    reason: 'Aadhaar name does not match the registered customer name.',
  };
}

function normalizeDobForComparison(rawDob) {
  if (!rawDob) return { fullDate: '', yearOnly: '' };
  if (rawDob instanceof Date && !Number.isNaN(rawDob.getTime())) {
    const y = rawDob.getFullYear();
    const m = String(rawDob.getMonth() + 1).padStart(2, '0');
    const d = String(rawDob.getDate()).padStart(2, '0');
    return { fullDate: `${y}-${m}-${d}`, yearOnly: String(y) };
  }

  const trimmed = String(rawDob).trim();
  if (!trimmed) return { fullDate: '', yearOnly: '' };

  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const fullDate = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    return { fullDate, yearOnly: isoMatch[1] };
  }

  const dmyMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const fullDate = `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
    return { fullDate, yearOnly: dmyMatch[3] };
  }

  const yearMatch = trimmed.match(/^(\d{4})$/);
  if (yearMatch) {
    return { fullDate: '', yearOnly: yearMatch[1] };
  }

  return { fullDate: '', yearOnly: '' };
}

function compareAadhaarDob(aadhaarDobRaw, customerDobRaw) {
  const aadhaarDob = normalizeDobForComparison(aadhaarDobRaw);
  const customerDob = normalizeDobForComparison(customerDobRaw);

  if (!customerDob.fullDate) {
    return {
      aadhaarDobFormatted: aadhaarDob.fullDate || aadhaarDob.yearOnly || '',
      customerDobFormatted: '',
      status: 'Not Evaluated',
      reason: 'Customer registered date of birth is not recorded.',
    };
  }

  if (!aadhaarDob.fullDate && !aadhaarDob.yearOnly) {
    return {
      aadhaarDobFormatted: '',
      customerDobFormatted: customerDob.fullDate,
      status: 'Uncertain',
      reason: 'Date of birth could not be extracted from the Aadhaar Secure QR.',
    };
  }

  if (aadhaarDob.fullDate) {
    if (aadhaarDob.fullDate === customerDob.fullDate) {
      return {
        aadhaarDobFormatted: aadhaarDob.fullDate,
        customerDobFormatted: customerDob.fullDate,
        status: 'Matched',
        reason: 'Aadhaar verified date of birth matches customer registered date of birth.',
      };
    }
    return {
      aadhaarDobFormatted: aadhaarDob.fullDate,
      customerDobFormatted: customerDob.fullDate,
      status: 'Mismatch',
      reason: `Aadhaar date of birth (${aadhaarDob.fullDate}) does not match registered date of birth (${customerDob.fullDate}).`,
    };
  }

  if (aadhaarDob.yearOnly === customerDob.yearOnly) {
    return {
      aadhaarDobFormatted: aadhaarDob.yearOnly,
      customerDobFormatted: customerDob.fullDate,
      status: 'Uncertain',
      reason: 'Aadhaar only includes birth year; Admin manual confirmation required for full date of birth.',
    };
  }

  return {
    aadhaarDobFormatted: aadhaarDob.yearOnly,
    customerDobFormatted: customerDob.fullDate,
    status: 'Mismatch',
    reason: `Aadhaar birth year (${aadhaarDob.yearOnly}) does not match registered date of birth (${customerDob.fullDate}).`,
  };
}

module.exports = {
  normalizeNameForComparison,
  compareAadhaarNames,
  normalizeDobForComparison,
  compareAadhaarDob,
};
