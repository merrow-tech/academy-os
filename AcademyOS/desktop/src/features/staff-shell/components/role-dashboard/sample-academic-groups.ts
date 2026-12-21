import {groupChanged,groupConflict,groupEligibility,groupMembers,groupSnapshot,parseGroupWrite,
  type AcademicGroup,type GroupData,type GroupEvent,type GroupHistory,type GroupKind} from '@/features/school-setup/lib/academic-groups';
import {sampleAcademic,sampleCampuses,sampleClasses,sampleDate,sampleStaff,sampleStudents,sampleWorkspace,sampleZone} from './sample-school';

// Extra sections live only in this preview. A teaching group never changes a home class.
const classes=[...sampleClasses,
  {id:'6b',campusId:'c1',name:'Grade 6 B',grade:'Grade 6'},
  {id:'8b',campusId:'c2',name:'Grade 8 B',grade:'Grade 8'},
].sort((a,b)=>a.name.localeCompare(b.name,'en'));
const students=[...sampleStudents,
  {id:'s4',name:'Kabir Sen',classId:'6b'},
  {id:'s5',name:'Zoya Khan',classId:'6a'},
  {id:'s6',name:'Kavya Nair',classId:'7b'},
  {id:'s7',name:'Vihaan Das',classId:'8b'},
];
const actor=sampleStaff.find(member=>member.id==='admin')!.name;
type Catalogue=Pick<GroupData,'subjects'|'subjectProfiles'>;

function example(index:number,kind:GroupKind,name:string,subject:string,capacity:number|null,teacherIds:string[],studentIds:string[]):AcademicGroup {
  return {id:'dae93782-1032-4c92-bdfa-'+String(index).padStart(12,'0'),kind,name,subject,capacity,teacherIds,studentIds,
    archived:false,revision:capacity===null?0:1};
}

function campusData(campusId:string):GroupData {
  const main=campusId==='c1';
  const teachers=sampleStaff.filter(person=>person.role==='Teacher').map(({id,name})=>({id,name}));
  teachers.push(main?{id:'ira',name:'Ira Sen'}:{id:'aditi',name:'Aditi Kapoor'});
  return {
    campuses:sampleCampuses,campusId,subjects:sampleAcademic.subjects,subjectProfiles:sampleAcademic.subjectProfiles,timezone:sampleZone,
    teachers:teachers.sort((a,b)=>a.name.localeCompare(b.name,'en')),
    students:classes.filter(item=>item.campusId===campusId).flatMap(section=>
      students.filter(student=>student.classId===section.id).map(({id,name,classId})=>({id,name,classId,className:section.name,grade:section.grade}))),
    groups:main?[
      example(1,'composite','Maths workshop','Mathematics',4,['teacher'],['s1','s2','s6']),
      example(2,'elective','Creative writing','English',2,['ira'],['s1','s4']),
      example(3,'house','Emerald','',4,['teacher'],['s1','s6']),
      example(4,'house','Sapphire','',null,[],[]),
    ]:[
      example(7,'composite','Reading circle','English',3,['teacher','aditi'],['s3','s7']),
      example(5,'elective','Field studies','Social Studies',4,['aditi'],['s3','s7']),
      example(6,'house','Amber','',4,['teacher'],['s3']),
    ],
  };
}

function checkWorkspace(workspaceId:unknown,access:unknown) {
  if (workspaceId!==sampleWorkspace || (access!=='owner' && access!=='principal' && access!=='office'))
    throw new Error('Choose a valid school and role.');
}

export function createSampleAcademicGroups() {
  const campuses=sampleCampuses.map(campus=>campusData(campus.id));
  const history=new Map<string,GroupEvent[]>();
  let sequence=0;

  function campusFor(id:string) {
    const data=campuses.find(campus=>campus.campusId===id);
    if (!data) throw new Error('Choose a campus assigned to you.');
    return data;
  }

  function record(data:GroupData,action:GroupEvent['action'],before:AcademicGroup|undefined,after:AcademicGroup) {
    const id=++sequence;
    const recordedAt=new Date(Date.parse(sampleDate+'T04:00:00Z')+id*1000).toISOString();
    const event={id,actor,recordedAt,action,before:before?groupSnapshot(data,before):null,after:groupSnapshot(data,after),
      added:groupMembers(data,after,before),removed:groupMembers(data,before,after)};
    history.set(after.id,[event,...(history.get(after.id)??[])]);
  }
  for (const data of campuses) {
    for (const group of data.groups) {
      if (group.kind!=='house') record(data,'create',undefined,group);
      else if (group.revision) record(data,'update',{...group,capacity:null,teacherIds:[],studentIds:[]},group);
    }
  }

  function academicConflict({subjects,subjectProfiles}:Catalogue) {
    for (const campus of campuses) {
      const next={...campus,subjects,subjectProfiles};
      for (const group of campus.groups) {
        if (group.archived || group.kind==='house' || !subjects.includes(group.subject)) continue;
        if (groupEligibility(next,group).conflict)
          return 'Update or archive '+group.name+' before changing the grades or elective rules for '+group.subject+'.';
      }
    }
    return null;
  }

  function syncAcademic({subjects,subjectProfiles}:Catalogue) {
    const first=campuses[0];
    if (JSON.stringify([subjects,subjectProfiles])===JSON.stringify([first.subjects,first.subjectProfiles])) return false;
    if (academicConflict({subjects,subjectProfiles})) return false;
    for (const data of campuses) {
      Object.assign(data,structuredClone({subjects,subjectProfiles}));
      data.groups=data.groups.map(group=>{
        if (group.archived || group.kind==='house' || subjects.includes(group.subject)) return group;
        const archived={...group,archived:true,revision:group.revision+1,teacherIds:[],studentIds:[]};
        record(data,'sync',group,archived);
        return archived;
      });
    }
    return true;
  }

  function read(params:URLSearchParams):GroupData|GroupHistory {
    checkWorkspace(params.get('workspaceId'),params.get('access'));
    const campusId=params.get('campusId'),id=params.get('id'),before=params.get('before');
    const data=campusFor(campusId??sampleCampuses[0].id);
    if (id===null && before===null) {
      const result=structuredClone(data);
      result.groups.sort((a,b)=>Number(a.archived)-Number(b.archived) || a.name.localeCompare(b.name,'en'));
      return result;
    }
    if (!campusId || !id || !data.groups.some(group=>group.id===id) ||
      (before!==null && (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before)))))
      throw new Error('Choose a valid group and history page.');
    const events=(history.get(id)??[]).filter(event=>!before || event.id<Number(before));
    return structuredClone({events:events.slice(0,25),next:events.length>25?events[24].id:null});
  }

  function write(body:Record<string,unknown>) {
    checkWorkspace(body.workspaceId,body.access);
    const change=parseGroupWrite(body);
    const data=campusFor(change.values.campusId);
    const conflict=groupConflict(data,change);
    if (conflict) throw new Error(conflict);
    const {id,revision}=change.values;
    if (change.action==='create' && campuses.some(campus=>campus.groups.some(group=>group.id===id)))
      throw new Error('This group already exists.');
    const index=data.groups.findIndex(group=>group.id===id);
    const previous=data.groups[index];
    let saved:AcademicGroup;
    if (change.action==='archive') {
      saved={...previous,archived:true,revision:revision+1,teacherIds:[],studentIds:[]};
    } else {
      const {campusId,...values}=change.values;
      saved={...values,archived:false,revision:revision+1};
    }
    if (previous && !groupChanged(previous,saved)) return {saved:true};
    record(data,change.action,previous,saved);
    if (previous) data.groups[index]=saved;
    else data.groups.push(saved);
    return {saved:true};
  }

  return {read,write,academicConflict,syncAcademic};
}
