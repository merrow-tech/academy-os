'use client';

import {SchoolHours} from '@/shared/ui/record-facts';

import {timeZoneName} from '@/shared/lib/time-zone-name';
import {useEffect,useId,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {ChevronDown,ChevronLeft,ChevronRight,Clock3,FileCheck2,LockKeyhole,LockKeyholeOpen,MapPin,Pencil,Plus} from 'lucide-react';
import {lockedPeriodOn} from '@/features/school-setup/lib/academic-locks';
import {shiftSchoolDate} from '@/features/academics/lib/academic-timetable';
import type {AcademicTerm} from '@/features/school-setup/lib/academic-periods';
import type {CalendarExam} from '@/features/exams/lib/exam-datesheets';
import {CalendarPermissionSlipDialog} from './calendar-permission-slips';
import type {CalendarMeeting} from '@/features/communications/lib/parent-teacher-meetings';
import {firstCalendarMonth,lastCalendarMonth,parseCalendarEvent,schoolCalendarKinds,
  type CalendarEventInput,type SchoolCalendarData,type SchoolCalendarEvent} from '@/features/academics/lib/school-calendar';
import {dateLabel} from '@/shared/lib/dates';
import {Field,Modal} from '@/shared/ui/primitives';
import {useAcademicRequest,useAcademicResource} from '@/shared/hooks/use-academic-resource';
import './school-calendar.css';

const staffEndpoint='/api/staff/school-calendar';
const monthFormat={month:'long',year:'numeric'} as const;
const dateFormat={day:'numeric',month:'short',year:'numeric'} as const;
const weekdayFormat={weekday:'long',day:'numeric',month:'long',year:'numeric'} as const;
const weekdays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'] as const;

type CalendarProps = ({workspaceId:string;manage?:boolean;link?:never} | {link:string;workspaceId?:never;manage?:never}) & {refresh?:number};
type AgendaItem={
  id:string;date:string;title:string;label:string;kind:string;
  event?:SchoolCalendarEvent;exam?:CalendarExam;meeting?:CalendarMeeting;campusName?:string;context?:string;
};
type CalendarPeriod=AcademicTerm&{kind:'term'|'assessment'};
type Editor={id:string;revision:number;initial:CalendarEventInput};

function shiftMonth(month:string,offset:number) {
  const date=new Date(month+'-01T12:00:00Z');
  date.setUTCMonth(date.getUTCMonth()+offset);
  return date.toISOString().slice(0,7);
}

function calendarWeeks(month:string) {
  const offset=(new Date(month+'-01T12:00:00Z').getUTCDay()+6)%7;
  const lastDay=Number(shiftSchoolDate(shiftMonth(month,1)+'-01',-1).slice(-2));
  return Array.from({length:Math.ceil((offset+lastDay)/7)},(_,week)=>
    Array.from({length:7},(_,weekday)=>{
      const day=week*7+weekday-offset+1;
      return day<1||day>lastDay ? null : month+'-'+String(day).padStart(2,'0');
    }),
  );
}

// Keep a single range in each month's agenda, including months wholly inside a term.
function monthPeriods(data:SchoolCalendarData):CalendarPeriod[] {
  return [
    ...(data.terms??[]).map(term=>({...term,kind:'term' as const})),
    ...(data.assessmentPeriods??[]).map(period=>({...period,kind:'assessment' as const,
      lockedAt:period.lockedAt ?? data.terms?.find(term=>term.id===period.termId)?.lockedAt})),
  ].filter(period=>period.start.slice(0,7)<=data.month&&period.end.slice(0,7)>=data.month)
    .sort((a,b)=>a.start.localeCompare(b.start));
}

function includesDate(period:CalendarPeriod,date:string) {
  return period.start<=date&&period.end>=date;
}

function PeriodList({periods}:{periods:CalendarPeriod[]}) {
  if (!periods.length) return null;
  return <ul className="school-calendar-periods" aria-label="Academic periods">
    {periods.map(period=><li key={period.kind+'-'+period.id} data-kind={period.kind} data-locked={!!period.lockedAt}>
      <span className="agenda-title">{period.name}</span>
      <span className="agenda-kind">{period.kind==='term'?'Term':'Assessment period'}</span>
      <span className="agenda-meta">
        <time dateTime={period.start}>{dateLabel(period.start,dateFormat)}</time>
        {period.start!==period.end&&<> – <time dateTime={period.end}>{dateLabel(period.end,dateFormat)}</time></>}
        <span className="calendar-lock">{period.lockedAt
          ? <><LockKeyhole size={13} aria-hidden="true"/>Locked</>
          : <><LockKeyholeOpen size={13} aria-hidden="true"/>Open</>}</span>
      </span>
    </li>)}
  </ul>;
}

function monthAgenda(data:SchoolCalendarData) {
  const days=new Map<string,AgendaItem[]>();
  const exceptions=data.campusExceptions??[];
  const items:AgendaItem[]=[
    ...[data.academic,...(data.otherAcademicYears??[])].flatMap((year,index)=>[
      {id:'academic-start-'+index,kind:'academic' as const,title:'Academic year begins',label:year.name||'Academic year',date:year.start??''},
      {id:'academic-end-'+index,kind:'academic' as const,title:'Academic year ends',label:year.name||'Academic year',date:year.end??''},
    ]),
    ...data.holidays.map(holiday=>{
      const open=exceptions.filter(item=>item.date===holiday.date&&item.kind==='working_day').map(item=>item.campusName);
      return {id:'holiday-'+holiday.id,kind:'holiday',title:holiday.name,label:'Holiday',date:holiday.date,
        context:open.length?'Open on this day at '+open.join(', '):undefined};
    }),
    ...exceptions.map(({id,name,date,kind,campusName})=>({id:'exception-'+id,title:name,date,campusName,
      kind:kind==='holiday'?'campus_holiday':'working_day',label:kind==='holiday'?'Campus holiday':'Extra working day'})),
    ...data.events.map(event=>({id:event.id,kind:event.kind,title:event.title,label:schoolCalendarKinds[event.kind],date:event.date,event})),
    ...(data.exams??[]).map(exam=>({id:'exam-'+exam.id,kind:'exam',title:exam.title,label:'Exam',date:exam.date,exam})),
    ...(data.meetings??[]).map(meeting=>({id:'ptm-'+meeting.id,kind:'ptm',title:'Parent–teacher meeting',label:'Confirmed',date:meeting.date,meeting})),
  ];
  const start=(item:AgendaItem)=>item.meeting?.startsAt??item.exam?.startsAt??item.event?.startsAt??'';
  items.filter(item=>item.date.startsWith(data.month)).sort((a,b)=>a.date.localeCompare(b.date)||
    start(a).localeCompare(start(b))).forEach(item=>{
    const day=days.get(item.date)??[];
    day.push(item);
    days.set(item.date,day);
  });
  return days;
}

function AgendaEntry({item,actions}:{item:AgendaItem;actions?:ReactNode}) {
  const {event,exam,meeting}=item;
  const schedule=meeting??exam??event;
  const place=meeting?meeting.location:exam?[exam.room,exam.campusName].filter(Boolean).join(', '):
    event?[event.location,event.campusId===null?'Whole school':event.campusName].filter(Boolean).join(', '):item.campusName;
  const canExpand=Boolean(event?.details||actions);
  const summary=<>
    <span className="agenda-title">{item.title}</span>
    <span className="agenda-kind">{item.label}</span>
    {canExpand&&<ChevronDown className="agenda-chevron" size={16} aria-hidden="true"/>}
    <span className="agenda-meta">
      <span><Clock3 size={14} aria-hidden="true"/>{schedule?.startsAt
        ?<SchoolHours from={schedule.startsAt} to={schedule.endsAt}/>:'All day'}</span>
      {place&&<span><MapPin size={14} aria-hidden="true"/><span>{place}</span></span>}
    </span>
    {item.context&&<span className="agenda-context">{item.context}</span>}
    {exam&&<span className="agenda-context">{exam.className} · {exam.subject}</span>}
    {meeting&&<span className="agenda-context">{meeting.className}{meeting.participant&&' · Meeting with '+meeting.participant}</span>}
  </>;
  return <li className="agenda-entry" data-kind={item.kind}>
    {canExpand?<details>
      <summary className="agenda-summary">{summary}</summary>
      <div className="agenda-extra">
        {event?.details&&<p>{event.details}</p>}
        {actions&&<div className="school-calendar-entry-actions">{actions}</div>}
      </div>
    </details>:<div className="agenda-summary">{summary}</div>}
  </li>;
}

export function SchoolCalendar({workspaceId,manage,link,refresh}:CalendarProps) {
  const request=useAcademicRequest();
  const heading=useId();
  const [month,setMonth]=useState<string>();
  const [selectedDate,setSelectedDate]=useState<string>();
  const [editor,setEditor]=useState<Editor>();
  const [permissionEvent,setPermissionEvent]=useState<SchoolCalendarEvent>();
  const [timed,setTimed]=useState(false);
  const [confirmCancel,setConfirmCancel]=useState(false);
  const [busy,setBusy]=useState(false);
  const [formError,setFormError]=useState('');
  const [message,setMessage]=useState('');
  const trigger=useRef<HTMLButtonElement>(null);
  const params=new URLSearchParams(link?{link}:{workspaceId:workspaceId!,view:manage?'director':'staff'});
  if (month) params.set('month',month);
  const resource=useAcademicResource<SchoolCalendarData>(
    (link?'/api/family/school-calendar':staffEndpoint)+'?'+params,true,
  );
  const {data,reload}=resource;
  useEffect(()=>{if(refresh)reload()},[refresh,reload]);
  const activeMonth=month??data?.month;
  const todayMonth=data?.today.slice(0,7);
  const days=data?monthAgenda(data):new Map<string,AgendaItem[]>();
  const periods=data?monthPeriods(data):[];
  const visiblePeriods=selectedDate?periods.filter(period=>includesDate(period,selectedDate)):periods;
  const selectedLock=selectedDate&&data&&lockedPeriodOn(data,selectedDate);
  const agenda=selectedDate?new Map([[selectedDate,days.get(selectedDate)??[]]]):days;
  const dayCount=[...agenda.values()].reduce((total,items)=>total+items.length,0);
  const entryCount=dayCount+visiblePeriods.length;

  function navigate(nextMonth?:string) {
    setMonth(nextMonth);
    setSelectedDate(undefined);
  }

  function openEditor(button:HTMLButtonElement,event?:SchoolCalendarEvent) {
    if (!data) return;
    trigger.current=button;
    setTimed(Boolean(event?.startsAt));
    setConfirmCancel(false);
    setFormError('');
    setMessage('');
    setEditor(event?{id:event.id,revision:event.revision,initial:event}:{
      id:crypto.randomUUID(),revision:0,
      initial:{title:'',kind:'event',campusId:null,date:selectedDate??(data.month===todayMonth?data.today:data.month+'-01'),
        startsAt:null,endsAt:null,location:'',details:''},
    });
  }

  async function save(action:'save'|'cancel',event:CalendarEventInput|null) {
    if (!editor||busy||!manage||!workspaceId) return;
    if (data && event && lockedPeriodOn(data,event.date)) {
      setFormError('This date belongs to a locked academic period. Choose another date.');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      await request(staffEndpoint,{
        method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(12000),
        body:JSON.stringify({workspaceId,id:editor.id,action,expectedRevision:editor.revision,event}),
      });
      if (event&&event.date.slice(0,7)!==data?.month) navigate(event.date.slice(0,7));
      else if (event&&selectedDate&&selectedDate!==event.date) setSelectedDate(event.date);
      setMessage(action==='cancel'?'Event cancelled.':editor.revision?'Event updated.':'Event added to the calendar.');
      setEditor(undefined);
      resource.reload();
    } catch (error) {
      setFormError(error instanceof Error&&error.name!=='TimeoutError'?error.message:'The event could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function closeEditor() {
    if (busy) return;
    setEditor(undefined);
    if (formError) resource.reload();
  }

  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirmCancel) return;
    const fields=new FormData(event.currentTarget);
    const next=parseCalendarEvent({
      title:fields.get('title'),kind:fields.get('kind'),campusId:fields.get('campus')||null,date:fields.get('date'),
      startsAt:timed?fields.get('startsAt'):null,endsAt:timed?fields.get('endsAt'):null,
      location:fields.get('location'),details:fields.get('details'),
    });
    if (!next) {setFormError('Check the event details. Timed events need an end time after the start.');return}
    void save('save',next);
  }

  return <section className="school-calendar" id="school-calendar" aria-labelledby={heading}>
    <header className="school-calendar-heading">
      <div>
        <h2 id={heading}>School calendar</h2>
        {data&&[data.academic,...(data.otherAcademicYears??[])].map(year=>
          (year.name||year.start||year.end)&&<p className="school-calendar-year" key={year.start||year.name}>
            <strong>{year.name||'Academic year'}</strong>
            {year.start&&<time dateTime={year.start}>{dateLabel(year.start,dateFormat)}</time>}
            {year.start&&year.end&&<span aria-hidden="true">–</span>}
            {year.end&&<time dateTime={year.end}>{dateLabel(year.end,dateFormat)}</time>}
          </p>)}
      </div>
      {manage&&<button className="button primary" type="button" disabled={!data||!!selectedLock}
        onClick={event=>openEditor(event.currentTarget)}><Plus size={16} aria-hidden="true"/> Add event</button>}
    </header>
    {manage&&selectedLock&&<p className="school-calendar-feedback">“{selectedLock.name}” is locked. Ask School Admin to reopen it before changing events.</p>}
    {message&&<p role="status" className="school-calendar-feedback">{message}</p>}
    {resource.error&&<p className="error" role="alert">{resource.error}{' '}
      <button type="button" className="text-button" onClick={resource.reload}>Retry</button>
    </p>}
    {activeMonth&&<div className="school-calendar-month">
      <h3 aria-live="polite">{dateLabel(activeMonth+'-01',monthFormat)}</h3>
      <nav className="school-calendar-controls" aria-label="Calendar months">
        <button className="button" type="button" aria-label="Previous month" disabled={activeMonth===firstCalendarMonth}
          onClick={()=>navigate(shiftMonth(activeMonth,-1))}><ChevronLeft size={16} aria-hidden="true"/></button>
        <button className="button" type="button" disabled={activeMonth===todayMonth&&!selectedDate} onClick={()=>navigate()}>Today</button>
        <button className="button" type="button" aria-label="Next month" disabled={activeMonth===lastCalendarMonth}
          onClick={()=>navigate(shiftMonth(activeMonth,1))}><ChevronRight size={16} aria-hidden="true"/></button>
      </nav>
    </div>}
    {resource.loading&&<p role="status" className="school-calendar-feedback">Loading calendar…</p>}
    {data&&<div className="school-calendar-body">
      <div className="calendar-month-view">
      <table className="school-calendar-grid" aria-label={dateLabel(data.month+'-01',monthFormat)}>
        <thead><tr>{weekdays.map(day=><th key={day} scope="col" aria-label={day}>{day.slice(0,3)}</th>)}</tr></thead>
        <tbody>{calendarWeeks(data.month).map((week,index)=><tr key={index}>{week.map((date,column)=>{
          const entries=date?days.get(date)?.length??0:0;
          const active=date?periods.filter(period=>includesDate(period,date)):[];
          const count=entries+active.length;
          const period=active.find(item=>item.kind==='assessment')??active[0];
          return <td key={column} data-today={date===data.today} data-selected={Boolean(date&&date===selectedDate)}
            data-period={period?.kind}>
            {date&&(count>0?<button type="button" aria-pressed={date===selectedDate}
              aria-current={date===data.today?'date':undefined}
              data-has-events={entries>0}
              aria-label={[dateLabel(date,weekdayFormat),count+' '+(count===1?'entry':'entries'),...active.map(item=>item.name)].join(', ')}
              onClick={()=>setSelectedDate(previous=>previous===date?undefined:date)}>
              {Number(date.slice(-2))}{entries>0&&<span className="school-calendar-dot" aria-hidden="true"/>}
            </button>:<span aria-current={date===data.today?'date':undefined}>{Number(date.slice(-2))}</span>)}
          </td>;
        })}</tr>)}</tbody>
      </table>
        {periods.length>0&&<ul className="calendar-legend" aria-label="Date markers">
          {periods.some(period=>period.kind==='term')&&<li data-kind="term">Term</li>}
          {periods.some(period=>period.kind==='assessment')&&<li data-kind="assessment">Assessment period</li>}
          {days.size>0&&<li>Events and holidays</li>}
        </ul>}
        <p className="calendar-key">{periods.length?'Select a marked date to see its schedule.':'Select a date with a dot to see its events.'}{activeMonth===todayMonth&&' The outline marks today.'}</p>
      </div>
      <div className="school-calendar-agenda">
        <div className="school-calendar-agenda-heading">
          <h3 aria-live="polite">{selectedDate?dateLabel(selectedDate,weekdayFormat):'Month agenda'}</h3>
          {!selectedDate&&entryCount>0&&<span className="agenda-count">{entryCount} {entryCount===1?'entry':'entries'}</span>}
          {selectedDate&&<button type="button" className="button" onClick={()=>setSelectedDate(undefined)}>Show full month</button>}
        </div>
        <PeriodList periods={visiblePeriods}/>
        {dayCount>0&&<ol className="school-calendar-days">
          {[...agenda.entries()].map(([date,items])=><li key={date} className="agenda-day">
            {!selectedDate&&<h4 className="agenda-date">
              <time dateTime={date} aria-current={date===data.today?'date':undefined} aria-label={dateLabel(date,weekdayFormat)}>
                <span>{date===data.today?'Today':dateLabel(date,{weekday:'short'})}</span>
                <b>{Number(date.slice(-2))}</b>
              </time>
            </h4>}
            <ul>{items.map(item=><AgendaEntry key={item.id} item={item} actions={manage&&item.event&&<>
              <button className="button" type="button" disabled={!!lockedPeriodOn(data,date)} aria-label={'Edit '+item.title}
                onClick={event=>openEditor(event.currentTarget,item.event)}><Pencil size={14} aria-hidden="true"/> Edit</button>
              {item.event.kind==='event'&&<button className="button" type="button"
                aria-label={'Permission slip for '+item.title} onClick={event=>{
                  trigger.current=event.currentTarget;
                  setPermissionEvent(item.event);
                }}><FileCheck2 size={15} aria-hidden="true"/> Permission slip</button>}
            </>}/>)}</ul>
          </li>)}
        </ol>}
        {entryCount===0&&<p className="school-calendar-feedback">{selectedDate?'Nothing is scheduled for this day.':'No events or holidays this month.'}</p>}
        {(data.events.some(event=>event.startsAt)||!!data.exams?.length||!!data.meetings?.length)&&<small className="school-calendar-zone">Times shown in {timeZoneName(data.timezone)}.</small>}
      </div>
    </div>}
    {permissionEvent&&workspaceId&&manage&&<CalendarPermissionSlipDialog workspaceId={workspaceId} event={permissionEvent.id}
      title={permissionEvent.title} returnFocus={trigger} onClose={()=>setPermissionEvent(undefined)}/>}
    {editor&&data&&<Modal title={editor.revision?'Edit event':'Add event'} eyebrow="" className="school-calendar-dialog"
      closeOnBackdrop={!busy} returnFocus={trigger} onClose={closeEditor}>
      <form className="modal-body school-calendar-form" onSubmit={submit}>
        <fieldset disabled={busy}>
          <Field label="Event title"><input autoFocus name="title" defaultValue={editor.initial.title} required minLength={3} maxLength={120}/></Field>
          <div className="school-calendar-fields">
            <Field label="Event type"><select name="kind" defaultValue={editor.initial.kind}>
              <option value="event">School event</option>
              <option value="staff_meeting">Staff meeting (staff only)</option>
            </select></Field>
            <Field label="Campus"><select name="campus" defaultValue={editor.initial.campusId??''}>
              <option value="">Whole school</option>
              {editor.initial.campusId&&!data.campuses.some(campus=>campus.id===editor.initial.campusId)&&
                <option value={editor.initial.campusId}>Former campus</option>}
              {data.campuses.map(campus=><option key={campus.id} value={campus.id}>{campus.name}</option>)}
            </select></Field>
          </div>
          <Field label="Date"><input name="date" type="date" min={firstCalendarMonth+'-01'} max={lastCalendarMonth+'-31'}
            defaultValue={editor.initial.date} required/></Field>
          <label className="school-calendar-time-check"><input type="checkbox" checked={timed} onChange={event=>setTimed(event.target.checked)}/>Set start and end times</label>
          {timed&&<div className="school-calendar-fields">
            <Field label="Start time"><input name="startsAt" type="time" defaultValue={editor.initial.startsAt??''} required/></Field>
            <Field label="End time"><input name="endsAt" type="time" defaultValue={editor.initial.endsAt??''} required/></Field>
          </div>}
          <Field label="Location"><input name="location" defaultValue={editor.initial.location} maxLength={120}/></Field>
          <Field label="Details"><textarea name="details" rows={3} defaultValue={editor.initial.details} maxLength={1000}/></Field>
        </fieldset>
        {formError&&<p role="alert" className="error">{formError}</p>}
        {confirmCancel&&<div className="school-calendar-cancel">
          <p>Cancel “{editor.initial.title}”? It will disappear from everyone’s calendar.</p>
          <div className="form-actions">
            <button className="button" type="button" disabled={busy} onClick={()=>setConfirmCancel(false)}>Keep event</button>
            <button className="button danger" type="button" disabled={busy} onClick={()=>void save('cancel',null)}>Confirm cancellation</button>
          </div>
        </div>}
        {!confirmCancel&&<div className="form-actions">
          {editor.revision>0&&<button className="button" type="button" disabled={busy} onClick={()=>setConfirmCancel(true)}>Cancel event</button>}
          <button className="button" type="button" disabled={busy} onClick={closeEditor}>Close</button>
          <button className="button primary" type="submit" disabled={busy}>{busy?'Saving…':'Save event'}</button>
        </div>}
      </form>
    </Modal>}
  </section>;
}
