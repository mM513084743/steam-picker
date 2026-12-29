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
  if (end.getUTCFullYear() > 9999 || start.getUTCFullYear() < 1000) throw Error('日期超出范围');
  return { unit, start: start.toISOString().slice(0, 10), endExclusive: end.toISOString().slice(0, 10) };
}
