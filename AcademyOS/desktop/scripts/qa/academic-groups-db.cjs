// In-memory PostgreSQL only. Set PGLITE_MODULE to the local @electric-sql/pglite package.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const sql = file => readFileSync(join(__dirname,'../../supabase',file+'.sql'),'utf8').replaceAll('\r\n','\n');
const migration = file => sql('migrations/'+file);
const uuid = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const one = async (query,args) => (await db.query(query,args)).rows[0];
const reject = (promise,code) => assert.rejects(promise,e=>{assert.equal(e.code,code,e.message);return true;});
const date = async n => (await one("select ((now() at time zone 'Asia/Kolkata')::date+$1::int)::text d",[n])).d;

async function install() {
  await db.exec(`
    create role service_role bypassrls; create role anon; create role authenticated;
    create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql as 'select null::uuid';
    create table academyos_timezone_names(name text primary key);
    insert into academyos_timezone_names values ('Asia/Kolkata');
    create table academyos_timetable_periods(id uuid,workspace_id uuid,school_date date,class_id text);
    create table academyos_attendance_entries(period_id uuid);
    create table academyos_admissions(id uuid,workspace_id uuid,enrolled_class_id text,stage text);
    create table academyos_admission_events(admission_id uuid,stage text,recorded_at timestamptz);
    create table academyos_report_runs(workspace_id uuid,academic_year text,status text);
  `);
  await db.exec(sql('schema'));
  await db.exec(sql('invitations'));
  for (const file of ['20261128164000_house_points','20261204070000_student_master_register',
    '20261206020000_workspace_change_feed','20261212010000_student_transfers','20261215010000_student_rollover',
    '20261215070000_academic_periods','20261215080000_academic_period_locks']) {
    await db.exec(migration(file));
  }
}

async function check() {
  await install();
  const [school,other,red,blue,gold,workshop,writing,reading,maths]=[1,2,3,4,5,6,7,8,9].map(uuid);
  const owner={id:null,user:uuid(10)},rival={id:null,user:uuid(11)};
  const principal={id:'p',user:uuid(12),name:'Ravi Raj',role:'Principal'};
  const office={id:'o',user:uuid(13),name:'Sam Das',role:'Front office'};
  const teacher={id:'t',user:uuid(14),name:'Anita Roy',role:'Teacher'};
  const second={id:'u',user:uuid(15),name:'Jo Sen',role:'Director'};
  const south={id:'s',user:uuid(16),name:'Lea Shah',role:'Teacher'};
  const staff=[principal,office,teacher,second,south];
  const baseline={
    version:1,school:{slug:'north',timezone:'Asia/Kolkata',email:'admin@example.test'},
    academic:{name:'Current',start:await date(-365),end:await date(-1),subjects:['Maths','English','ENGLISH']},
    campuses:[
      {id:'n',name:'North',inChargeId:'p',staffIds:['o','t','u','inactive'],studentIds:['a','b','c','unplaced']},
      {id:'s',name:'South',staffIds:['o','s'],studentIds:['d']},
    ],
    classes:[
      {id:'6a',campusId:'n',grade:'Grade 6',section:'A',studentIds:['a']},
      {id:'6b',campusId:'n',grade:'Grade 6',section:'B',studentIds:['b']},
      {id:'7a',campusId:'n',grade:'Grade 7',section:'A',studentIds:['c']},
      {id:'6s',campusId:'s',grade:'Grade 6',section:'A',studentIds:['d']},
    ],
    students:['a','b','c','d','unplaced'].map((id,i)=>({
      id,name:['Asha Roy','Bina Kohli','Cam Guha','Dipa Ali','Eli Lal'][i],admissionNo:'A'+i,grade:i===2?'Grade 7':'Grade 6',
    })),
    members:[
      {id:'admin',name:'Adi Jain',role:'School Admin',email:'admin@example.test',status:'Active'},
      {id:'inactive',name:'Former teacher',role:'Teacher',status:'Revoked'},
      ...staff.map(({id,name,role})=>({id,name,role,status:'Active',email:id+'@example.test'})),
    ],
    roleAssignments:[{memberId:second.id,userId:second.user,roles:['Teacher']}],
  };
  await db.query('insert into auth.users(id) select unnest($1::uuid[])',[[owner,rival,...staff].map(m=>m.user)]);
  for (const [workspace,user,slug] of [[school,owner,'north'],[other,rival,'rival']]) {
    await db.query(`insert into academyos_workspaces(id,owner_id,slug,school_name,configuration)
      values($1,$2,$3,'Example School',$4)`,[workspace,user.user,slug,{...baseline,school:{...baseline.school,slug}}]);
  }
  for (const m of staff) {
    await db.query(`insert into academyos_invitations(workspace_id,member_id,user_id,name,role,email,status)
      values($1,$2,$3,$4,$5,$6,'accepted')`,[school,m.id,m.user,m.name,m.role,m.id+'@example.test']);
  }
  let revision=1;
  const house=(action,id,values)=>db.query('select academyos_write_house_points($1,$2,$3,null,$4,$5,$6,current_date)',
    [school,revision,owner.user,action,id,values]);
  await house('create_house',red,{campusId:'n',name:'Red'});
  await db.exec(migration('20261215100000_academic_groups'));
  const rpc=async (action,values={},actor=owner,rev=revision,workspace=school)=>
    (await one('select academyos_academic_groups($1,$2,$3,$4,$5,$6) data',
      [workspace,rev,actor.user,actor.id,action,values])).data;
  const read=(actor,campusId='n')=>rpc('read',{campusId},actor);
  const group=async id=>(await read()).groups.find(g=>g.id===id);
  const history=(id,actor,before)=>rpc('history',{campusId:'n',id,before},actor);
  const save=async configuration=>{
    await db.query('update academyos_workspaces set configuration=$1,revision=revision+1 where id=$2',[configuration,school]);
    revision++;
  };
  const setup=()=>one('select configuration,revision from academyos_workspaces where id=$1',[school]);
  const composite={id:workshop,kind:'composite',name:'Number work',campusId:'n',subject:'Maths',revision:0,
    capacity:3,teacherIds:['t','u'],studentIds:['a','c']};
  for (const role of ['anon','authenticated','service_role']) {
    await db.exec('set role '+role);
    for (const table of ['academyos_academic_groups','academyos_group_rosters','academyos_academic_group_events']) {
      await reject(db.query('select * from '+table),'42501');
      if (table!=='academyos_group_rosters') await reject(db.query('delete from '+table),'42501');
    }
    await reject(db.query("select academyos_group_people('{}','n')"),'42501');
    if (role!=='service_role') {
      await reject(read(),'42501');
      await reject(rpc('create',composite),'42501');
    }
  }
  await house('create_house',blue,{campusId:'n',name:'Blue'});
  await house('create_house',gold,{campusId:'s',name:'Gold'});
  await reject(read(rival),'42501');
  await reject(read(teacher),'42501');
  await reject(read(second),'42501');
  await reject(read({...principal,user:office.user}),'42501');
  await reject(read(principal,'s'),'42501');
  await reject(rpc('create',{...composite,campusId:'s'},principal),'42501');
  await reject(rpc('read',{},principal,revision,other),'42501');
  await reject(rpc('read',{},owner,revision,other),'42501');
  await reject(rpc('read',{},owner,revision+1),'40001');
  await db.query("update academyos_invitations set email='former@example.test' where member_id='p'");
  await reject(read(principal),'42501');
  await db.query("update academyos_invitations set email='p@example.test' where member_id='p'");
  await db.query("update academyos_invitations set status='revoked' where member_id='p'");
  await reject(read(principal),'42501');
  await db.query("update academyos_invitations set status='accepted' where member_id='p'");
  const first=await rpc('read',{},principal);
  assert.deepEqual(first.campuses,[{id:'n',name:'North'}]);
  assert.equal(first.campusId,'n');
  assert.equal(first.timezone,'Asia/Kolkata');
  assert.deepEqual(first.subjects,baseline.academic.subjects);
  assert.deepEqual(first.teachers,[{id:'t',name:'Anita Roy'},{id:'u',name:'Jo Sen'}]);
  assert.deepEqual(first.students.map(s=>s.id),['a','b','c']);
  assert.deepEqual(first.students[1],{id:'b',name:'Bina Kohli',classId:'6b',className:'Grade 6 B'});
  assert.deepEqual(first.groups.map(g=>g.id),[blue,red]);
  assert.deepEqual((await read(office,'s')).groups.map(g=>g.id),[gold]);
  assert.deepEqual(await history(red),{events:[],next:null});
  assert.deepEqual(await group(red),{id:red,kind:'house',name:'Red',subject:'',capacity:null,archived:false,
    revision:0,teacherIds:[],studentIds:[]});
  // Unassigned staff cannot read even the default campus. A named campus
  // alone cannot make a graduated or ambiguously placed student eligible.
  const imported=structuredClone(baseline);
  delete imported.campuses[0].inChargeId;
  imported.classes[3].studentIds.push('a');
  imported.students[1].graduatedOn='2026-03-31';
  imported.students[2].admissionNo='';
  await db.exec('begin');
  await save(imported);
  assert.deepEqual((await read()).students,[]);
  await reject(rpc('read',{},principal),'42501');
  await db.exec('rollback');
  revision--;
  console.log('PASS private tables, school and campus scope, staff roles, class eligibility and existing houses');

  for (const bad of [
    {id:'bad'},{kind:'class'},{kind:'house'},{revision:1},{revision:null},{revision:'0'},{revision:-1},
    {subject:'Geography'},{subject:''},{subject:null},{name:' '},{name:'A'.repeat(101)},{name:'a\nb'},
    {capacity:null},{capacity:'3'},{capacity:5001},{capacity:1},{capacity:2.5},{capacity:0},
    {studentIds:['d']},{studentIds:['unplaced']},{studentIds:['a','a']},{studentIds:[null]},{studentIds:{}},
    {teacherIds:['inactive']},{teacherIds:['s']},{teacherIds:['p']},{teacherIds:['u','u']},{teacherIds:['z']},
    {teacherIds:null},{teacherIds:'t'},{teacherIds:[123]},
  ]) await reject(rpc('create',{...composite,...bad},office),'22023');
  await reject(rpc('create',{...composite,id:red}),'23505');
  assert.deepEqual(await rpc('create',composite,principal),{saved:true});
  await reject(house('create_house',workshop,{campusId:'n',name:'Green'}),'23505');
  await reject(rpc('create',{...composite,id:uuid(20),name:' NUMBER    Work '}),'23505');
  await reject(rpc('update',{...composite,revision:1,campusId:'s'},office),'42501');
  await reject(rpc('update',{...composite,revision:1,kind:'elective'}),'40001');
  await reject(rpc('history',{campusId:'s',id:workshop},office),'42501');
  await reject(rpc('history',{campusId:'n',id:workshop},rival,revision,other),'42501');
  await reject(history(workshop,office,-1),'22023');
  const updated={...composite,name:'Workshop',revision:1,studentIds:['b','a']};
  await rpc('update',updated,office);
  await reject(rpc('update',updated,principal),'40001');
  await rpc('update',{...updated,revision:2,studentIds:['a','b']},office);
  const log=await history(workshop);
  assert.equal(log.events.length,2);
  assert.equal(log.events[0].actor,office.name);
  assert.equal(log.events[1].actor,principal.name);
  assert.ok(Number.isFinite(Date.parse(log.events[0].recordedAt)));
  assert.equal(log.events[1].before,null);
  assert.deepEqual(log.events[1].removed,{students:[],teachers:[]});
  assert.deepEqual(log.events[1].added.students,log.events[1].after.students);
  assert.deepEqual(log.events[0].added,{students:['Bina Kohli (Grade 6 B)'],teachers:[]});
  assert.deepEqual(log.events[0].before,log.events[1].after);
  assert.deepEqual(log.events[0].after,{name:'Workshop',subject:'Maths',capacity:3,archived:false,
    teachers:['Anita Roy','Jo Sen'],students:['Asha Roy (Grade 6 A)','Bina Kohli (Grade 6 B)']});
  assert.deepEqual(await setup(),{configuration:baseline,revision});
  console.log('PASS cross-class groups, validation, duplicate and stale edits, immutable snapshots and unchanged setup');

  const elective={...composite,id:writing,kind:'elective',name:'Writing',subject:'English',studentIds:['a','b']};
  const otherClass={...elective,id:reading,name:'Reading'};
  await rpc('create',elective,office);
  await reject(rpc('create',otherClass),'40001');
  await reject(rpc('create',{...otherClass,subject:'ENGLISH'}),'40001');
  await rpc('create',{...otherClass,studentIds:[],teacherIds:[]});
  await rpc('create',{...otherClass,id:maths,name:'Algebra',subject:'Maths'});
  await reject(rpc('update',{...otherClass,revision:1}),'40001');
  await reject(rpc('update',{...otherClass,id:maths,revision:1}),'40001');
  const archive={id:writing,campusId:'n',revision:1,kind:'elective'};
  await rpc('archive',archive,principal);
  await reject(rpc('archive',archive),'40001');
  await reject(rpc('update',{...elective,revision:2}),'40001');
  const archived=await group(writing);
  assert.equal(archived.archived,true);
  assert.deepEqual(archived.studentIds,[]);
  assert.deepEqual(archived.teacherIds,[]);
  const audit=(await history(writing)).events[0];
  assert.equal(audit.action,'archive');
  assert.equal(audit.after.archived,true);
  assert.deepEqual(audit.before.students,log.events[0].after.students);
  await rpc('update',{...otherClass,revision:1});
  for (let i=2;i<=28;i++) await rpc('update',{...otherClass,revision:i,name:'Reading '+i});
  const page=await history(reading);
  assert.equal(page.events.length,25);
  assert.equal(page.next,page.events.at(-1).id);
  const older=await history(reading,principal,page.next);
  assert.equal(older.events.length,4);
  assert.equal(older.next,null);
  assert.equal(older.events.at(-1).action,'create');
  assert.ok(older.events[0].id<page.next);
  console.log('PASS elective conflict checks, archive, release of seats and history pagination');

  const redRoster={...composite,id:red,name:'Red',kind:'house',subject:'',studentIds:['a','b','c']};
  const blueRoster={...redRoster,id:blue,name:'Blue'};
  await reject(rpc('create',redRoster),'22023');
  await reject(rpc('update',{...redRoster,name:'Rename'}),'22023');
  await reject(rpc('update',{...redRoster,subject:'Maths'}),'22023');
  await reject(rpc('update',{...redRoster,capacity:null}),'22023');
  await reject(rpc('update',{...redRoster,id:gold}),'42501');
  await reject(rpc('archive',{...archive,id:red,kind:'house'}),'22023');
  await rpc('update',redRoster,principal);
  await reject(rpc('update',redRoster),'40001');
  await reject(rpc('update',blueRoster),'40001');
  assert.equal((await history(red)).events[0].before.capacity,null);
  await house('archive_house',red,{revision:1});
  assert.equal((await group(red)).archived,true);
  assert.deepEqual((await group(red)).studentIds,[]);
  assert.equal((await history(red)).events[0].before.students.length,3);
  await reject(rpc('update',{...redRoster,revision:2}),'40001');
  await rpc('update',blueRoster);
  await house('restore_house',red,{revision:2});
  assert.deepEqual((await group(red)).studentIds,[]);
  await reject(rpc('update',{...redRoster,revision:3}),'40001');
  await house('rename_house',blue,{revision:1,name:'Sky'});
  assert.equal((await group(blue)).name,'Sky');
  const rename=(await history(blue)).events[0];
  assert.equal(rename.before.name,'Blue');
  assert.equal(rename.after.name,'Sky');
  assert.equal(rename.actor,'Adi Jain');
  await reject(rpc('update',{...blueRoster,revision:1}),'40001');
  assert.deepEqual(await setup(),{configuration:baseline,revision});
  console.log('PASS existing house identity, one house per student, archive, restore and rename');

  const changed=structuredClone(baseline);
  changed.classes[0].studentIds.push('b');
  changed.classes[1].studentIds=[];
  changed.students[1].name=changed.students[0].name;
  changed.members.find(m=>m.id==='u').name=teacher.name;
  changed.members.find(m=>m.id==='p').status='Revoked';
  await save(changed);
  await reject(read(principal),'42501');
  assert.deepEqual((await group(workshop)).studentIds,['a','b']);
  assert.equal((await read()).students.find(s=>s.id==='b').className,'Grade 6 A');
  assert.deepEqual(await history(workshop),log);
  const twins={...composite,id:uuid(30),name:'Extra support',teacherIds:['t'],studentIds:['a']};
  await rpc('create',twins);
  await rpc('update',{...twins,revision:1,teacherIds:['u'],studentIds:['b']});
  const swaps=await history(twins.id);
  assert.equal(swaps.events.length,2);
  assert.deepEqual(swaps.events[0].before,swaps.events[0].after);
  assert.deepEqual(swaps.events[0].added,{students:['Asha Roy (Grade 6 A)'],teachers:[teacher.name]});
  assert.deepEqual(swaps.events[0].removed,swaps.events[0].added);
  assert.deepEqual((await group(twins.id)).teacherIds,['u']);
  assert.deepEqual((await group(twins.id)).studentIds,['b']);
  await db.exec('reset role');
  const privateLog=await one(`select actor_id,before_entry,after_entry from academyos_academic_group_events
    where workspace_id=$1 and group_id=$2 order by id desc limit 1`,[school,twins.id]);
  assert.equal(privateLog.actor_id,owner.user);
  assert.deepEqual(privateLog.before_entry.teacherIds,['t']);
  assert.deepEqual(privateLog.after_entry.teacherIds,['u']);
  assert.deepEqual(privateLog.before_entry.studentIds,['a']);
  assert.deepEqual(privateLog.after_entry.studentIds,['b']);
  const promoted=await one(`select academyos_group_difference($1,$2) added,academyos_group_difference($2,$1) removed`,
    [{studentIds:['b'],students:['Asha Roy (Grade 7 A)']},
     {studentIds:['b','c'],students:['Asha Roy (Grade 6 A)','Cam Guha (Grade 7 A)']}]);
  assert.deepEqual(promoted.added.students,[]);
  assert.deepEqual(promoted.removed.students,['Cam Guha (Grade 7 A)']);
  await db.exec('set role service_role');

  // Apply a previously scheduled transfer exactly as the register scheduler does.
  await db.exec('reset role');
  await db.query(`insert into academyos_student_transfers(id,workspace_id,student_id,source,destination,rte,effective_on,
    reason,requested_by,member_id,requested_name)
    select $1,id,'a',academyos_placement(configuration,configuration#>'{classes,0}'),
      academyos_placement(configuration,configuration#>'{classes,3}'),false,$2,'Campus move',$3,$4,$5
    from academyos_workspaces where id=$6`,[uuid(32),await date(-1),office.user,office.id,office.name,school]);
  await db.query('select academyos_apply_student_transfer($1,$2)',[school,uuid(32)]);
  await db.exec('set role service_role');
  revision++;
  assert.equal((await history(workshop)).events[0].actor,office.name);
  Object.assign(changed,(await setup()).configuration);
  changed.campuses[0].studentIds=['b','c'];
  changed.roleAssignments=[];
  await save(changed);
  const synced=await group(blue);
  assert.deepEqual(synced.studentIds,['b','c']);
  assert.deepEqual(synced.teacherIds,['t']);
  assert.deepEqual((await group(workshop)).studentIds,['b']);
  assert.deepEqual((await group(twins.id)).teacherIds,[]);
  assert.equal((await history(workshop)).events[0].action,'sync');
  await reject(rpc('update',{...updated,revision:2}),'40001');
  await rpc('update',{...redRoster,id:gold,campusId:'s',name:'Gold',studentIds:['a'],teacherIds:['s']},office);
  changed.campuses[0].staffIds=['o'];
  await save(changed);
  assert.deepEqual((await group(workshop)).teacherIds,[]);
  assert.deepEqual((await group(blue)).teacherIds,[]);
  assert.deepEqual((await history(workshop)).events.at(-1),log.events.at(-1));
  console.log('PASS same-campus moves, identical names, teacher role loss, transfers and durable private IDs');

  // Exercise the actual approved rollover, retaining one house member and graduating another.
  // The fixture was created today. Move its placement dates back to the outgoing year.
  await db.exec('reset role');
  await db.query(`update academyos_student_placements set starts_on=starts_on-7,ends_before=ends_before-7
    where workspace_id=$1`,[school]);
  await db.exec('set role service_role');
  const rollover=async (action,payload)=>(await one('select academyos_student_rollover($1,$2,$3,null,$4,$5) data',
    [school,revision,owner.user,action,payload])).data;
  const batch=await rollover('preview',{name:'Next',start:await date(0),end:await date(365),
    rows:changed.classes.flatMap(k=>k.studentIds.map(studentId=>({
      studentId,sourceId:k.id,action:studentId==='c'?'graduate':'retain',destinationId:studentId==='c'?null:k.id,
    })))});
  await rollover('approve',{batchId:batch.batchId,startNow:true});
  revision++;
  assert.ok((await read()).groups.filter(g=>g.kind!=='house').every(g=>g.archived));
  assert.equal((await group(blue)).archived,false);
  assert.deepEqual((await group(blue)).studentIds,['b']);
  assert.equal((await history(workshop)).events[0].actor,'School Admin');
  assert.equal((await history(workshop)).events[0].after.archived,true);
  assert.deepEqual((await read()).students.map(s=>s.id),['b']);
  await rpc('create',{...composite,id:uuid(31),name:'Workshop',teacherIds:[],studentIds:['b']});
  const next=(await setup()).configuration;
  next.academic.subjects=['English'];
  await save(next);
  assert.equal((await group(uuid(31))).archived,true);
  assert.deepEqual((await group(blue)).studentIds,['b']);
  assert.ok(await one("select 1 from academyos_workspace_events where workspace_id=$1 and source='academyos_academic_groups'",[school]));
  await db.exec('reset role');
  await db.query('delete from academyos_workspaces where id=$1',[school]);
  for (const table of ['academyos_academic_groups','academyos_academic_group_events']) {
    assert.equal((await one('select count(*)::int n from '+table)).n,0);
  }
  console.log('PASS approved year rollover, retained houses, archived teaching groups, change feed and offboarding');
}

check().catch(error=>{
  console.error(error.message,error.code,error.where||'',error.detail||'',error.stack?.slice(-550));
  process.exitCode=1;
}).finally(()=>db.close());
