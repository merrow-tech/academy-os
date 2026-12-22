// Exercise the actual setup write route with an in-memory owner session and workspace.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {NextRequest} = require('next/server');
const ts = require('typescript');

const origin = 'https://school.example.test';
const workspaceId = '00000000-0000-4000-8000-000000000001';
const user = {id:'owner',email:'owner@example.test',email_confirmed_at:'2026-01-01'};
let row, writes=0;
const admin = {
  from(table) {
    assert.equal(table,'academyos_workspaces');
    const where = {};
    let next;
    return {
      select(){return this;},
      eq(key,value){where[key]=value;return this;},
      update(value){next=value;return this;},
      maybeSingle(){
        assert.equal(where.id,workspaceId);
        assert.equal(where.owner_id,user.id);
        if (where.revision!==undefined && row.revision!==where.revision) return {data:null};
        if (next) {assert.equal(where.revision,row.revision); row={...row,...next}; writes++;}
        return {data:structuredClone(row)};
      },
    };
  },
};
const mocks = {
  'server-only':{},
  'next/headers':{cookies:()=>({get:()=>({value:workspaceId})})},
  '@/server/supabase/server':{serverSupabase:()=>({auth:{getUser:()=>({data:{user}})}})},
  '@/server/supabase/admin':{adminSupabase:()=>admin},
  '@/shared/lib/supabase/config':{liveSupabase:true},
  '@/features/admin/server/tenant-access':{tenantWriteCheck:()=>null},
  '@/server/auth/account-access':{},
};
require.extensions['.ts'] = (mod, file) => {
  const load = mod.require.bind(mod);
  mod.require = id=>mocks[id] ?? load(id.startsWith('@/')?join(__dirname,'../../src',id.slice(2)):id);
  const {outputText} = ts.transpileModule(readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  });
  mod._compile(outputText,file);
};
const {PATCH} = require('../../src/app/api/workspace/route.ts');
const {initialState} = require('../../src/features/school-setup/lib/model.ts');
const {sampleAcademic} = require('../../src/features/staff-shell/components/role-dashboard/sample-school.ts');
row = {id:workspaceId,revision:1,configuration:structuredClone(initialState)};
async function save(academic,status,revision=row.revision) {
  const response = await PATCH(new NextRequest(origin+'/api/workspace',{
    method:'PATCH',headers:{origin},body:JSON.stringify({workspaceId,revision,state:{...initialState,academic}}),
  }));
  const result = await response.json();
  assert.equal(response.status,status,JSON.stringify(result));
}
async function run() {
  await save(sampleAcademic,409);
  row.configuration.academic={...sampleAcademic,subjectProfiles:[]};
  await save(sampleAcademic,200);
  assert.deepEqual(row.configuration.academic,sampleAcademic);
  const [science,english]=sampleAcademic.subjectProfiles;
  const first=science.offerings[0];
  await save({...sampleAcademic,subjectProfiles:undefined},409);
  for (const subjectProfiles of [
    null,{},[null],[{...science,extra:true}],[science,science],[science,{...english,code:science.code}],
    ...['','x','_MATH','MATH#','SCI ','A'.repeat(21)].map(code=>[{...science,code}]),
    [{...science,name:'Missing subject'}],[{...science,offerings:[]}],[{...science,offerings:[first,first]}],
    ...[{rule:'other'},{language:'constructor'},{language:'fourth'},{grade:'Grade 12'},{grade:''},
      {theory:55},{theory:-1,practical:101},{theory:25.5,practical:74.5},{practical:'30'},{other:true}]
      .map(patch=>[{...science,offerings:[{...first,...patch}]}]),
  ]) await save({...sampleAcademic,subjectProfiles},400);
  assert.deepEqual(row.configuration.academic,sampleAcademic);
  console.log('PASS subject settings saved, malformed rules, duplicate codes and stale omissions rejected');
  await save(initialState.academic,409);
  await save(sampleAcademic,409,1);
  await save({...sampleAcademic,terms:[{...sampleAcademic.terms[0],start:'2026-06-31'}]},400);
  await save({...sampleAcademic,assessmentPeriods:null},400);
  await save({...sampleAcademic,terms:[]},400);
  await save({...sampleAcademic,week:[...sampleAcademic.week,'Sat']},400);
  await save({...sampleAcademic,campusExceptions:[{...sampleAcademic.campusExceptions[0],campusId:'other'}]},400);
  assert.equal(writes,1);
  await save({...sampleAcademic,terms:[],assessmentPeriods:[],campusExceptions:[],subjectProfiles:[]},409);
  await save({...sampleAcademic,name:'Unreviewed year'},409);
  await save({...sampleAcademic,holidays:[...sampleAcademic.holidays,{id:'x',date:'2026-09-14',name:'Unreviewed closure'}]},409);
  assert.deepEqual(row.configuration.academic,sampleAcademic);
  assert.equal(writes,1);
  console.log('PASS owner saves, malformed dates and references, stale and partial updates, calendar approval required');

  const prior={id:'p',name:'Autumn term',start:'2019-08-01',end:'2019-12-31'};
  const child={id:'test',name:'Finals',termId:'p',start:'2019-12-01',end:'2019-12-05'};
  const year={...initialState.academic,start:'2019-01-01',end:'2020-01-01',holidays:[],
    terms:[prior],assessmentPeriods:[child]};
  row.configuration.academic=year;
  const locked={...year,terms:[{...prior,lockedAt:'2020-01-01T00:00:00Z'}]};
  await save(locked,409);
  row.configuration.academic=locked;
  await save(year,409);
  await save({...locked,assessmentPeriods:[]},409);
  await save({...locked,holidays:[{id:'h',date:child.start,name:'Day off'}]},409);
  await save({...locked,week:['Mon']},409);
  await save({...locked,terms:[],assessmentPeriods:[]},409);
  await save({...locked,subjects:['Maths']},200);
  assert.equal(writes,2);
  console.log('PASS normal workspace saves cannot forge or clear locks, mutate locked children or drop protected dates');

  const calls=[];
  let authorized=true, suspended=false, dbError=null, read;
  const rpcAdmin={
    rpc(name,args) {
      calls.push({name,args});
      return {data:{revision:row.revision+1},error:dbError};
    },
    from(table) {
      read={table};
      return {
        select(){return this;},
        eq(key,value){read[key]=value;return this;},
        order(key,{ascending}){read.order={key,ascending};return this;},
        limit(n){read.n=n;return this;},
        lt(key,value){read.before=value;return this;},
        get data(){return Array.from({length:read.n},(_,i)=>({
          id:read.before-i-1,period_kind:'term',actor_name:'School owner',recorded_at:'2020-01-01T00:00:00Z',
          before_entry:prior,after_entry:locked.terms[0],action:'lock',actor_id:'private',reason:null,
        }));},
      };
    },
  };
  const {academicReply}=require('../../src/server/http/reply.ts');
  mocks['@/server/tenancy/academic-scope']={academicScope:(workspace,role)=>{
    assert.equal(workspace,workspaceId);
    assert.equal(role,'owner');
    return authorized?{admin:rpcAdmin,state:row.configuration,userId:user.id,revision:row.revision}:
      {failure:academicReply({error:'Ask the School Admin.'},403)};
  }};
  mocks['@/features/admin/server/tenant-access'].tenantWriteCheck=()=>suspended?{status:403,error:'Read only'}:null;
  const {POST,GET}=require('../../src/app/api/workspace/period-locks/route.ts');
  const route=origin+'/api/workspace/period-locks';
  const request={workspaceId,kind:'term',id:'p',action:'reopen',revision:row.revision,reason:'Correct dates'};
  const post=(patch={},source=origin)=>POST(new NextRequest(route,{
    method:'POST',headers:{origin:source},body:JSON.stringify({...request,...patch}),
  }));
  const get=query=>GET(new NextRequest(route+'?workspaceId='+workspaceId+query));
  assert.equal((await post({},'https://other.example.test')).status,403);
  assert.equal((await post({workspaceId:workspaceId.replace(/1$/,'2')})).status,403);
  authorized=false;
  assert.equal((await post()).status,403);
  assert.equal((await get('')).status,403);
  authorized=true;
  suspended=true;
  assert.equal((await post()).status,403);
  suspended=false;
  for (const reason of [null,{},'   ','x','y'.repeat(501)]) assert.equal((await post({reason})).status,400);
  assert.equal((await post({revision:1})).status,409);
  assert.equal((await post({action:'lock',reason:null})).status,409);
  assert.equal((await post({action:'lock',kind:'assessment',id:'test',reason:null})).status,409);
  assert.equal(calls.length,0);
  assert.equal((await post({reason:'  Correct\n dates   ',actor:'someone-else'})).status,200);
  assert.deepEqual(calls[0],{name:'academyos_change_period_lock',args:{
    p_workspace:workspaceId,p_owner:user.id,p_revision:row.revision,p_kind:'term',p_id:'p',p_action:'reopen',
    p_reason:'Correct  dates',
  }});
  row.configuration.academic=year;
  assert.equal((await post({action:'lock',reason:null})).status,200);
  assert.equal(calls[1].args.p_reason,null);
  dbError={code:'40001'};
  assert.equal((await post({action:'lock',reason:null})).status,409);
  assert.equal((await get('&before=invalid')).status,400);
  const history=await get('&before=100');
  assert.equal(history.headers.get('cache-control'),'private, no-store');
  const {events,next}=await history.json();
  assert.deepEqual(read,{table:'academyos_academic_period_events',workspace_id:workspaceId,
    order:{key:'id',ascending:false},before:100,n:26});
  assert.equal(events.length,25);
  assert.equal(next,75);
  assert.equal(events[0].actor,'School owner');
  assert.equal(events[0].actor_id,undefined);
  console.log('PASS owner-only lock changes, required reasons, revision guards and scoped history pagination');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
