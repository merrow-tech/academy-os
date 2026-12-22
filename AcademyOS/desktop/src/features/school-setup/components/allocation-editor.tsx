'use client';

import {useState,type RefObject} from 'react';
import {Modal} from '@/shared/ui/primitives';
import {RecordDate} from '@/shared/ui/record-facts';
import {validTaskDate} from '@/shared/lib/dates';
import type {SchoolClass,State} from '../lib/model';
import {schoolClassName} from '../lib/classes';
import {subjectsForGrade} from '../lib/subject-profiles';
import {
  eligibleTeachers,allocationError,type Allocation,type AllocationData,type AllocationWrite,
} from '../lib/teacher-allocations';

export type EditAllocation={
  group:SchoolClass;subject:string;previous?:Allocation;end?:boolean;revision:number;today:string;
};

export function coversDay(item:Allocation,day:string) {
  return (!item.startsOn||item.startsOn<=day)&&(!item.endsOn||item.endsOn>=day);
}

export function AllocationEditor({edit,state,data,onSave,onClose,busy,error,trigger}:{
  edit:EditAllocation;state:State;data:AllocationData;onSave:(write:AllocationWrite)=>void;onClose:()=>void;
  busy:boolean;error:string;trigger:RefObject<HTMLButtonElement|null>;
}) {
  const {group,previous,end,today}=edit;
  const teachers=eligibleTeachers(state,group);
  const subjects=subjectsForGrade(state.academic,group.grade);
  const [teacherId,setTeacher]=useState(previous?.teacherId??'');
  const [subject,setSubject]=useState(edit.subject);
  const [periods,setPeriods]=useState(String(previous?.periods??''));
  const first=[today,state.academic.start,previous?.startsOn].filter(validTaskDate).sort().at(-1)??today;
  const [start,setStart]=useState(end?today:first);
  const [last,setLast]=useState(previous?.endsOn??state.academic.end);
  const stale=edit.revision!==data.revision||data.today!==today;
  const scheduled=!!previous?.startsOn&&previous.startsOn>today;
  const previousName=state.members.find(member=>member.id===previous?.teacherId)?.name??'Previous teacher';
  const title=end?(scheduled?'Cancel scheduled assignment':'End assignment'):previous?'Change assignment':'Assign teacher';
  const saveLabel=end?(scheduled?'Cancel assignment':'End assignment'):previous?'Save changes':'Save assignment';
  const write:AllocationWrite=end&&previous?{action:'end',values:{id:previous.id,effectiveOn:start}}:{
    action:'save',values:{classId:group.id,teacherId,subject,periods:periods===''?NaN:Number(periods),
      startsOn:start,endsOn:last,replaceId:previous?.id??null},
  };
  const overlap=!end&&data.allocations.find(row=>row.classId===group.id&&row.id!==previous?.id&&
    row.subject===subject&&(!subject||row.teacherId===teacherId)&&
    (!row.startsOn||row.startsOn<=last)&&(!row.endsOn||row.endsOn>=start));
  const conflict=overlap?(subject?'This teacher already has this subject during those dates.':
    'This class already has a class teacher during those dates. Change that assignment or select different dates.'):null;
  const afterEnd=previous?.endsOn&&start>previous.endsOn;
  const problem=stale?'Assignments or the school date changed. Close this window and review the latest entries.':
    afterEnd?'Choose a date on or before the last day of the assignment.':
    !end&&!teachers.length?'No active teachers at this campus. Assign staff in School locations first.':
    conflict||allocationError(state,write,today);
  const projected=teacherId&&validTaskDate(start)&&!end&&periods!==''&&!problem
    ?data.allocations.filter(row=>row.teacherId===teacherId&&row.id!==previous?.id&&coversDay(row,start))
      .reduce((sum,row)=>sum+row.periods,Number(periods)):null;
  const [submitted,setSubmitted]=useState(false);
  return <Modal title={title} eyebrow={schoolClassName(group)} className="ta-dialog" returnFocus={trigger}
    closeOnBackdrop={false} onClose={onClose}>
    <form className="modal-body ta-form" data-ph-no-capture data-ph-no-record onSubmit={event=>{
      event.preventDefault();setSubmitted(true);
      if(!busy&&!problem)onSave(write);
    }}>
      <div className="ta-intro">
        <strong>{schoolClassName(group)} · {state.campuses.find(c=>c.id===group.campusId)?.name||'No campus'}</strong>
        {previous&&<p>{previous.subject||'Class teacher'} · {previousName} · {previous.periods} periods per week</p>}
      </div>
      {end?<div>
        {scheduled?<p>This assignment will never start. If it replaced another teacher, that teacher’s end date stays unchanged.</p>:<>
          <label>First day without access
            <input type="date" required min={today} max={previous?.endsOn??undefined} value={start}
              onChange={e=>setStart(e.target.value)}/>
          </label>
          <p>{start===today?'This assignment ends immediately.':'The teacher keeps access through the previous school day.'} Other assignments stay in place.</p>
        </>}
      </div>:<>
        {!previous&&<label>Responsibility
          <select value={subject} onChange={e=>setSubject(e.target.value)}>
            <option value="">Class teacher</option>
            {subjects.map(name=><option key={name} value={name}>{name}</option>)}
          </select>
        </label>}
        <div className="ta-pair">
          <label>Teacher
            <select required value={teacherId} onChange={e=>setTeacher(e.target.value)}>
              <option value="">Select a teacher</option>
              {teachers.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}
            </select>
          </label>
          <label>Periods per week
            <input required type="number" min={0} max={100} step={1} inputMode="numeric"
              value={periods} placeholder="0–100" onChange={e=>setPeriods(e.target.value)}/>
          </label>
        </div>
        <div className="ta-pair">
          <label>First day
            <input required type="date" min={first} max={previous?.endsOn??state.academic.end}
              value={start} onChange={e=>setStart(e.target.value)}/>
          </label>
          <label>Last day
            <input required type="date" min={start||first} max={state.academic.end} value={last}
              onChange={e=>setLast(e.target.value)}/>
          </label>
        </div>
        <div className="ta-explain">
          {projected!==null&&<strong>{teachers.find(m=>m.id===teacherId)?.name} will have {projected} {projected===1?'period':'periods'} per week on <RecordDate day={start}/> across all campuses.</strong>}
          {previous&&<p>{scheduled?'This replaces the scheduled assignment.':'The existing assignment ends when the new one starts.'}</p>}
          <p>Access includes both dates. Count each period once, even when the class teacher also teaches a subject.</p>
        </div>
      </>}
      {problem&&(submitted||stale||!!overlap||!teachers.length||!!afterEnd)&&<p className="ta-error" role="alert">{problem}</p>}
      {error&&!stale&&<p className="ta-error" role="alert">{error}</p>}
      <div className="ta-actions">
        <button type="button" className="button" disabled={busy} onClick={onClose}>{scheduled&&end?'Keep assignment':'Cancel'}</button>
        <button type="submit" className="button primary" disabled={busy||stale||(!end&&!teachers.length)}>
          {busy?'Saving…':saveLabel}
        </button>
      </div>
    </form>
  </Modal>;
}
