import type {State} from '@/features/school-setup/lib/model';
import type {Placement} from './student-transfers';
import {studentRegisterPath} from './student-register';

export const rolloverPath=studentRegisterPath+'/rollover';
export const labels={promote:'Promote',retain:'Retain',transfer:'Transfer',graduate:'Graduate'};
export type Decision=keyof typeof labels;
export type Destination=Placement & {section:string;stream?:string;capacity:number;reserved:number};
export type Pupil={studentId:string;name:string;admissionNo:string;sourceId:string;source:Placement|null;rte:boolean};
export type Choice={studentId:string;sourceId:string;action:Decision;destinationId:string|null};
export type Year={name:string;start:string;end:string};
export type Batch=Year & {
  id:string;priorYear:string;count:number;status:'preview'|'approved'|'applied'|'cancelled';
  events:{action:'preview'|'approve'|'apply'|'cancel';name:string;at:string}[];
};
export type Review=Batch & {rows:(Pupil & Choice & {destination:Placement|null})[]};
export type Register={
  publishedYear?:Year|null;
  revision:number;today:string;timezone?:string;academic:Year;classes:Destination[];students:Pupil[];
  blocker:string|null;pending:Review|null;history:Batch[];
};
export type Operation='preview'|'cancel'|'approve'|'apply';

export function nextYear(year:Year):Year {
  const startDate=new Date(year.end);
  if(!Number.isFinite(+startDate))return {name:'',start:'',end:''};
  startDate.setUTCDate(startDate.getUTCDate()+1);
  const start=startDate.toISOString().slice(0,10);
  startDate.setUTCFullYear(startDate.getUTCFullYear()+1);
  startDate.setUTCDate(startDate.getUTCDate()-1);
  const end=startDate.toISOString().slice(0,10);
  const name=start.slice(0,4)+(end.slice(0,4)===start.slice(0,4)?'':'–'+end.slice(2,4));
  return {name,start,end};
}
function gradeNumber(label:string) {
  const grade=label.trim().toLowerCase();
  const early=['nursery','kg 1','kg 2'].indexOf(grade);
  return early>=0?early-2:Number(/^(?:(?:grade|class|std\.?|year) *)?([1-9]|1[0-2])$/.exec(grade)?.[1]);
}
export function destinations(classes:Destination[],source:Placement|null,action:Decision) {
  if(!source||action==='graduate')return [];
  if(action==='retain')return classes.filter(c=>c.id===source.id);
  return classes.filter(c=>action==='transfer'?c.id!==source.id&&c.grade===source.grade
    :gradeNumber(c.grade)===gradeNumber(source.grade)+1);
}

export function suggest(student:Pupil,classes:Destination[],action:Decision):Choice {
  const source=classes.find(c=>c.id===student.sourceId);
  const options=destinations(classes,student.source,action);
  const same=options.filter(c=>c.campusId===source?.campusId);
  const matching=same.filter(c=>c.section===source?.section&&(c.stream||'')===(source?.stream||''));
  const pick=matching.length===1?matching[0]:same.length===1?same[0]:null;
  return {studentId:student.studentId,sourceId:student.sourceId,action,destinationId:pick?.id??null};
}

export function seatProblems(classes:Destination[],students:Pupil[],rows:Choice[]) {
  const seats=new Map(classes.map(c=>[c.id,{general:0,rte:0}]));
  const reserved=new Set(students.filter(s=>s.rte).map(s=>s.studentId));
  const problems:string[]=[];
  let missing=0;
  for(const row of rows) {
    if(row.action==='graduate')continue;
    const pool=row.destinationId?seats.get(row.destinationId):null;
    if(!pool){missing++;continue}
    if(reserved.has(row.studentId))pool.rte++;else pool.general++;
  }
  if(missing)problems.push('Choose a destination or another outcome for '+missing+(missing===1?' student.':' students.'));
  for(const c of classes) {
    const {general,rte}=seats.get(c.id)!;
    const prefix=c.name+' at '+c.campus+' has ';
    if(general>c.capacity-c.reserved) problems.push(prefix+(c.capacity-c.reserved)+' general seats for '+general+' students.');
    if(rte>c.reserved) problems.push(prefix+c.reserved+' RTE seats for '+rte+' students.');
  }
  return problems;
}

// Public preview uses the same controls, but never requests school records.
export function sampleRegister(state:State):Register {
  const classes=(state.classes??[]).flatMap(c=>{
    const campus=state.campuses.find(item=>item.id===c.campusId);
    return campus?[{id:c.id,name:[c.grade,c.section,c.stream].filter(Boolean).join(' '),
      grade:c.grade,section:c.section,stream:c.stream,campusId:campus.id,campus:campus.name,
      year:state.academic.name,capacity:c.seatCapacity??1000,reserved:c.rteReservedSeats??0}]:[];
  });
  // Include a parallel section so transfers can be tried in the public school rehearsal.
  const first=classes.find(c=>c.id==='6a');
  if(first&&!classes.some(c=>c.grade===first.grade&&c.id!==first.id)){
    classes.push({...first,id:'sample-6b',section:'B',name:first.grade+' B'});
  }
  const students=(state.classes??[]).flatMap(c=>c.studentIds.flatMap(studentId=>{
    const person=state.students.find(s=>s.id===studentId);
    return person?[{studentId,name:person.name,admissionNo:person.admissionNo,sourceId:c.id,
      source:classes.find(group=>group.id===c.id)??null,rte:c.rteStudentIds?.includes(studentId)??false}]:[];
  }));
  const blocker=students.some(s=>!s.source)?'Assign a campus to each occupied class first.':null;
  return {timezone:state.school.timezone,academic:state.academic,revision:1,today:nextYear(state.academic).start,classes,students,blocker,pending:null,history:[]};
}
