// Run the actual calendar routes and membership resolver against isolated in-memory school data.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {NextRequest}=require('next/server');
const ts=require('typescript');

const origin='https://school.example.test',url=origin+'/api/workspace/academic-publications';
const workspaceId='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const account=id=>({id,email:id+'@example.test',email_confirmed_at:'2026-01-01'});
const owner=account('owner'),coordinator=account('coordinator'),teacher=account('teacher');
const members=[
  {id:'admin',email:owner.email,role:'School Admin',status:'Active'},
  {id:'lead',email:coordinator.email,role:'Academics',status:'Active'},
  {id:'staff',email:teacher.email,role:'Teacher',status:'Active'},
];
const school={
  school:{timezone:'Asia/Kolkata'},members,
  academic:{
    name:'2026–27',start:'2026-06-01',end:'2027-03-31',week:['Mon','Tue','Wed','Thu','Fri'],
    holidays:[{id:'h',name:'Rest day',date:'2026-09-17'}],
    terms:[{id:'t',name:'Term one',start:'2026-06-01',end:'2026-08-31',lockedAt:'2026-09-01T12:00:00Z'}],
    assessmentPeriods:[{id:'a',name:'Mid-year',termId:'t',start:'2026-07-15',end:'2026-07-20'}],
    campusExceptions:[{id:'s',name:'Staff training',campusId:'north',date:'2026-11-10',kind:'holiday'}],
    grades:['Grade 6'],subjects:['Maths','Science'],
    subjectProfiles:[{name:'Maths',offerings:[{grade:'Grade 6',rule:'compulsory'}]},
      {name:'Science',offerings:[{grade:'Grade 6',rule:'elective'}]}],
  },
  campuses:[{id:'north',name:'Main campus',staffIds:['staff'],studentIds:['private']}],
  classes:[{id:'6a',grade:'Grade 6',section:'A',campusId:'north',studentIds:['private']}],
};
const revision=19,workspace={id:workspaceId,owner_id:owner.id,revision,configuration:school};
const invitations=[coordinator,teacher].map((p,i)=>({
  workspace_id:workspaceId,workspace,member_id:members[i+1].id,email:p.email,user_id:p.id,status:'accepted',
}));
const calls=[];
let user=null,blocked=false,dbError=null,snapshot;
const admin={
  from(table) {
    let rows={academyos_workspaces:[workspace],academyos_invitations:invitations}[table];
    return {
      select(){return this;},
      order(){return this;},
      eq(key,value){rows=rows.filter(row=>row[key]===value);return this;},
      maybeSingle(){return {data:rows[0]??null};},
      get data(){return rows;},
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
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,file);
};
const {GET,POST}=require('../../src/app/api/workspace/academic-publications/route.ts');
const {yearCalendar,suggestedNextYear,cloneCalendar,publicationError,publicationGaps}=
  require('../../src/features/school-setup/lib/academic-publications.ts');
const current=yearCalendar(school.academic),today='2026-09-30';
const calendar=cloneCalendar(current,'2027–28','2027-06-01','2028-03-31');
const assignments=['','Maths'].map(subject=>({classId:'6a',teacherId:'staff',subject,startsOn:today,endsOn:current.end}));
snapshot={current,future:null,draft:null,revision,today,events:[],hasMore:false,allocations:assignments,canActivate:false};
const save={workspaceId,access:'owner',revision,action:'save',values:{version:0,calendar}};
const approval={access:'coordinator',action:'approve',values:{version:2}};
const get=(query={})=>GET(new NextRequest(url+'?'+new URLSearchParams({workspaceId,access:'owner',...query})));
const post=(patch={},source=origin)=>POST(new NextRequest(url,{
  method:'POST',headers:{origin:source},body:JSON.stringify({...save,...patch}),
}));
async function expect(request,status) {
  const response=await request,body=await response.json();
  assert.equal(response.status,status,JSON.stringify(body));
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  return body;
}
function check(action,values={}) {
  assert.deepEqual(calls.pop(),{name:'academyos_academic_publications',p_workspace:workspaceId,p_revision:revision,
    p_actor:user.id,p_member:user===owner?null:'lead',p_action:action,p_values:values});
}

function cloning() {
  assert.deepEqual(suggestedNextYear(current),{name:'2027–28',start:'2027-06-01',end:'2028-03-31'});
  assert.equal(calendar.terms[0].lockedAt,undefined);
  assert.notEqual(calendar.terms[0].id,current.terms[0].id);
  assert.equal(calendar.assessmentPeriods[0].termId,calendar.terms[0].id);
  assert.equal(calendar.campusExceptions[0].date,'2027-11-10');
  assert.equal(calendar.holidays[0].date,'2027-09-17');
  assert.equal(publicationError(calendar,current,school.campuses,null),null);
  assert.equal(current.grades,undefined);
  assert.ok(current.terms[0].lockedAt);
  const leap={...calendar,holidays:[{id:'x',name:'Holiday',date:'2028-02-29'}]};
  assert.equal(cloneCalendar(leap,'2028–29','2028-06-01','2029-03-31').holidays[0].date,'2029-02-28');
  assert.equal(cloneCalendar(current,'2027–28','2027-06-03','2028-04-02').terms[0].start,'2027-06-03');
  assert.ok(publicationError({...current,end:calendar.start},current,school.campuses,calendar));
  const gaps=allocations=>publicationGaps(school,calendar,today,allocations);
  assert.deepEqual(publicationGaps(school,current,today,assignments),[]);
  assert.deepEqual(gaps(assignments),[{className:'Grade 6 A',campus:'Main campus',missing:['Class teacher','Maths']}]);
  const next=assignments.map(a=>({...a,startsOn:calendar.start,endsOn:calendar.start}));
  assert.deepEqual(gaps(next),[]);
  assert.deepEqual(gaps([next[0]])[0].missing,['Maths']);
  assert.deepEqual(gaps([next[1]])[0].missing,['Class teacher']);
  assert.deepEqual(gaps(next.map(a=>({...a,teacherId:'outside'}))),gaps([]));
  assert.deepEqual(publicationGaps({...school,academic:{...school.academic,subjectProfiles:[]}},current,today,[])[0].missing,
    ['Class teacher','Subject teacher']);
  assert.deepEqual(publicationGaps(school,current,calendar.start,[]),[]);
  console.log('PASS date shifting, leap days, fresh linked IDs, no inherited locks and effective campus staffing gaps');
}

async function access() {
  await expect(get(),401);
  user={...owner,email_confirmed_at:null};
  await expect(post(),401);
  user=owner;
  await expect(post({},'https://example.org'),403);
  await expect(post({revision:revision-1}),409);
  await expect(post({workspaceId:other}),403);
  await expect(post(approval),403);
  await expect(post({...approval,access:'owner'}),403);
  user=teacher;
  await expect(post(approval),403);
  await expect(get({access:'coordinator'}),403);
  user=coordinator;
  await expect(get(),403);
  await expect(get({access:'coordinator',workspaceId:other}),403);
  await expect(post({access:'coordinator',action:'publish',values:{version:2}}),403);
  invitations[0].status='pending';
  await expect(post(approval),403);
  invitations[0].status='accepted';
  members[1].status='Revoked';
  await expect(post(approval),403);
  members[1].status='Active';
  workspace.owner_id=coordinator.id;
  await expect(post(approval),403);
  workspace.owner_id=owner.id;
  assert.equal(calls.length,0);
  console.log('PASS school scope, verified active Academics account, accepted invitation and separation of reviewer duties');
}

async function validation() {
  user=owner;
  await expect(POST(new NextRequest(url,{method:'POST',headers:{origin},body:'{'})),400);
  for (const before of ['','0','-1','2.5','1e3','2147483648']) await expect(get({before}),400);
  for (const patch of [{action:'read'},{action:'approve',values:{version:0}},{access:'teacher'},
    {values:null},{revision:'19'},{values:{version:-1}},{action:'submit'},{action:'activate',values:{version:1}},
    {action:'return',values:{version:1,comment:' '}},{action:'approve',values:{version:1,comment:'x'.repeat(501)}}])
    await expect(post(patch),400);
  for (const plan of [null,{}, {...calendar,name:' '},{...calendar,name:current.name},{...calendar,start:'2027-02-29'},
    {...calendar,holidays:[null]},{...calendar,week:[]},{...calendar,week:['Mon','Mon']},
    {...calendar,assessmentPeriods:[{...calendar.assessmentPeriods[0],termId:'missing'}]},
    {...calendar,campusExceptions:[{...calendar.campusExceptions[0],campusId:'elsewhere'}]},
    {...calendar,terms:[{...calendar.terms[0],lockedAt:'forged'}]},
    {...current,terms:[{...current.terms[0],name:'Rename a locked term'}]},
    {...current,holidays:[{id:'x',name:'Inside locked term',date:'2026-06-01'}]}])
    await expect(post({values:{version:0,calendar:plan}}),400);
  assert.equal(calls.length,0);
  console.log('PASS validation of calendar dates, existing locks, campus exceptions, versions and review comments');
}

async function actions() {
  for (const [action,values] of Object.entries({
    save:save.values,submit:{version:1},discard:{version:1},approve:{version:2},
    return:{version:2,comment:'Correct dates'},publish:{version:3},activate:{version:0},
  })) {
    const reviewing=action==='approve'||action==='return',access=reviewing?'coordinator':'owner';
    user=reviewing?coordinator:owner;
    blocked=true;
    assert.equal((await expect(post({action,access,values}),403)).code,'WORKSPACE_SUSPENDED');
    assert.equal(calls.length,0);
    const body=await expect(get({access,before:'5'}),200);
    check('read',{before:5});
    assert.deepEqual(body.campuses,[{id:'north',name:'Main campus'}]);
    assert.deepEqual(body.gaps,[]);
    assert.equal(body.allocations,undefined);
    blocked=false;
    const raw={...values,actor:'forged',comment:action==='return'?'  Correct\ndates  ':'',calendar:{...calendar,grades:['fake']}};
    await expect(post({action,access,values:raw,memberId:'admin'}),200);
    check(action,values);
  }
  console.log('PASS role actions, tenant restrictions, private history, campus summaries and trusted RPC inputs');
  for (const [code,status] of [['22023',400],['40001',409],['P0001',409],['42501',403],['23505',409],['PGRST202',503],['unknown',503]]) {
    dbError={code,message:'Review the calendar.'};
    await expect(post(),status);
    check('save',save.values);
  }
  console.log('PASS storage errors, stale calendars, conflicts and permission failures');
}
async function run() {
  cloning();
  await access();
  await validation();
  await actions();
}
run().catch(error=>{console.error(error);process.exitCode=1;});
