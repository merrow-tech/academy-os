import {assignedWorkspaceRoles} from '@/features/people/lib/workspace-roles';
import {validTaskDate} from '@/shared/lib/dates';
import {isUuid} from '@/shared/lib/ids';
import type {Member,SchoolClass,State} from './model';
import {isSubjectOffered} from './subject-profiles';

export const allocationEndpoint='/api/workspace/teacher-allocations';
export type Allocation={
  id:string;
  classId:string;
  teacherId:string;
  subject:string; // Empty for a class teacher.
  periods:number;
  startsOn:string|null;
  endsOn:string|null; // Last day of access. Older roster assignments may have no dates.
};
export type AllocationEvent={
  id:number;
  action:'assigned'|'replaced'|'ended'|'cancelled'|'imported';
  at:string;
  actor:string;
  className:string;
  teacherName:string;
  allocation:Allocation;
  previous?:Allocation|null;
  previousTeacherName?:string|null;
};
export type AllocationData={
  today:string;
  revision:number;
  allocations:Allocation[];
  events:AllocationEvent[];
  hasMore:boolean;
};
export type AllocationWrite=
  | {action:'save';values:Omit<Allocation,'id'|'startsOn'> & {startsOn:string;replaceId:string|null}}
  | {action:'end';values:{id:string;effectiveOn:string}};

export function eligibleTeachers(state:State,group:Pick<SchoolClass,'campusId'>):Member[] {
  const campus=state.campuses.find(item=>item.id===group.campusId);
  if (!campus) return [];
  const staff=new Set(campus.staffIds);
  return state.members.filter(member=>member.status==='Active' &&
    (campus.inChargeId===member.id || staff.has(member.id)) &&
    (member.role==='Teacher' || member.additionalRoles?.includes('Teacher') ||
      assignedWorkspaceRoles(state,member.id).includes('Teacher')));
}

function record(value:unknown):value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value);
}
function text(value:unknown,max:number):value is string {
  return typeof value==='string' && value.length>0 && value.length<=max && value.trim()===value &&
    !/[\x00-\x1f\x7f\ud800-\udfff]/u.test(value);
}

export function parseAllocationRead(params:URLSearchParams):{before?:number} {
  const before=params.get('before');
  if (before===null) return {};
  if (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before)))
    throw new Error('Choose a valid page of allocation history.');
  return {before:Number(before)};
}

export function parseAllocationWrite(body:unknown):AllocationWrite & {revision:number} {
  if (!record(body) || !record(body.values)) throw new Error('Check the assignment details.');
  const {revision,action,values}=body;
  if (typeof revision!=='number' || !Number.isInteger(revision) || revision<0 || revision>=2147483647)
    throw new Error('Refresh the school before making changes.');
  if (action==='end') {
    const {id,effectiveOn}=values;
    if (!isUuid(id) || !validTaskDate(effectiveOn))
      throw new Error('Choose an assignment and the first day without access.');
    return {action,revision,values:{id,effectiveOn}};
  }
  if (action!=='save') throw new Error('Choose a valid assignment action.');
  const {classId,teacherId,subject,periods,startsOn,endsOn,replaceId}=values;
  if (!text(classId,64) || !text(teacherId,64) || (subject!=='' && !text(subject,60)) ||
    (replaceId!==null && !isUuid(replaceId))) throw new Error('Choose a valid class, teacher and responsibility.');
  if (typeof periods!=='number' || !Number.isInteger(periods) || periods<0 || periods>100)
    throw new Error('Use a whole number from 0 to 100 for periods per week.');
  if (!validTaskDate(startsOn) || (endsOn!==null && (!validTaskDate(endsOn) || endsOn<startsOn)))
    throw new Error('Choose valid dates with the last day on or after the first day.');
  return {action,revision,values:{classId,teacherId,subject,periods,startsOn,endsOn,replaceId}};
}

// The database rechecks these rules and any schedule conflicts while holding the workspace lock.
export function allocationError(state:State,write:AllocationWrite,today:string):string|null {
  if (write.action==='end')
    return write.values.effectiveOn<today ? 'Choose today or a future date to end this assignment.' : null;
  const {classId,teacherId,subject,periods,startsOn,endsOn}=write.values;
  const {academic}=state;
  if (!validTaskDate(academic.start) || !validTaskDate(academic.end) || academic.end<academic.start)
    return 'Set the academic year dates before assigning teachers.';
  if (!validTaskDate(startsOn) || startsOn<today) return 'Choose today or a future start date.';
  if (endsOn!==null && (!validTaskDate(endsOn) || endsOn<startsOn)) return 'The last day cannot be before the start date.';
  if (startsOn<academic.start || startsOn>academic.end || (endsOn && endsOn>academic.end))
    return 'Choose dates inside the academic year.';
  if (!Number.isInteger(periods) || periods<0 || periods>100) return 'Use a whole number from 0 to 100 for periods per week.';
  const group=state.classes?.find(item=>item.id===classId);
  if (!group) return 'Choose an existing class in this school.';
  if (!eligibleTeachers(state,group).some(member=>member.id===teacherId))
    return 'Choose an active teacher assigned to this campus.';
  if (subject && !isSubjectOffered(academic,subject,group.grade))
    return 'Choose a subject offered for this grade.';
  return null;
}
