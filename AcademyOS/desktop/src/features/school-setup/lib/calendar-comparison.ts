import {dateLabel,validTaskDate} from '@/shared/lib/dates';
import type {YearCalendar} from './academic-publications';

type Entry={key:string;kind:string;name:string;value:string;date:string;match?:string};
export type CalendarChange={before?:Entry;after?:Entry};

function format(day:string) {
  return validTaskDate(day)?dateLabel(day,{day:'numeric',month:'short',year:'numeric'}):'No date set';
}
export const calendarRange=({start,end}:Pick<YearCalendar,'start'|'end'>)=>format(start)+' – '+format(end);

export function calendarEntries(year:YearCalendar,campuses:{id:string;name:string}[]) {
  const names=new Map(campuses.map(c=>[c.id,c.name]));
  const terms=new Map((year.terms??[]).map(t=>[t.id,t.name]));
  const entries:Entry[]=[
    ...[...year.terms??[],...year.assessmentPeriods??[]].map(item=>{
      const parent='termId' in item?terms.get(String(item.termId)):null;
      return {key:(parent?'assessment:':'term:')+item.id,kind:parent?'Assessment · '+parent:'Term',
        name:item.name,date:item.start,value:calendarRange(item)+(item.lockedAt?' · Locked':'')};
    }),
    ...year.holidays.map(h=>({key:'holiday:'+h.id,kind:'School holiday',name:h.name,value:format(h.date),date:h.date})),
    ...(year.campusExceptions??[]).map(item=>({
      key:'exception:'+item.id,kind:item.kind==='holiday'?'Campus closure':'Extra working day',
      name:item.name,match:item.campusId,value:format(item.date)+' · '+(names.get(item.campusId)??'Former campus'),date:item.date,
    })),
  ];
  const week=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].filter(d=>year.week.includes(d)).join(', ');
  return [
    {key:'year',kind:'Academic year',name:year.name,value:calendarRange(year),date:year.start},
    {key:'week',kind:'School week',name:'Working days',value:week,date:year.start},
    ...entries.sort((a,b)=>a.date.localeCompare(b.date)),
  ];
}

export function compareCalendars(base:YearCalendar,calendar:YearCalendar,campuses:{id:string;name:string}[]) {
  const prior=new Map(calendarEntries(base,campuses).map(item=>[item.key,item]));
  const changes:CalendarChange[]=[];
  const cloned=calendar.start>base.end;
  // Cloning gives terms and closures fresh IDs. Pair like entries in date order
  // within the same campus, keeping duplicate names as separate rows.
  const matches=new Map<string,Entry[]>();
  const identity=(entry:Entry)=>JSON.stringify([entry.kind,entry.name,entry.match]);
  if(cloned)for(const item of prior.values()){
    const key=identity(item);
    if(!matches.has(key))matches.set(key,[]);
    matches.get(key)!.push(item);
  }
  for(const after of calendarEntries(calendar,campuses)){
    const before=prior.get(after.key)??matches.get(identity(after))?.shift();
    if(before)prior.delete(before.key);
    if(!before||before.name!==after.name||before.value!==after.value||before.kind!==after.kind||before.match!==after.match)
      changes.push({before,after});
  }
  for(const before of prior.values())changes.push({before});
  return changes;
}
