// Each walkthrough has its own in-memory roster, schedule and allocation history.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const ts=require('typescript');
globalThis.fetch=()=>assert.fail('A preview request must stay local.');
require.extensions['.ts']=(mod,file)=>{
  const load=mod.require.bind(mod);
  mod.require=name=>load(name.startsWith('@/')?join(__dirname,'../../src',name.slice(2)):name);
  const {outputText}=ts.transpileModule(readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  });
  mod._compile(outputText,file);
};
const {allocationEndpoint}=require('../../src/features/school-setup/lib/teacher-allocations.ts');
const {sampleWorkspace:workspaceId,sampleDate:today,createSampleSchool}=require('../../src/features/staff-shell/components/role-dashboard/sample-school.ts');
const {createSampleAcademicSource}=require('../../src/features/staff-shell/components/role-dashboard/sample-registers.ts');

function preview() {
  const sample=createSampleAcademicSource();
  const read=(params={})=>sample.read(allocationEndpoint+'?'+new URLSearchParams({workspaceId,...params}));
  const post=(action,values,other={})=>sample.request(allocationEndpoint,{method:'POST',
    body:JSON.stringify({workspaceId,revision:read().revision,action,values,...other})});
  const group=id=>sample.allocationClasses().find(row=>row.id===id);
  return {sample,read,post,group};
}
const lead={classId:'7b',teacherId:'ira',subject:'',periods:2,startsOn:today,endsOn:null,replaceId:null};
const subject={...lead,subject:'Science',periods:4};
const nextWeek='2026-12-14',priorDay='2026-12-13';

async function run() {
  const {sample,read,post,group}=preview();
  const initial=read(),other=preview();
  assert.equal(group('7b').classTeacherId,undefined);
  assert.throws(()=>read({workspaceId:'other'}));
  await assert.rejects(post('save',lead,{workspaceId:'other'}));
  await assert.rejects(post('save',{...lead,teacherId:'aditi'}));
  await assert.rejects(post('save',{...lead,startsOn:priorDay,endsOn:today}));
  await assert.rejects(post('save',{...lead,startsOn:'2026-12-06'}));
  await assert.rejects(post('save',{...subject,subject:'Robotics'}));
  assert.deepEqual(read(),initial);
  let refreshes=0;
  const unsubscribe=sample.subscribe(()=>refreshes++);
  const saved=await post('save',lead);
  assert.equal(refreshes,1);
  assert.equal(group('7b').classTeacherId,lead.teacherId);
  const assigned=saved.events[0].allocation;
  assert.equal(assigned.endsOn,'2027-03-31');
  assert.equal(assigned.periods,2);
  await assert.rejects(post('save',subject,{revision:initial.revision}));
  await assert.rejects(post('save',{...lead,teacherId:'teacher'}));
  await assert.rejects(post('save',{...subject,replaceId:assigned.id}));
  await assert.rejects(post('save',{...lead,replaceId:assigned.id,classId:'6a'}));
  assert.deepEqual(read(),saved);
  const school=createSampleSchool();
  school.classes=sample.allocationClasses();
  sample.syncTeacherAllocations(school);
  assert.equal(refreshes,1);
  assert.deepEqual(other.read(),initial);
  unsubscribe();
  console.log('PASS preview isolation, constraints, class permissions, active workload and revision checks');

  const swap={...lead,teacherId:'teacher',startsOn:nextWeek,periods:3,replaceId:assigned.id};
  const handover=await post('save',swap);
  assert.deepEqual(handover.events[0].previous,assigned);
  assert.equal(handover.allocations.find(item=>item.id===assigned.id).endsOn,priorDay);
  assert.equal(group('7b').classTeacherId,'ira');
  assert.equal(handover.events[0].action,'replaced');
  const future=handover.events[0].allocation;
  const changed=await post('save',{...swap,periods:4,replaceId:future.id});
  assert.equal(changed.allocations.filter(item=>item.classId==='7b'&&!item.subject).length,2);
  const cancelled=await post('end',{id:changed.events[0].allocation.id,effectiveOn:today});
  assert.equal(cancelled.events[0].action,'cancelled');
  assert.equal(cancelled.events[1].allocation.periods,4);
  assert.equal(cancelled.events[2].allocation.periods,3);
  assert.equal(group('7b').classTeacherId,'ira');
  const pending=await post('save',{...subject,startsOn:nextWeek});
  await assert.rejects(post('save',{...subject,endsOn:nextWeek}));
  assert.equal(group('7b').subjectTeachers.some(item=>item.subject==='Science'),false);
  const current=await post('save',{...subject,endsOn:priorDay});
  const id=current.events[0].allocation.id;
  await assert.rejects(post('end',{id,effectiveOn:nextWeek}));
  await post('save',{...subject,teacherId:'teacher'});
  const science=()=>group('7b').subjectTeachers.filter(item=>item.subject==='Science');
  assert.equal(science().length,2);
  await post('end',{id,effectiveOn:today});
  assert.deepEqual(science().map(item=>item.memberId),['teacher']);
  assert.ok(read().allocations.some(row=>row.id===pending.events[0].allocation.id));
  assert.equal(refreshes,1);
  console.log('PASS future handover, replacement, cancellation, date boundaries and co-teaching');

  const linked=preview();
  const roster=createSampleSchool();
  await linked.post('save',{...lead,startsOn:nextWeek});
  await linked.post('save',{...subject,startsOn:nextWeek});
  roster.classes.find(row=>row.id==='7b').classTeacherId='teacher';
  linked.sample.syncTeacherAllocations(roster);
  const temporary=linked.read().allocations.find(row=>row.teacherId==='teacher'&&row.classId==='7b'&&!row.subject);
  assert.equal(temporary.endsOn,priorDay);
  const academic=structuredClone(roster.academic);
  academic.subjectProfiles.find(item=>item.name==='Science').offerings=[];
  assert.match(linked.sample.academicConflict(academic),/teacher allocations/);
  roster.campuses[0].staffIds=['admin'];
  assert.equal(linked.sample.syncTeacherAllocations(roster),true);
  assert.equal(linked.group('6a').classTeacherId,undefined);
  assert.equal(linked.group('8a').classTeacherId,'teacher');
  assert.ok(linked.read().allocations.every(row=>row.classId==='8a'));
  assert.equal(linked.sample.academicConflict(academic),null);
  roster.classes=linked.sample.allocationClasses();
  assert.equal(linked.sample.syncTeacherAllocations(roster),false);
  console.log('PASS roster assignments respect future plans, subject eligibility and campus revocation');

  const history=preview();
  const legacy=createSampleSchool();
  legacy.classes.find(row=>row.id==='7b').classTeacherId='ira';
  history.sample.syncTeacherAllocations(legacy);
  const imported=history.read().events[0];
  assert.equal(imported.action,'assigned');
  assert.equal(imported.teacherName,'Ira Sen');
  legacy.members.find(row=>row.id==='ira').name='Ira Shah';
  history.sample.syncTeacherAllocations(legacy);
  const ended=await history.post('end',{id:imported.allocation.id,effectiveOn:today});
  assert.equal(ended.events[0].action,'ended');
  assert.equal(ended.events[0].allocation.endsOn,'2026-12-06');
  assert.equal(ended.events[0].teacherName,'Ira Shah');
  for (let i=0;i<16;i++) {
    const row=await history.post('save',lead);
    await history.post('end',{id:row.events[0].allocation.id,effectiveOn:today});
  }
  const page=history.read();
  assert.equal(page.events.length,30);
  assert.ok(page.hasMore);
  const previous=history.read({before:page.events.at(-1).id});
  assert.equal(previous.hasMore,false);
  assert.deepEqual(previous.events.find(item=>item.id===imported.id),imported);
  assert.deepEqual(other.read(),initial);
  console.log('PASS legacy roster changes, immutable names, history pagination and reset');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
