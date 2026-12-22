// Local regression for the first permission check after a scheduled teacher handover.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const ts=require('typescript');

function school(id,teacher,revision) {
  return {id,revision,configuration_hash:'snapshot-'+revision,configuration:{
    academic:{subjects:['Science','Maths']},
    members:['first','next','other'].map(id=>({id,status:'Active',role:'Teacher'})),
    campuses:[{id:'north',staffIds:['first','next']},{id:'south',staffIds:['other']}],
    classes:[{id:'6a',grade:'Grade 6',section:'A',campusId:'north',classTeacherId:teacher,
      subjectTeachers:[{memberId:teacher,subject:'Science'}],studentIds:['s1']}],
    students:[{id:'s1',name:id+' student'}],
  }};
}
const rows={a:school('a','first',1),b:school('b','first',1)};
const reads=[],refreshes=[];
let failure;
const admin={
  from(table) {
    assert.equal(table,'academyos_workspaces');
    return {select(){return this;},in(key,ids){
      assert.equal(key,'id');
      reads.push(ids);
      return {data:structuredClone(ids.map(id=>rows[id]).filter(Boolean)),error:null};
    }};
  },
  rpc(name,{p_workspace:id}) {
    assert.equal(name,'academyos_refresh_teacher_allocations');
    refreshes.push(id);
    if (failure) return {error:failure};
    if (rows[id]) rows[id]=school(id,'next',2);
    return {error:null};
  },
};
globalThis.fetch=()=>assert.fail('Allocation checks must stay local.');
const mocks={'server-only':{},'@/server/supabase/admin':{adminSupabase:()=>admin}};
require.extensions['.ts']=(mod,file)=>{
  const load=mod.require.bind(mod);
  mod.require=name=>mocks[name]??load(name.startsWith('@/')?join(__dirname,'../../src',name.slice(2)):name);
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,file);
};
const {readConfigurationFields,withConfigurations,withConfiguration}=require('../../src/server/tenancy/workspace-config.ts');
const {classesForMember}=require('../../src/features/school-setup/lib/classes.ts');
const {classStaffError}=require('../../src/features/school-setup/lib/class-staff.ts');
const {periodTeacherSubjects}=require('../../src/features/academics/lib/academic-timetable.ts');
const {homeworkScopes}=require('../../src/features/academics/lib/homework.ts');

function checkScope({configuration:state,id},current,other) {
  const [group]=classesForMember(state,current);
  assert.equal(group.role,'Class teacher');
  assert.equal(group.students[0].name,id+' student');
  assert.deepEqual(periodTeacherSubjects(state,'6a',current),['Science']);
  assert.deepEqual(homeworkScopes(state,current).map(item=>item.subject),['Science']);
  assert.deepEqual(classesForMember(state,other),[]);
  assert.deepEqual(periodTeacherSubjects(state,'6a',other),[]);
  assert.deepEqual(homeworkScopes(state,other),[]);
}

async function run() {
  const {data:fields}=await readConfigurationFields(data=>({data,error:null}));
  assert.ok(fields.includes('teacher_allocations_due_at'));
  const metadata=id=>({id,configuration_hash:'snapshot-1',revision:1,teacher_allocations_due_at:'2999-01-01T00:00:00Z'});
  const a=metadata('a'),b=metadata('b');
  const [first,second]=await withConfigurations([a,b]);
  checkScope(first,'first','next');
  checkScope(second,'first','next');
  await withConfigurations([a,b]);
  assert.deepEqual(reads,[['a','b']]);
  assert.deepEqual(refreshes,[]);

  const due={...a,teacher_allocations_due_at:'2000-01-01T00:00:00Z'};
  failure=new Error('Refresh unavailable');
  await assert.rejects(withConfiguration(due),/Refresh unavailable/);
  failure=null;
  const [now,unchanged,embedded]=await withConfigurations([due,b,{...due,configuration:first.configuration}]);
  assert.deepEqual(refreshes,['a','a']); // One failed request and one refresh for both links.
  assert.deepEqual(reads,[['a','b'],['a']]);
  assert.equal(now.revision,2);
  checkScope(now,'next','first');
  checkScope(embedded,'next','first');
  checkScope(unchanged,'first','next');
  delete rows.a;
  assert.equal(await withConfiguration(due),null);
  console.log('PASS cached permission handover, campus rosters, timetable, homework, school isolation and refresh failure');

  const previous=first.configuration;
  const assignment=patch=>({...previous,classes:[{...previous.classes[0],...patch}]});
  assert.equal(classStaffError(assignment({classTeacherId:'next'}),previous),null);
  assert.match(classStaffError(assignment({classTeacherId:'other'}),previous),/campus/);
  assert.match(classStaffError(assignment({subjectTeachers:[{memberId:'other',subject:'Maths'}]}),previous),/campus/);
  assert.match(classStaffError(assignment({campusId:'south'}),previous),/campus/);
  for (const patch of [{status:'Revoked'},{status:'Invited'},{role:'Principal'}]) {
    const state=assignment({classTeacherId:'next'});
    state.members=state.members.map(m=>m.id==='next'?{...m,...patch}:m);
    assert.match(classStaffError(state,previous),/active teachers/);
  }
  console.log('PASS class edits enforce active Teacher roles and campus scope');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
