import {schoolClassName} from './classes';
import type {State} from './model';
import {eligibleTeachers} from './teacher-allocations';

// Classes & rosters can also change assignments. Allow unrelated roster
// edits to keep older or invited staff, but validate every new pairing.
export function classStaffError(next:State,previous:State) {
  const oldClasses=new Map(previous.classes?.map(group=>[group.id,group]));
  for (const group of next.classes??[]) {
    const old=oldClasses.get(group.id);
    const sameCampus=(old?.campusId||'')===(group.campusId||'');
    const added=(group.subjectTeachers??[]).filter(row=>!sameCampus||
      !old?.subjectTeachers?.some(item=>item.memberId===row.memberId&&item.subject===row.subject))
      .map(row=>row.memberId);
    if (group.classTeacherId&&(!sameCampus||group.classTeacherId!==old?.classTeacherId)) added.push(group.classTeacherId);
    if (!added.length) continue;
    const ids=new Set(eligibleTeachers(next,group).map(member=>member.id));
    if (added.some(id=>!ids.has(id)))
      return 'Choose active teachers assigned to the campus for '+schoolClassName(group)+'.';
  }
  return null;
}
