import {schoolClassName} from '@/features/school-setup/lib/classes';
import type {Academic,State} from '@/features/school-setup/lib/model';
import {isSubjectOffered} from '@/features/school-setup/lib/subject-profiles';
import {allocationError,eligibleTeachers,parseAllocationRead,parseAllocationWrite,
  type Allocation,type AllocationData,type AllocationEvent} from '@/features/school-setup/lib/teacher-allocations';
import {addDays} from '@/features/teacher/lib/model';
import {createSampleSchool,sampleDate as today,sampleWorkspace} from './sample-school';

const activeOn=(row:Allocation,date:string)=>(!row.startsOn || row.startsOn<=date) && (!row.endsOn || date<=row.endsOn);
const roster=(state:State)=>(state.classes??[]).flatMap(group=>[
  ...(group.classTeacherId?[{classId:group.id,teacherId:group.classTeacherId,subject:''}]:[]),
  ...(group.subjectTeachers??[]).map(item=>({classId:group.id,teacherId:item.memberId,subject:item.subject})),
]);

/** In-memory example for one School Admin walkthrough. Only today's assignments appear in Classes & rosters. */
export function createSampleTeacherAllocations() {
  let school=createSampleSchool();
  let revision=1;
  let sequence=0;
  let rows:Allocation[]=[];
  const events:AllocationEvent[]=[];
  const nextId=()=>'92f20d11-7d42-45c2-a674-'+String(++sequence).padStart(12,'0');
  function record(action:AllocationEvent['action'],allocation:Allocation,previous?:Allocation) {
    const group=school.classes?.find(item=>item.id===allocation.classId);
    const name=(teacherId:string)=>school.members.find(member=>member.id===teacherId)?.name??'Former teacher';
    const id=events.length+1;
    events.unshift({
      id,action,at:new Date(Date.parse(today+'T04:00:00Z')+id*1000).toISOString(),
      actor:school.members.find(member=>member.id==='admin')?.name??'School Admin',className:group?schoolClassName(group):'Former class',
      teacherName:name(allocation.teacherId),allocation,previous,previousTeacherName:previous?name(previous.teacherId):null,
    });
  }
  for (const item of roster(school)) {
    const allocation={...item,id:nextId(),startsOn:school.academic.start,endsOn:school.academic.end,periods:item.subject?5:2};
    rows.push(allocation);
    record('assigned',allocation);
  }
  function snapshot(before?:number):AllocationData {
    const page=events.filter(event=>before===undefined || event.id<before);
    return structuredClone({today,revision,allocations:rows,events:page.slice(0,30),hasMore:page.length>30});
  }
  function read(params:URLSearchParams) {
    if (params.get('workspaceId')!==sampleWorkspace) throw new Error('Choose the sample school.');
    return snapshot(parseAllocationRead(params).before);
  }
  function classes() {
    return structuredClone((school.classes??[]).map(group=>{
      const current=rows.filter(row=>row.classId===group.id && activeOn(row,today));
      return {...group,classTeacherId:current.find(row=>!row.subject)?.teacherId,
        subjectTeachers:current.filter(row=>row.subject).map(({subject,teacherId})=>({memberId:teacherId,subject}))};
    }));
  }
  function academicConflict(academic:Academic) {
    for (const row of rows) {
      if (!row.subject || !row.startsOn) continue;
      const group=school.classes?.find(item=>item.id===row.classId);
      if (group && !isSubjectOffered(academic,row.subject,group.grade))
        return 'Update teacher allocations for '+schoolClassName(group)+' before changing the grades for '+row.subject+'.';
    }
    return null;
  }
  function end(prior:Allocation,effectiveOn:string):Allocation[] {
    if (prior.startsOn && effectiveOn<=prior.startsOn) {
      record('cancelled',prior,prior);
      return [];
    }
    const ended={...prior,endsOn:addDays(effectiveOn,-1)};
    record('ended',ended,prior);
    return effectiveOn>today?[ended]:[];
  }

  // Import roster edits from the other setup screens without losing scheduled assignments or workload.
  function sync(state:State) {
    const selection=({members,campuses,academic,classes}:State)=>JSON.stringify([members,campuses,academic,classes]);
    if (selection(state)===selection(school)) return false;
    const pairs=roster(state),prior=roster(school);
    const same=(a:typeof pairs[number],b:typeof pairs[number])=>
      a.classId===b.classId && a.teacherId===b.teacherId && a.subject===b.subject;
    rows=rows.flatMap(row=>{
      const group=state.classes?.find(item=>item.id===row.classId);
      const old=school.classes?.find(item=>item.id===row.classId);
      const member=state.members.find(item=>item.id===row.teacherId);
      const removed=activeOn(row,today) && !pairs.some(item=>same(row,item));
      const lostEligibility=group && !eligibleTeachers(state,group).some(item=>item.id===row.teacherId) &&
        (row.startsOn || (old && eligibleTeachers(school,old).some(item=>item.id===row.teacherId)));
      if (removed || !group || !member || member.status==='Revoked' || lostEligibility) return end(row,today);
      return [row];
    });
    school=structuredClone(state);
    for (const item of pairs) {
      if (prior.some(row=>same(row,item))) continue;
      const next=rows.filter(row=>row.classId===item.classId && row.startsOn && row.startsOn>today &&
        row.subject.toLowerCase()===item.subject.toLowerCase() && (!row.subject || row.teacherId===item.teacherId))
        .map(row=>row.startsOn!).sort()[0];
      const row={...item,id:nextId(),startsOn:null,endsOn:next?addDays(next,-1):null,periods:0};
      rows.push(row);
      record('assigned',row);
    }
    school.classes=classes();
    revision++;
    return true;
  }

  function write(body:Record<string,unknown>) {
    if (body.workspaceId!==sampleWorkspace) throw new Error('Choose the sample school.');
    const change=parseAllocationWrite(body);
    if (change.revision!==revision) throw new Error('The school changed. Refresh and review the assignments.');
    const invalid=allocationError(school,change,today);
    if (invalid) throw new Error(invalid);
    if (change.action==='save') {
      const {replaceId,...values}=change.values;
      const {classId,subject,teacherId,startsOn}=values;
      const endsOn=values.endsOn??school.academic.end;
      const prior=rows.find(row=>row.id===replaceId);
      if (replaceId && (!prior || prior.classId!==classId || prior.subject!==subject || !activeOn(prior,startsOn)))
        throw new Error('Choose an assignment that covers the start date for this class and responsibility.');
      const overlaps=rows.filter(row=>row!==prior && row.classId===classId &&
        (!row.startsOn || row.startsOn<=endsOn) && (!row.endsOn || startsOn<=row.endsOn));
      if (overlaps.some(row=>row.subject.toLowerCase()===subject.toLowerCase() && (!subject || row.teacherId===teacherId)))
        throw new Error('Another assignment overlaps these dates. Review the class and try again.');
      // Maximum simultaneous load can only increase at the start of an interval.
      if (subject && [startsOn,...overlaps.flatMap(row=>row.startsOn && row.startsOn>startsOn?[row.startsOn]:[])]
        .some(day=>overlaps.filter(row=>row.subject && activeOn(row,day)).length>=50))
        throw new Error('A class can have up to 50 subject assignments at a time.');
      if (prior) {
        rows=rows.filter(row=>row!==prior);
        if (startsOn>today && startsOn!==prior.startsOn) rows.push({...prior,endsOn:addDays(startsOn,-1)});
      }
      const saved={...values,endsOn,id:nextId()};
      rows.push(saved);
      record(prior?'replaced':'assigned',saved,prior);
    } else {
      const {id,effectiveOn}=change.values;
      const prior=rows.find(row=>row.id===id);
      if (!prior || (prior.endsOn && effectiveOn>prior.endsOn))
        throw new Error('Choose a date before the assignment ends.');
      rows=rows.flatMap(row=>row===prior?end(prior,effectiveOn):[row]);
    }
    school={...school,classes:classes()};
    revision++;
    return snapshot();
  }
  // Publishing checks the dated register, including handovers not yet visible in Classes.
  const forCalendar=()=>structuredClone({school,allocations:rows,revision});
  function calendarPublished(academic?:Academic) {
    if (academic) school={...school,academic:structuredClone(academic)};
    revision++;
  }
  return {read,write,sync,classes,academicConflict,forCalendar,calendarPublished};
}
