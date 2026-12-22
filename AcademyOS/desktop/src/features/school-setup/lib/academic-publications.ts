import {validTaskDate} from '@/shared/lib/dates';
import {academicLockError} from './academic-locks';
import {academicPeriodError} from './academic-periods';
import {schoolClassName} from './classes';
import type {Academic,State} from './model';
import {eligibleTeachers,type Allocation} from './teacher-allocations';

export const publicationEndpoint='/api/workspace/academic-publications';
export type YearCalendar=Pick<Academic,'name'|'start'|'end'|'week'|'holidays'|'terms'|'assessmentPeriods'|'campusExceptions'>;
export type PublicationAccess='owner'|'coordinator';
export type PublicationGap={className:string;campus:string;missing:string[]};
export type PublicationDraft={
  version:number;status:'draft'|'submitted'|'approved';calendar:YearCalendar;
  base:YearCalendar;comment:string|null;stale:boolean;
};
export type PublicationEvent={
  id:number;at:string;actor:string;action:'saved'|'submitted'|'returned'|'approved'|'published'|'discarded'|'activated';
  calendar:YearCalendar;comment:string|null;
};
export type PublicationData={
  current:YearCalendar;future:YearCalendar|null;draft:PublicationDraft|null;
  events:PublicationEvent[];hasMore:boolean;gaps:PublicationGap[];classCount:number;
  campuses:{id:string;name:string}[];timezone:string;revision:number;today:string;canActivate:boolean;
};
export type PublicationWrite=
  | {action:'save';values:{version:number;calendar:YearCalendar}}
  | {action:'activate';values:{version:number}}
  | {action:'submit'|'publish'|'discard';values:{version:number}}
  | {action:'approve';values:{version:number;comment?:string}}
  | {action:'return';values:{version:number;comment:string}};

// Calendar publication never replaces grades, subject profiles or class rosters.
export function yearCalendar(year:YearCalendar):YearCalendar {
  const {name,start,end,week,holidays,terms=[],assessmentPeriods=[],campusExceptions=[]}=year;
  return structuredClone({name,start,end,week,holidays,terms,assessmentPeriods,campusExceptions});
}

function anniversary(date:string,years:number) {
  const candidate=String(Number(date.slice(0,4))+years)+date.slice(4);
  return candidate.endsWith('-02-29') && !validTaskDate(candidate)
    ? String(Number(date.slice(0,4))+years)+'-02-28' : candidate;
}

export function suggestedNextYear(source:YearCalendar) {
  if (!validTaskDate(source.start)||!validTaskDate(source.end)||source.end<=source.start)
    return {name:'',start:'',end:''};
  const years=Math.max(1,Number(source.end.slice(0,4))-Number(source.start.slice(0,4)));
  const offset=anniversary(source.start,years)>source.end?years:years+1;
  const start=anniversary(source.start,offset),end=anniversary(source.end,offset);
  const name=start.slice(0,4)+(start.slice(0,4)===end.slice(0,4)?'':'–'+end.slice(2,4));
  return {name,start,end};
}

/** Move dates to their anniversaries, then adjust for a different school opening day.
 * Review conflicts (including overlapping leap-day holidays) instead of deleting entries. */
export function cloneCalendar(source:YearCalendar,name:string,start:string,end:string):YearCalendar {
  const years=Number(start.slice(0,4))-Number(source.start.slice(0,4));
  const offset=Date.parse(start)-Date.parse(anniversary(source.start,years));
  function shift(date:string) {
    if (date===source.end) return end;
    const time=Date.parse(anniversary(date,years))+offset;
    return Number.isFinite(time)?new Date(time).toISOString().slice(0,10):date;
  }
  const ids=new Map<string,string>();
  const terms=(source.terms??[]).map(term=>{
    const id=crypto.randomUUID();
    ids.set(term.id,id);
    return {id,name:term.name,start:shift(term.start),end:shift(term.end)};
  });
  return {
    name:name.trim(),start,end,week:[...source.week],terms,
    assessmentPeriods:(source.assessmentPeriods??[]).map(period=>({
      id:crypto.randomUUID(),termId:ids.get(period.termId)??'',name:period.name,
      start:shift(period.start),end:shift(period.end),
    })),
    holidays:source.holidays.map(item=>({id:crypto.randomUUID(),name:item.name,date:shift(item.date)})),
    campusExceptions:(source.campusExceptions??[]).map(item=>({
      id:crypto.randomUUID(),campusId:item.campusId,name:item.name,kind:item.kind,date:shift(item.date),
    })),
  };
}

export function publicationError(calendar:YearCalendar,current:YearCalendar,campuses:readonly {id:string}[],future:YearCalendar|null) {
  if (!calendar.name.trim() || calendar.name.length>40 || calendar.name.trim()!==calendar.name ||
    /[\x00-\x1f\x7f]/.test(calendar.name)) return 'Enter an academic year name of up to 40 characters.';
  const proposed={...calendar,grades:[],subjects:[]};
  const invalid=academicPeriodError(proposed,campuses);
  if (invalid) return invalid;
  const configured=validTaskDate(current.start)&&validTaskDate(current.end);
  if (configured&&calendar.start>current.end) {
    if (calendar.name.toLowerCase()===current.name.trim().toLowerCase())
      return 'Give the next year a different name from the current year.';
    if ([...(calendar.terms??[]),...(calendar.assessmentPeriods??[])].some(row=>Object.hasOwn(row,'lockedAt')))
      return 'Cloned years must start with unlocked terms and assessments.';
    return null;
  }
  if (configured&&calendar.end<current.start) return 'Choose the current year or a later academic year.';
  if (future&&calendar.end>=future.start) return 'The current year cannot overlap the published next year.';
  if (future&&calendar.name.toLowerCase()===future.name.trim().toLowerCase())
    return 'Give the current year a different name from the published next year.';
  return academicLockError({...current,grades:[],subjects:[]},proposed);
}

// Compute only class labels and uncovered duties for the client, never teacher or student records.
export function publicationGaps(state:State,calendar:YearCalendar,today:string,allocations:readonly Allocation[]):PublicationGap[] {
  const day=today<calendar.start?calendar.start:today;
  if (calendar.end && day>calendar.end) return [];
  const byClass=new Map<string,Allocation[]>();
  for (const row of allocations) {
    if ((row.startsOn&&row.startsOn>day)||(row.endsOn&&row.endsOn<day)) continue;
    const rows=byClass.get(row.classId)??[];
    rows.push(row);
    byClass.set(row.classId,rows);
  }
  const campuses=new Map(state.campuses.map(c=>[c.id,c.name]));
  const staffByCampus=new Map<string,Set<string>>();
  return (state.classes??[]).flatMap(group=>{
    const site=group.campusId??'';
    const staff=staffByCampus.get(site)??new Set(eligibleTeachers(state,group).map(member=>member.id));
    staffByCampus.set(site,staff);
    const duties=new Set((byClass.get(group.id)??[]).filter(a=>staff.has(a.teacherId)).map(a=>a.subject));
    const missing=(state.academic.subjectProfiles??[]).filter(p=>!duties.has(p.name)&&
      p.offerings.some(o=>o.grade===group.grade&&o.rule==='compulsory')).map(p=>p.name);
    if (!missing.length && ![...duties].some(Boolean)) missing.push('Subject teacher');
    if (!duties.has('')) missing.unshift('Class teacher');
    return missing.length?[{className:schoolClassName(group),campus:campuses.get(site)??'No campus',missing}]:[];
  });
}

export function publicationWriteAccess(action:PublicationWrite['action']):PublicationAccess {
  return action==='approve'||action==='return'?'coordinator':'owner';
}

function record(value:unknown):value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value);
}

function calendarRows(value:unknown,keys:string[]) {
  return Array.isArray(value)&&value.length<=2000&&value.every(row=>record(row)&&
    Object.entries(row).every(([k,v])=>keys.includes(k)&&typeof v==='string'&&!/[\ud800-\udfff]/u.test(v)));
}

// Shape checks happen before any lock comparisons. Only the calendar fields cross the RPC boundary.
function parseCalendar(value:unknown):YearCalendar {
  if (!record(value)||typeof value.name!=='string'||/[\ud800-\udfff]/u.test(value.name)||
    !validTaskDate(value.start)||!validTaskDate(value.end)||!Array.isArray(value.week)||value.week.length>7||
    !value.week.every(d=>typeof d==='string')||
    !calendarRows(value.holidays,['id','name','date'])||
    !calendarRows(value.terms,['id','name','start','end','lockedAt'])||
    !calendarRows(value.assessmentPeriods,['id','name','termId','start','end','lockedAt'])||
    !calendarRows(value.campusExceptions,['id','name','date','campusId','kind']))
    throw new Error('Check the academic year and calendar entries.');
  return yearCalendar(value as YearCalendar);
}

export function parsePublicationRead(params:URLSearchParams):{before?:number} {
  const before=params.get('before');
  if (before===null) return {};
  if (!/^[1-9]\d*$/.test(before)||Number(before)>2147483647)
    throw new Error('Choose a valid history page.');
  return {before:Number(before)};
}

export function parsePublicationWrite(body:unknown):PublicationWrite & {revision:number} {
  if (!record(body)||!record(body.values)) throw new Error('Check the calendar request.');
  const {action,revision,values}=body;
  const {version}=values;
  if (typeof revision!=='number'||!Number.isInteger(revision)||revision<0||revision>=2147483647||
    typeof version!=='number'||!Number.isInteger(version)||version<0||version>=2147483647||
    (action==='activate'?version!==0:action!=='save'&&!version))
    throw new Error('Refresh the calendar before making changes.');
  switch (action) {
    case 'save':
      return {action,revision,values:{version,calendar:parseCalendar(values.calendar)}};
    case 'submit':
    case 'activate':
    case 'discard':
    case 'publish':
      return {action,revision,values:{version}};
    case 'approve':
    case 'return': {
      const raw=values.comment??'';
      if (typeof raw!=='string') throw new Error('Enter a review comment.');
      const comment=raw.trim().replace(/[\n\r\t]+/g,' ');
      if (comment.length>500||/[\x00-\x1f\x7f\ud800-\udfff]/u.test(comment))
        throw new Error('Use up to 500 characters for the review comment.');
      if (!comment&&action==='return') throw new Error('Describe the calendar changes needed.');
      if (action==='approve'&&!comment) return {action,revision,values:{version}};
      return {action,revision,values:{version,comment}};
    }
    default: throw new Error('Choose a valid calendar action.');
  }
}
