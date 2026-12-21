import {isUuid} from '@/shared/lib/ids';
import type {Academic} from './model';
import {electiveSubjects,isSubjectOffered} from './subject-profiles';

export const groupEndpoint='/api/workspace/academic-groups';
export type GroupAccess = 'owner' | 'principal' | 'office';
export type GroupKind = 'composite' | 'elective' | 'house';
export type AcademicGroup = {
  id:string;
  kind:GroupKind;
  name:string;
  subject:string;
  capacity:number|null;
  revision:number;
  teacherIds:string[];
  studentIds:string[];
  archived:boolean;
};
type Person = {id:string;name:string};
export type GroupStudent = Person & {classId:string;className:string;grade:string};
type GroupAcademic = Pick<Academic,'subjects'|'subjectProfiles'>;
export type GroupData = GroupAcademic & {
  campuses:Person[];
  campusId:string|null;
  teachers:Person[];
  students:GroupStudent[];
  groups:AcademicGroup[];
  timezone:string;
};

export type GroupSnapshot = Pick<AcademicGroup,'name'|'subject'|'capacity'|'archived'> & {
  teachers:string[];
  students:string[];
};
export type GroupEvent = {
  id:number;
  actor:string;
  recordedAt:string;
  action:'create'|'update'|'archive'|'sync';
  before:GroupSnapshot|null;
  after:GroupSnapshot;
  added:Pick<GroupSnapshot,'teachers'|'students'>;
  removed:Pick<GroupSnapshot,'teachers'|'students'>;
};
export type GroupHistory = {events:GroupEvent[];next:number|null};
type Target = Pick<AcademicGroup,'id'|'kind'|'revision'> & {campusId:string};
export type GroupWrite =
  | {action:'create'|'update';values:Target & Omit<AcademicGroup,'archived'|'capacity'> & {capacity:number}}
  | {action:'archive';values:Target};

export function groupChanged(a:AcademicGroup,b:AcademicGroup) {
  const different=(left:string[],right:string[])=>{
    const keys=new Set(left);
    return left.length!==right.length || right.some(id=>!keys.has(id));
  };
  return a.archived!==b.archived || a.name!==b.name || a.subject!==b.subject ||
    a.capacity!==b.capacity || different(a.teacherIds,b.teacherIds) || different(a.studentIds,b.studentIds);
}

const safeText=(value:unknown,max:number):value is string =>
  typeof value==='string' && value.trim()!=='' && value.length<=max && !/[\x00-\x1f\x7f]/.test(value);
export const groupIdText=(value:unknown):value is string=>safeText(value,64) && value===value.trim();
function ids(value:unknown, noun:string) {
  if (!Array.isArray(value) || value.length>5000 || !value.every(groupIdText))
    throw new Error('Choose valid '+noun+' for this campus.');
  if (new Set(value).size!==value.length) throw new Error('Choose each '+noun.slice(0,-1)+' only once.');
  return value;
}
function record(value:unknown):value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value);
}

export function parseGroupWrite(body:unknown):GroupWrite {
  if (!record(body) || !record(body.values)) throw new Error('Check the group details.');
  const {action,values}=body;
  const {id,kind,campusId,revision,capacity,name,subject}=values;
  if (!isUuid(id) || !groupIdText(campusId) || (kind!=='composite' && kind!=='elective' && kind!=='house'))
    throw new Error('Choose a group and campus.');
  if (typeof revision!=='number' || !Number.isInteger(revision) || revision<0 || revision>=2147483647)
    throw new Error('Refresh the group before making changes.');
  const target:Target={id,kind,campusId,revision};
  if (action==='archive' && kind!=='house' && revision>0) return {action,values:target};
  if ((action!=='create' && action!=='update') || (action==='create' && (kind==='house' || revision!==0)) ||
    (action==='update' && kind!=='house' && revision===0)) throw new Error('Choose a valid group action.');
  if (!safeText(name,100)) throw new Error('Enter a group name of up to 100 characters.');
  if (typeof subject!=='string' || (kind==='house' ? subject!=='' : !safeText(subject,100)))
    throw new Error('Choose a subject for this group.');
  if (typeof capacity!=='number' || !Number.isInteger(capacity) || capacity<1 || capacity>5000)
    throw new Error('Set a capacity between 1 and 5,000 students.');
  const studentIds=ids(values.studentIds,'students');
  const teacherIds=ids(values.teacherIds,'teachers');
  if (studentIds.length>capacity) throw new Error('The selected students exceed the capacity. Remove students or increase the limit.');
  return {action,values:{...target,name:name.trim(),subject:subject.trim(),capacity,studentIds,teacherIds}};
}

export function groupSnapshot(data:GroupData, group:AcademicGroup):GroupSnapshot {
  const {name,subject,capacity,archived}=group;
  return {name,subject,capacity,archived,...groupMembers(data,group)};
}

export function groupMembers(data:GroupData, group?:AcademicGroup, exclude?:AcademicGroup) {
  const teachers=new Set(group?.teacherIds),students=new Set(group?.studentIds);
  for (const id of exclude?.teacherIds??[]) teachers.delete(id);
  for (const id of exclude?.studentIds??[]) students.delete(id);
  return {
    teachers:data.teachers.filter(t=>teachers.has(t.id)).map(t=>t.name),
    students:data.students.filter(s=>students.has(s.id)).map(s=>s.name+' ('+s.className+')')};
}

const normalized=(value:string)=>value.trim().replace(/\s+/g,' ').toLowerCase();
export function assignmentConflict(data:GroupData, kind:GroupKind, id:string, subject:string) {
  const taken=new Map<string,string>();
  if (kind==='composite') return taken;
  for (const other of data.groups) {
    if (other.archived || other.kind!==kind || other.id===id) continue;
    if (kind==='elective' && normalized(other.subject)!==normalized(subject)) continue;
    for (const person of other.studentIds) taken.set(person,other.name);
  }
  return taken;
}

export function groupSubjects(academic:GroupAcademic,kind:GroupKind) {
  return kind==='elective'?electiveSubjects(academic):academic.subjects;
}

export function groupEligibility(data:GroupData,group:Pick<AcademicGroup,'kind'|'subject'|'studentIds'>) {
  const {kind,subject,studentIds}=group;
  const unavailable=new Map<string,string>();
  if (kind==='house' || !subject) return {unavailable,conflict:null};
  if (!data.subjects.includes(subject)) return {unavailable,conflict:'Choose a subject offered this year.'};
  if (!groupSubjects(data,kind).includes(subject))
    return {unavailable,conflict:'Choose a subject offered as an elective in at least one grade.'};
  const offered=new Map<string,boolean>();
  const selected=new Set(studentIds);
  let conflict:string|null=null;
  for (const {id,name,grade} of data.students) {
    if (!offered.has(grade)) offered.set(grade,isSubjectOffered(data,subject,grade,kind==='elective'));
    if (offered.get(grade)) continue;
    const reason=(kind==='elective'?'Not offered as an elective':'Not offered')+' in '+(grade||'this class');
    unavailable.set(id,reason);
    if (!conflict && selected.has(id)) conflict=reason+'. Remove '+name+' or change the subject.';
  }
  return {unavailable,conflict};
}

export function groupConflict(data:GroupData, write:GroupWrite):string|null {
  const {id,kind,campusId,revision}=write.values;
  const current=data.groups.find(g=>g.id===id);
  if (campusId!==data.campusId || (write.action==='create' ? current :
    !current || current.kind!==kind || current.archived || current.revision!==revision))
    return 'The group changed. Refresh and try again.';
  if (write.action==='archive') return null;
  const {name,subject,studentIds,teacherIds}=write.values;
  if (kind==='house' && current?.name!==name) return 'Manage house names in Academic year.';
  const {conflict:subjectConflict}=groupEligibility(data,write.values);
  if (subjectConflict) return subjectConflict;
  if (data.groups.some(g=>g.kind===kind && g.id!==id && !g.archived && normalized(g.name)===normalized(name)))
    return 'That name is already in use on this campus.';
  const teachers=new Set(data.teachers.map(t=>t.id)), students=new Set(data.students.map(s=>s.id));
  if (teacherIds.some(t=>!teachers.has(t)) || studentIds.some(s=>!students.has(s)))
    return 'Choose only current teachers and students at this campus.';
  const taken=assignmentConflict(data,kind,id,subject);
  for (const student of studentIds) {
    if (taken.has(student)) return 'Remove the student from '+taken.get(student)+' before adding them here.';
  }
  return null;
}
