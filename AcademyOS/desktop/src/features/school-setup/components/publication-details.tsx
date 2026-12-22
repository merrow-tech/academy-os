import {ArrowLeft,ArrowRight,CheckCircle2,ChevronDown,UsersRound} from 'lucide-react';
import {RecordTime,RecordDate} from '@/shared/ui/record-facts';
import type {PublicationData,PublicationDraft,YearCalendar} from '../lib/academic-publications';
import {calendarEntries,compareCalendars,type CalendarChange} from '../lib/calendar-comparison';

type Campuses=PublicationData['campuses'];

export function CalendarDetails({year,campuses,label='View calendar dates'}:{year:YearCalendar;campuses:Campuses;label?:string}){
  return <details className="yp-details">
    <summary>{label}<ChevronDown size={16} aria-hidden="true"/></summary>
    <dl>{calendarEntries(year,campuses).map(item=><div key={item.key}>
      <dt><small>{item.kind}</small>{item.name}</dt><dd>{item.value}</dd>
    </div>)}</dl>
  </details>;
}

function ChangeCell({entry,heading}:{entry:CalendarChange['before'];heading:string}){
  return <div className="yp-cell" role="cell">
    <small className="yp-mobile">{heading}</small>
    {entry?<><small>{entry.kind}</small><strong>{entry.name}</strong><p>{entry.value}</p></>:<span>None</span>}
  </div>;
}

export function CompareCalendar({draft,campuses}:{draft:PublicationDraft;campuses:Campuses}){
  const changes=compareCalendars(draft.base,draft.calendar,campuses);
  const first=draft.calendar.start>draft.base.end?'Source year':'Published';
  return <section className="yp-card">
    <div className="yp-heading"><h3>What changed</h3>
      <span className="yp-count">{changes.length===1?'1 change':changes.length+' changes'}</span>
    </div>
    {changes.length?<div role="table" aria-label="Calendar changes" className="yp-comparison">
      <div className="yp-row yp-head" role="row">
        <span role="columnheader">Change</span><span role="columnheader">{first}</span><span role="columnheader">Proposed</span>
      </div>
      {changes.map(({before,after})=><div className="yp-row" role="row" key={after?.key??before!.key}>
        <div role="cell"><span className="yp-tag" data-tone={!before?'ok':!after?'warn':'accent'}>
          {!before?'Added':!after?'Removed':'Changed'}
        </span></div>
        <ChangeCell heading={first} entry={before}/><ChangeCell heading="Proposed" entry={after}/>
      </div>)}
    </div>:<p>There are no changes to review. Edit the draft or discard it.</p>}
    <CalendarDetails year={draft.calendar} campuses={campuses} label="View all proposed dates"/>
  </section>;
}

export function StaffingCheck({data}:{data:PublicationData}){
  const {draft,today,gaps,classCount}=data,year=draft?.calendar??data.future??data.current;
  const past=!!year.end&&year.end<today;
  return <section className="yp-card yp-staffing">
    <div className="yp-heading"><h3><UsersRound size={18} aria-hidden="true"/>Teacher coverage</h3></div>
    {!classCount?<p>No classes to check yet. Add classes to see missing teacher assignments.</p>:
      past?<p>Staffing checks are available for current and upcoming years.</p>:<>
      <p>{classCount} {classCount===1?'class':'classes'} checked for <RecordDate day={year.start>today?year.start:today}/></p>
      {gaps.length?<><strong className="yp-warning">{gaps.length===1?'1 class needs a teacher':gaps.length+' classes need teachers'}</strong>
        <ul>{gaps.map((gap,index)=><li key={index}>
          <strong>{gap.className}</strong><small>{gap.campus}</small>
          <p>Needed · {gap.missing.map(item=>item==='Class teacher'||item==='Subject teacher'?item:item+' teacher').join(', ')}</p>
        </li>)}</ul>
        <p>Review these gaps in Teacher allocations. They won't block publication.</p>
      </>:<p className="yp-good"><CheckCircle2 size={16}/> All classes have teacher coverage.</p>}
    </>}
  </section>;
}

const verbs={saved:'Saved draft',submitted:'Sent for review',approved:'Approved',returned:'Requested changes',
  published:'Published',discarded:'Discarded draft',activated:'Started academic year'};

export function PublicationHistory({data,pages,navigate,loading}:{
  data:PublicationData;pages:number[];navigate:(pages:number[])=>void;loading:boolean;
}){
  const last=data.events.at(-1);
  return <section className="yp-card">
    <div className="yp-heading"><div><h3>Calendar history</h3><p>Every change is shown in school time.</p></div>
      <div className="yp-actions">
        <button type="button" className="button" disabled={!pages.length||loading} onClick={()=>navigate(pages.slice(0,-1))}><ArrowLeft size={15}/>Newer</button>
        <button type="button" className="button" disabled={!last||!data.hasMore||loading} onClick={()=>last&&navigate([...pages,last.id])}>Older<ArrowRight size={15}/></button>
      </div>
    </div>
    {!last&&<p>No calendar changes yet.</p>}
    {data.events.map(event=><article key={event.id} className="yp-history">
      <div className="yp-heading">
        <div><strong>{verbs[event.action]} · {event.calendar.name}</strong><p>{event.actor}</p></div>
        <RecordTime at={event.at} timezone={data.timezone}/>
      </div>
      {event.comment&&<blockquote>{event.comment}</blockquote>}
      <CalendarDetails year={event.calendar} campuses={data.campuses} label="View this version"/>
    </article>)}
  </section>;
}
