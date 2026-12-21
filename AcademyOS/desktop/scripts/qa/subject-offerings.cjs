// Exercise class, invitation and scheduling consumers in memory. No external services.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {NextRequest}=require('next/server');
const ts=require('typescript');
const mocks={'server-only':{},'@/server/supabase/admin':{}};
require.extensions['.ts']=(mod,file)=>{
  const load=mod.require.bind(mod);
  mod.require=name=>mocks[name]??load(name.startsWith('@/')?join(__dirname,'../../src',name.slice(2)):name);
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,file);
};

const {initialState}=require('../../src/features/school-setup/lib/model.ts');
const {saveClass,classSubjectError}=require('../../src/features/school-setup/lib/classes.ts');
const {assignInvitedTeacher}=require('../../src/features/people/lib/teaching-invitation.ts');
const {validatePeriod,periodTeacherSubjects}=require('../../src/features/academics/lib/academic-timetable.ts');
const {examSubjects}=require('../../src/features/exams/lib/exam-datesheets.ts');
const state=structuredClone(initialState);
const teacher={id:'t',role:'Teacher',name:'Maya',status:'Active',email:'teacher@example.test'};
const exams={id:'e',role:'Examinations',name:'Jo',status:'Active',email:'exam@example.test'};
state.members=[teacher,exams];
state.campuses[0].staffIds=['t','e'];
const six={id:'6a',campusId:'c1',grade:'Grade 6',section:'A',studentIds:[]};
const five={id:'5b',campusId:'c1',grade:'Grade 5',section:'B',studentIds:[]};
const art={memberId:'t',subject:'Art'};
const maths={memberId:'t',subject:'Mathematics'};
const english={memberId:'t',subject:'English'};
const profile=(name,grade,rule)=>({name,code:name.slice(0,3).toUpperCase(),
  offerings:[{grade,rule,language:'none',theory:60,practical:40}]});
state.academic.subjects=['Art','Mathematics','English'];
state.academic.subjectProfiles=[profile('Art','Grade 6','elective'),profile('Mathematics','Grade 5','compulsory')];
state.classes=[six,five];

async function run() {
  const withArt=saveClass(state,{...six,subjectTeachers:[art,english]});
  assert.throws(()=>saveClass(state,{...five,subjectTeachers:[art]}),/Art is not offered for Grade 5/);
  assert.throws(()=>saveClass(withArt,{...withArt.classes[0],grade:'Grade 5'}),/not offered/);
  const narrower={...withArt.academic,subjectProfiles:[profile('Art','Grade 5','elective')]};
  assert.match(classSubjectError({...withArt,academic:narrower},withArt),/Art is not offered/);
  const old={...state,classes:[{...six,subjectTeachers:[{...art,subject:'Former subject'}]}]};
  assert.doesNotThrow(()=>saveClass(old,{...old.classes[0],room:'R2'}));
  assert.throws(()=>saveClass(old,{...old.classes[0],subjectTeachers:[{memberId:'e',subject:'Former subject'}]}),/not offered/);
  const invite=(classId,subject)=>assignInvitedTeacher(state,{...teacher,id:'new',status:'Invited'},{
    campusId:'c1',classTeacherOf:'',subjects:[{classId,subject}],
  });
  assert.equal(invite('5b','Mathematics').classes[1].subjectTeachers[0].subject,'Mathematics');
  assert.equal(invite('6a','Art').classes[0].subjectTeachers[0].subject,'Art');
  assert.throws(()=>invite('5b','Art'),/subject offered for Grade 5/);
  console.log('PASS grade offerings for class edits, older saved assignments and teaching invitations');

  // A stale assignment must not allow a new timetable period or marks window.
  state.classes=[{...six,subjectTeachers:[art,english]},{...five,subjectTeachers:[art,maths,english]}];
  const period={teacherId:'t',classId:'5b',date:'2026-11-25',subject:'Art',startsAt:'10:00',endsAt:'11:00',room:'Hall'};
  assert.deepEqual(periodTeacherSubjects(state,'5b','t'),['Mathematics','English']);
  assert.throws(()=>validatePeriod(state,period),/assigned to this class and subject/);
  assert.equal(validatePeriod(state,{...period,classId:'6a'}).subject,'Art');
  const calls=[];
  const workspaceId='00000000-0000-4000-8000-000000000001',id='00000000-0000-4000-8000-000000000002';
  const origin='https://school.example.test';
  const admin={rpc(name,args) {
    calls.push({name,args});
    if (name==='academyos_read_exam_datesheet') return {data:{
      classes:state.classes.map(({id,campusId})=>({id,campusId,name:id})),subjects:state.academic.subjects,
    }};
    return {error:null};
  }};
  mocks['@/server/tenancy/academic-scope']={academicScope:()=>({state,admin,userId:'user',memberId:'e',revision:4})};
  mocks['@/features/academics/server/academic-teachers']={activeAcademicTeachers:()=>[teacher]};
  const marks=require('../../src/app/api/staff/marks/route.ts');
  const targets=await marks.GET(new NextRequest(origin+'/api/staff/marks?view=targets&workspaceId='+workspaceId));
  assert.deepEqual((await targets.json()).targets.map(t=>t.classId+' '+t.subject),
    ['6a Art','6a English','5b Mathematics','5b English']);
  const timetable=require('../../src/app/api/workspace/timetable/route.ts');
  const savePeriod=details=>timetable.POST(new NextRequest(origin+'/api/workspace/timetable',{
    method:'POST',headers:{origin},body:JSON.stringify({workspaceId,operation:'save',periodId:null,revision:0,details}),
  }));
  assert.equal((await savePeriod(period)).status,400);
  assert.equal(calls.length,0);
  assert.equal((await savePeriod({...period,classId:'6a'})).status,200);
  assert.equal(calls.pop().args.p_workspace_revision,4);
  console.log('PASS timetable server validation and marks targets respect grade offerings');

  const datesheets=require('../../src/app/api/staff/exam-datesheets/route.ts');
  const url=origin+'/api/staff/exam-datesheets';
  const read=async()=> (await datesheets.GET(new NextRequest(url+'?workspaceId='+workspaceId))).json();
  const data=await read();
  assert.deepEqual(examSubjects(data,'c1','6a'),['Art','English']);
  assert.deepEqual(examSubjects(data,'c1','5b'),['Mathematics','English']);
  assert.deepEqual(examSubjects(data,'c2','5b'),[]);
  assert.equal(calls.pop().name,'academyos_read_exam_datesheet');
  const saveExam=patch=>datesheets.POST(new NextRequest(url,{
    method:'POST',headers:{origin},body:JSON.stringify({workspaceId,id,action:'save',expectedRevision:0,
      exam:{...period,title:'Midterm',campusId:'c1',...patch}}),
  }));
  assert.equal((await saveExam({grade:'Grade 6'})).status,400);
  assert.equal((await saveExam({campusId:'c2'})).status,403);
  assert.equal(calls.length,0);
  assert.equal((await saveExam({classId:'6a'})).status,200);
  assert.equal(calls[0].name,'academyos_change_exam_session');
  assert.equal(calls[0].args.p_revision,4);
  delete state.academic.subjectProfiles;
  assert.deepEqual(examSubjects(await read(),'c1','5b'),state.academic.subjects);
  assert.equal((await saveExam({})).status,200);
  assert.deepEqual(periodTeacherSubjects(state,'5b','t'),state.academic.subjects);
  console.log('PASS datesheet options, grade and campus checks, legacy school subjects and revision guards');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
