'use client';

import { useState, type FormEvent, type RefObject } from 'react';
import { id, type Academic, type Campus } from '@/features/school-setup/lib/model';
import { academicPeriodError, type AcademicTerm, type AssessmentPeriod, type CampusException } from '@/features/school-setup/lib/academic-periods';
import { Field, Modal } from '@/shared/ui/primitives';
import { RecordDate } from '@/shared/ui/record-facts';
import { academicLockError } from '../lib/academic-locks';

export type DateEditor =
  | { kind: 'term'; initial?: AcademicTerm }
  | { kind: 'assessment'; initial?: AssessmentPeriod }
  | { kind: 'exception'; initial?: CampusException };

const labels = { term: 'term', assessment: 'assessment period', exception: 'exception' };

function replace<T extends { id: string }>(items: T[] = [], entry: T, date: (item: T) => string) {
  return [...items.filter(item => item.id !== entry.id), entry].sort((a, b) => date(a).localeCompare(date(b)));
}

export function AcademicDateEditor({ editor, academic, campuses, returnFocus, onApply, onClose }: {
  editor: DateEditor;
  academic: Academic;
  campuses: Campus[];
  returnFocus: RefObject<HTMLButtonElement | null>;
  onApply: (next: Academic) => void;
  onClose: () => void;
}) {
  const { initial, kind } = editor;
  const terms = academic.terms ?? [];
  const [termId, setTermId] = useState(kind === 'assessment' ? initial?.termId ?? terms.find(term => !term.lockedAt)?.id ?? '' : '');
  const [error, setError] = useState('');
  const title = (initial ? 'Edit ' : 'Add ') + labels[kind];
  const bounds = kind === 'assessment' ? terms.find(term => term.id === termId) ?? academic : academic;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? '').trim();
    const entry = { id: initial?.id ?? id(), name: value('name') };
    let next: Academic;
    if (kind === 'exception') {
      const exception: CampusException = {
        ...entry, campusId: value('campusId'), date: value('date'),
        kind: value('day') === 'working_day' ? 'working_day' : 'holiday',
      };
      next = { ...academic, campusExceptions: replace(academic.campusExceptions, exception, row => row.date) };
    } else {
      const range = { ...entry, start: value('start'), end: value('end') };
      next = kind === 'term'
        ? { ...academic, terms: replace(terms, range, row => row.start) }
        : { ...academic, assessmentPeriods: replace(academic.assessmentPeriods, { ...range, termId }, row => row.start) };
    }
    // Several copied campus closures can land on weekends at once. Let each
    // be repaired separately, keeping same-day conflict checks for this site.
    // The parent form still validates the entire calendar before saving it.
    let check = next;
    if (kind === 'exception' && initial && academicPeriodError(academic, campuses)) {
      check = {...next, campusExceptions: next.campusExceptions?.filter(row =>
        row.campusId === value('campusId') && row.date === value('date'))};
    }
    const issue = academicLockError(academic, next) ?? academicPeriodError(check, campuses);
    if (issue) { setError(issue); return; }
    onApply(next);
  }

  return <Modal title={title} eyebrow="" returnFocus={returnFocus} closeOnBackdrop={false} onClose={onClose}>
    <form className="modal-body academic-date-editor" onSubmit={submit} onChange={() => setError('')} noValidate>
      {kind === 'assessment' && <Field label="Term">
        <select required value={termId} onChange={event => setTermId(event.target.value)}>
          {terms.map(term => <option key={term.id} value={term.id} disabled={!!term.lockedAt}>
            {term.name}{term.lockedAt ? ' (locked)' : ''}
          </option>)}
        </select>
      </Field>}
      {kind === 'exception' ? <>
        <Field label="Campus">
          <select name="campusId" required defaultValue={initial?.campusId ?? (campuses.length === 1 ? campuses[0].id : '')}>
            <option value="">Choose a campus</option>
            {campuses.map(campus => <option key={campus.id} value={campus.id}>{campus.name}</option>)}
          </select>
        </Field>
        <div className="academic-fields">
          <Field label="Day type">
            <select name="day" defaultValue={initial?.kind ?? 'holiday'}>
              <option value="holiday">Holiday</option>
              <option value="working_day">Extra working day</option>
            </select>
          </Field>
          <Field label="Date"><input name="date" type="date" required min={academic.start} max={academic.end} defaultValue={initial?.date}/></Field>
        </div>
        <Field label="Reason">
          <input name="name" required maxLength={100} defaultValue={initial?.name} placeholder="e.g. Local festival or make-up classes"/>
        </Field>
        <p>The reason appears on this campus’s shared calendar.</p>
      </> : <>
        <Field label={kind === 'term' ? 'Term name' : 'Assessment name'}>
          <input name="name" required maxLength={100} defaultValue={initial?.name}
            placeholder={kind === 'term' ? 'e.g. Term 1' : 'e.g. Midterm exams'}/>
        </Field>
        <div className="academic-fields">
          <Field label="Starts on"><input name="start" type="date" required min={bounds.start} max={bounds.end} defaultValue={initial?.start}/></Field>
          <Field label="Ends on"><input name="end" type="date" required min={bounds.start} max={bounds.end} defaultValue={initial?.end}/></Field>
        </div>
        <p>Choose dates within {bounds.name}, from <RecordDate day={bounds.start}/> to <RecordDate day={bounds.end}/>.</p>
      </>}
      {error && <p className="academic-error" role="alert">{error}</p>}
      <div className="academic-date-buttons">
        <button type="button" className="button" onClick={onClose}>Cancel</button>
        <button type="submit" className="button primary">{initial ? 'Apply changes' : title}</button>
      </div>
    </form>
  </Modal>;
}
