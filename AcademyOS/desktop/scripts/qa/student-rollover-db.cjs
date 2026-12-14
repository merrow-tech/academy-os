// In-memory PostgreSQL, no Supabase connection. Run from desktop with PGLITE_MODULE
// pointing to @electric-sql/pglite, as for scripts/student-transfers-review.cjs.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');

const sql = name => readFileSync(join(__dirname,'../../supabase',name+'.sql'),'utf8').replaceAll('\r\n','\n');
const migration = name => sql('migrations/'+name);
const uuid = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');

// Only import the unrelated tables/functions needed by the register migrations.
function definition(source, name, kind='table') {
  const start = source.search(new RegExp('create '+kind+' (?:if not exists )?public\\.academyos_'+name+' *\\('));
  assert.ok(start >= 0, name);
  const end = kind==='table' ? '\n);' : '$$;';
  const index = source.indexOf(end,start);
  assert.ok(index > start,name);
  return source.slice(start,index+end.length);
}
async function install(db) {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,metadata jsonb);
    create table academyos_timezone_names(name text primary key);
    insert into academyos_timezone_names values('Asia/Kolkata');
    create table academyos_student_leave_requests(workspace_id uuid,student_id text,status text,starts_on date,ends_on date);
    create table academyos_admissions(id uuid,workspace_id uuid,enrolled_class_id text,stage text);
    create table academyos_admission_events(admission_id uuid,stage text,recorded_at timestamptz);
    create function academyos_attach_change_feed(text) returns void language sql as 'select';
    create schema cron;
    create table cron.job(jobname text,schedule text,command text);
    create function cron.schedule(text,text,text) returns void language sql as
      'insert into cron.job values ($1,$2,$3)';
  `);
  for (const [file,...names] of [
    ['schema','workspaces'],
    ['invitations','invitations'],
    ['migrations/20261125164059_connected_timetable_attendance','timetable_periods','attendance_registers','attendance_entries'],
    ['migrations/20261125233746_connected_gradebook','marks_windows','marks_entries'],
    ['migrations/20261126001046_connected_family_portals','family_links'],
    ['migrations/20261126014500_examination_report_cards','report_runs','report_cards'],
  ]) {
    const source=sql(file);
    for (const table of names) await db.exec(definition(source,table));
  }
  await db.exec('alter table academyos_timetable_periods add column cover_teacher_member_id text');
  for(const name of ['approval_campuses','approval_member'])
    await db.exec(definition(migration('20261126021900_shared_approvals'),name,'function'));
  await db.exec(definition(migration('20261203120000_shared_school_calendar'),'school_calendar_staff_scope','function'));
  for (const file of [
    '20261204070000_student_master_register',
    '20261204100000_student_identifiers',
    '20261206020300_workspace_configuration_hash',
    '20261212010000_student_transfers',
    '20261212010100_student_transfer_schedule',
    '20261212140805_student_documents',
  ]) {
    await db.exec(migration(file).replace('create extension if not exists pg_cron;',''));
  }
}
async function check(db) {
  await install(db);
  const q=async (sql,args=[]) => (await db.query(sql,args)).rows;
  const one=async (sql,args)=>(await q(sql,args))[0];
  const school=uuid(1),owner=uuid(2),staff=uuid(3),partial=uuid(4);
  const day=async delta=>(await one("select ((now() at time zone 'Asia/Kolkata')::date+$1::int)::text d",[delta])).d;
  const baseline={version:1,school:{slug:'north',timezone:'Asia/Kolkata'},
    academic:{name:'Previous',start:await day(-365),end:await day(-1),holidays:[{date:await day(-35)}],grades:['Grade 6','Grade 7']},
    members:['Admissions','Front office'].map((role,i)=>({id:'m'+i,name:'Staff '+i,role,email:i+'@example.test',status:'Active'})),
    campuses:[{id:'n',name:'North',staffIds:['m0','m1'],studentIds:['a','b','c','d']},{id:'s',name:'South',staffIds:['m0']}],
    students:['a','b','c','d'].map(id=>({id,name:id,admissionNo:'N'+id,grade:id==='d'?'Grade 7':'Grade 6'})),
    classes:[
      {id:'six',campusId:'n',grade:'Grade 6',section:'A',seatCapacity:3,rteReservedSeats:1,rteStudentIds:['b'],studentIds:['a','b','c']},
      {id:'six-b',campusId:'s',grade:'Grade 6',section:'B',seatCapacity:1,studentIds:[]},
      {id:'seven',campusId:'n',grade:'Grade 7',section:'A',seatCapacity:2,rteReservedSeats:1,studentIds:['d']},
    ]};
  await q('insert into auth.users select unnest($1::uuid[])',[[owner,staff,partial]]);
  await q("insert into academyos_workspaces(id,owner_id,slug,school_name,configuration) values ($1,$2,'north','QA School',$3)",[school,owner,baseline]);
  for(const [i,m] of baseline.members.entries())await q("insert into academyos_invitations(workspace_id,member_id,email,name,role,user_id,status) values($1,$2,$3,$4,$5,$6,'accepted')",
    [school,m.id,m.email,m.name,m.role,uuid(3+i)]);
  // Simulate an existing school, with all placements starting in the closing year.
  await q('update academyos_student_placements set starts_on=$1',[baseline.academic.start]);
  await db.exec(migration('20261215010000_student_rollover'));
  const rpc=async (action,payload={},actor=staff,member='m0',rev=1)=>
    (await one('select academyos_student_rollover($1,$2,$3,$4,$5,$6) data',[school,rev,actor,member,action,payload])).data;
  const deny=(promise,code)=>assert.rejects(promise,e=>e.code===code);
  const config=async()=> (await one('select configuration c from academyos_workspaces')).c;
  const rows=['a','b','c','d'].map((studentId,i)=>({studentId,sourceId:i===3?'seven':'six',action:['promote','retain','transfer','graduate'][i],destinationId:['seven','six','six-b',null][i]}));
  const plan={name:'New year',start:await day(0),end:await day(364),rows};
  await db.exec('set role authenticated');
  await deny(rpc('read'),'42501');
  await db.exec('set role service_role');
  await deny(q('select * from academyos_student_rollovers'),'42501');
  await deny(rpc('read',{},partial,'m1'),'42501');
  await deny(rpc('read',{},staff,null),'42501');
  assert.equal((await rpc('read')).students.length,4);
  for (const invalid of [
    {start:await day(-1)},{name:'Previous'},{rows:rows.slice(1)},{rows:[rows[0],...rows.slice(0,3)]},
    {rows:rows.map((r,i)=>i===0?{...r,destinationId:'six-b'}:r)},
    {rows:rows.map((r,i)=>i===1?{...r,action:'transfer',destinationId:'six-b'}:r)},
    {rows:rows.map((r,i)=>i===3?{...r,action:'retain',destinationId:'seven'}:r)},
    {rows:rows.map((r,i)=>i===2?{...r,destinationId:'wrong'}:r)},
  ]) await deny(rpc('preview',{...plan,...invalid}),'22023');
  const future=await rpc('preview',{...plan,start:await day(1)});
  const futureId={batchId:future.batchId,startNow:false};
  await deny(rpc('preview',plan),'40001');
  await deny(rpc('apply',futureId),'40001');
  await deny(rpc('approve',futureId,partial,'m1'),'42501');
  assert.equal((await rpc('approve',futureId,owner,null)).status,'approved');
  await deny(rpc('apply',futureId),'22023');
  await rpc('cancel',futureId);
  await db.exec('reset role');
  assert.deepEqual(await config(),baseline);
  const stale=await rpc('preview',plan);
  await q("update academyos_workspaces set configuration=jsonb_set(configuration,'{classes,2,seatCapacity}','1')");
  await deny(rpc('approve',{batchId:stale.batchId,startNow:true}),'40001');
  await rpc('cancel',{batchId:stale.batchId});
  await q('update academyos_workspaces set configuration=$1',[baseline]);
  // A report still in progress or reserved transfer seat must block the year change.
  await q(`insert into academyos_report_runs(id,workspace_id,class_id,campus_id,school_name,class_name,campus_name,title,
    academic_year,year_start,year_end,window_ids,student_count)
    values($1,$2,'seven','n','QA School','Grade 7 A','North','Annual','Previous',$3,$4,array[$5::uuid],1)`,
    [uuid(20),school,baseline.academic.start,baseline.academic.end,uuid(21)]);
  await deny(rpc('preview',plan),'40001');
  await q("update academyos_report_runs set status='published',published_on=$1,publisher_name='Exam office'",[baseline.academic.end]);
  await q("insert into academyos_report_cards values($1,'d','Student D','Nd',$2)",[uuid(20),JSON.stringify([{subject:'Maths',score:89}])]);
  const pending=await rpc('preview',plan);
  const id={batchId:pending.batchId,startNow:true};
  await deny(rpc('approve',{...id,startNow:false}),'40001');
  await q(`insert into academyos_student_transfers(workspace_id,student_id,source,destination,rte,effective_on,reason,requested_by,member_id,requested_name)
    values($1,'c','{"id":"six"}','{"id":"six-b"}',false,$2,'Section change',$3,'m0','Registrar')`,[school,plan.start,staff]);
  await deny(rpc('approve',id),'40001');
  await q('update academyos_student_transfers set cancelled_at=now()');
  await q(`insert into academyos_timetable_periods(id,workspace_id,class_id,teacher_member_id,subject,school_date,starts_at,ends_at)
    values($1,$2,'seven','teacher','Maths',$3,'08:30','09:30')`,[uuid(30),school,plan.start]);
  await q("insert into academyos_attendance_registers(period_id,status,finalized_at) values($1,'finalized',now())",[uuid(30)]);
  await q("insert into academyos_attendance_entries values($1,'d','Present')",[uuid(30)]);
  await deny(rpc('approve',id),'40001');
  assert.deepEqual(await config(),baseline);
  await q('update academyos_timetable_periods set school_date=$1',[baseline.academic.end]);
  assert.equal((await rpc('read')).pending.rows.length,4);
  await db.exec('set role service_role');
  assert.equal((await rpc('approve',id,owner,null)).status,'applied');
  await deny(rpc('approve',id),'40001');
  await deny(rpc('apply',id,staff,'m0',2),'40001');
  const history=await rpc('history',id,staff,'m0',2);
  assert.deepEqual(history.events.map(e=>e.action),['preview','approve','apply']);
  assert.equal(history.rows.length,4);
  const changed=history.rows.find(row=>row.studentId==='a');
  assert.equal(changed.source.year,'Previous');
  assert.equal(changed.destination.year,plan.name);
  assert.equal(history.rows.find(row=>row.studentId==='d').destination,null);
  await db.exec('reset role');
  const saved=await config();
  assert.deepEqual(saved.classes.map(c=>c.studentIds),[['b'],['c'],['a']]);
  assert.deepEqual(saved.classes[0].rteStudentIds,['b']);
  assert.equal(saved.students[0].grade,'Grade 7');
  assert.equal(saved.students[3].graduatedOn,plan.start);
  assert.deepEqual(saved.campuses.map(c=>c.studentIds),[['a','b'],['c']]);
  assert.equal(saved.academic.name,plan.name);
  assert.deepEqual(saved.academic.holidays,[]);
  const placements=await q("select student_id,placement->>'year' as yr,starts_on::text,ends_before::text from academyos_student_placements");
  assert.equal(placements.filter(p=>p.yr==='Previous'&&p.ends_before===plan.start).length,4);
  assert.equal(placements.filter(p=>p.yr===plan.name&&p.starts_on===plan.start&&!p.ends_before).length,3);
  assert.equal((await q("select * from academyos_student_rollover_events where action='apply' and student_id is not null")).length,4);
  assert.equal((await one("select marks from academyos_report_cards where student_id='d'")).marks[0].score,89);
  assert.equal((await one("select status from academyos_attendance_entries where student_id='d'")).status,'Present');
  assert.equal((await one("select count(*)::int n from academyos_student_rollover_events where action='history' and batch_id=$1",[id.batchId])).n,1);

  // Advance the school clock in this isolated database only. Late activation must use the approved boundary.
  const active=await rpc('read',{},staff,'m0',2);
  assert.equal(active.students.length,3);
  const later={name:'Following year',start:await day(365),end:await day(729),
    rows:active.students.map(({studentId,sourceId})=>({studentId,sourceId,action:'retain',destinationId:sourceId}))};
  const approved={batchId:(await rpc('preview',later,staff,'m0',2)).batchId,startNow:false};
  assert.equal((await rpc('approve',approved,staff,'m0',2)).status,'approved');
  assert.deepEqual(await config(),saved);
  await deny(rpc('apply',approved,staff,'m0',2),'22023');
  await db.exec(`create or replace function public.academyos_transfer_today(config jsonb)
    returns date language sql stable set search_path='' as $$ select (now() at time zone 'Asia/Kolkata')::date+370 $$;`);
  assert.equal((await rpc('apply',approved,owner,null,2)).status,'applied');
  const newYear=await rpc('read',{},owner,null,3);
  assert.equal(newYear.academic.name,later.name);
  assert.equal(newYear.pending,null);
  assert.equal(newYear.history.filter(b=>b.status==='applied').length,2);
  assert.equal((await q("select * from academyos_student_placements where starts_on=$1 and ends_before is null",[later.start])).length,3);
  assert.deepEqual((await rpc('history',id,owner,null,3)).rows,history.rows);
  // Exercise a multi-page cohort at full capacity. Rotating every class together
  // makes the seats available despite all three sections initially being full.
  const cohort=structuredClone(baseline);
  cohort.classes=Array.from({length:3},(_,index)=>({
    id:'group'+index,campusId:'n',grade:'Grade '+(6+index),section:'A',seatCapacity:100,
    studentIds:Array.from({length:100},(_,i)=>'student'+(index*100+i))
  }));
  cohort.academic.grades.push('Grade 8');
  cohort.students=cohort.classes.flatMap(c=>c.studentIds.map(id=>({id,name:id,grade:c.grade,admissionNo:id})));
  cohort.campuses[0].studentIds=cohort.students.map(s=>s.id);
  const choices=cohort.classes.flatMap((c,index)=>c.studentIds.map(studentId=>({
    studentId,sourceId:c.id,action:index===2?'graduate':'promote',destinationId:cohort.classes[index+1]?.id??null
  })));
  const bulk=await one(`with plan as (select academyos_plan_rollover($1,$2,'Next') rows)
    select academyos_rollover_config($1,rows,$3) result from plan`,
    [cohort,JSON.stringify(choices),{name:'Next',start:plan.start,end:plan.end}]);
  assert.deepEqual(bulk.result.classes.map(c=>c.studentIds.length),[0,100,100]);
  assert.equal(bulk.result.students.filter(s=>s.graduatedOn).length,100);
  assert.equal(bulk.result.campuses[0].studentIds.length,200);
  console.log('PASS: bulk rollover of 300 students, future activation, archived reports and attendance.');
  console.log('PASS: permissions, campus scope, seat pools, dates, preview, approval, cancellation, stale batches, duplicate prevention, enrolment history and audit.');
}

const db=new PGlite();
check(db).catch(error=>{
  console.error(error.message,error.where||'',error.detail||'',error.stack);
  process.exitCode=1;
}).finally(()=>db.close());
