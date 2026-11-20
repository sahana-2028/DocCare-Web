/**
 * Date, Timezone & Recurring Bill Calculation Utilities
 */

const REMINDER_INTERVAL_MAP = {
  10: '10_days_before',
  7: '7_days_before',
  5: '5_days_before',
  3: '3_days_before',
  2: '2_days_before',
  1: '1_day_before',
  0: 'on_due_date',
};

const DEFAULT_REMINDER_INTERVALS = [10, 7, 5, 3, 2, 1, 0];

/**
 * Returns the number of days in a given UTC month (0-indexed month: 0=Jan..11=Dec).
 */
function daysInUtcMonth(year, monthIndex) {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/**
 * Adds months while safely clamping day-of-month to the target month's last day.
 * Example: Jan 31 + 1 month -> Feb 28 (or Feb 29 on leap years).
 */
function addMonthsClamped(dateInput, monthsToAdd) {
  const base = new Date(dateInput);
  if (Number.isNaN(base.getTime())) {
    throw new Error('Invalid date provided to addMonthsClamped');
  }

  const origYear = base.getUTCFullYear();
  const origMonth = base.getUTCMonth();
  const origDay = base.getUTCDate();

  const totalMonths = origMonth + monthsToAdd;
  const targetYear = origYear + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const maxDay = daysInUtcMonth(targetYear, targetMonth);
  const clampedDay = Math.min(origDay, maxDay);

  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      clampedDay,
      base.getUTCHours(),
      base.getUTCMinutes(),
      base.getUTCSeconds(),
      base.getUTCMilliseconds()
    )
  );
}

/**
 * Calculates the next due date for a recurring bill.
 * Supports: Weekly (+7 days), Monthly (+1 month clamped), Quarterly (+3 months clamped), Yearly (+12 months clamped).
 */
function calculateNextRecurringDate(currentDueDate, frequency) {
  if (!currentDueDate || !frequency || frequency === 'None') {
    return null;
  }

  const base = new Date(currentDueDate);
  if (Number.isNaN(base.getTime())) {
    return null;
  }

  switch (frequency) {
    case 'Weekly': {
      const next = new Date(base.getTime());
      next.setUTCDate(next.getUTCDate() + 7);
      return next;
    }
    case 'Monthly':
      return addMonthsClamped(base, 1);
    case 'Quarterly':
      return addMonthsClamped(base, 3);
    case 'Yearly':
      return addMonthsClamped(base, 12);
    default:
      return null;
  }
}

/**
 * Validates whether an IANA timezone string is recognized by the JS runtime.
 */
function isValidTimezone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Converts a target date minus `daysBefore` into a Date object representing 09:00 local time
 * (approximated via timezone offset when valid, falling back to 03:30 UTC / 09:00 IST).
 */
function computeScheduledDateForInterval(targetDate, daysBefore, timezone = 'Asia/Kolkata') {
  const target = new Date(targetDate);
  if (Number.isNaN(target.getTime())) return null;

  const year = target.getUTCFullYear();
  const month = target.getUTCMonth();
  const day = target.getUTCDate() - daysBefore;

  // Start with 09:00 UTC on the scheduled calendar date, then adjust for user's timezone offset
  const noonUtc = new Date(Date.UTC(year, month, day, 12, 0, 0));
  const safeTz = isValidTimezone(timezone) ? timezone : 'Asia/Kolkata';

  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(noonUtc);
    const getPart = (type) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10);
    const tzAsUtc = Date.UTC(
      getPart('year'),
      getPart('month') - 1,
      getPart('day'),
      getPart('hour') === 24 ? 0 : getPart('hour'),
      getPart('minute'),
      0
    );
    const offsetMs = tzAsUtc - noonUtc.getTime();
    // Target 09:00 in user's local timezone
    const desiredLocalAsUtc = Date.UTC(year, month, day, 9, 0, 0);
    return new Date(desiredLocalAsUtc - offsetMs);
  } catch {
    return new Date(Date.UTC(year, month, day, 3, 30, 0));
  }
}

/**
 * Formats a Date as YYYY-MM-DD (UTC).
 */
function toIsoDateKey(dateInput) {
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

/**
 * Returns start of today in UTC (00:00:00.000Z).
 */
function startOfTodayUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Computes whole days between today (UTC) and targetDate. Negative means past.
 */
function daysUntil(targetDate) {
  if (!targetDate) return null;
  const target = new Date(targetDate);
  if (Number.isNaN(target.getTime())) return null;
  const targetDay = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate());
  const todayDay = startOfTodayUtc().getTime();
  return Math.round((targetDay - todayDay) / (24 * 60 * 60 * 1000));
}

module.exports = {
  REMINDER_INTERVAL_MAP,
  DEFAULT_REMINDER_INTERVALS,
  daysInUtcMonth,
  addMonthsClamped,
  calculateNextRecurringDate,
  isValidTimezone,
  computeScheduledDateForInterval,
  toIsoDateKey,
  startOfTodayUtc,
  daysUntil,
};
