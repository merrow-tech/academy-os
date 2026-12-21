// Exercise the same in-memory request and read methods used by the role previews.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const ts=require('typescript');
globalThis.fetch=()=>assert.fail('A sample request must stay local.');
require.extensions['.ts']=(mod,file)=>{
  const load=mod.require.bind(mod);
  mod.require=name=>load(name.startsWith('@/')?join(__dirname,'../../src',name.slice(2)):name);
  const {outputText}=ts.transpileModule(readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  });
  mod._compile(outputText,file);
};

const {groupEligibility,groupEndpoint,groupSubjects}=require('../../src/features/school-setup/lib/academic-groups.ts');
const {sampleAcademic,sampleWorkspace:workspaceId}=require('../../src/features/staff-shell/components/role-dashboard/sample-school.ts');
const {createSampleAcademicSource}=require('../../src/features/staff-shell/components/role-dashboard/sample-registers.ts');
const url=(query={})=>groupEndpoint+'?'+new URLSearchParams({workspaceId,access:'owner',...query});
function preview() {
  const sample=createSampleAcademicSource();
  const read=query=>sample.read(url(query));
  const post=(action,values,access='owner')=>sample.request(groupEndpoint,{
    method:'POST',body:JSON.stringify({workspaceId,access,action,values:{campusId:'c1',...values}}),
  });
  const group=id=>read().groups.find(item=>item.id===id);
  const history=(id,query)=>read({campusId:'c1',id,...query});
  return {sample,read,post,group,history};
}

async function reviewSubjects() {
  const {sample,read,post,group,history}=preview();
  const main=read();
  const english=main.groups.find(item=>item.kind==='elective');
  const maths=main.groups.find(item=>item.kind==='composite');
  const choices=groupSubjects(main,'elective');
  assert.ok(choices.includes('English') && choices.includes('Mathematics') && !choices.includes('Science'));
  assert.ok(groupSubjects(main,'composite').includes('Science'));
  await assert.rejects(post('update',{...english,subject:'Science',studentIds:[]}),/elective/);
  assert.ok(main.students.every(person=>person.grade && person.className.startsWith(person.grade)));
  const offering=(grade,rule)=>({grade,rule,language:'none',theory:50,practical:50});
  const replace=(name,offerings)=>({...sampleAcademic,subjectProfiles:[
    ...sampleAcademic.subjectProfiles.filter(item=>item.name!==name),{name,code:'TEST',offerings},
  ]});
  const blocked=replace('English',[offering('Grade 7','elective'),offering('Grade 8','compulsory')]);
  assert.match(sample.academicConflict(blocked),/Creative writing/);
  assert.match(sample.academicConflict(replace('Mathematics',[offering('Grade 6','compulsory')])),/Maths workshop/);
  sample.syncAcademic(blocked);
  assert.deepEqual(read(),main);

  const mixed=replace('Science',[offering('Grade 6','compulsory'),offering('Grade 7','elective')]);
  assert.equal(sample.academicConflict(mixed),null);
  const version=sample.version();
  sample.syncAcademic(mixed);
  sample.syncAcademic(structuredClone(mixed));
  assert.equal(sample.version(),version+1);
  const next={...english,subject:'Science',studentIds:['s1','s2']};
  const rules=groupEligibility(read(),next);
  assert.match(rules.unavailable.get('s1'),/elective in Grade 6/);
  assert.ok(!rules.unavailable.has('s2'));
  await assert.rejects(post('update',next),/Grade 6/);
  const north=read({campusId:'c2'}),circle=north.groups.find(item=>item.kind==='composite');
  await assert.rejects(post('update',{...circle,campusId:'c2',subject:'Science'}),/Grade 8/);
  await post('update',{...maths,subject:'Science'});
  await post('update',{...next,studentIds:['s2']});
  await post('update',{...group(english.id),studentIds:[]});
  assert.match(sample.academicConflict(sampleAcademic),/Creative writing/);

  const removed={...mixed,subjects:mixed.subjects.filter(name=>name!=='Science'),subjectProfiles:[]};
  sample.syncAcademic(removed);
  assert.ok(group(english.id).archived&&group(maths.id).archived);
  assert.equal(history(maths.id).events[0].action,'sync');
  assert.ok(read().groups.filter(item=>item.kind==='house').every(item=>!item.archived));
  const legacy={...main,subjectProfiles:undefined};
  assert.deepEqual(groupSubjects(legacy,'elective'),legacy.subjects);
  assert.equal(groupEligibility(legacy,next).unavailable.size,0);
  console.log('PASS grade eligibility, mixed offerings, legacy subjects and academic year preview sync');
}

async function run() {
  const {sample,read,post,group,history}=preview();
  const main=read(),north=await sample.request(url({access:'principal',campusId:'c2'}));
  const composite=main.groups.find(item=>item.kind==='composite');
  const elective=main.groups.find(item=>item.kind==='elective');
  const houses=main.groups.filter(item=>item.kind==='house');
  const empty=houses.find(item=>item.capacity===null),occupied=houses.find(item=>item.studentIds.length);
  assert.equal(main.campusId,'c1');
  assert.ok(north.groups.some(item=>item.kind==='composite'));
  assert.ok(north.students.every(student=>!main.students.some(item=>item.id===student.id)));
  for (const item of [composite,elective]) {
    const sections=main.students.filter(student=>item.studentIds.includes(student.id)).map(student=>student.classId);
    assert.ok(new Set(sections).size>=2);
  }
  assert.throws(()=>read({access:'teacher'}));
  assert.throws(()=>read({workspaceId:'other'}));
  assert.throws(()=>read({campusId:'c2',id:elective.id}));
  assert.throws(()=>history(elective.id,{before:'0'}));
  await assert.rejects(post('update',{...composite,teacherIds:['aditi']}),/campus/);
  await assert.rejects(post('update',{...elective,capacity:1}),/capacity/);
  await assert.rejects(post('update',{...composite,studentIds:[north.students[0].id]}),/campus/);
  await assert.rejects(post('update',{...empty,capacity:3,studentIds:occupied.studentIds}),/Remove/);
  await assert.rejects(post('archive',occupied));
  assert.equal(sample.version(),0);

  let updates=0;
  const unsubscribe=sample.subscribe(()=>updates++);
  const student=main.students.find(person=>!occupied.studentIds.includes(person.id));
  assert.deepEqual(await post('update',{...empty,capacity:2,studentIds:[student.id]},'office'),{saved:true});
  unsubscribe();
  assert.equal(updates,1);
  assert.equal(history(empty.id).events[0].before.capacity,null);
  assert.deepEqual(group(empty.id).studentIds,[student.id]);
  await assert.rejects(post('update',{...empty,capacity:4}),/changed/);

  const replacement={...elective,id:'731bda96-1b05-4000-8000-000000000001',revision:0,name:'Poetry'};
  await assert.rejects(post('create',replacement),/Remove/);
  await post('archive',elective,'principal');
  const archived=group(elective.id);
  assert.ok(archived.archived && !archived.teacherIds.length && !archived.studentIds.length);
  const [archive,creation]=history(elective.id).events;
  assert.equal(archive.action,'archive');
  assert.ok(archive.actor && Number.isFinite(Date.parse(archive.recordedAt)));
  assert.deepEqual(archive.before,creation.after);
  assert.deepEqual(archive.removed.students,creation.added.students);
  assert.deepEqual(archive.added,{students:[],teachers:[]});
  assert.ok(archive.before.students.some(label=>label.includes('Grade 6 B')));
  await post('create',replacement);
  const current=()=>group(replacement.id);
  await post('update',{...current(),studentIds:current().studentIds.reverse()});
  assert.equal(current().revision,1);
  for (let capacity=3;capacity<=27;capacity++) await post('update',{...current(),capacity});
  const first=history(replacement.id),last=history(replacement.id,{before:first.next});
  assert.equal(first.events.length,25);
  assert.equal(first.next,first.events.at(-1).id);
  assert.equal(first.events[0].after.capacity,27);
  assert.deepEqual(last.events.map(event=>event.action),['create']);
  assert.equal(last.next,null);
  assert.deepEqual(read().students,main.students);
  assert.deepEqual(read({campusId:'c2'}),north);
  assert.deepEqual(createSampleAcademicSource().read(url()),main);
  console.log('PASS academic group previews, assignment rules, campus isolation, archives and paged change history');
  await reviewSubjects();
}

run().catch(error=>{console.error(error);process.exitCode=1;});
