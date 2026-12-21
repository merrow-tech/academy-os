'use client';

import { History, LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import { useRef, useState, type FormEvent, type RefObject } from 'react';
import { validSchoolTimezone } from '@/shared/lib/school-timezones';
import { Field, Modal } from '@/shared/ui/primitives';
import { RecordDate, RecordTime } from '@/shared/ui/record-facts';
import type { AcademicTerm } from '../lib/academic-periods';
import { normalizeReason, validReopenReason, type PeriodEvent, type PeriodKind } from '../lib/academic-locks';
import type { usePeriodLocks } from './use-period-locks';

type PeriodLocks = ReturnType<typeof usePeriodLocks>;
const nouns = { term: 'term', assessment: 'assessment period' };
const actions = { create: 'created', edit: 'edited', remove: 'removed', lock: 'locked', reopen: 'reopened', archive: 'archived' };

export function PeriodStatus({ period, parent }: { period: AcademicTerm; parent?: AcademicTerm }) {
  const locked = !!(period.lockedAt || parent?.lockedAt);
  const Icon = locked ? LockKeyhole : LockKeyholeOpen;
  return <span className="academic-period-status" data-locked={locked}>
    <Icon aria-hidden="true" size={12}/>
    {parent?.lockedAt && !period.lockedAt ? 'Locked with term' : locked ? 'Locked' : 'Open'}
  </span>;
}

function PeriodDates({ period }: { period: AcademicTerm }) {
  return <><RecordDate day={period.start}/>{period.end !== period.start && <> – <RecordDate day={period.end}/></>}</>;
}

export function PeriodLockDialog({ kind, period, stale, changeLock, onClose, returnFocus }: {
  kind: PeriodKind;
  period: AcademicTerm;
  stale: boolean;
  changeLock: PeriodLocks['changeLock'];
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const reopening = !!period.lockedAt;
  const title = (reopening ? 'Reopen ' : 'Lock ') + nouns[kind];
  const disabled = stale || sending || (reopening && !validReopenReason(reason));

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (disabled) return;
    setSending(true);
    setError('');
    try {
      await changeLock(kind, period.id, reopening ? 'reopen' : 'lock', reopening ? normalizeReason(reason) : undefined);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this period. Please try again.');
      setSending(false);
    }
  }

  return <Modal title={title} eyebrow="" returnFocus={returnFocus} onClose={onClose} closeOnBackdrop={false}>
    <form className="modal-body academic-date-editor" data-ph-no-capture data-ph-no-record onSubmit={confirm}>
      <div className="academic-lock-target">
        <strong>{period.name}</strong>
        <span><PeriodDates period={period}/></span>
      </div>
      {reopening ? <>
        <p>Reopening allows edits again. Lock the {nouns[kind]} when you finish.
          {kind === 'term' && ' Assessments locked separately will stay locked.'}</p>
        <Field label="Reason for reopening" hint="Use 5–500 characters. Your reason will appear in period history.">
          <textarea rows={3} required maxLength={500} disabled={sending || stale} value={reason}
            placeholder="Describe the correction you need to make" onChange={event => { setReason(event.target.value); setError(''); }}/>
        </Field>
      </> : <p>Locking prevents edits to this {nouns[kind]}{kind === 'term' && ', its assessment periods'} and the academic records for these dates.
        A school administrator can reopen it with a reason until the next academic year starts. Locked periods stay read-only after rollover.</p>}
      {stale && !sending && <p className="academic-error" role="alert">This period changed. Close this window and check the latest dates.</p>}
      {error && <p className="academic-error" role="alert">{error}</p>}
      <div className="academic-date-buttons">
        <button className="button" type="button" disabled={sending} onClick={onClose}>Cancel</button>
        <button className="button primary" type="submit" aria-busy={sending} disabled={disabled}>
          {sending ? reopening ? 'Reopening…' : 'Locking…' : title}
        </button>
      </div>
    </form>
  </Modal>;
}

function HistoryRow({ event, timezone }: { event: PeriodEvent; timezone: string }) {
  const { before, after, actor, action, kind, recordedAt, reason } = event;
  const period = after ?? before;
  const dateChange = before && after && (before.start !== after.start || before.end !== after.end);
  return <li>
    <p><strong>{actor}</strong> {actions[action]} the {nouns[kind]} <strong>{period?.name}</strong></p>
    <p>Recorded <RecordTime at={recordedAt} timezone={timezone}/></p>
    {before && after && before.name !== after.name && <p>Previously named {before.name}</p>}
    {dateChange && before && <p>Previous dates <PeriodDates period={before}/></p>}
    {period && <p>{dateChange ? 'New dates ' : 'Period dates '}<PeriodDates period={period}/></p>}
    {reason && <blockquote aria-label="Reason for reopening">{reason}</blockquote>}
  </li>;
}

export function PeriodHistory({ timezone, readHistory }: { timezone: string; readHistory: PeriodLocks['readHistory'] }) {
  const zone = validSchoolTimezone(timezone) ? timezone : 'UTC';
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [events, setEvents] = useState<PeriodEvent[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');

  async function load(before?: number) {
    setLoading(true);
    setError('');
    if (before === undefined) {
      setEvents([]);
      setNext(null);
      setOpen(true);
    }
    try {
      const result = await readHistory(before);
      setEvents(rows => [...rows, ...result.events]);
      setNext(result.next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load period history.');
    } finally {
      setLoading(false);
    }
  }

  return <>
    <button ref={trigger} type="button" className="academic-quiet" aria-haspopup="dialog" disabled={loading} onClick={() => load()}>
      <History size={15} aria-hidden="true"/>Period history
    </button>
    {open && <Modal title="Period history" eyebrow="" returnFocus={trigger} onClose={() => setOpen(false)}>
      <div className="modal-body academic-history" data-ph-no-capture data-ph-no-record>
        {events.length > 0 && <ol>{events.map(event => <HistoryRow key={event.id} event={event} timezone={zone}/>)}</ol>}
        {loading ? <p role="status">Loading changes…</p> : error ?
          <p className="academic-error" role="alert">{error} <button type="button" className="academic-quiet" onClick={() => load(next ?? undefined)}>Retry</button></p> :
          !events.length ? <p>No changes to terms or assessments recorded yet.</p> :
          next !== null && <button type="button" className="button" onClick={() => load(next)}>Show older changes</button>}
      </div>
    </Modal>}
  </>;
}
