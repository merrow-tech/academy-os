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
  await save(sampleAcademic,200);
  assert.deepEqual(row.configuration.academic,sampleAcademic);
  await save(initialState.academic,409);
  await save(sampleAcademic,409,1);
  await save({...sampleAcademic,terms:[{...sampleAcademic.terms[0],start:'2026-06-31'}]},400);
  await save({...sampleAcademic,assessmentPeriods:null},400);
  await save({...sampleAcademic,terms:[]},400);
  await save({...sampleAcademic,week:[...sampleAcademic.week,'Sat']},400);
  await save({...sampleAcademic,campusExceptions:[{...sampleAcademic.campusExceptions[0],campusId:'other'}]},400);
  assert.equal(writes,1);
  await save({...sampleAcademic,terms:[],assessmentPeriods:[],campusExceptions:[]},200);
  assert.deepEqual(row.configuration.academic.terms,[]);
  assert.equal(writes,2);
  console.log('PASS owner saves, malformed dates and references, stale and partial updates, explicit clearing');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
