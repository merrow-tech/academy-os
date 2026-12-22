// Exercise the Next handlers and real owner checks with an in-memory database adapter.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {NextRequest}=require('next/server');
const ts=require('typescript');

const origin='https://school.example.test',url=origin+'/api/workspace/teacher-allocations';
const workspaceId='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const owner={id:'owner',email:'admin@example.test',email_confirmed_at:'2026-01-01'};
const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
const state={
  school:{timezone:'UTC'},
  academic:{start:day(-30),end:day(30),subjects:['English','Science'],
    subjectProfiles:[{name:'English',offerings:[{grade:'Grade 7'}]}]},
  classes:[{id:'6a',campusId:'main',grade:'Grade 6'},{id:'8a',campusId:'north',grade:'Grade 8'}],
  campuses:[{id:'main',staffIds:['staff','pending','office','former'],inChargeId:'lead'},
    {id:'north',staffIds:['another']}],
  members:[
    {id:'staff',role:'Teacher',status:'Active'},
    {id:'pending',role:'Teacher',status:'Invited'},
    {id:'former',role:'Teacher',status:'Revoked'},
    {id:'office',role:'Front office',status:'Active'},
    {id:'lead',role:'Principal',status:'Active'},
    {id:'another',role:'Teacher',status:'Active'},
  ],
  roleAssignments:[{memberId:'lead',userId:'principal',roles:['Teacher']}],
};
const revision=19,workspace={id:workspaceId,owner_id:owner.id,revision,configuration:state};
const snapshot={revision,today:day(0),allocations:[],events:[],hasMore:false};
const calls=[];
let user=null,blocked=false,dbError=null;
const admin={
  from(table) {
    assert.equal(table,'academyos_workspaces');
    let rows=[workspace];
    return {
      select(){return this;},
      eq(key,value){rows=rows.filter(row=>row[key]===value);return this;},
      maybeSingle(){return {data:rows[0]??null};},
    };
  },
  rpc(name,args) {
    calls.push({name,...args});
    return {data:snapshot,error:dbError};
  },
};
const mocks={
  'server-only':{},
  '@/server/supabase/server':{serverSupabase:()=>({auth:{getUser:()=>({data:{user}})}})},
  '@/server/supabase/admin':{adminSupabase:()=>admin},
  '@/features/admin/server/tenant-access':{tenantWriteCheck:id=>{
    assert.equal(id,workspaceId);
    return blocked?{error:'Read only',code:'WORKSPACE_SUSPENDED',status:403}:null;
  }},
};
globalThis.fetch=()=>assert.fail('Tests must stay local.');
require.extensions['.ts']=(mod,file)=>{
  const load=mod.require.bind(mod);
  mod.require=name=>mocks[name]??load(name.startsWith('@/')?join(__dirname,'../../src',name.slice(2)):name);
  const {outputText}=ts.transpileModule(readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  });
  mod._compile(outputText,file);
};

const {GET,POST}=require('../../src/app/api/workspace/teacher-allocations/route.ts');
const {eligibleTeachers}=require('../../src/features/school-setup/lib/teacher-allocations.ts');
const values={classId:'6a',teacherId:'staff',subject:'Science',periods:6,startsOn:day(1),endsOn:day(15),replaceId:null};
const end={action:'end',values:{id:'00000000-0000-4000-8000-000000000003',effectiveOn:day(5)}};
const get=(query={})=>GET(new NextRequest(url+'?'+new URLSearchParams({workspaceId,...query})));
const post=(patch={},source=origin)=>POST(new NextRequest(url,{
  method:'POST',headers:{origin:source},body:JSON.stringify({workspaceId,revision,action:'save',values,...patch}),
}));
async function expect(request,status) {
  const response=await request,body=await response.json();
  assert.equal(response.status,status,JSON.stringify(body));
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  return body;
}
function check(action,payload={}) {
  assert.deepEqual(calls.shift(),{name:'academyos_teacher_allocations',p_workspace:workspaceId,p_revision:revision,
    p_actor:owner.id,p_action:action,p_values:payload});
  assert.equal(calls.length,0);
}

async function run() {
  await expect(get(),401);
  user={...owner,email_confirmed_at:null};
  await expect(post(),401);
  user={...owner,id:'principal'};
  await expect(get(),403);
  await expect(post({access:'owner',actor:owner.id}),403);
  user=owner;
  await expect(post({},'https://other.example.test'),403);
  await expect(get({workspaceId:other}),403);
  await expect(post({workspaceId:other}),403);
  await expect(post({revision:revision-1}),409);
  blocked=true;
  assert.equal((await expect(post(),403)).code,'WORKSPACE_SUSPENDED');
  await expect(post(end),403);
  assert.equal(calls.length,0);
  assert.deepEqual(await expect(get(),200),snapshot);
  check('read');
  await expect(get({before:'36'}),200);
  check('read',{before:36});
  blocked=false;
  console.log('PASS verified admin, school isolation, same origin, stale revisions, lifecycle and private history');

  for (const before of ['','0','-1','1e2','1.2','9007199254740992']) await expect(get({before}),400);
  for (const patch of [{workspaceId:'bad'},{revision:-1},{revision:null},{revision:4.5},{action:'read'},
    {action:'delete'},{action:'end'},{...end,values:{...end.values,effectiveOn:day(-1)}},
    {...end,values:{...end.values,id:'wrong'}},{values:null}]) await expect(post(patch),400);
  for (const patch of [{classId:'missing'},{classId:'8a'},{teacherId:'staff '},{subject:'English'},
    {subject:'Science\n'},{subject:null},{replaceId:'unknown'},{startsOn:'2026-02-30'},{startsOn:day(-1)},
    {startsOn:day(31),endsOn:null},{endsOn:day(31)},{endsOn:day(0)},
    ...['pending','former','office','another','missing'].map(teacherId=>({teacherId})),
    ...[-1,1.5,101,'2',null].map(periods=>({periods}))]) await expect(post({values:{...values,...patch}}),400);
  assert.deepEqual(eligibleTeachers(state,state.classes[0]).map(person=>person.id),['staff','lead']);
  assert.deepEqual(eligibleTeachers(state,{}),[]);
  assert.equal(calls.length,0);
  console.log('PASS dates, workloads, teacher eligibility, roster, campus and grade validation');

  for (const payload of [values,{...values,teacherId:'lead',subject:'',periods:0,endsOn:null},
    {...values,periods:100,replaceId:end.values.id,endsOn:values.startsOn}]) {
    await expect(post({actor:'other',values:{...payload,actor:'other',revision:4000}}),200);
    check('save',payload);
  }
  await expect(post(end),200);
  check('end',end.values);
  for (const [code,status] of [['22023',400],['40001',409],['P0001',409],['42501',403],['23505',409],['23P01',409],['PGRST202',503],['unknown',503]]) {
    const actionable=code==='22023'||code==='40001'||code==='P0001';
    dbError={code,message:actionable?'Review the assignment.':'Internal database details'};
    const body=await expect(post(),status);
    if (actionable) assert.equal(body.error,dbError.message);
    else assert.doesNotMatch(body.error,/Internal database details/);
    check('save',values);
  }
  console.log('PASS save, handover, end, trusted actor, overlap conflicts and storage failures');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
