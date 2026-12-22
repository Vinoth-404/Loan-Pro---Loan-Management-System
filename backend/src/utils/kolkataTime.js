const KOLKATA_TIME_ZONE = 'Asia/Kolkata';

const kolkataDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: KOLKATA_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Returns the current (or supplied) calendar date in Asia/Kolkata as YYYY-MM-DD.
 */
function getKolkataTodayYmd(referenceDate = new Date()) {
  const parts = kolkataDateFormatter.formatToParts(referenceDate);
  const byType = Object.create(null);
  for (const part of parts) {
    if (part.type !== 'literal') {
      byType[part.type] = part.value;
    }
  }
  return `${byType.year}-${byType.month}-${byType.day}`;
}

/**
 * Normalizes a MySQL DATE / Date instance / ISO string into YYYY-MM-DD without UTC shifts.
 */
function formatDateOnly(val) {
  if (!val) return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

module.exports = {
  KOLKATA_TIME_ZONE,
  getKolkataTodayYmd,
  formatDateOnly,
};
