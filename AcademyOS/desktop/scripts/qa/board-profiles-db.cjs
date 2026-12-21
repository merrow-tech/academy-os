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
    '20261206020000_workspace_change_feed','20261212010000_student_transfers','20261215010000_student_rollover',
    '20261215070000_academic_periods','20261215080000_academic_period_locks','20261215100000_academic_groups',
    '20261215110000_subject_profiles','20261215120000_board_profiles']) {
    await db.exec(migration(file));
  }
}

async function check() {
  await install();
  const [school,other]=[1,2].map(uuid);
  const owner={user:uuid(3),id:null},rival={user:uuid(4),id:null};
  const director={user:uuid(5),id:'d',name:'Devi Rao',role:'Director'};
  const deputy={user:uuid(6),id:'p',name:'Ali Sen',role:'Principal'};
  const teacher={user:uuid(7),id:'t',name:'Asha Roy',role:'Teacher'};
  const shadow={user:owner.user,id:'s',name:'Admin',role:'Director'};
  const former={user:uuid(8),id:'f',name:'Previous',role:'Director'};
  const staff=[director,deputy,teacher,shadow,former];
  const setup={
    version:1,school:{slug:'north',email:'admin@example.test'},
    members:[{id:'admin',role:'School Admin',status:'Active',name:'Mina Das',email:'admin@example.test'},
      ...staff.map(({id,name,role})=>({id,name,role,status:id===former.id?'Revoked':'Active',email:id+'@example.test'}))],
    roleAssignments:[
      {memberId:teacher.id,userId:deputy.user,roles:['Director']},
      {memberId:deputy.id,userId:deputy.user,roles:['Director']},
    ],
  };
  await db.query('insert into auth.users(id) select unnest($1::uuid[])',[[3,4,5,6,7,8].map(uuid)]);
  for (const [id,user,slug] of [[school,owner,'north'],[other,rival,'south']]) {
    await db.query("insert into academyos_workspaces(id,owner_id,slug,school_name,configuration) values($1,$2,$3,'Example School',$4)",
      [id,user.user,slug,{...setup,school:{...setup.school,slug}}]);
  }
  for (const m of staff) {
    await db.query("insert into academyos_invitations(workspace_id,member_id,user_id,name,role,email,status) values($1,$2,$3,$4,$5,$6,'accepted')",
      [school,m.id,m.user,m.name,m.role,m.id+'@example.test']);
  }
  const rpc=async (action,values={},actor=owner,workspace=school,revision=1)=>
    (await one('select academyos_board_profiles($1,$2,$3,$4,$5,$6) data',
      [workspace,revision,actor.user,actor.id,action,values])).data;
  const read=actor=>rpc('read',{},actor);
  const write=(action,revision,values={},actor=owner)=>rpc(action,{revision,...values},actor);
  const approve=revision=>write('approve',revision,{},director);
  const save=(revision,profile)=>write('save',revision,{profile});
  const schoolData=()=>one('select revision,configuration,updated_at from academyos_workspaces where id=$1',[school]);
  const baseline=await schoolData();
  const template={name:'Term exam',maxMarks:80,theory:70,practical:20,internal:10};
  const profile={board:'CBSE',stateBoard:'',passPercent:40,attendancePercent:70,languages:2,notes:'',templates:[template]};
  const state={...profile,board:'State',stateBoard:'West Bengal',notes:'Review\nnext year.'};
  const blank={revision:0,active:null,pending:null,events:[]};
  assert.ok((await one("select relrowsecurity from pg_class where oid='academyos_board_profiles'::regclass")).relrowsecurity);
  for (const role of ['anon','authenticated','service_role']) {
    await db.exec('set role '+role);
    for (const statement of ['select * from academyos_board_profiles','delete from academyos_board_profiles',
      'update academyos_board_profiles set revision=4','insert into academyos_board_profiles default values',
      'select * from academyos_board_versions',"select academyos_validate_board_profile('{}')",
      "select academyos_board_integer('0',0,1)","select academyos_board_text('null',0,1,true)"]) {
      await reject(db.query(statement),'42501');
    }
    if (role!=='service_role') {
      await reject(read(),'42501');
      await reject(save(0,profile),'42501');
    }
  }
  for (const actor of [teacher,rival,shadow,former,{...director,user:deputy.user},{...owner,user:null}])
    await reject(read(actor),'42501');
  for (const actor of [owner,director,deputy]) await reject(rpc('history',{},actor,other),'42501');
  await reject(rpc('read',{},owner,school,2),'40001');
  await db.query("update academyos_invitations set status='revoked' where member_id='d'");
  await reject(read(director),'42501');
  await db.query("update academyos_invitations set status='accepted',email='old@example.test' where member_id='d'");
  await reject(read(director),'42501');
  await db.query("update academyos_invitations set email='d@example.test' where member_id='d'");
  for (const actor of [owner,director,deputy]) assert.deepEqual(await read(actor),blank);
  for (const action of ['save','restore','discard','submit']) await reject(write(action,0,{},director),'42501');
  for (const action of ['approve','return']) await reject(write(action,0),'42501');
  console.log('PASS private ledger, primary and additional Director roles, membership revocation, separate accounts and school isolation');

  await reject(rpc('delete'),'22023');
  await reject(rpc('save',null),'22023');
  await reject(rpc('save',{revision:0,profile,version:4}),'22023');
  for (const n of [null,'1',-1,1.5,2147483648,{},[]]) {
    await reject(save(n,profile),'22023');
    await reject(rpc('history',{before:n}),'22023');
    await reject(write('restore',0,{version:n}),'22023');
  }
  for (const bad of [
    {board:null},{board:'Other'},{stateBoard:' '},{stateBoard:undefined},{board:'State'},{board:'State',stateBoard:' x '},
    {board:'State',stateBoard:'a'.repeat(101)},{board:'State',stateBoard:'Two\nlines'},{extra:true},
    {passPercent:101},{passPercent:-1},{passPercent:1.5},{passPercent:'50'},{attendancePercent:undefined},
    {attendancePercent:-1},{attendancePercent:101},{languages:6},{languages:-1},{languages:2.5},{languages:null},
    {notes:'a'.repeat(1001)},{notes:'\t'},{notes:123},{templates:[]},{templates:null},{templates:{}},
    {templates:[null]},{templates:[template,{...template,name:'  TERM    exam  '}]},
    {templates:Array.from({length:13},(_,i)=>({...template,name:'Test '+i}))},
  ]) await reject(save(0,{...profile,...bad}),'22023');
  for (const bad of [
    {name:' '},{name:12},{name:'x'.repeat(61)},{name:'Exam\t1'},{maxMarks:0},{maxMarks:1001},{maxMarks:1.5},
    {theory:71},{theory:-1,practical:91},{theory:70.5,practical:19.5},{practical:null},{practical:'20'},
    {internal:undefined},{internal:101},{extra:1},
  ]) await reject(save(0,{...profile,templates:[{...template,...bad}]}),'22023');
  await reject(write('submit',0),'40001');
  await reject(write('discard',0),'40001');
  await reject(approve(0),'40001');
  assert.deepEqual(await read(),blank);
  console.log('PASS strict board, percentage, language, template, notes and revision validation');

  const first=await save(0,profile);
  assert.equal(first.revision,1);
  assert.deepEqual(first.pending,{profile,status:'draft',updatedAt:first.events[0].at,updatedBy:'Mina Das',reason:null,restoredFrom:null});
  assert.ok(Number.isFinite(Date.parse(first.events[0].at)));
  assert.deepEqual(await read(director),{...blank,revision:1});
  await reject(save(0,state),'40001');
  await reject(approve(1),'40001');
  const edited=await save(1,{...state,stateBoard:' West   Bengal ',notes:'\r\n Review\r\nnext year. ',
    templates:[{...template,name:' Term    exam '} ]});
  assert.deepEqual(edited.pending.profile,state);
  const submitted=await write('submit',2);
  assert.equal(submitted.pending.status,'submitted');
  assert.equal(submitted.active,null);
  assert.deepEqual((await read(deputy)).pending,submitted.pending);
  assert.deepEqual((await read(director)).events,[submitted.events[0]]);
  await reject(save(3,profile),'40001');
  await reject(write('submit',3),'40001');
  await reject(write('discard',3),'40001');
  await reject(write('approve',3,{profile},director),'22023');
  await reject(write('approve',3,{},shadow),'42501');
  // Even if ownership changes while the review is pending, the original
  // submitter cannot approve under a newly eligible Director identity.
  await db.query('update academyos_workspaces set owner_id=$1 where id=$2',[rival.user,school]);
  await reject(write('approve',3,{},shadow),'42501');
  await db.query('update academyos_workspaces set owner_id=$1 where id=$2',[owner.user,school]);
  for (const reason of [null,undefined,{},'','\n  \r','\u00a0','Check\tthis','x'.repeat(501)])
    await reject(write('return',3,{reason},director),'22023');
  const returned=await write('return',3,{reason:'  Confirm the\r\npass mark.  '},director);
  assert.equal(returned.pending,null);
  assert.deepEqual(returned.events.map(e=>e.action),['return','submit']);
  const feedback=await read();
  assert.equal(feedback.pending.status,'returned');
  assert.equal(feedback.pending.reason,'Confirm the\npass mark.');
  assert.equal(feedback.pending.updatedBy,director.name);
  assert.equal(feedback.events[0].reason,feedback.pending.reason);
  await reject(approve(3),'40001');
  await reject(approve(4),'40001');
  await reject(write('submit',4),'40001');
  const corrected={...state,passPercent:45};
  assert.equal((await save(4,corrected)).pending.reason,null);
  const resubmitted=await write('submit',5);
  const approved=await write('approve',6,{},deputy);
  assert.equal(approved.revision,7);
  assert.equal(approved.pending,null);
  assert.deepEqual(approved.active,{version:1,profile:corrected,approvedAt:approved.events[0].at,approvedBy:deputy.name,
    submittedAt:resubmitted.pending.updatedAt,submittedBy:'Mina Das',restoredFrom:null});
  assert.deepEqual(approved.events.map(e=>e.action),['approve','submit','return','submit']);
  assert.deepEqual(await rpc('history'),{versions:[approved.active],hasMore:false});
  await reject(approve(6),'40001');
  await reject(approve(7),'40001');
  await reject(write('restore',7,{version:1}),'22023');
  assert.deepEqual(await schoolData(),baseline);
  console.log('PASS edit, submit, frozen review, return with feedback, resubmission, independent approval and stale decisions');

  const draft=await save(7,{...profile,board:'CISCE'});
  assert.deepEqual(draft.active,approved.active);
  assert.equal((await read(director)).pending,null);
  assert.equal((await write('discard',8)).pending,null);
  assert.deepEqual((await read()).active,approved.active);
  await save(9,profile);
  await write('submit',10);
  const second=await approve(11);
  assert.equal(second.active.version,2);
  assert.deepEqual(second.active.profile,profile);
  await reject(write('restore',12,{version:2}),'22023');
  await reject(write('restore',12,{version:3}),'22023');
  await reject(rpc('restore',{revision:0,version:1},rival,other),'22023');
  assert.deepEqual(await rpc('read',{},rival,other),blank);
  assert.deepEqual(await rpc('history',{},rival,other),{versions:[],hasMore:false});
  const restored=await write('restore',12,{version:1});
  assert.deepEqual(restored.pending.profile,corrected);
  assert.equal(restored.pending.status,'draft');
  assert.equal(restored.pending.restoredFrom,1);
  assert.equal(restored.events[0].version,1);
  assert.deepEqual(restored.active,second.active);
  assert.equal((await read(director)).pending,null);
  await reject(write('restore',13,{version:1}),'40001');
  const revisionProfile={...corrected,notes:'Adjusted from v1.'};
  assert.equal((await save(13,revisionProfile)).pending.restoredFrom,1);
  await write('submit',14);
  assert.equal((await read(director)).pending.restoredFrom,1);
  const third=await approve(15);
  assert.equal(third.active.version,3);
  assert.deepEqual(third.active.profile,revisionProfile);
  assert.equal(third.active.restoredFrom,1);
  assert.deepEqual(await rpc('history'),{versions:[third.active,second.active,approved.active],hasMore:false});
  assert.equal((await save(16,profile)).pending.restoredFrom,null);
  await write('submit',17);
  await write('return',18,{reason:'Please revise.'},director);
  assert.equal((await write('discard',19)).pending,null);
  assert.deepEqual((await read()).active,third.active);
  console.log('PASS separate active and pending profiles, restore as a draft, immutable history and discard after return');

  let rev=20;
  for (let version=4;version<=12;version++) {
    await save(rev++,{...profile,passPercent:0,attendancePercent:100,languages:5,notes:'x'.repeat(1000),
      templates:Array.from({length:12},(_,i)=>({...template,name:'Test '+i,maxMarks:i===0?1:1000}))});
    await write('submit',rev++);
    assert.equal((await approve(rev++)).active.version,version);
  }
  const page=await rpc('history',{},director);
  assert.equal(page.hasMore,true);
  assert.deepEqual(page.versions.map(v=>v.version),[12,11,10,9,8,7,6,5,4,3]);
  const before=page.versions.at(-1).version;
  assert.deepEqual(await rpc('history',{before}),{versions:[second.active,approved.active],hasMore:false});
  assert.deepEqual(await rpc('history',{before:1}),{versions:[],hasMore:false});
  const current=await read();
  assert.equal(current.events.length,10);
  assert.equal(current.revision,rev);
  assert.equal(current.events[0].version,12);
  assert.deepEqual(current.active,page.versions[0]);
  assert.equal((await read(director)).events.length,10);
  assert.deepEqual(await schoolData(),baseline);
  const renamed=structuredClone(setup);
  renamed.members[0].name='New name';
  renamed.members.find(m=>m.id===director.id).role='Teacher';
  renamed.roleAssignments=[];
  await db.query('update academyos_workspaces set revision=2,configuration=$1 where id=$2',[renamed,school]);
  await reject(save(rev,profile),'40001');
  await reject(rpc('read',{},director,school,2),'42501');
  await reject(rpc('read',{},deputy,school,2),'42501');
  assert.deepEqual(await rpc('read',{},owner,school,2),current);
  const feed=await one("select count(*)::int n from academyos_workspace_events where workspace_id=$1 and source='academyos_board_profiles'",[school]);
  assert.equal(feed.n,rev);
  await db.exec('reset role');
  const log=(await db.query('select * from academyos_board_profiles where workspace_id=$1 order by revision',[school])).rows;
  assert.equal(log.length,rev);
  assert.equal(log[0].actor_id,owner.user);
  assert.equal(log[3].actor_id,director.user);
  assert.equal(log[3].member_id,director.id);
  assert.equal(log[3].reason,feedback.pending.reason);
  assert.equal(log[6].actor_id,deputy.user);
  assert.equal(log[12].action,'restore');
  assert.equal(log[12].restored_from,1);
  assert.deepEqual(log[12].profile,log[6].profile);
  assert.equal(log[15].restored_from,1);
  await db.query('delete from academyos_workspaces where id=$1',[school]);
  assert.equal((await one('select count(*)::int n from academyos_board_profiles')).n,0);
  console.log('PASS version pagination, immutable names, role loss, unchanged setup, private audit, change feed and offboarding');
}

check().catch(error=>{
  console.error(error.message,error.code,error.where||'',error.detail||'',error.stack?.slice(-600));
  process.exitCode=1;
}).finally(()=>db.close());
