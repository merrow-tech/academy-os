import {useState} from 'react';
import {ArrowLeft,ArrowRight,CalendarDays} from 'lucide-react';
import {RecordDate,RecordTime} from '@/shared/ui/record-facts';
import {validTaskDate} from '@/shared/lib/dates';
import {academicTimezone} from '@/features/academics/lib/academic-timetable';
import {schoolClassName} from '../lib/classes';
import type {State} from '../lib/model';
import type {Allocation,AllocationData,AllocationEvent} from '../lib/teacher-allocations';
import {coversDay} from './allocation-editor';

export function AssignmentDates({row}:{row:Allocation}) {
  if(!row.startsOn&&!row.endsOn)return <>No dates set</>;
  return <>{row.startsOn?<RecordDate day={row.startsOn}/>:<>Through</>}{row.endsOn&&<>
    {row.startsOn?' – ':' '}<RecordDate day={row.endsOn}/>
  </>}</>;
}

export function TeacherWorkload({state,data}:{state:State;data:AllocationData}) {
  const [date,setDate]=useState('');
  const [query,setQuery]=useState('');
  const day=date||data.today;
  const classes=new Map(state.classes?.map(group=>[group.id,group]));
  const campuses=new Map(state.campuses.map(c=>[c.id,c.name]));
  const byTeacher=new Map<string,Allocation[]>();
  for(const row of data.allocations) {
    if(!coversDay(row,day))continue;
    const list=byTeacher.get(row.teacherId)??[];
    list.push(row);byTeacher.set(row.teacherId,list);
  }
  const people=state.members.filter(m=>m.status==='Active'&&(m.role==='Teacher'||m.additionalRoles?.includes('Teacher')||
    byTeacher.has(m.id))&&m.name.toLowerCase().includes(query.trim().toLowerCase())).map(m=>{
      const rows=byTeacher.get(m.id)??[];
      return {...m,rows,total:rows.reduce((sum,a)=>sum+a.periods,0)};
    }).sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name));
  const peak=Math.max(1,...people.map(p=>p.total));
  return <section className="ta-card">
    <div className="ta-heading">
      <div><h2>Weekly workload</h2><p>Planned periods across all campuses, including class duties.</p></div>
      <div className="ta-controls">
        <input type="search" aria-label="Find a teacher" placeholder="Find a teacher" value={query} onChange={e=>setQuery(e.target.value)}/>
        <label>As of <input type="date" min={data.today} aria-label="Workload date" value={day} onChange={e=>setDate(e.target.value)}/></label>
      </div>
    </div>
    {!validTaskDate(day)||day<data.today?<p className="ta-blank">Choose today or a future date. See History for past assignments.</p>:
      !people.length?<p className="ta-blank">No active teachers found.</p>:
      people.map(person=><details key={person.id} className="ta-load">
        <summary>
          <span>{person.name}</span>
          <span className="ta-meter" aria-hidden="true"><span style={{width:(100*person.total/peak)+'%'}}/></span>
          <strong>{person.total} {person.total===1?'period':'periods'}</strong>
        </summary>
        {!person.rows.length?<p className="ta-blank">No assignments on this date.</p>:
          person.rows.map(row=>{
            const group=classes.get(row.classId);
            return <div key={row.id} className="ta-line">
              <div><strong>{group?schoolClassName(group):'Former class'} · {row.subject||'Class teacher'}</strong>
                <p>{campuses.get(group?.campusId??'')||'No campus'}</p></div>
              <div><strong>{row.periods} per week</strong><p><AssignmentDates row={row}/></p></div>
            </div>;
          })}
      </details>)}
    <p className="ta-note">The longest bar shows the highest workload in this list. Older assignments count as zero until you set periods.</p>
  </section>;
}

const verbs:Record<AllocationEvent['action'],string>={
  assigned:'Assigned',replaced:'Changed',ended:'Ended',cancelled:'Cancelled',imported:'Existing assignment',
};

export function AllocationHistory({state,data,pages,setPages,disabled}:{
  state:State;data:AllocationData;pages:number[];setPages:(next:number[])=>void;disabled:boolean;
}) {
  const timezone=academicTimezone(state);
  const last=data.events.at(-1);
  return <section className="ta-card">
    <div className="ta-heading">
      <div><h2>Assignment history</h2><p>Changes across all campuses in school time.</p></div>
      <div className="ta-controls">
        <button type="button" className="button" disabled={!pages.length||disabled}
          onClick={()=>setPages(pages.slice(0,-1))}><ArrowLeft size={14}/>Newer</button>
        <button type="button" className="button" disabled={!data.hasMore||!last||disabled}
          onClick={()=>last&&setPages([...pages,last.id])}>Older<ArrowRight size={14}/></button>
      </div>
    </div>
    {!last&&<p className="ta-blank">Changes will appear here when you assign a teacher.</p>}
    {data.events.map(event=><article className="ta-line ta-event" key={event.id}>
      <div>
        <div className="ta-actions"><span className="ta-tag">{verbs[event.action]}</span><h3>{event.className} · {event.allocation.subject||'Class teacher'}</h3></div>
        <p><strong>{event.teacherName}</strong> · {event.allocation.periods} periods per week</p>
        <p><CalendarDays size={14} aria-hidden="true"/> <AssignmentDates row={event.allocation}/></p>
        {event.previous&&event.action==='replaced'&&<p>Previously {event.previousTeacherName||event.teacherName} · {event.previous.periods} periods per week · <AssignmentDates row={event.previous}/></p>}
        {event.previous&&event.action==='ended'&&<p>Previous end date · {event.previous.endsOn?<RecordDate day={event.previous.endsOn}/>:'None set'}</p>}
      </div>
      <div><strong>{event.actor}</strong><p><RecordTime at={event.at} timezone={timezone}/></p></div>
    </article>)}
  </section>;
}
