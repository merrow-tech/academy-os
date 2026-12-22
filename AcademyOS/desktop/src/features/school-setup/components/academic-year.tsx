'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { id, type Academic } from '@/features/school-setup/lib/model';
import { academicPeriodError, type AcademicTerm } from '@/features/school-setup/lib/academic-periods';
import { academicLockError, lockedPeriodOn, saveDemoPeriods, type PeriodKind } from '../lib/academic-locks';
import { canonicalSubject, normalizeSubject } from '@/features/school-setup/lib/subject-suggestions';
import { DashIcon as Icon } from '@/shared/ui/dashboard-icons';
import { useSetup } from './setup-context';
import { AcademicDateEditor, type DateEditor } from './academic-date-editor';
import { PeriodHistory, PeriodLockDialog, PeriodStatus } from './academic-period-locks';
import { usePeriodLocks } from './use-period-locks';
import { SubjectAutocomplete } from './subject-autocomplete';
import { SubjectRegister,SubjectEditor } from './subject-management';
import { subjectProfileError } from '../lib/subject-profiles';
import { classSubjectError } from '../lib/classes';
import { Field } from '@/shared/ui/primitives';
import { AnimatedCount } from '@/shared/ui/animated-count';
import { RainbowLoader } from '@/shared/ui/rainbow-loader';
import { loadCloudWorkspace } from '../lib/cloud-workspace';
import { StudentRollover } from '@/features/people/components/student-rollover';
import { sampleRegister } from '@/features/people/lib/student-rollover';
import {yearCalendar,type YearCalendar} from '../lib/academic-publications';
import './academic-year.css';

const earlyYears = ['Nursery', 'KG 1', 'KG 2'];
const grades = Array.from({ length: 12 }, (_, index) => `Grade ${index + 1}`);
const allGrades = [...earlyYears, ...grades];
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const emptyHoliday = { name: '', date: '' };
const tipKey = 'academyos.academic-year-tip-dismissed';
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const reducedMotionQuery = '(prefers-reduced-motion: reduce)';

function subscribeMotion(callback: () => void) {
  const media = window.matchMedia(reducedMotionQuery);
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

function formatDate(value: string) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? dateFormat.format(time) : '';
}

function AcademicCard({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="academic-card" aria-labelledby={id}>
    <header className="academic-card-heading"><h2 id={id}>{title}</h2>{action && <div>{action}</div>}</header>
    {children}
  </section>;
}

function DateField({ label, value, ...props }: Omit<ComponentProps<'input'>, 'type' | 'value'> & { label: string; value: string }) {
  const fieldId = useId();
  return <div className="field academic-date">
    <label htmlFor={fieldId}>{label}</label>
    <div className="academic-date-control" data-input-frame>
      <Icon name="calendar" size={18}/>
      <input {...props} id={fieldId} type="date" value={value}/>
      <span aria-hidden="true">{formatDate(value) || 'Select date'}</span>
    </div>
  </div>;
}

function YearSummary({ draft, children, calendarOnly }: { draft: Academic; children:ReactNode; calendarOnly?:boolean }) {
  const [dismissed, setDismissed] = useState(false);
  const start = Date.parse(draft.start);
  const duration = Date.parse(draft.end) - start;
  const range = [formatDate(draft.start), formatDate(draft.end)].filter(Boolean).join(' – ');
  const stats = calendarOnly ? [
    { label: 'Terms', count: draft.terms?.length ?? 0 },
    { label: 'Assessments', count: draft.assessmentPeriods?.length ?? 0 },
    { label: 'School holidays', count: draft.holidays.length },
    { label: 'Campus exceptions', count: draft.campusExceptions?.length ?? 0 },
  ] : [
    { label: 'Grades', count: draft.grades.length },
    { label: 'Learning areas', count: draft.subjects.length },
    { label: 'Days each week', count: draft.week.length },
    { label: 'School holidays', count: draft.holidays.length },
  ];
  useEffect(() => {
    try { setDismissed(localStorage.getItem(tipKey) === 'true'); } catch { /* Storage may be unavailable. */ }
  }, []);

  return <aside className="academic-rail" aria-label="Academic year summary">
    <div className="academic-card academic-summary">
      <header>
        <span className="academic-summary-icon"><Icon name="calendar" size={20}/></span>
        <div><h2>{draft.name.trim() || 'Academic year'}</h2>{range && <p>{range}</p>}</div>
      </header>
      <div className="academic-timeline" aria-hidden="true">
        {duration > 0 && draft.terms?.map(term => {
          const left = Math.max(0, (Date.parse(term.start) - start) / duration);
          const right = Math.min(1, (Date.parse(term.end) - start) / duration);
          return right > left && <i key={term.id} style={{ left: `${left * 100}%`, width: `${(right - left) * 100}%` }}/>;
        })}
        {duration > 0 && draft.holidays.map(holiday => {
          const position = (Date.parse(holiday.date) - start) / duration;
          return position >= 0 && position <= 1 ? <span key={holiday.id} title={holiday.name} style={{ left: `${position * 100}%` }}/> : null;
        })}
      </div>
      {duration > 0 && <p className="academic-timeline-caption">Bars show terms. Dots mark school holidays.</p>}
      <dl>{stats.map(({ label, count }) => <div key={label}><dt>{label}</dt><dd><AnimatedCount value={count}/></dd></div>)}</dl>
      {!calendarOnly&&<div className="academic-calendar-counts">
        <span>Terms <strong>{draft.terms?.length ?? 0}</strong></span>
        <span>Assessment periods <strong>{draft.assessmentPeriods?.length ?? 0}</strong></span>
        <span>Campus exceptions <strong>{draft.campusExceptions?.length ?? 0}</strong></span>
      </div>}
    </div>
    {children}
    {!calendarOnly && !dismissed && <div className="academic-tip">
      <Icon name="help" size={16}/><p>Set up sections, timetables and lesson plans in their own modules.</p>
      <button type="button" className="app-icon-button" aria-label="Dismiss academic year tip" onClick={() => {
        setDismissed(true);
        try { localStorage.setItem(tipKey, 'true'); } catch { /* The tip stays dismissed on this page. */ }
      }}><Icon name="close" size={15}/></button>
    </div>}
  </aside>;
}

type CalendarEdit = {
  initial: YearCalendar; busy:boolean; stale:boolean; error:string;
  validate:(calendar:YearCalendar)=>string|null;
  save:(calendar:YearCalendar)=>void; cancel:()=>void;
};
export function AcademicsScreen({checkSampleGroups,publication}:{checkSampleGroups?:(year:Academic)=>string|null;publication?:CalendarEdit}={}) {
  const { state:workspace, update, saving:syncing, storageError, cloud, workspaceId, syncCloud } = useSetup();
  const saving=syncing||publication?.busy;
  // The same date controls edit a private copy in Calendar publishing. The
  // normal workspace form keeps ownership of subjects, grades and locks.
  const settings=!publication && (cloud||!!checkSampleGroups);
  const reviewed=settings && !!workspace.academic.start && !!workspace.academic.end;
  const state=publication?{...workspace,academic:{...workspace.academic,...publication.initial}}:workspace;
  const { today, busy, changeLock, readHistory } = usePeriodLocks();
  const [draftBase, setDraftBase] = useState(state.academic);
  const [draft, setDraft] = useState<Academic>(state.academic);
  const [subject, setSubject] = useState('');
  const [subjectError, setSubjectError] = useState('');
  const [subjectStatus, setSubjectStatus] = useState('');
  const [editingSubject,setEditingSubject]=useState<string>();
  const [holiday, setHoliday] = useState(emptyHoliday);
  const [addingHoliday, setAddingHoliday] = useState(false);
  const [editor, setEditor] = useState<DateEditor>();
  const [lockTarget, setLockTarget] = useState<{ kind: PeriodKind; period: AcademicTerm; base: Academic }>();
  const [blockedTerm, setBlockedTerm] = useState<string>();
  const editorTrigger = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState('');
  const [saveRequested, setSaveRequested] = useState(false);
  const holidayName = useRef<HTMLInputElement>(null);
  const endDate = useRef<HTMLInputElement>(null);
  const formId = useId();
  const reducedMotion = useSyncExternalStore(subscribeMotion, () => window.matchMedia(reducedMotionQuery).matches, () => false);
  const completed = state.completed.includes('academics');
  const pendingHoliday = addingHoliday && !!(holiday.name.trim() || holiday.date);
  const dirty = JSON.stringify(draft) !== JSON.stringify(state.academic) || !!subject.trim() || pendingHoliday;
  // Another registrar may have started the new year while this page was open.
  const changedElsewhere = JSON.stringify(draftBase) !== JSON.stringify(state.academic);
  if (changedElsewhere && !editor && !editingSubject && !pendingHoliday && (!dirty || (!subject.trim() && JSON.stringify(draft) === JSON.stringify(draftBase)))) {
    setDraftBase(state.academic);
    setDraft(state.academic);
  }
  const invalidRange = !!draft.start && !!draft.end && draft.start >= draft.end;
  const terms = draft.terms ?? [];
  const assessments = draft.assessmentPeriods ?? [];
  const hasOpenTerm = terms.some(term => !term.lockedAt);
  const exceptions = draft.campusExceptions ?? [];
  const validYear = !!draft.start && !!draft.end && !invalidRange;
  const calendarError = publication ? publication.validate(yearCalendar(draft)) :
    validYear ? academicLockError(state.academic, draft) ?? academicPeriodError(draft, state.campuses) : null;
  const offeringError = dirty && !publication ? subjectProfileError(draft) ?? classSubjectError({academic:draft,classes:state.classes},state)
    ?? checkSampleGroups?.(draft) : null;
  const saveFinished = saveRequested && !saving && !storageError;
  const showSaved = saveFinished && !dirty;
  const showSaveBar = dirty || saving || showSaved || !!error || (storageError && saveRequested);
  const allSelected = allGrades.every(grade => draft.grades.includes(grade));

  useEffect(() => {
    if (!saveFinished) return;
    const timer = setTimeout(() => setSaveRequested(false), 1500);
    return () => clearTimeout(timer);
  }, [saveFinished]);

  useEffect(() => {
    if (addingHoliday) holidayName.current?.focus({ preventScroll: true });
  }, [addingHoliday]);

  function addSubject(selected?: string) {
    if (saving || storageError) return;
    const name = canonicalSubject(selected ?? subject);
    if (!name) { setSubjectError('Enter a subject name.'); return; }
    if (draft.subjects.some(value => normalizeSubject(canonicalSubject(value)) === normalizeSubject(name))) {
      setSubjectError(name + ' is already in your subjects.');
      return;
    }
    setDraft(current => ({ ...current, subjects: [...current.subjects, name] }));
    setSubject('');
    setSubjectError('');
    setSubjectStatus(name + ' added.');
  }

  function toggle(key: 'grades' | 'week', value: string) {
    setDraft(current => ({
      ...current, [key]: current[key].includes(value) ? current[key].filter(item => item !== value) : [...current[key], value],
    }));
  }

  function discard() {
    setDraftBase(state.academic);
    setDraft(state.academic);
    setSubject('');
    setSubjectError('');
    setSubjectStatus('');
    setHoliday(emptyHoliday);
    setAddingHoliday(false);
    setBlockedTerm(undefined);
    setError('');
    setSaveRequested(false);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (saving || busy || storageError || changedElsewhere || editor || editingSubject || lockTarget || pendingHoliday || calendarError || offeringError) return;
    if(publication){
      if(!publication.stale)publication.save(yearCalendar(draft));
      return;
    }
    let next = draft;
    const pending = canonicalSubject(subject);
    if (pending) {
      if (draft.subjects.some(value => normalizeSubject(canonicalSubject(value)) === normalizeSubject(pending))) {
        setSubjectError(pending + ' is already in your subjects.');
        return;
      }
      next = { ...draft, subjects: [...draft.subjects, pending] };
    }
    if (JSON.stringify(next) === JSON.stringify(state.academic) && completed) return;
    if (next.start >= next.end) { endDate.current?.focus(); return; }
    if (!next.grades.length || !next.subjects.length || !next.week.length) {
      setError('Choose at least one grade, subject and working day.');
      return;
    }
    if (next.holidays.some(holiday => holiday.date < next.start || holiday.date > next.end)) {
      setError('All holidays must fall within the academic year. Update or remove the holiday before saving.');
      return;
    }
    if (state.students.some(student => !student.graduatedOn && !next.grades.includes(student.grade))) {
      setError('A grade used by a student cannot be removed. Keep the existing grade selected.');
      return;
    }
    setError('');
    setSubjectError('');
    setSubjectStatus('');
    setSubject('');
    setDraft(next);
    setSaveRequested(true);
    update(current => ({
      ...(cloud ? current : saveDemoPeriods(current, next)), academic: next, completed: Array.from(new Set([...current.completed, 'academics'])),
    }), JSON.stringify(next.subjectProfiles)!==JSON.stringify(state.academic.subjectProfiles)
      ? 'Academic year and subject settings saved.' : 'Academic foundations saved.');
  }

  function openEditor(button: HTMLButtonElement, entry: DateEditor) {
    setBlockedTerm(undefined);
    editorTrigger.current = button;
    setEditor(entry);
  }

  function dateActions(entry: DateEditor, remove: () => void, linked = false, parent?: AcademicTerm) {
    const { kind, initial } = entry;
    if (!initial) return null;
    const locked = kind === 'exception' ? !!lockedPeriodOn(draft, initial.date) : !!(initial.lockedAt || parent?.lockedAt);
    return <div className="academic-date-actions">
      {!publication && kind !== 'exception' && !parent?.lockedAt && (locked || initial.end < today) &&
        <button type="button" className="academic-quiet academic-lock-action" aria-haspopup="dialog"
          aria-label={(locked ? 'Reopen ' : 'Lock ') + initial.name}
          disabled={busy || saving || storageError || dirty || changedElsewhere}
          onClick={event => {
            setBlockedTerm(undefined);
            editorTrigger.current = event.currentTarget;
            setLockTarget({ kind, period: initial, base: state.academic });
          }}>{locked ? 'Reopen' : 'Lock'}</button>}
      {!reviewed&&<><button type="button" className="academic-quiet" aria-label={'Edit ' + initial.name}
        disabled={locked || saving || !validYear} onClick={event => openEditor(event.currentTarget, entry)}>Edit</button>
      <button type="button" className="app-icon-button" aria-label={'Remove ' + initial.name}
        disabled={locked || saving} onClick={() => {
          if (linked) { setBlockedTerm(initial.id); return; }
          setBlockedTerm(undefined);
          setError('');
          remove();
        }}><Icon name="close" size={15}/></button></>}
    </div>;
  }

  function dateRange(start: string, end: string) {
    return <span className="academic-period-range"><time dateTime={start}>{formatDate(start)}</time>
      {end !== start && <> – <time dateTime={end}>{formatDate(end)}</time></>}
    </span>;
  }

  function gradeButton(grade: string) {
    const selected = draft.grades.includes(grade);
    return <button type="button" key={grade} className="academic-choice" aria-pressed={selected} onClick={() => toggle('grades', grade)}>
      {selected && <Icon name="check" size={12}/>}<span>{grade}</span>
    </button>;
  }

  const holidayOutsideYear = holiday.date < draft.start || holiday.date > draft.end;
  const duplicateHoliday = draft.holidays.some(item => item.date === holiday.date);
  const holidayLock = holiday.date && lockedPeriodOn(draft, holiday.date);
  const saveMessage = storageError ? 'Changes could not be saved.' : saving ? 'Saving changes…' : showSaved ? 'Saved' : 'Unsaved changes';
  const draftActions=publication&&<div className="academic-draft-actions">
    <div>
      <strong>Private draft</strong>
      <p>Save your changes, then send them to an academic coordinator for review.</p>
      {pendingHoliday&&<p role="status">Add or cancel the unfinished holiday before saving.</p>}
      {(calendarError||publication.error)&&<p className="academic-error" role="alert">{calendarError||publication.error}</p>}
    </div>
    <button type="button" className="button" disabled={saving} onClick={publication.cancel}>Cancel</button>
    <button type="submit" form={formId} className="button primary" disabled={saving||publication.stale||!!calendarError||pendingHoliday||!!storageError}>
      {saving?'Saving…':'Save draft'}
    </button>
  </div>;
  return <div className="academic-layout">
    <YearSummary draft={draft} calendarOnly={!!publication}>
      {draftActions}
      {!publication && workspaceId && <StudentRollover key={workspaceId} workspaceId={workspaceId} access="owner"
        disabled={dirty||saving||busy||storageError} sample={!cloud?sampleRegister(state):undefined}
        onApplied={async()=>{
          try {
            const workspace = await loadCloudWorkspace();
            if (workspace.id !== workspaceId || !syncCloud) throw new Error();
            syncCloud(workspace);
            setDraftBase(workspace.configuration.academic);
            setDraft(workspace.configuration.academic);
            setAddingHoliday(false);
            setHoliday(emptyHoliday);
          } catch {
            // The year has already changed. Never leave a stale draft ready to save.
            window.location.reload();
          }
        }}/>}
      {!publication&&dirty&&<p className="muted small">Save or discard changes before planning promotions.</p>}
    </YearSummary>
    <form className="academic-form" id={formId} onSubmit={save} inert={busy}>
      <AcademicCard id="academic-year-heading" title={reviewed?'Published year':publication?'Draft year':'Year'}>
        {reviewed?<div className="academic-published">
          <div><strong>{draft.name}</strong>{dateRange(draft.start,draft.end)}
          <p className="academic-date-help">Edit dates, school days and closures in Calendar publishing. Changes need coordinator approval.</p></div>
          {dirty?<p className="academic-date-help">Save or discard your changes first.</p>:
            <a className="button" href={cloud?'/workspace/academic-publications':'#setup-academic-publications'}>Calendar publishing</a>}
        </div>:<div className="academic-fields">
          <div className="academic-field-wide"><Field label="Academic year name"><input required maxLength={40} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })}/></Field></div>
          <DateField label="Starts on" required value={draft.start} onChange={event => {
            setError('');
            setDraft({ ...draft, start: event.target.value });
          }}/>
          <DateField ref={endDate} label="Ends on" required value={draft.end} aria-invalid={invalidRange || undefined} aria-describedby={invalidRange ? 'academic-date-error' : undefined} onChange={event => {
            setError('');
            setDraft({ ...draft, end: event.target.value });
          }}/>
          {invalidRange && <p className="academic-error academic-field-wide" id="academic-date-error" role="alert">The end date must be after the start date.</p>}
          {!publication && !showSaveBar && calendarError && <p className="academic-error academic-field-wide" role="alert">{calendarError}</p>}
        </div>}
      </AcademicCard>
      {settings&&!reviewed?<p className="academic-date-help">Save the year first. Add terms, assessment dates and closures in Calendar publishing.</p>:
      <AcademicCard id="academic-terms-heading" title="Terms & assessments" action={!reviewed&&<>
        <button type="button" className="academic-quiet" disabled={!validYear || saving}
          onClick={event => openEditor(event.currentTarget, { kind: 'term' })}><Icon name="plus" size={16}/>Add term</button>
        {terms.length > 0 && <button type="button" className="academic-quiet" disabled={!validYear || saving || !hasOpenTerm}
          onClick={event => openEditor(event.currentTarget, { kind: 'assessment' })}><Icon name="plus" size={16}/>Add assessment period</button>}
      </>}>
        <p className="academic-date-help">{!validYear ? 'Set the start and end of your year first.' :
          !terms.length ? reviewed?'No terms have been published yet.':'Add your first term, then schedule assessment periods within it.' :
          publication?'The school calendar will show these dates after publication.':'These dates appear on all campus calendars. You can lock a period after its last day.'}</p>
        {terms.length > 0 && !hasOpenTerm && <p className="academic-date-help">Reopen a term before adding an assessment.</p>}
        {terms.length > 0 && <ul className="academic-periods">
          {terms.map(term => {
            const linked = assessments.filter(period => period.termId === term.id);
            return <li key={term.id}>
              <div className="academic-period-row">
                <div><strong>{term.name}</strong><PeriodStatus period={term}/>{dateRange(term.start, term.end)}</div>
                {dateActions({ kind: 'term', initial: term }, () => setDraft({ ...draft, terms: terms.filter(item => item.id !== term.id) }), !!linked.length)}
              </div>
              {linked.length > 0 && blockedTerm === term.id && <p className="academic-error" role="alert">Move or remove the assessment periods in this term before removing it.</p>}
              {linked.length > 0 && <ul aria-label={`Assessment periods in ${term.name}`}>
                {linked.map(period => <li key={period.id} className="academic-period-row">
                  <div>
                    <span className="academic-period-label">Assessment</span><strong>{period.name}</strong>
                    <PeriodStatus period={period} parent={term}/>
                    {dateRange(period.start, period.end)}
                    {period.lockedAt && term.lockedAt && <span className="academic-date-help">Reopen the term first, then this assessment.</span>}
                  </div>
                  {dateActions({ kind: 'assessment', initial: period }, () => setDraft({ ...draft, assessmentPeriods: assessments.filter(item => item.id !== period.id) }), false, term)}
                </li>)}
              </ul>}
            </li>;
          })}
        </ul>}
        {!publication&&<div className="academic-period-footer">
          <PeriodHistory key={workspaceId} readHistory={readHistory} timezone={state.school.timezone}/>
          {dirty && terms.length > 0 && <p className="academic-date-help">Save or discard changes before locking or reopening a period.</p>}
        </div>}
      </AcademicCard>}
      {!publication&&<><AcademicCard id="academic-grades-heading" title="Grades" action={<>
        <span className="academic-count-chip">{draft.grades.length} selected</span>
        <button type="button" className="academic-quiet" onClick={() => setDraft(current => ({
          ...current, grades: allSelected ? [] : [...new Set([...current.grades, ...allGrades])],
        }))}>{allSelected ? 'Clear' : 'Select all'}</button>
      </>}>
        <div className="academic-grade-options" role="group" aria-labelledby="academic-grades-heading">
          <div className="academic-early-years">{earlyYears.map(gradeButton)}</div>
          <div className="academic-grades">{grades.map(gradeButton)}</div>
        </div>
      </AcademicCard>
      <AcademicCard id="academic-subjects-heading" title="Subjects & learning areas" action={<span className="academic-count-chip">{draft.subjects.length} {draft.subjects.length === 1 ? 'subject' : 'subjects'}</span>}>
        <SubjectRegister year={draft} disabled={!!saving||storageError||changedElsewhere}
          onEdit={(button,name)=>{editorTrigger.current=button;setEditingSubject(name);}}
          onRemove={name=>{
            setDraft(current=>({...current,subjects:current.subjects.filter(value=>value!==name),
              subjectProfiles:current.subjectProfiles?.filter(item=>item.name!==name)}));
            setSubjectStatus(name+' removed.');
          }}/>
        {(cloud||checkSampleGroups)&&state.academic.subjects.some(name=>!draft.subjects.includes(name))&&
          <p className="academic-date-help" role="status">Saving will archive teaching groups and electives for removed subjects. Their assignment history will stay available.</p>}
        <SubjectAutocomplete value={subject} subjects={draft.subjects} disabled={!!saving || storageError} error={!!subjectError}
          onChange={value => { setSubject(value); setSubjectError(''); setSubjectStatus(''); }} onAdd={addSubject}/>
        {subjectError && <p id="subject-error" className="academic-error" role="alert">{subjectError}</p>}
        <span className="summary-sr-only" role="status">{subjectStatus}</span>
      </AcademicCard>
      </>}
      <AcademicCard id="academic-week-heading" title="School week" action={<span className="academic-count-chip">{draft.week.length} {draft.week.length === 1 ? 'day' : 'days'}</span>}>
        {reviewed?<p>{days.filter(day=>draft.week.includes(day)).join(', ')}</p>:<div className="academic-week" role="group" aria-labelledby="academic-week-heading">
          {days.map(day => <button type="button" key={day} className="academic-choice" aria-pressed={draft.week.includes(day)} onClick={() => toggle('week', day)}>{day}</button>)}
        </div>}
      </AcademicCard>
      {(!settings||reviewed)&&<>
      <AcademicCard id="academic-holidays-heading" title="School holidays & breaks" action={!reviewed&&draft.holidays.length > 0 && !addingHoliday &&
        <button type="button" className="academic-quiet" onClick={() => setAddingHoliday(true)}><Icon name="plus" size={16}/>Add holiday</button>}>
        {draft.holidays.length ? <ul className="academic-holidays">
          {draft.holidays.map(holiday => {
            const lock = lockedPeriodOn(draft, holiday.date);
            return <li key={holiday.id}>
              <time dateTime={holiday.date}>{formatDate(holiday.date)}</time><strong>{holiday.name}
                {lock && <span className="academic-locked-day">Locked by {lock.name}</span>}</strong>
              {!reviewed&&<button type="button" className="app-icon-button academic-holiday-remove" disabled={!!lock} aria-label={`Remove ${holiday.name}`} onClick={() => setDraft(current => ({
                ...current, holidays: current.holidays.filter(item => item.id !== holiday.id),
              }))}><Icon name="close" size={16}/></button>}
            </li>;
          })}
        </ul> : !addingHoliday && <div className="academic-holiday-empty">
          <span><Icon name="calendar" size={22}/></span><p>No school holidays yet</p>
          {!reviewed&&<button type="button" className="academic-quiet" onClick={() => setAddingHoliday(true)}><Icon name="plus" size={16}/>Add holiday</button>}
        </div>}
        {addingHoliday && <div className="academic-holiday-fields">
          <Field label="Holiday name"><input ref={holidayName} value={holiday.name} maxLength={60} onChange={event => setHoliday({ ...holiday, name: event.target.value })} placeholder="e.g. Founders’ Day"/></Field>
          <DateField label="Date" min={draft.start} max={draft.end} value={holiday.date} onChange={event => setHoliday({ ...holiday, date: event.target.value })}/>
          {holiday.date && (holidayOutsideYear || duplicateHoliday || holidayLock) && <p className="academic-error academic-field-wide" role="alert">
            {holidayLock ? 'Reopen ' + holidayLock.name + ' before adding a holiday on this date.' :
              duplicateHoliday ? 'There’s already a school holiday on this date.' : 'Choose a date within this academic year.'}
          </p>}
          <div className="academic-date-buttons academic-field-wide">
            <button type="button" className="academic-quiet" onClick={() => { setHoliday(emptyHoliday); setAddingHoliday(false); }}>Cancel</button>
            <button type="button" className="button" disabled={!holiday.name.trim() || !holiday.date || holidayOutsideYear || duplicateHoliday || !!holidayLock} onClick={() => {
              setDraft(current => ({ ...current, holidays: [...current.holidays, { ...holiday, name: holiday.name.trim(), id: id() }] }));
              setHoliday(emptyHoliday);
              setAddingHoliday(false);
            }}>Add holiday</button>
          </div>
        </div>}
      </AcademicCard>
      <AcademicCard id="academic-exceptions-heading" title="Campus exceptions" action={!reviewed&&
        <button type="button" className="academic-quiet" disabled={!state.campuses.length || !validYear || saving}
          onClick={event => openEditor(event.currentTarget, { kind: 'exception' })}><Icon name="plus" size={16}/>Add exception</button>}>
        <p className="academic-date-help">{!state.campuses.length ? 'Add a campus first.' : !validYear ? 'Set the start and end of your year first.' :
          reviewed?'These holidays and extra working days apply only to the campuses listed here.':
          'Mark a holiday or an extra working day for one campus. Other campuses keep their usual schedule.'}</p>
        {exceptions.length > 0 && <ul className="academic-periods">
          {exceptions.map(item => {
            const lock = lockedPeriodOn(draft, item.date);
            return <li key={item.id} className="academic-period-row">
              <div>
                <strong>{state.campuses.find(campus => campus.id === item.campusId)?.name ?? 'Missing campus'}</strong>
                <span className="academic-period-label">{item.kind === 'holiday' ? 'Holiday' : 'Extra working day'}</span>
                <span className="academic-period-range"><time dateTime={item.date}>{formatDate(item.date)}</time> · {item.name}</span>
                {lock && <span className="academic-locked-day">Locked by {lock.name}</span>}
              </div>
              {dateActions({ kind: 'exception', initial: item }, () => setDraft({ ...draft, campusExceptions: exceptions.filter(value => value.id !== item.id) }))}
            </li>;
          })}
        </ul>}
      </AcademicCard>
      </>}
      {!publication && !completed && !showSaveBar && <div className="academic-completion">
        <button type="submit" className="button" disabled={storageError || !!calendarError || !!offeringError}>Save & complete step<Icon name="check" size={16}/></button>
      </div>}
    </form>
    {editingSubject&&<SubjectEditor name={editingSubject} year={draft} returnFocus={editorTrigger} stale={changedElsewhere}
      onClose={()=>setEditingSubject(undefined)}
      onApply={next=>{setDraft(next);setError('');setSubjectStatus(editingSubject+' updated. Save changes to finish.');setEditingSubject(undefined);}}/>}
    {lockTarget && <PeriodLockDialog kind={lockTarget.kind} period={lockTarget.period} changeLock={changeLock}
      returnFocus={editorTrigger} onClose={() => setLockTarget(undefined)}
      stale={JSON.stringify(lockTarget.base) !== JSON.stringify(state.academic)}/>}
    {editor && <AcademicDateEditor editor={editor} academic={draft} campuses={state.campuses} returnFocus={editorTrigger}
      onClose={() => setEditor(undefined)} onApply={next => { setDraft(next); setError(''); setEditor(undefined); }}/>}
    {!publication&&<div className="academic-save-position">
      <AnimatePresence initial={false}>
        {showSaveBar && <motion.div className="academic-save-bar" data-saved={showSaved}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 14 }}
          transition={{ duration: reducedMotion ? 0.15 : 0.25, ease: [0.22, 1, 0.36, 1] }}>
          {changedElsewhere && <p className="academic-error" role="alert">The school year changed while you were editing. Discard this draft to load the latest year.</p>}
          {(calendarError || offeringError || error) && <p className="academic-error" role="alert">{calendarError || offeringError || error}</p>}
          {pendingHoliday && <p className="academic-error" role="status">Add or cancel the unfinished holiday before saving.</p>}
          <span className="academic-save-status" role="status">
            {showSaved ? <Icon name="check" size={18}/> : <i aria-hidden="true"/>}{saveMessage}
          </span>
          {!showSaved && <div className="academic-save-actions">
            <button type="button" className="academic-quiet" disabled={saving || (!!storageError && saveRequested)} onClick={discard}>Discard</button>
            <button type="submit" form={formId} className="button primary" disabled={saving || busy || storageError || changedElsewhere || pendingHoliday || !!calendarError || !!offeringError} aria-busy={saving}>
              {saving ? 'Saving…' : 'Save changes'}{saving && <RainbowLoader size="inline"/>}
            </button>
          </div>}
        </motion.div>}
      </AnimatePresence>
    </div>}
  </div>;
}
