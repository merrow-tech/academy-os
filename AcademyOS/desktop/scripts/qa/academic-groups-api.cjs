// Run locally with Node. Use the real route, parser and academicScope against in-memory school records.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {NextRequest} = require('next/server');
const ts = require('typescript');

const origin='https://school.example.test', url=origin+'/api/workspace/academic-groups';
const workspaceId='00000000-0000-4000-8000-000000000001', id='00000000-0000-4000-8000-000000000002';
const account=id=>({id,email:id+'@example.test',email_confirmed_at:'2026-01-01'});
const owner=account('owner'), principal=account('head'), office=account('clerk');
const members=[
  {id:'m1',email:principal.email,role:'Principal',status:'Active'},
  {id:'m2',email:office.email,role:'Front office',status:'Active'},
];
const campuses=[{id:'north',inChargeId:'m1',staffIds:['m2']},{id:'south'}];
const subjectProfiles=[{name:'Art',code:'ART',offerings:[
  {grade:'Grade 6',rule:'elective',language:'none',theory:40,practical:60},
]}];
const student={id:'s1',name:'Anika Shah',classId:'c6',className:'Grade 6 A'};
const roster={campusId:'north',groups:[{id}],students:[student],subjects:['Art']};
const workspace={id:workspaceId,owner_id:owner.id,revision:12,configuration:{
  members,campuses,school:{timezone:'UTC'},academic:{name:'2026',start:'2026-01-01',end:'2026-12-31',subjects:['Art'],subjectProfiles},
  classes:[
    {id:'c6',campusId:'north',grade:'Grade 6',section:'A',studentIds:['s1']},
    {id:'c7',campusId:'south',grade:'Grade 7',section:'B',studentIds:['s2']},
  ],
  students:[{id:'s1',grade:'Grade 5'},{id:'s2',grade:'Grade 7'}],
}};
const invitations=[principal,office].map((person,i)=>({
  workspace_id:workspaceId,workspace,member_id:members[i].id,email:person.email,user_id:person.id,status:'accepted',
}));
const calls=[];
let user=null, blocked=false, dbError=null;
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
    if (name==='academyos_read_house_points') return {data:{houses:[{id,name:'Red'}]}};
    if (name==='academyos_write_house_points') {
      calls.push(args);
      return {error:null};
    }
    assert.equal(name,'academyos_academic_groups');
    calls.push(args);
    const data=args.p_action==='history' ? {events:[{id:9}],next:9}
      : args.p_action==='read' ? roster : {saved:true};
    return {data,error:dbError};
  },
};
const mocks={
  'server-only':{},
  '@/server/supabase/server':{serverSupabase:()=>({auth:{getUser:()=>({data:{user}})}})},
  '@/server/supabase/admin':{adminSupabase:()=>admin},
  '@/features/admin/server/tenant-access':{tenantWriteCheck:school=>{
    assert.equal(school,workspaceId);
    return blocked ? {error:'Read only',code:'WORKSPACE_SUSPENDED',status:403} : null;
  }},
};
require.extensions['.ts']=(mod,file)=>{
  const load=mod.require.bind(mod);
  mod.require=name=>mocks[name]??load(name.startsWith('@/')?join(__dirname,'../../src',name.slice(2)):name);
  const {outputText}=ts.transpileModule(readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  });
  mod._compile(outputText,file);
};
const {GET,POST}=require('../../src/app/api/workspace/academic-groups/route.ts');
const houses=require('../../src/app/api/workspace/houses/route.ts');
const values={id,campusId:'north',kind:'elective',revision:0,name:'Studio',subject:'Art',capacity:12,
  teacherIds:['t1'],studentIds:['s1','s2']};
const create={workspaceId,access:'owner',action:'create',values};
const get=(query={})=>GET(new NextRequest(url+'?'+new URLSearchParams({workspaceId,access:'owner',...query})));
const post=(patch={},source=origin)=>POST(new NextRequest(url,{
  method:'POST',headers:{origin:source},body:JSON.stringify({...create,...patch}),
}));
async function expect(request,status) {
  const response=await request;
  const body=await response.json();
  assert.equal(response.status,status,JSON.stringify(body));
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  return body;
}

async function run() {
  await expect(get(),401);
  user={...owner,email_confirmed_at:null};
  await expect(post(),401);
  user=owner;
  await expect(post({},'https://other.example.test'),403);
  await expect(POST(new NextRequest(url,{method:'POST',headers:{origin},body:'{'})),400);
  await expect(get({workspaceId:id}),403);
  await expect(post({workspaceId:id}),403);
  for (const query of [{workspaceId:'bad'},{access:'staff'},{campusId:' '},{id},{before:2},
    {id:'bad',campusId:'north'},...[0,-1,'1.2','1e3','9007199254740992'].map(before=>({id,campusId:'north',before}))])
    await expect(get(query),400);
  const house={...values,kind:'house',name:'Red',subject:''};
  for (const patch of [{access:'teacher'},{action:'history'},{action:'update'},{values:null},
    {values:house},{action:'archive',values:{...house,revision:1}},
    ...[{id:'bad'},{capacity:1.5},{capacity:1},{kind:'other'},{teacherIds:null},{studentIds:['s1','s1']}]
      .map(change=>({values:{...values,...change}}))])
    await expect(post(patch),400);
  blocked=true;
  assert.equal((await expect(post(),403)).code,'WORKSPACE_SUSPENDED');
  assert.equal(calls.length,0);
  const expectedRoster={...roster,students:[{...student,grade:'Grade 6'}],subjectProfiles};
  assert.deepEqual(await expect(get(),200),expectedRoster);
  assert.deepEqual(calls.pop(),{p_workspace:workspaceId,p_revision:12,p_actor:owner.id,p_member:null,
    p_action:'read',p_values:{}});
  blocked=false;
  assert.deepEqual(await expect(post({revision:1,actor:'other',memberId:'m2',
    values:{...values,name:'  Studio  ',archived:true}}),200),{saved:true});
  assert.deepEqual(calls.pop(),{p_workspace:workspaceId,p_revision:12,p_actor:owner.id,p_member:null,
    p_action:'create',p_values:values});
  console.log('PASS verified owner, private replies, school selection, origin, validation and tenant write controls');

  const houseUrl=origin+'/api/workspace/houses';
  const changeHouse=action=>houses.POST(new NextRequest(houseUrl,{
    method:'POST',headers:{origin},body:JSON.stringify({workspaceId,id,action,campusId:'north',name:'Red',revision:1}),
  }));
  blocked=true;
  const setup=await expect(houses.GET(new NextRequest(houseUrl+'?view=setup&workspaceId='+workspaceId)),200);
  assert.deepEqual(setup.houses,[{id,name:'Red'}]);
  for (const action of ['create_house','rename_house','archive_house','restore_house'])
    assert.deepEqual(await expect(changeHouse(action),403),{error:'Read only',code:'WORKSPACE_SUSPENDED'});
  assert.equal(calls.length,0);
  blocked=false;
  assert.deepEqual(await expect(changeHouse('archive_house'),200),{saved:true});
  assert.equal(calls.pop().p_action,'archive_house');
  console.log('PASS read-only house setup allows reads and blocks owner changes before the write RPC');

  user=principal;
  await expect(get(),403);
  await expect(post({access:'office'}),403);
  await expect(get({access:'principal',campusId:'south'}),403);
  await expect(get({access:'principal',campusId:'south',id}),403);
  await expect(post({access:'principal',values:{...values,campusId:'south'}}),403);
  invitations[0].status='pending';
  await expect(get({access:'principal'}),403);
  invitations[0].status='accepted';
  members[0].status='Revoked';
  await expect(get({access:'principal'}),403);
  members[0].status='Active';
  assert.equal(calls.length,0);
  assert.deepEqual(await expect(get({access:'principal'}),200),expectedRoster);
  const head={p_workspace:workspaceId,p_revision:12,p_actor:principal.id,p_member:'m1'};
  assert.deepEqual(calls.pop(),{...head,p_action:'read',p_values:{}});
  const history={campusId:'north',id,before:10};
  assert.deepEqual(await expect(get({access:'principal',...history}),200),{events:[{id:9}],next:9});
  assert.deepEqual(calls.pop(),{...head,p_action:'history',p_values:history});
  const update={...values,revision:3};
  await expect(post({access:'principal',action:'update',values:update}),200);
  assert.deepEqual(calls.pop(),{...head,p_action:'update',p_values:update});

  user=office;
  campuses[0].staffIds=[];
  await expect(get({access:'office'}),403);
  await expect(post({access:'office'}),403);
  campuses[0].staffIds=['m2'];
  const archive={id,campusId:'north',kind:'elective',revision:4};
  await expect(post({access:'office',action:'archive',values:{...archive,campusId:'south'}}),403);
  assert.equal(calls.length,0);
  const clerk={p_workspace:workspaceId,p_revision:12,p_actor:office.id,p_member:'m2'};
  delete workspace.configuration.academic.subjectProfiles;
  assert.deepEqual(await expect(get({access:'office',campusId:'north'}),200),{...expectedRoster,subjectProfiles:[]});
  workspace.configuration.academic.subjectProfiles=subjectProfiles;
  assert.deepEqual(calls.pop(),{...clerk,p_action:'read',p_values:{campusId:'north'}});
  await expect(post({access:'office',action:'update',values:house}),200);
  assert.deepEqual(calls.pop(),{...clerk,p_action:'update',p_values:house});
  await expect(post({access:'office',action:'archive',values:archive}),200);
  assert.deepEqual(calls.pop(),{...clerk,p_action:'archive',p_values:archive});
  console.log('PASS active Principal and Front office assignments, campus checks, paged history, update and archive');

  for (const [code,status] of [['22023',400],['40001',409],['42501',403],['23505',409],['PGRST202',503],['unknown',503]]) {
    const actionable=code==='22023'||code==='40001';
    dbError={code,message:actionable?'Reload this group.':'Internal database details'};
    const body=await expect(post({access:'office'}),status);
    if (actionable) assert.equal(body.error,dbError.message);
    else assert.doesNotMatch(body.error,/Internal database details/);
  }
  console.log('PASS group conflicts, validation errors and unavailable storage');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
