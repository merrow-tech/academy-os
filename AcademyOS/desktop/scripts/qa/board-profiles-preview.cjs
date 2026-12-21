// Exercise the same local request and subscription paths as the role walkthroughs.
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

const {boardEndpoint,boardProfileError}=require('../../src/features/school-setup/lib/board-profiles.ts');
const {sampleWorkspace:workspaceId}=require('../../src/features/staff-shell/components/role-dashboard/sample-school.ts');
const {createSampleAcademicSource}=require('../../src/features/staff-shell/components/role-dashboard/sample-registers.ts');
function preview() {
  const sample=createSampleAcademicSource();
  const url=(access,params={})=>boardEndpoint+'?'+new URLSearchParams({workspaceId,access,...params});
  const read=(access='owner',params)=>sample.read(url(access,params));
  const history=(params={})=>read('owner',{history:1,...params});
  const post=(access,action,values={},school=workspaceId)=>sample.request(boardEndpoint,{
    method:'POST',body:JSON.stringify({workspaceId:school,access,action,values:{revision:read().revision,...values}}),
  });
  return {sample,read,history,post,url};
}

async function directorWalkthrough() {
  const {sample,read,post,url}=preview();
  const review=await sample.request(url('director'));
  assert.equal(review.active.version,2);
  assert.equal(review.pending.status,'submitted');
  assert.notDeepEqual(review.pending.profile,review.active.profile);
  assert.equal(boardProfileError(review.pending.profile),null);
  assert.ok(review.events.every(event=>['submit','approve','return'].includes(event.action)));
  const approved=await post('director','approve');
  assert.equal(approved.active.version,3);
  assert.deepEqual(approved.active.profile,review.pending.profile);
  assert.equal(approved.active.submittedBy,review.pending.updatedBy);
  assert.notEqual(approved.active.submittedBy,approved.active.approvedBy);
  assert.equal(approved.pending,null);
  assert.deepEqual(approved,read('director'));
  await assert.rejects(post('director','approve'));
  assert.deepEqual(preview().read('director'),review);
  console.log('PASS independent Director preview, pending submission, approval and reset');
}

async function reviewCycle() {
  const {sample,read,post,history}=preview();
  const start=read(),{active,revision}=start;
  assert.equal(active.version,2);
  assert.equal(start.pending,null);
  assert.equal(history().versions.length,2);
  assert.equal(read('director').pending,null);
  const profile={...active.profile,board:'State',stateBoard:'  Sample  Board ',notes:'  Local example  '};
  assert.throws(()=>read('owner',{workspaceId:'other'}));
  assert.throws(()=>read('principal'));
  assert.throws(()=>history({before:'1.5'}));
  assert.throws(()=>read('owner',{before:2}));
  await assert.rejects(post('owner','save',{profile},'other'));
  await assert.rejects(post('director','save',{profile}));
  await assert.rejects(post('owner','approve'));
  await assert.rejects(post('owner','submit'));
  await assert.rejects(post('owner','save',{profile:{...profile,languages:-1}}));
  await assert.rejects(post('owner','restore',{version:active.version}));
  await assert.rejects(post('owner','restore',{version:99}));
  assert.equal(sample.version(),0);
  assert.deepEqual(read(),start);

  let notifications=0;
  const unsubscribe=sample.subscribe(()=>notifications++);
  const draft=await post('owner','save',{profile});
  assert.equal(notifications,1);
  assert.equal(draft.revision,revision+1);
  assert.deepEqual(draft.active,active);
  assert.equal(draft.pending.status,'draft');
  assert.equal(draft.pending.profile.stateBoard,'Sample Board');
  assert.equal(draft.pending.profile.notes,'Local example');
  assert.equal(read('director').pending,null);
  assert.ok(!read('director').events.some(event=>event.action==='save'));
  await assert.rejects(post('director','approve'));
  await assert.rejects(post('owner','discard',{revision}),/changed/);
  await assert.rejects(post('owner','restore',{version:1}));
  assert.equal(notifications,1);
  unsubscribe();
  draft.pending.profile.templates[0].name='Mutated copy';
  const submitted=await post('owner','submit');
  assert.deepEqual(submitted.pending.profile.templates,active.profile.templates);
  assert.equal(submitted.pending.status,'submitted');
  assert.deepEqual(read('director').pending,submitted.pending);
  await assert.rejects(post('owner','submit'));
  await assert.rejects(post('owner','save',{profile}));
  await assert.rejects(post('owner','discard'));
  await assert.rejects(post('director','return',{reason:'   '}));
  const reason='Adjust the practical weighting.';
  const returned=await post('director','return',{reason:'  '+reason+' '});
  assert.deepEqual(returned.active,active);
  assert.equal(returned.pending,null);
  assert.equal(returned.events[0].reason,reason);
  assert.equal(read().pending.status,'returned');
  assert.equal(read().pending.reason,reason);
  await assert.rejects(post('owner','submit'));
  await assert.rejects(post('director','approve'));
  const revised=await post('owner','save',{profile:{...profile,passPercent:42}});
  assert.equal(revised.pending.status,'draft');
  assert.equal(revised.pending.reason,null);
  const resubmitted=await post('owner','submit');
  await assert.rejects(post('director','approve',{revision:submitted.revision}),/changed/);
  const approved=await post('director','approve');
  assert.deepEqual(approved.active.profile,revised.pending.profile);
  assert.equal(approved.active.submittedAt,resubmitted.pending.updatedAt);
  assert.equal(approved.active.version,3);
  assert.equal(approved.pending,null);
  assert.deepEqual(history().versions[1],active);
  assert.deepEqual(read().active,approved.active);
  assert.equal(notifications,1);
  assert.equal(sample.version(),6);
  assert.deepEqual(preview().read(),start);
  console.log('PASS account boundaries, private drafts, validation, stale edits, return and resubmission');
}

async function versions() {
  const {read,post,history}=preview();
  const original=history().versions;
  const restored=await post('owner','restore',{version:1});
  assert.deepEqual(restored.active,original[0]);
  assert.deepEqual(restored.pending.profile,original[1].profile);
  assert.equal(restored.pending.status,'draft');
  assert.equal(restored.pending.restoredFrom,1);
  assert.equal(restored.events[0].version,1);
  assert.deepEqual(history().versions,original);
  assert.equal(read('director').pending,null);
  await post('owner','discard');
  assert.equal(read().pending,null);
  const fresh=await post('owner','save',{profile:original[0].profile});
  assert.equal(fresh.pending.restoredFrom,null);
  await post('owner','submit');
  await post('director','return',{reason:'Use the earlier version.'});
  await post('owner','discard');
  await post('owner','restore',{version:1});
  await post('owner','save',{profile:{...original[1].profile,notes:'Revised'}});
  await post('owner','submit');
  const approved=await post('director','approve');
  assert.equal(approved.active.restoredFrom,1);
  assert.equal(approved.active.version,3);
  assert.equal(approved.active.profile.notes,'Revised');
  assert.deepEqual(history().versions.slice(1),original);
  for (let version=4;version<=12;version++) {
    await post('owner','save',{profile:{...original[0].profile,passPercent:30+version}});
    await post('owner','submit');
    await post('director','approve');
  }
  const first=history(),last=history({before:first.versions.at(-1).version});
  assert.equal(first.hasMore,true);
  assert.deepEqual(first.versions.map(v=>v.version),[12,11,10,9,8,7,6,5,4,3]);
  assert.deepEqual(last,{versions:original,hasMore:false});
  assert.deepEqual(read('director',{history:1}),first);
  assert.deepEqual(history({before:1}),{versions:[],hasMore:false});
  assert.equal(read().events.length,10);
  assert.equal(read('director').events.length,10);
  assert.ok(read('director').events.every(item=>item.action==='submit'||item.action==='approve'));
  first.versions[0].profile.passPercent=0;
  assert.equal(read().active.profile.passPercent,42);
  console.log('PASS restore as draft, discard, retained approval history, event visibility and paged versions');
}

async function run() {
  await directorWalkthrough();
  await reviewCycle();
  await versions();
}
run().catch(error=>{console.error(error);process.exitCode=1;});
