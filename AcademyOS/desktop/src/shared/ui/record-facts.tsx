import type {ReactNode} from 'react';
import {dateFormat,dateLabel} from '@/shared/lib/dates';
import './record-facts.css';

export function RecordFacts({items}:{items:readonly (readonly [string,ReactNode])[]}) {
  return <dl className="record-facts">
    {items.map(([label,value])=>value!=null&&value!==false&&value!==''&&<div key={label}>
      <dt>{label}</dt><dd>{value}</dd>
    </div>)}
  </dl>;
}

export function RecordDate({day}:{day:string}) {
  return <time dateTime={day}>{dateLabel(day,{day:'numeric',month:'short',year:'numeric'})}</time>;
}

export function RecordTime({at,timezone}:{at:string;timezone:string}) {
  const instant=new Date(at);
  const day=dateFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:timezone});
  const time=dateFormat('en-IN',{hour:'numeric',minute:'2-digit',hour12:true,timeZone:timezone});
  return <time dateTime={at} className="record-time">
    <span>{day.format(instant)}</span>{' at '}<span>{time.format(instant)}</span>
  </time>;
}

/** Timetable values are school-local clock readings, not UTC timestamps. */
export function SchoolHours({from,to}:{from:string;to?:string|null}) {
  const clock=(value:string)=>{
    const [h,m]=value.split(':');
    return <time dateTime={value}>{Number(h)%12||12}:{m} {Number(h)<12?'am':'pm'}</time>;
  };
  return <span className="school-hours">{clock(from)}{to&&<> – {clock(to)}</>}</span>;
}
