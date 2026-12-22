import type {FamilyDay} from '@/features/family-portal/lib/family-portals';
import {initialState, type State} from '@/features/school-setup/lib/model';

export const sampleWorkspace = 'greenfield-preview';
export const sampleSchool = 'Greenfield School';
export const sampleDate = '2026-12-07';
export const sampleZone = 'Asia/Kolkata';
export const sampleCampuses = [{id:'c1',name:'Main campus'},{id:'c2',name:'North campus'}];
export const sampleAcademic = {
  ...initialState.academic,
  grades:[...initialState.academic.grades,'Grade 7','Grade 8'],
  subjectProfiles:[
    {name:'Science',code:'SCI',offerings:['Grade 6','Grade 7','Grade 8'].map(grade=>({
      grade,rule:'compulsory' as const,language:'none' as const,theory:70,practical:30,
    }))},
    {name:'English',code:'ENG',offerings:['Grade 6','Grade 7','Grade 8'].map(grade=>({
      grade,rule:'elective' as const,language:'first' as const,theory:100,practical:0,
    }))},
  ],
  terms:[
    {id:'t1',name:'Term 1',start:'2026-06-01',end:'2026-09-30'},
    {id:'t2',name:'Term 2',start:'2026-10-01',end:'2027-01-08'},
  ],
  assessmentPeriods:[
    {id:'a1',termId:'t1',name:'Midyear assessment',start:'2026-09-21',end:'2026-09-25'},
    {id:'a2',termId:'t2',name:'Winter assessments',start:'2026-12-14',end:'2026-12-18'},
  ],
  campusExceptions:[
    {id:'e1',campusId:'c1',kind:'working_day',date:'2026-12-12',name:'Science exhibition'},
    {id:'e2',campusId:'c2',kind:'holiday',date:'2026-12-21',name:'Campus maintenance'},
  ],
} satisfies State['academic'];
export const sampleClasses = [
  {id:'6a',campusId:'c1',name:'Grade 6 A',grade:'Grade 6',section:'A',stream:''},
  {id:'7b',campusId:'c1',name:'Grade 7 B',grade:'Grade 7',section:'B',stream:''},
  {id:'8a',campusId:'c2',name:'Grade 8 A',grade:'Grade 8',section:'A',stream:''},
];
export const sampleStudents = [
  {id:'s1',name:'Aarav Mehta',grade:'Grade 6',classId:'6a',admissionNo:'GF-001'},
  {id:'s2',name:'Anika Mehta',grade:'Grade 7',classId:'7b',admissionNo:'GF-002'},
  {id:'s3',name:'Diya Rao',grade:'Grade 8',classId:'8a',admissionNo:'GF-003'},
];

export const sampleStaff: State['members'] = [
  {id:'admin',name:'Riya Shah',email:'riya@greenfield.example',role:'School Admin',status:'Active'},
  {id:'teacher',name:'Maya Rao',email:'maya@greenfield.example',role:'Teacher',status:'Active'},
  ...initialState.members,
];

export function createSampleSchool(): State {
  return {
    ...structuredClone(initialState),
    academic:structuredClone(sampleAcademic),
    activity:[
      {id:'a1',text:'Riya Shah assigned Maya Rao to Grade 6 A.',recordedAt:sampleDate+'T03:00:00Z'},
      {id:'a2',text:'Riya Shah invited Arjun Rao to join Finance.',recordedAt:'2026-12-04T10:25:00Z'},
      {id:'a3',text:'Riya Shah added North campus in Bengaluru.',recordedAt:'2026-12-03T06:30:00Z'},
    ],
    members:[
      ...structuredClone(sampleStaff),
      {id:'ira',name:'Ira Sen',email:'ira@greenfield.example',role:'Teacher',status:'Active'},
      {id:'aditi',name:'Aditi Kapoor',email:'aditi@greenfield.example',role:'Teacher',status:'Active'},
    ],
    students:structuredClone(sampleStudents),
    campuses:initialState.campuses.map(campus=>({...campus,
      staffIds:campus.id==='c1'?['admin','teacher','ira']:['teacher','aditi'],
      studentIds:sampleStudents.filter(student=>sampleClasses.some(group=>group.id===student.classId&&group.campusId===campus.id)).map(student=>student.id),
    })),
    classes:sampleClasses.map(group=>({...group,stream:group.stream||undefined,
      room:samplePeriods.find(period=>period.classId===group.id)?.room,classTeacherId:group.id==='7b'?undefined:'teacher',
      subjectTeachers:[{memberId:'teacher',subject:'Mathematics'}],
      studentIds:sampleStudents.filter(student=>student.classId===group.id).map(student=>student.id)})),
    completed:['school','academics','people'],
    activated:true,
    brand:{...initialState.brand,color:'#6554d9'},
  };
}

export const samplePeriods = [
  {id:'p1',date:sampleDate,classId:'6a',className:'Grade 6 A',teacherId:'teacher',teacherName:'Maya Rao',subject:'Mathematics',startsAt:'08:45',endsAt:'09:25',room:'Room 201',revision:1},
  {id:'p2',date:sampleDate,classId:'7b',className:'Grade 7 B',teacherId:'teacher',teacherName:'Maya Rao',subject:'Mathematics',startsAt:'10:15',endsAt:'10:55',room:'Room 204',revision:1},
  {id:'p3',date:sampleDate,classId:'8a',className:'Grade 8 A',teacherId:'teacher',teacherName:'Maya Rao',subject:'Mathematics',startsAt:'11:05',endsAt:'11:45',room:'Room 302',revision:1},
];

export const sampleNotice = {
  id:'n1',title:'Winter concert arrangements',body:'Students should meet their class teacher at the auditorium at 2:30 pm. Families can enter through the Main campus gate.',
  date:sampleDate,readAt:null,acknowledgedAt:null,
};

export function sampleFamilyDay(studentId:string): FamilyDay {
  const secondChild = studentId==='s2';
  return {
    date:sampleDate,yearLabel:'2026–27',
    attendance:{today:'Present',monthOnSite:secondChild?4:5,monthRecorded:5,yearOnSite:secondChild?101:105,yearRecorded:108},
    periods:[
      {id:'math',subject:'Mathematics',teacher:'Maya Rao',startsAt:secondChild?'10:15':'08:45',endsAt:secondChild?'10:55':'09:25',room:secondChild?'Room 204':'Room 201',covered:false},
      {id:'english',subject:'English',teacher:'Ira Sen',startsAt:secondChild?'11:05':'09:30',endsAt:secondChild?'11:45':'10:10',room:secondChild?'Room 204':'Room 201',covered:false},
      {id:'science',subject:'Science',teacher:'Aditi Kapoor',startsAt:secondChild?'11:55':'10:15',endsAt:secondChild?'12:35':'10:55',room:'Science lab',covered:false},
    ],
    homework:[{id:'h1',title:secondChild?'Algebra practice':'Fractions practice',subject:'Mathematics',instructions:'Solve questions 1–6 and show your working in your notebook.',dueDate:'2026-12-09',status:'published',progress:'not_received'},
      {id:'h2',title:'Reading journal',subject:'English',instructions:'Read Chapter 4 and write a short paragraph about the main character.',dueDate:'2026-12-11',status:'published',progress:'received'}],
    notices:[sampleNotice],
  };
}
