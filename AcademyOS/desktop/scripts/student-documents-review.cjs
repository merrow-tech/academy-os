// Runs against the register and two-campus fixture in student-transfers-review.cjs.
const assert=require('node:assert/strict');

module.exports=async function checkDocuments({db,actor,school,query,rpc,deny,uuid,today,tomorrow}) {
  const kind='address_proof';
  const file={filename:'test.pdf',size:36,mime:'application/pdf',expiresOn:tomorrow};
  const first=uuid(51),second=uuid(52);
  const call=(action,id=null,revision=null,values={},who=actor(),type=kind)=>
    rpc('student_document',[...who,action,action==='list'?null:type,id,revision,values]);
  const latest=async()=> (await call('list')).records[0];
  assert.equal((await query('select public from storage.buckets'))[0].public,false);
  for (const id of [first,second])
    await query("insert into storage.objects values('student-documents',$1,$2)",[school+'/'+id,{mimetype:file.mime,size:file.size}]);
  await db.exec('set role authenticated');
  await deny(call('list'),'42501');
  await deny(query('select * from academyos_student_documents'),'42501');
  await db.exec('set role service_role');
  await deny(query('select * from academyos_student_document_events'),'42501');
  await deny(call('list',null,null,{},actor(2)),'42501');
  await deny(call('list',null,null,{},actor(0,'unknown')),'42501');
  await deny(call('prepare_upload',first,null,file,actor(2)),'42501');
  await deny(call('upload',uuid(53),null,file),'22023');
  await deny(call('upload',first,null,{...file,size:37}),'22023');
  await call('prepare_upload',first,null,file);
  await call('upload',first,null,file);
  const current=await latest();
  assert.equal(current.status,'pending');
  assert.equal(current.expiresOn,tomorrow);
  assert.equal(current.uploadedBy,'Staff 0');
  await deny(call('upload',second,null,file),'40001');
  await call('verify',first,current.revision,{},actor(1));
  const verified=await latest();
  assert.equal(verified.reviewedBy,'Staff 1');
  await deny(call('verify',first,verified.revision),'40001');
  await deny(call('expiry',first,current.revision,{expiresOn:today}),'40001');
  await call('expiry',first,verified.revision,{expiresOn:today});
  const edited=await latest();
  assert.equal(edited.expiresOn,today);
  await call('upload',second,edited.revision,{...file,expiresOn:null});
  const replacement=await latest();
  assert.equal(replacement.status,'pending');
  assert.equal(replacement.expiresOn,null);
  await deny(call('verify',first,edited.revision),'40001');
  await deny(call('reject',second,replacement.revision,{reason:' '}),'22023');
  await call('reject',second,replacement.revision,{reason:'Unreadable'});
  const history=await call('history');
  assert.equal(history.today,today);
  assert.deepEqual(history.records.map(d=>[d.version,d.status,d.reason]),[[2,'rejected','Unreadable'],[1,'verified',null]]);
  assert.equal(history.records[1].expiresOn,today);
  assert.equal((await call('list')).records.length,1);
  assert.equal((await call('download',first)).version,1);
  await deny(call('download',first,null,{},actor(0,'bo')),'42501');
  await deny(call('download',first,null,{},actor(),'photo'),'42501');
  await db.exec('reset role');
  const events=await query('select * from academyos_student_document_events');
  assert.deepEqual(events.map(e=>e.action).sort(),['prepare_upload','upload','list','verify','list','expiry','list','replace','list','reject','history','list','download'].sort());
  assert.ok(events.every(e=>e.campus_id==='n' && e.student_id==='ann' && e.workspace_id===school));
  assert.equal(events.find(e=>e.action==='verify').actor_id,uuid(11));
  return async revision=>{
    for (const action of ['list','history','download','prepare_upload','expiry'])
      await deny(call(action,first,null,{},actor(1,'ann',revision)),'42501');
    assert.equal((await call('download',first,null,{},actor(0,'ann',revision))).version,1);
    assert.equal((await query("select count(*)::int total from academyos_student_document_events where campus_id='s'"))[0].total,1);
    console.log('Student documents, version history, access after transfer and audit checks passed.');
  };
};
