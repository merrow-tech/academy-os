// Isolated PostgreSQL only. Set PGLITE_MODULE to the local @electric-sql/pglite package.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const sql = file => readFileSync(join(__dirname,'../../supabase',file+'.sql'),'utf8');
const migration = file => sql('migrations/'+file);
const uuid = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const one = async (query,args) => (await db.query(query,args)).rows[0];
const reject = (promise,code) => assert.rejects(promise,e=>{assert.equal(e.code,code,e.message);return true;});

async function install() {
  await db.exec([
    'create role service_role bypassrls; create role anon; create role authenticated;',
    'create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);',
    "create function auth.uid() returns uuid language sql as 'select null::uuid';",
    "create table academyos_timezone_names(name text primary key); insert into academyos_timezone_names values ('Asia/Kolkata');",
    'create table academyos_timetable_periods(id uuid,workspace_id uuid,school_date date,class_id text);',
    'create table academyos_attendance_entries(period_id uuid);',
    'create table academyos_admissions(id uuid,workspace_id uuid,enrolled_class_id text,stage text);',
    'create table academyos_admission_events(admission_id uuid,stage text,recorded_at timestamptz);',
    'create table academyos_report_runs(workspace_id uuid,academic_year text,status text);',
    sql('schema'),sql('invitations'),
  ].join('\n'));
  for (const file of ['20261128164000_house_points','20261204070000_student_master_register',
    '20261206020000_workspace_change_feed','20261206020300_workspace_configuration_hash',
    '20261212010000_student_transfers','20261215010000_student_rollover',
    '20261215070000_academic_periods','20261215080000_academic_period_locks','20261215100000_academic_groups',
    '20261215110000_subject_profiles','20261215120000_board_profiles']) {
    await db.exec(migration(file));
  }
}

const [school,other,owner,rival,teacher]=[1,2,3,4,5].map(uuid);
const day=n=>'2090-09-'+String(n).padStart(2,'0');
const lead=(teacherId='maya',subject='')=>({classId:'6a',teacherId,subject,periods:3,startsOn:day(1),endsOn:null,replaceId:null});
const science=(id='maya')=>({memberId:id,subject:'Science'});
function setup(slug) {
  return {version:1,school:{slug,email:'admin@example.test',timezone:'Asia/Kolkata'},
    members:[
      {id:'admin',role:'School Admin',status:'Active',email:'admin@example.test',name:'Meera Rao'},
      ...['maya','ira','sam','joe','tom','ann','abi'].map(id=>({
        id,name:id+' teacher',email:id+'@example.test',role:['joe','ann'].includes(id)?'Principal':'Teacher',
        status:id==='tom'?'Revoked':id==='abi'?'Invited':'Active',
      })),
    ],
    roleAssignments:[{memberId:'ann',userId:teacher,roles:['Teacher']}],
    campuses:[{id:'north',staffIds:['maya','ira','ann','joe','tom','abi'],studentIds:['s']},
      {id:'south',staffIds:['sam'],studentIds:[]}],
    students:[{id:'s',name:'Student',admissionNo:'S001',grade:'Grade 6'}],
    academic:{name:'2090',grades:['Grade 6','Grade 7'],subjects:['Science','French','Maths'],
      start:'2090-06-01',end:'2091-03-31',subjectProfiles:[
        {name:'French',code:'FR',offerings:[{grade:'Grade 7',rule:'elective',language:'first',theory:100,practical:0}]},
      ]},
    classes:[{id:'6a',campusId:'north',grade:'Grade 6',section:'A',classTeacherId:'maya',subjectTeachers:[science()],studentIds:['s']},
      {id:'7b',campusId:'north',grade:'Grade 7',section:'B',studentIds:[]},
      {id:'6s',campusId:'south',grade:'Grade 6',section:'A',studentIds:[]}],
  };
}
const create=(id,user,slug)=>db.query("insert into academyos_workspaces(id,owner_id,slug,school_name,configuration) values($1,$2,$3,'Example School',$4)",[id,user,slug,setup(slug)]);
const state=()=>one('select configuration,configuration_hash as hash,revision,teacher_allocations_due_at as due from academyos_workspaces where id=$1',[school]);
const classes=async()=>(await state()).configuration.classes;
async function edit(change) {
  const {configuration}=await state();
  change(configuration);
  await db.query('update academyos_workspaces set configuration=$1,revision=revision+1 where id=$2',[configuration,school]);
}
async function rpc(action='read',values={},actor=owner,id=school,revision) {
  return (await one('select academyos_teacher_allocations($1,$2,$3,$4,$5) data',
    [id,actor,revision??(await state()).revision,action,values])).data;
}
const save=values=>rpc('save',values);
const end=(id,effectiveOn)=>rpc('end',{id,effectiveOn});
const refresh=async()=> (await one('select academyos_refresh_teacher_allocations($1) applied',[school])).applied;
async function advance(n) {
  // Deterministic school clock, independent of the test machine. PGlite has no pg_cron.
  await db.exec("create or replace function academyos_transfer_today(config jsonb) returns date language sql stable set search_path='' as $$ select date '"+day(n)+"' $$;");
  if (n>1) await db.query("update academyos_workspaces set teacher_allocations_due_at=now()-interval '1 minute' where id=$1",[school]);
}

async function check() {
  await install();
  await db.query('insert into auth.users(id) select unnest($1::uuid[])',[[owner,rival,teacher]]);
  await advance(1);
  await create(school,owner,'north');
  await db.exec(migration('20261215130000_teacher_allocations'));
  await create(other,rival,'south');
  assert.deepEqual((await state()).configuration,setup('north'));
  for (const table of ['academyos_teacher_allocations','academyos_teacher_allocation_events'])
    assert.ok((await one('select relrowsecurity from pg_class where oid=$1::regclass',[table])).relrowsecurity);
  for (const role of ['anon','authenticated','service_role']) {
    await db.exec('set role '+role);
    for (const table of ['academyos_teacher_allocations','academyos_teacher_allocation_events']) {
      await reject(db.query('select * from '+table),'42501');
      await reject(db.query('delete from '+table),'42501');
    }
    await reject(db.query('select academyos_run_teacher_allocations()'),'42501');
    if (role!=='service_role') {
      await reject(rpc('read',{},owner,school,1),'42501');
      await reject(rpc('save',lead(),owner,school,1),'42501');
      await reject(refresh(),'42501');
    }
  }
  const initial=await rpc(),otherData=await rpc('read',{},rival,other);
  for (const data of [initial,otherData]) {
    assert.equal(data.today,day(1));
    assert.equal(data.allocations.length,2);
    assert.ok(data.allocations.every(row=>row.startsOn===null&&row.endsOn===null&&row.periods===0));
    assert.deepEqual(data.events.map(row=>row.action),['imported','imported']);
  }
  for (const actor of [rival,teacher,null]) {
    await reject(rpc('read',{},actor),'42501');
    await reject(rpc('save',lead('ira'),actor),'42501');
  }
  await reject(rpc('read',{},owner,other),'42501');
  await reject(end(otherData.allocations[0].id,day(1)),'40001');
  console.log('PASS migration, existing and new school imports, private tables, owner-only RPC and school isolation');
  const plan=lead('ira','Science');
  for (const patch of [{teacherId:'sam'},{teacherId:'tom'},{teacherId:'joe'},{teacherId:'abi'},{classId:'unknown'},
    {subject:'French'},{subject:'Missing'},{periods:-1},{periods:101},{periods:1.5},{periods:null},
    {startsOn:'2090-08-31'},{endsOn:'2091-04-01'},{startsOn:day(3),endsOn:day(2)},{startsOn:'2090-02-30'},
    {actor:'forged'}]) await reject(save({...plan,...patch}),'22023');
  await reject(save(lead('ira')),'40001');
  await reject(save(lead('maya','Science')),'40001');
  await reject(save({...plan,replaceId:otherData.allocations[0].id}),'40001');
  await reject(rpc('save',plan,owner,school,0),'40001');
  assert.deepEqual(await rpc(),initial);
  const shared=await save(plan);
  assert.equal(shared.revision,initial.revision+1);
  assert.deepEqual((await classes())[0].subjectTeachers,[science(),science('ira')]);
  const previous=shared.events[0].allocation;
  assert.equal(previous.endsOn,'2091-03-31');
  await reject(rpc('save',plan,owner,school,initial.revision),'40001');
  const changed=await save({...plan,replaceId:previous.id,periods:7});
  const updated=changed.events[0];
  assert.equal(updated.action,'replaced');
  assert.deepEqual(updated.previous,previous);
  assert.equal(updated.allocation.periods,7);
  assert.equal(updated.actor,'Meera Rao');
  assert.equal(updated.teacherName,'ira teacher');
  assert.equal(updated.className,'Grade 6 A');
  await reject(end(previous.id,day(1)),'40001');
  await reject(end(updated.allocation.id,'2090-08-31'),'22023');
  await edit(cfg=>{cfg.classes[0].room='102';});
  assert.deepEqual((await rpc()).allocations,changed.allocations);
  assert.deepEqual((await rpc()).events,changed.events);
  console.log('PASS eligible campus, subject and grade, date and workload validation, overlaps, stale updates and co-teaching');

  // Replacing a class teacher on the 3rd must not change today's access.
  const firstLead=initial.allocations.find(a=>!a.subject);
  const beforeSwap=(await state()).hash;
  const handover=await save({...lead('ira'),startsOn:day(3),endsOn:day(4),replaceId:firstLead.id});
  assert.equal((await state()).hash,beforeSwap);
  assert.equal(handover.allocations.find(a=>a.id===firstLead.id).endsOn,day(2));
  assert.equal(handover.events[0].previousTeacherName,'maya teacher');
  assert.equal((await classes())[0].classTeacherId,'maya');
  assert.equal((await state()).due.toISOString(),'2090-09-02T18:30:00.000Z');
  assert.equal(await refresh(),false);
  await reject(save({...lead('maya'),startsOn:day(4),endsOn:day(6)}),'40001');
  const maths={...lead('ira','Maths'),startsOn:day(3),endsOn:day(4)};
  await save(maths);
  await reject(save({...maths,startsOn:day(4),endsOn:day(5)}),'40001');
  await reject(edit(cfg=>{cfg.academic.subjects=['Science','French'];}),'P0001');
  assert.ok(!(await classes())[0].subjectTeachers.some(a=>a.subject==='Maths'));
  const future=await save({...lead('ann','French'),classId:'7b',startsOn:day(2)});
  const cancelled=await end(future.events[0].allocation.id,day(1));
  assert.equal(cancelled.events[0].action,'cancelled');
  assert.ok(!cancelled.allocations.some(a=>a.teacherId==='ann'));
  const temp=await save({...lead('ann','French'),classId:'7b'});
  assert.equal((await classes())[1].subjectTeachers[0].memberId,'ann');
  const removed=await end(temp.events[0].allocation.id,day(1));
  assert.equal(removed.events[0].action,'cancelled');
  assert.equal((await classes())[1].subjectTeachers.length,0);
  await reject(end(temp.events[0].allocation.id,day(1)),'40001');
  // An explicit end is the first day without access, and cannot alter prior days.
  const ended=await end(updated.allocation.id,day(2));
  assert.equal(ended.events[0].action,'ended');
  assert.equal(ended.events[0].allocation.endsOn,day(1));
  assert.deepEqual((await classes())[0].subjectTeachers,[science(),science('ira')]);
  const latest=await state();
  await db.exec('reset role');
  await advance(2);
  await db.exec('set role service_role');
  assert.equal(await refresh(),true);
  assert.equal(await refresh(),false);
  assert.equal((await state()).revision,latest.revision+1);
  assert.notEqual((await state()).hash,latest.hash);
  assert.deepEqual((await classes())[0].subjectTeachers,[science()]);
  assert.equal((await classes())[0].classTeacherId,'maya');
  await reject(end(updated.allocation.id,day(1)),'40001');
  await reject(save({...plan,startsOn:day(1)}),'22023');
  await db.exec('reset role');
  await advance(3);
  await reject(edit(cfg=>{delete cfg.classes[0].classTeacherId;}),'40001');
  await db.exec('select academyos_run_teacher_allocations()');
  assert.equal((await classes())[0].classTeacherId,'ira');
  assert.deepEqual((await classes())[0].subjectTeachers,[science(),{memberId:'ira',subject:'Maths'}]);
  assert.equal((await state()).due.toISOString(),'2090-09-04T18:30:00.000Z');
  await advance(5);
  await db.exec('select academyos_run_teacher_allocations()');
  assert.equal((await classes())[0].classTeacherId,undefined);
  assert.deepEqual((await classes())[0].subjectTeachers,[science()]);
  assert.equal((await classes())[0].room,'102');
  assert.deepEqual((await classes())[0].studentIds,['s']);
  assert.equal((await state()).due,null);
  assert.deepEqual((await rpc()).events,ended.events);
  assert.deepEqual((await rpc('read',{},rival,other)).allocations,otherData.allocations);
  console.log('PASS scheduled handovers, local midnight, on-demand refresh, scheduled runner, inclusive expiry and cancellation');

  // A handover entered through Classes & rosters inherits only the vacant dates.
  const lateLead=await save({...lead('ira'),startsOn:day(9),endsOn:day(12)});
  await edit(cfg=>{
    cfg.classes[0].classTeacherId='maya';
    cfg.classes[1].subjectTeachers=[{memberId:'ann',subject:'French'}];
  });
  const current=await rpc();
  assert.ok(current.allocations.some(a=>!a.subject&&a.teacherId==='maya'&&a.endsOn===day(8)));
  assert.ok(current.allocations.some(a=>a.id===lateLead.events[0].allocation.id));
  assert.ok(current.allocations.some(a=>a.subject==='French'&&a.teacherId==='ann'));
  await save({...lead('ann'),classId:'7b',startsOn:day(8)});
  await edit(cfg=>{cfg.roleAssignments=[];});
  assert.equal((await classes())[1].subjectTeachers.length,0);
  assert.ok(!(await rpc()).allocations.some(a=>a.teacherId==='ann'));
  await reject(save({...lead('ann'),classId:'7b',startsOn:day(8)}),'22023');
  await edit(cfg=>{cfg.campuses[0].staffIds=cfg.campuses[0].staffIds.filter(id=>id!=='ira');});
  assert.ok(!(await rpc()).allocations.some(a=>a.teacherId==='ira'));
  await edit(cfg=>{cfg.members.find(item=>item.id==='maya').status='Revoked';});
  assert.equal((await classes())[0].classTeacherId,undefined);
  assert.deepEqual((await classes())[0].subjectTeachers,[]);
  assert.deepEqual((await rpc()).allocations,[]);
  await edit(cfg=>{cfg.members.find(item=>item.id==='maya').status='Active';});
  assert.deepEqual((await rpc()).allocations,[]);
  console.log('PASS legacy roster edits, campus, additional role and active membership removal cancel current and future access');

  // Create enough changes to page backward and verify stable snapshots after renames and class deletion.
  let old=null;
  for(let i=1;i<=33;i++) {
    const data=await save({...lead('maya','Maths'),classId:'7b',startsOn:day(5),periods:i,replaceId:old});
    old=data.events[0].allocation.id;
  }
  await edit(cfg=>{
    cfg.members.find(item=>item.id==='maya').name='New teacher name';
    cfg.classes=cfg.classes.filter(c=>c.id!=='7b');
  });
  const final=await rpc();
  assert.deepEqual(final.allocations,[]);
  assert.equal(final.events.length,30);
  assert.ok(final.hasMore);
  assert.equal(final.events[1].teacherName,'maya teacher');
  assert.equal(final.events[1].className,'Grade 7 B');
  assert.equal(final.events[1].allocation.periods,33);
  assert.equal(final.events[1].previous.periods,32);
  const history=[...final.events];
  let cursor=final;
  while (cursor.hasMore) {
    const before=cursor.events.at(-1).id;
    cursor=await rpc('read',{before});
    assert.ok(cursor.events.length>0&&cursor.events.every(e=>e.id<before));
    history.push(...cursor.events);
  }
  const count=async table=>(await one('select count(*)::int n from '+table+' where workspace_id=$1',[school])).n;
  assert.equal(history.length,await count('academyos_teacher_allocation_events'));
  assert.equal(new Set(history.map(e=>e.id)).size,history.length);
  assert.deepEqual(history.slice(-2),initial.events);
  assert.ok(history.every(e=>e.at&&e.actor));
  assert.equal((await one("select count(*)::int n from academyos_teacher_allocation_events where workspace_id=$1 and action<>'imported' and actor_id is distinct from $2",[school,owner])).n,0);
  await reject(rpc('read',{before:0}),'22023');
  assert.ok((await one("select count(*)::int n from academyos_workspace_events where workspace_id=$1 and source='academyos_teacher_allocations'",[school])).n>0);
  assert.deepEqual(await rpc('read',{},rival,other),{...otherData,today:day(5)});
  await db.query('delete from academyos_workspaces where id=$1',[school]);
  for (const table of ['academyos_teacher_allocations','academyos_teacher_allocation_events']) assert.equal(await count(table),0);
  console.log('PASS stable workload and actor history, pagination, class deletion, change feed and offboarding');
}

check().catch(error=>{
  console.error(error.message,error.code,error.where||'',error.detail||'',error.stack?.slice(-600));
  process.exitCode=1;
}).finally(()=>db.close());
