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
    '20261215070000_academic_periods','20261215080000_academic_period_locks','20261215100000_academic_groups']) {
    await db.exec(migration(file));
  }
}

async function check() {
  await install();
  const [school,owner,club,spanish,ensemble,indigo,empty]=[1,2,3,4,5,6,7].map(uuid);
  const south={id:'s',name:'South',studentIds:[]};
  const teacher={memberId:'t',subject:'Spanish'};
  const schoolSetup={
    version:1,school:{slug:'north',timezone:'Asia/Kolkata'},
    members:[{id:'t',role:'Teacher',status:'Active',name:'Reva Singh'}],
    campuses:[{id:'n',name:'North',staffIds:['t'],studentIds:['a','b','c']},south],
    students:['a','b','c'].map((id,i)=>({id,admissionNo:'A'+i,name:'Pupil '+id,grade:i===2?'Grade 7':'Grade 6'})),
    academic:{name:'Current',start:await date(-365),end:await date(-1),
      subjects:['Music','Spanish','French','Drama'],grades:['Grade 6','Grade 7','Grade 8']},
    classes:[
      {id:'6a',grade:'Grade 6',section:'A',campusId:'n',studentIds:['a'],subjectTeachers:[teacher]},
      {id:'6b',grade:'Grade 6',section:'B',campusId:'n',studentIds:['b']},
      {id:'7a',grade:'Grade 7',section:'A',campusId:'n',studentIds:['c']},
      {id:'6s',grade:'Grade 6',section:'A',campusId:'s',studentIds:[]},
    ],
  };
  const sixth={grade:'Grade 6',rule:'elective',language:'second',theory:80,practical:20};
  const seventh={...sixth,grade:'Grade 7',rule:'compulsory',theory:100,practical:0};
  const spoken={name:'Spanish',code:'LA.01',offerings:[sixth,seventh]};
  const music={name:'Music',code:'3_ART-MUS',offerings:[{...seventh,language:'none',theory:0,practical:100}]};
  const french={...spoken,name:'French',code:'FR2',offerings:[sixth]};
  const profiles=[spoken,music,french];
  const config=subjectProfiles=>({...schoolSetup,academic:{...schoolSetup.academic,subjectProfiles}});
  const insert=state=>db.query(`insert into academyos_workspaces(id,owner_id,slug,school_name,configuration)
    values($1,$2,'north','Example School',$3)`,[school,owner,state]);
  const read=()=>one('select configuration,revision from academyos_workspaces where id=$1',[school]);
  const save=state=>db.query('update academyos_workspaces set configuration=$1,revision=revision+1 where id=$2',[state,school]);
  const rpc=async (action,values)=>(await one('select academyos_academic_groups($1,$2,$3,null,$4,$5) data',
    [school,(await read()).revision,owner,action,values])).data;
  const group=async id=>(await rpc('read',{})).groups.find(g=>g.id===id);
  const history=id=>rpc('history',{campusId:'n',id});
  const blocked=(promise,message)=>assert.rejects(promise,{code:'P0001',message});
  const classConflict='Update class subject teachers before changing the subjects offered for this grade.';
  const groupConflict='Update or archive affected academic groups before changing subject offerings or student grades.';
  await db.query('insert into auth.users(id) values($1)',[owner]);
  await db.exec(migration('20261215110000_subject_profiles'));
  for (const role of ['anon','authenticated','service_role']) {
    await db.exec('set role '+role);
    await reject(db.query("select academyos_subject_class_grades('{}')"),'42501');
    await reject(db.query("select academyos_subject_group_eligible('[]','elective','{}','{}')"),'42501');
  }
  await reject(insert(config([{...spoken,code:'lower'}])),'22023');
  await blocked(insert(config([{...spoken,offerings:[seventh]}])),classConflict);
  await insert(schoolSetup);
  const original=await read();
  for (const bad of [
    null,{},'bad',[false],[null],[{}],[{...spoken,name:'spanish'}],[{...spoken,name:'Missing'}],
    [spoken,{...spoken,code:'OTHER'}],[spoken,{...music,code:spoken.code}],
    [{...spoken,offerings:[]}],[{...spoken,offerings:null}],[{...spoken,offerings:{}}],
    [{...spoken,offerings:[seventh,seventh]}],[{...spoken,extra:true}],
    ...['',null,123,'AB C','-AB','Ñ','x','a.b','A'.repeat(21)].map(code=>[{...spoken,code}]),
  ]) await reject(save(config(bad)),'22023');
  for (const wrong of [
    {grade:'grade 6'},{grade:'Grade 6 '},{grade:null},{grade:'Grade 9'},{rule:'other'},{rule:undefined},
    {language:'fourth'},{language:null},{language:undefined},{code:'extra'},{theory:null},{theory:'80'},
    {theory:101,practical:-1},{theory:-1,practical:101},{practical:21},{practical:undefined},
    {theory:70.25,practical:29.75},{theory:[],practical:{}},
  ]) await reject(save(config([{...spoken,offerings:[{...sixth,...wrong}]}])),'22023');
  for (const extra of [
    {subjects:['Spanish',123]},{grades:['Grade 6','Grade 7',null]},
    {subjects:['Spanish','P'.repeat(101)],subjectProfiles:[{...spoken,name:'P'.repeat(101)}]},
    {grades:['G'.repeat(41)],subjectProfiles:[{...spoken,offerings:[{...sixth,grade:'G'.repeat(41)}]}]},
  ]) await reject(save({...schoolSetup,academic:{...config([spoken]).academic,...extra}}),'22023');
  assert.deepEqual(await read(),original);
  console.log('PASS private helpers, insert and setup validation, unique codes and grades, language and weights');

  const base={campusId:'n',id:club,revision:0,kind:'elective',name:'Drama club',subject:'Drama',
    teacherIds:['t'],studentIds:['a','c'],capacity:12};
  const language={...base,id:spanish,name:'Spanish class',subject:'Spanish',studentIds:['a','b']};
  const orchestra={...base,id:ensemble,name:'Orchestra',subject:'Music',kind:'composite',studentIds:['c']};
  await rpc('create',base);
  await rpc('create',language);
  const before=await history(spanish);
  await blocked(save(config([{...spoken,offerings:[seventh]}])),classConflict);
  await blocked(save(config([{...spoken,offerings:[{...sixth,rule:'compulsory'}]}])),groupConflict);
  await save(config(profiles));
  assert.deepEqual((await read()).configuration,config(profiles));
  const legacy=structuredClone(config(profiles));
  legacy.classes[1].subjectTeachers=[{...teacher,subject:'Old name'}];
  await save(legacy);
  await save(config(profiles));
  await reject(save(schoolSetup),'40001');
  await reject(save({...config(profiles),academic:{...config(profiles).academic,grades:['Grade 6']}}),'22023');
  await reject(save({...config(profiles),academic:{...config(profiles).academic,subjects:['Spanish']}}),'22023');
  await db.query(`update academyos_workspaces set configuration=jsonb_set(configuration,
    '{academic,subjectProfiles,0,offerings,0,theory}','80.0') where id=$1`,[school]);
  assert.deepEqual(await history(spanish),before);
  const invalidClass=config(profiles);
  invalidClass.classes=structuredClone(schoolSetup.classes);
  invalidClass.classes[1].subjectTeachers=[{...teacher,subject:'Music'}];
  await blocked(save(invalidClass),classConflict);
  const moved=structuredClone(config(profiles));
  moved.classes[0].studentIds.push('b');
  moved.classes[1].studentIds=[];
  await save(moved);
  assert.deepEqual(await history(spanish),before);
  moved.classes[0].studentIds=['a'];
  moved.classes[2].studentIds.push('b');
  await blocked(save(moved),groupConflict);
  await save(config(profiles));
  console.log('PASS optional profiles, shared language slots, stale clients, class teachers and existing groups');

  await reject(rpc('create',{...base,id:empty,name:'New elective',subject:'Music',studentIds:[]}),'22023');
  await reject(rpc('create',{...orchestra,studentIds:['a','c']}),'22023');
  await reject(rpc('create',{...language,id:empty,name:'Spanish 2',studentIds:['c']}),'22023');
  await reject(rpc('update',{...language,revision:1,studentIds:['a','c']}),'22023');
  await reject(rpc('update',{...base,revision:1,subject:'Music'}),'22023');
  await rpc('create',orchestra);
  await rpc('create',{...base,id:empty,name:'French',subject:'French',studentIds:[]});
  await blocked(save(config([spoken,music,{...french,offerings:[seventh]}])),groupConflict);
  const archived={campusId:'n',id:empty,kind:'elective',revision:1};
  await rpc('archive',archived);
  await save(config([spoken,music,{...french,offerings:[seventh]}]));
  assert.equal((await history(empty)).events[0].action,'archive');
  await save(config([]));
  await rpc('update',{...language,revision:1,studentIds:['a','b','c']});
  await blocked(save(config(profiles)),groupConflict);
  await rpc('update',{...language,revision:2});
  await save(config(profiles));
  assert.equal((await history(spanish)).events.length,3);
  const house={...base,id:indigo,name:'Indigo',kind:'house',subject:''};
  await db.query("select academyos_write_house_points($1,$2,$3,null,'create_house',$4,$5,current_date)",
    [school,(await read()).revision,owner,indigo,{campusId:'n',name:'Indigo'}]);
  await rpc('update',house);
  assert.deepEqual((await group(indigo)).studentIds,['a','c']);
  console.log('PASS group writes, empty electives, unprofiled subjects, explicit reset, archival and houses');

  // A transfer must release the old membership before the profile check.
  await db.exec('reset role');
  await db.query(`insert into academyos_student_transfers(id,workspace_id,student_id,source,destination,rte,effective_on,
    reason,requested_by,member_id,requested_name)
    select $1,id,'a',academyos_placement(configuration,configuration#>'{classes,0}'),
      academyos_placement(configuration,configuration#>'{classes,3}'),false,$2,'Campus move',$3,'office','Front office'
    from academyos_workspaces where id=$4`,[uuid(8),await date(-1),owner,school]);
  await db.query('select academyos_apply_student_transfer($1,$2)',[school,uuid(8)]);
  await db.query('update academyos_student_placements set starts_on=starts_on-7,ends_before=ends_before-7');
  await db.exec('set role service_role');
  assert.deepEqual((await group(spanish)).studentIds,['b']);
  assert.equal((await history(spanish)).events[0].action,'sync');
  const rollover=async (action,payload)=>(await one('select academyos_student_rollover($1,$2,$3,null,$4,$5) data',
    [school,(await read()).revision,owner,action,payload])).data;
  // Pupil b advances to a grade where Spanish is compulsory. Its former
  // elective must archive normally, without blocking next year's placement.
  const batch=await rollover('preview',{name:'Next',start:await date(0),end:await date(365),rows:[
    {studentId:'a',sourceId:'6s',action:'retain',destinationId:'6s'},
    {studentId:'b',sourceId:'6b',action:'promote',destinationId:'7a'},
    {studentId:'c',sourceId:'7a',action:'retain',destinationId:'7a'},
  ]});
  await rollover('approve',{batchId:batch.batchId,startNow:true});
  assert.deepEqual((await read()).configuration.academic.subjectProfiles,profiles);
  assert.deepEqual((await group(indigo)).studentIds,['c']);
  assert.ok((await group(spanish)).archived);
  assert.deepEqual((await history(spanish)).events.at(-1),before.events[0]);
  await reject(rpc('create',{...language,id:uuid(9),studentIds:['b']}),'22023');
  const next=(await read()).configuration;
  await rpc('create',{...orchestra,id:uuid(10),studentIds:['b']});
  next.academic.subjectProfiles=[spoken,french];
  next.academic.subjects=next.academic.subjects.filter(name=>name!=='Music');
  await save(next);
  assert.equal((await group(uuid(10))).archived,true);
  console.log('PASS real transfer, grade promotion, rollover, preserved profiles and group history');
}

check().catch(error=>{
  console.error(error.message,error.code,error.where||'',error.detail||'',error.stack?.slice(-550));
  process.exitCode=1;
}).finally(()=>db.close());
