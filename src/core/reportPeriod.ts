export type ReportUnit = 'week' | 'month' | 'year';

// Day keys are local calendar dates. Use UTC only for arithmetic on the keys,
// so adding a day also works across 23- and 25-hour daylight-saving days.
export function parseCalendarDay(day: string): Date {
  if (typeof day !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) throw Error('日期无效');
  const d = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== day) throw Error('日期无效');
  return d;
}

export function reportPeriod(day: string, unit: ReportUnit) {
  const start = parseCalendarDay(day);
  if (unit === 'week') start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  else if (unit === 'month') start.setUTCDate(1);
  else if (unit === 'year') start.setUTCMonth(0, 1);
  else throw Error('统计周期无效');
  const end = new Date(start);
  if (unit === 'week') end.setUTCDate(start.getUTCDate() + 7);
  else end.setUTCMonth(start.getUTCMonth() + (unit === 'month' ? 1 : 12));
  // A valid four-digit input can have a boundary in 0999 or +010000.
  // Preserve the entire ISO date, including its expanded year if necessary.
  return { unit, start: start.toISOString().split('T')[0], endExclusive: end.toISOString().split('T')[0] };
}

// SQLite day keys have four-digit years. A leading "+" would sort before
// every stored day. Use the last representable included day for range scans.
export function lastStoredDay(period: ReturnType<typeof reportPeriod>) {
  const end = new Date(period.endExclusive + 'T00:00:00Z');
  end.setUTCDate(end.getUTCDate() - 1);
  return end.getUTCFullYear() > 9999 ? '9999-12-31' : end.toISOString().slice(0, 10);
}
