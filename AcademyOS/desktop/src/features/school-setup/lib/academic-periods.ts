import {dateLabel, validTaskDate} from '@/shared/lib/dates';
import type {Academic} from './model';

export type AcademicTerm = {id: string; name: string; start: string; end: string; lockedAt?: string};
export type AssessmentPeriod = AcademicTerm & {termId: string};
export type CampusException = {
  id: string; campusId: string; name: string; date: string; kind: 'holiday' | 'working_day';
};

const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const validDate = (day: string) => validTaskDate(day) && day >= '1900-01-01' && day <= '2100-12-31';
const validText = (value: unknown, limit: number) =>
  typeof value === 'string' && value.length > 0 && value.length <= limit &&
  value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);

function regularWorkingDay(week: string[], date: string) {
  return !week.length || week.includes(days[new Date(date + 'T00:00:00Z').getUTCDay()]);
}

/** A campus opening can also override a school-wide holiday. Dates are local calendar days. */
export function campusWorkingDay(academic: Academic, campusId: string | undefined, date: string) {
  const exception = academic.campusExceptions?.find(item => item.campusId === campusId && item.date === date);
  if (exception) return exception.kind === 'working_day';
  return regularWorkingDay(academic.week, date) && !academic.holidays.some(day => day.date === date);
}

function overlapError(rows: AcademicTerm[]) {
  const sorted = [...rows].sort((a, b) => a.start.localeCompare(b.start));
  for (let index = 1; index < sorted.length; index++) {
    const before = sorted[index - 1], after = sorted[index];
    if (after.start <= before.end) {
      return '“' + after.name + '” overlaps “' + before.name + '” on ' + dateLabel(after.start) +
        '. Choose dates that do not overlap.';
    }
  }
  return null;
}

/** Shared by the editor and the workspace write route. Older years may have none of these lists. */
export function academicPeriodError(academic: Academic, campuses: readonly {id: string}[]): string | null {
  const {start, end, holidays, week, terms = [], assessmentPeriods = [], campusExceptions = []} = academic;
  if (!validDate(start) || !validDate(end) || start >= end)
    return 'Choose valid academic year dates between 1900 and 2100. The end must be after the start.';
  if (!Array.isArray(week) || !week.length || week.some(day => !days.includes(day)) || new Set(week).size !== week.length)
    return 'Choose the school’s usual working days.';
  const inYear = (date: string) => validDate(date) && date >= start && date <= end;
  for (const list of [holidays, terms, assessmentPeriods, campusExceptions]) {
    if (!Array.isArray(list) || list.length > 2000) return 'Check the number of calendar entries for this year.';
    const ids = new Set<string>();
    for (const item of list) {
      if (!item || !validText(item.id, 64) || ids.has(item.id)) return 'Each calendar entry needs a unique ID.';
      if (!validText(item.name, 100)) return 'Enter a name or reason of up to 100 characters.';
      ids.add(item.id);
    }
  }
  const closed = new Set<string>();
  for (const holiday of holidays) {
    if (!inYear(holiday.date)) return 'All school holidays must fall within the academic year.';
    if (closed.has(holiday.date)) return 'A school holiday already exists on ' + dateLabel(holiday.date) + '.';
    closed.add(holiday.date);
  }
  for (const period of [...terms, ...assessmentPeriods]) {
    if (!inYear(period.start) || !inYear(period.end)) return '“' + period.name + '” must fall within the academic year.';
    if (period.end < period.start) return '“' + period.name + '” cannot end before it starts.';
  }
  const termError = overlapError(terms);
  if (termError) return termError;
  const termById = new Map(terms.map(term => [term.id, term]));
  for (const period of assessmentPeriods) {
    const term = termById.get(period.termId);
    if (!term) return 'Choose a term for “' + period.name + '” before saving.';
    if (period.start < term.start || period.end > term.end)
      return 'Keep “' + period.name + '” within “' + term.name + '” (' + dateLabel(term.start) + ' – ' + dateLabel(term.end) + ').';
  }
  const assessmentError = overlapError(assessmentPeriods);
  if (assessmentError) return assessmentError;

  const campusIds = new Set(campuses.map(campus => campus.id));
  const exceptions = new Map<string, string>();
  for (const item of campusExceptions) {
    if (!campusIds.has(item.campusId)) return 'Choose a current campus for “' + item.name + '”.';
    if (!inYear(item.date)) return '“' + item.name + '” must fall within the academic year.';
    if (item.kind !== 'holiday' && item.kind !== 'working_day') return 'Choose a holiday or an extra working day.';
    const key = item.campusId + ':' + item.date;
    if (exceptions.has(key))
      return 'This campus already has “' + exceptions.get(key) + '” on ' + dateLabel(item.date) + '. Edit that exception instead.';
    exceptions.set(key, item.name);
    const working = regularWorkingDay(week, item.date) && !closed.has(item.date);
    if (working === (item.kind === 'working_day'))
      return '“' + item.name + '” falls on ' + dateLabel(item.date) + ', which is already ' +
        (working ? 'a working day.' : 'a day off.');
  }
  return null;
}
