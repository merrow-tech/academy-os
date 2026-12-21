// Exercise the route, profile parser and real membership checks against an in-memory workspace.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {NextRequest}=require('next/server');
const ts=require('typescript');

const origin='https://school.example.test',url=origin+'/api/workspace/board-profiles';
const workspaceId='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const account=id=>({id,email:id+'@example.test',email_confirmed_at:'2026-01-01'});
const owner=account('owner'),director=account('director'),teacher=account('teacher');
const members=[
  {id:'admin',email:owner.email,role:'School Admin',status:'Active'},
  {id:'head',email:director.email,role:'Director',status:'Active'},
  {id:'staff',email:teacher.email,role:'Teacher',status:'Active'},
];
const roleAssignments=[{memberId:'admin',userId:owner.id,roles:['Director']}];
const workspace={id:workspaceId,owner_id:owner.id,revision:19,configuration:{members,roleAssignments}};
const invitations=[director,teacher].map((person,i)=>({
  workspace_id:workspaceId,workspace,member_id:members[i+1].id,email:person.email,user_id:person.id,status:'accepted',
}));
const board={revision:4,active:null,pending:null,events:[]},history={versions:[],hasMore:false};
const calls=[];
let user=null,blocked=false,dbError=null,writeChecks=0;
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
    return {data:args.p_action==='history'?history:board,error:dbError};
  },
};
const mocks={
  'server-only':{},
  '@/server/supabase/server':{serverSupabase:()=>({auth:{getUser:()=>({data:{user}})}})},
  '@/server/supabase/admin':{adminSupabase:()=>admin},
  '@/features/admin/server/tenant-access':{tenantWriteCheck:id=>{
    assert.equal(id,workspaceId);
    writeChecks++;
    return blocked?{error:'Read only',code:'WORKSPACE_SUSPENDED',status:403}:null;
  }},
};
globalThis.fetch=()=>assert.fail('API tests must stay local.');
require.extensions['.ts']=(mod,file)=>{
  const load=mod.require.bind(mod);
  mod.require=name=>mocks[name]??load(name.startsWith('@/')?join(__dirname,'../../src',name.slice(2)):name);
  const {outputText}=ts.transpileModule(readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  });
  mod._compile(outputText,file);
};

const {GET,POST}=require('../../src/app/api/workspace/board-profiles/route.ts');
const {boardProfileError}=require('../../src/features/school-setup/lib/board-profiles.ts');
const template={name:'Written assessment',maxMarks:100,theory:80,practical:0,internal:20};
const profile={board:'State',stateBoard:'Example board',passPercent:35,attendancePercent:75,
  languages:2,notes:'Term 1\nTerm 2',templates:[template]};
const revision=4,values={revision,profile};
const save={workspaceId,access:'owner',action:'save',values};
const review={access:'director',action:'approve',values:{revision}};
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
function checkCall(action,expected={}) {
  assert.deepEqual(calls.pop(),{name:'academyos_board_profiles',p_workspace:workspaceId,p_revision:19,
    p_actor:user.id,p_member:user===owner?null:'head',p_action:action,p_values:expected});
}

async function validation() {
  await expect(post({},'https://other.example.test'),403);
  await expect(POST(new NextRequest(url,{method:'POST',headers:{origin},body:'{'})),400);
  for (const query of [{workspaceId:'bad'},{access:'staff'},{history:'0'},{before:'2'},
    ...['','0','-1','1.5','1e3','2147483648'].map(before=>({history:'1',before}))])
    await expect(get(query),400);
  for (const patch of [{access:'principal'},{workspaceId:null},{action:'read'},{action:'history'},
    {action:'publish'},{values:null},{values:[]},{values:{revision}},
    ...[-1,0.5,'4',null,2147483647].map(revision=>({values:{revision,profile}})),
    ...[-1,0,1.5,'2',2147483648].map(version=>({action:'restore',values:{revision,version}})),
    ...['  ','\r\n','\t',null,2,'x'.repeat(501)].map(reason=>({action:'return',values:{revision,reason}}))])
    await expect(post(patch),400);
  for (const patch of [{board:'Other'},{board:'CISCE'},{stateBoard:' a '},{stateBoard:'x'.repeat(101)},
    {stateBoard:'Bad\nname'},{languages:6},{languages:-1},{languages:1.5},{notes:null},{notes:'a\tb'},{notes:'\ud800'},
    {notes:'x'.repeat(1001)},{passPercent:-1},{passPercent:'35'},{attendancePercent:101},{attendancePercent:1.5},
    {templates:[]},{templates:null},{templates:[null]},{templates:Array(13).fill(template)},
    {templates:[template,{...template,name:'  WRITTEN  Assessment '}]},
    ...[{name:' '},{name:'a\u007f'},{name:'x'.repeat(61)},{maxMarks:1001},{maxMarks:0},{maxMarks:10.5},
      {internal:21},{internal:'20'},{theory:80.5,internal:19.5},{theory:101,internal:-1},{practical:-1,internal:21}]
      .map(row=>({templates:[{...template,...row}]}))]) {
    const invalid={...profile,...patch};
    assert.ok(boardProfileError(invalid),JSON.stringify(patch));
    await expect(post({values:{revision,profile:invalid}}),400);
  }
  assert.equal(calls.length,0);
  assert.equal(writeChecks,0);
  const limits={...profile,board:'CISCE',stateBoard:'',languages:5,notes:'\u{1f4dd}'.repeat(1000),passPercent:0,
    attendancePercent:100,templates:Array.from({length:12},(_,i)=>({...template,name:String(i),maxMarks:i?1:1000}))};
  assert.equal(boardProfileError(limits),null);
  await expect(post({values:{revision:0,profile:limits}}),200);
  checkCall('save',{revision:0,profile:limits});
  console.log('PASS origin, history cursor, revisions, board rules, assessment templates and review reason validation');
}

async function access() {
  await expect(get({workspaceId:other}),403);
  await expect(post({workspaceId:other}),403);
  // The owner also has a valid secondary Director assignment.
  await expect(get({access:'director'}),403);
  await expect(post(review),403);
  user=teacher;
  await expect(get({access:'director'}),403);
  await expect(post(review),403);
  user=director;
  await expect(post(),403);
  await expect(get({access:'director',workspaceId:other}),403);
  await expect(post({...review,workspaceId:other}),403);
  invitations[0].status='pending';
  await expect(post(review),403);
  invitations[0].status='accepted';
  members[1].email='former@example.test';
  await expect(post(review),403);
  members[1].email=director.email;
  members[1].status='Revoked';
  await expect(get({access:'director'}),403);
  await expect(post(review),403);
  members[1].status='Active';
  members[1].role='Teacher';
  roleAssignments.push({memberId:'head',userId:teacher.id,roles:['Director']});
  await expect(post(review),403);
  roleAssignments[1].userId=director.id;
  assert.equal(calls.length,0);
  assert.deepEqual(await expect(get({access:'director'}),200),board);
  checkCall('read');
  members[1].role='Director';
  roleAssignments.pop();
  console.log('PASS verified workspace and distinct Director account, accepted link, active primary or assigned role');
}

async function actions() {
  const inputs={save:values,submit:{revision},discard:{revision},restore:{revision,version:1},
    approve:{revision},return:{revision,reason:'Check\nweights'}};
  for (const [action,expected] of Object.entries(inputs)) {
    const reviewing=action==='approve'||action==='return',access=reviewing?'director':'owner';
    user=reviewing?owner:director;
    await expect(post({action,access:reviewing?'owner':'director',values:expected}),403);
    user=reviewing?director:owner;
    blocked=true;
    const previous=writeChecks;
    assert.equal((await expect(post({action,access,values:expected}),403)).code,'WORKSPACE_SUSPENDED');
    assert.equal(calls.length,0);
    assert.deepEqual(await expect(get({access}),200),board);
    checkCall('read');
    assert.deepEqual(await expect(get({access,history:'1',before:'2'}),200),history);
    checkCall('history',{before:2});
    blocked=false;
    const raw={...expected,actor:'spoof',memberId:'admin',reason:'  Check\r\nweights  ',profile:{
      ...profile,approved:true,stateBoard:'  Example  board ',notes:' Term 1\r\nTerm 2 ',
      templates:[{...template,name:' Written  assessment ',extra:1}],
    }};
    assert.deepEqual(await expect(post({action,access,values:raw,revision:99,actor:'spoof',memberId:'staff'}),200),board);
    checkCall(action,expected);
    assert.equal(writeChecks,previous+2);
  }
  console.log('PASS owner and Director action boundaries, tenant write checks, private reads, trusted RPC identity and normalized fields');
}

async function run() {
  await expect(get(),401);
  user={...owner,email_confirmed_at:null};
  await expect(post(),401);
  user=owner;
  await validation();
  await access();
  await actions();
  for (const [code,status] of [['22023',400],['40001',409],['42501',403],['23505',409],['PGRST202',503],['unknown',503]]) {
    const actionable=code==='22023'||code==='40001';
    dbError={code,message:actionable?'Reload the profile.':'Internal database details'};
    const body=await expect(post(review),status);
    if (actionable) assert.equal(body.error,dbError.message);
    else assert.doesNotMatch(body.error,/Internal database details/);
    checkCall('approve',{revision});
  }
  console.log('PASS validation errors, stale records, conflicts and unavailable storage');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
