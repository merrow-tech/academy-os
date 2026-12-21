import type {Academic, State} from './model';
import type {AcademicTerm, AssessmentPeriod} from './academic-periods';

export type PeriodKind = 'term' | 'assessment';
export type LockAction = 'lock' | 'reopen';
export type PeriodEvent = {
  id: number;
  kind: PeriodKind;
  action: 'create' | 'edit' | 'remove' | 'archive' | LockAction;
  actor: string;
  recordedAt: string;
  reason: string | null;
  before: AcademicTerm | null;
  after: AcademicTerm | null;
};
export type PeriodHistory = {events: PeriodEvent[]; next: number | null};
export const historySize = 25;

type Periods = Pick<Academic, 'terms' | 'assessmentPeriods'>;
export function lockedPeriodOn(year: Periods, date: string) {
  const covers = (item: AcademicTerm) => item.lockedAt && date >= item.start && date <= item.end;
  return year.terms?.find(covers) ?? year.assessmentPeriods?.find(covers);
}

export function normalizeReason(value: string) {
  return value.trim().replace(/[\r\n\t]+/g,' ');
}

export function validReopenReason(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const reason = normalizeReason(value);
  return reason.length >= 5 && reason.length <= 500 && !/[\u0000-\u001f\u007f]/.test(reason);
}

function entries(year: Periods, kind: PeriodKind): AcademicTerm[] {
  return (kind === 'term' ? year.terms : year.assessmentPeriods) ?? [];
}

export function lockActionError(year: Periods, today: string, kind: PeriodKind, id: string, action: LockAction, reason?: string) {
  const item = entries(year, kind).find(row => row.id === id);
  if (!item) return 'This period is no longer available. Reload Academic year.';
  if (kind === 'assessment' && year.terms?.some(t => t.lockedAt && t.id === (item as AssessmentPeriod).termId))
    return 'Reopen the term first. Its lock covers all its assessments.';
  if (action === 'lock') {
    if (item.lockedAt) return 'This period is already locked.';
    if (item.end >= today) return 'You can lock a period only after its last day at school.';
  } else {
    if (!item.lockedAt) return 'This period is already open.';
    if (!validReopenReason(reason)) return 'Give a reason for reopening in 5 to 500 characters.';
  }
  return null;
}

// Entries are flat records. JSONB can return the same fields in a different order.
function changes<T extends {id: string}>(oldRows: T[], newRows: T[]) {
  const prior = new Map(oldRows.map(row => [row.id, row]));
  const changed: {before: T | null; after: T | null}[] = [];
  for (const after of newRows) {
    const before = prior.get(after.id);
    prior.delete(after.id);
    if (!before || Object.keys(before).length !== Object.keys(after).length ||
        (Object.keys(before) as (keyof T)[]).some(key => before[key] !== after[key]))
      changed.push({before: before ?? null, after});
  }
  for (const before of prior.values()) changed.push({before, after: null});
  return changed;
}

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Normal workspace saves cannot perform lock transitions, even by replacing an entire array. */
export function academicLockError(current: Academic, next: Academic) {
  const lockedTerms = new Map(current.terms?.filter(t => t.lockedAt).map(t => [t.id,t]));
  const blocked = (period: AcademicTerm) => 'Reopen “' + period.name + '” before changing its dates or schedule.';
  for (const kind of ['term', 'assessment'] as const) {
    for (const {before, after} of changes(entries(current,kind), entries(next,kind))) {
      if (before?.lockedAt) return blocked(before);
      if (after && Object.hasOwn(after, 'lockedAt')) return 'Use the Lock action to lock a completed period.';
      if (kind === 'assessment') {
        for (const item of [before,after]) {
          const parent = item && lockedTerms.get((item as AssessmentPeriod).termId);
          if (parent) return blocked(parent);
        }
      }
    }
  }
  const locked = [...lockedTerms.values(), ...(current.assessmentPeriods ?? []).filter(p => p.lockedAt)];
  if (!locked.length) return null;
  for (const {before,after} of [...changes(current.holidays,next.holidays),
    ...changes(current.campusExceptions ?? [],next.campusExceptions ?? [])]) {
    for (const item of [before,after]) {
      const period = item && lockedPeriodOn(current,item.date);
      if (period) return blocked(period);
    }
  }
  const changedWeek = weekdays.map(day => current.week.includes(day) !== next.week.includes(day));
  if (changedWeek.some(Boolean)) {
    for (const item of locked) {
      const first = new Date(item.start + 'T00:00:00Z').getUTCDay();
      const length = 1 + (Date.parse(item.end) - Date.parse(item.start)) / 86400000;
      for (let day = 0; day < Math.min(length,7); day++)
        if (changedWeek[(first+day)%7]) return blocked(item);
    }
  }
  return null;
}

// The preview keeps its own history in the local school state. Live audit records come only from SQL.
type DemoState = State & {demoPeriodEvents?: PeriodEvent[]};
export function saveDemoPeriods(state: DemoState, academic: Academic, reason?: string): DemoState {
  const events = [...(state.demoPeriodEvents ?? [])];
  const recordedAt = new Date().toISOString();
  for (const kind of ['term', 'assessment'] as const) {
    for (const {before,after} of changes(entries(state.academic,kind),entries(academic,kind))) {
      const action = !before ? 'create' : !after ? 'remove' : before.lockedAt === after.lockedAt ? 'edit' :
        after.lockedAt ? 'lock' : 'reopen';
      events.unshift({id:(events[0]?.id ?? 0)+1, kind, action, before, after,
        actor:state.members.find(member=>member.role==='School Admin')?.name || 'School Admin',
        reason:action==='reopen' && reason ? normalizeReason(reason) : null, recordedAt});
    }
  }
  return {...state, academic, demoPeriodEvents:events};
}
export function demoHistory(state: DemoState, before?: number): PeriodHistory {
  const rows = (state.demoPeriodEvents ?? []).filter(event => !before || event.id < before);
  return {events:rows.slice(0,historySize), next:rows.length>historySize ? rows[historySize-1].id : null};
}
