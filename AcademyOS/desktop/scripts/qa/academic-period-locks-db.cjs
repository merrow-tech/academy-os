// Use an isolated in-memory PostgreSQL instance. No live school, credentials or network.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const sql = name => readFileSync(join(__dirname,'../../supabase/migrations',name+'.sql'),'utf8').replaceAll('\r\n','\n');
const uuid = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [school,owner,registrar,other] = [1,2,3,4].map(uuid);
const one = async (query,args) => (await db.query(query,args)).rows[0];
const date = async n => (await one("select ((now() at time zone 'Asia/Kolkata')::date+$1::int)::text d",[n])).d;
const read = () => one('select revision,configuration from academyos_workspaces where id=$1',[school]);
const save = configuration => db.query('update academyos_workspaces set configuration=$1,revision=revision+1 where id=$2',[configuration,school]);
const events = async () => (await db.query('select * from academyos_academic_period_events where workspace_id=$1 order by id',[school])).rows;
const change = async (rev,kind,id,action,reason=null,actor=owner,workspace=school) =>
  (await one('select academyos_change_period_lock($1,$2,$3,$4,$5,$6,$7) result',[workspace,actor,rev,kind,id,action,reason])).result;
const reject = (promise,code) => assert.rejects(promise,e=>{assert.equal(e.code,code,e.message);return true;});

async function install(){
  await db.exec(`
    create role service_role bypassrls; create role anon; create role authenticated;
    create table academyos_workspaces(id uuid primary key,owner_id uuid,revision integer,configuration jsonb,updated_at timestamptz);
    grant select,insert,update on academyos_workspaces to service_role;
    create table academyos_timezone_names(name text primary key);
    insert into academyos_timezone_names values ('Asia/Kolkata');
    create table academyos_invitations(workspace_id uuid,member_id text,user_id uuid,email text,status text);
    create table academyos_timetable_periods(id uuid,workspace_id uuid,school_date date,class_id text);
    grant select on academyos_timetable_periods to service_role;
    create table academyos_attendance_entries(period_id uuid);
    create table academyos_student_transfers(workspace_id uuid,applied_at timestamptz,cancelled_at timestamptz);
    create table academyos_report_runs(workspace_id uuid,academic_year text,status text);
    create table academyos_student_placements(workspace_id uuid,starts_on date,ends_before date);
  `);
  for (const [file,...names] of [
    ['20261126021900_shared_approvals','approval_campuses','approval_member'],
    ['20261212010000_student_transfers','transfer_today','placement'],
    ['20261204070000_student_master_register','student_register_scope'],
  ]) {
    const source=sql(file);
    for (const name of names) {
      const start=source.indexOf('create function public.academyos_'+name+'(');
      assert.ok(start>=0,name);
      await db.exec(source.slice(start,source.indexOf('$$;',start)+3));
    }
  }
  for (const name of ['20261203120000_shared_school_calendar','20261215010000_student_rollover',
    '20261215070000_academic_periods','20261215080000_academic_period_locks']) await db.exec(sql(name));
}

async function check() {
  await install();
  const term={id:'t1',name:'Winter',start:await date(-70),end:await date(-7)};
  const current={id:'t2',name:'Current',start:await date(-6),end:await date(0)};
  const assessment={id:'a1',name:'Practicals',termId:'t1',start:await date(-29),end:await date(-29)};
  const schoolHoliday={id:'h1',name:'Break',date:await date(-23)};
  const holiday={id:'e1',campusId:'n',name:'Campus holiday',date:await date(-19),kind:'holiday'};
  const baseline={
    school:{timezone:'Asia/Kolkata',email:'school@example.test'},
    academic:{name:'Previous',start:await date(-365),end:await date(2),week:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],
      terms:[term,current],assessmentPeriods:[assessment],holidays:[schoolHoliday],campusExceptions:[holiday]},
    members:[{id:'m0',email:'school@example.test',name:'Owner',role:'School Admin',status:'Active'},
      {id:'m1',email:'registrar@example.test',name:'Registrar',role:'Admissions',status:'Active'}],
    students:[{id:'a',name:'Alex',grade:'Grade 6',admissionNo:'N1'}],
    campuses:[{id:'n',name:'North',staffIds:['m1'],studentIds:['a']}],
    classes:[{id:'6a',grade:'Grade 6',section:'A',campusId:'n',studentIds:['a']}],
  };
  const insert=(id,state)=>db.query('insert into academyos_workspaces values($1,$2,1,$3,now())',[id,owner,state]);
  await db.query("insert into academyos_invitations values($1,'m1',$2,'registrar@example.test','accepted')",[school,registrar]);
  await insert(school,baseline);
  await reject(insert(other,{...baseline,academic:{...baseline.academic,terms:[{...term,lockedAt:'fake'},current]}}),'40001');
  for (const role of ['authenticated','anon']) {
    await db.exec('set role '+role);
    await reject(change(1,'term','t1','lock'),'42501');
    await reject(events(),'42501');
  }
  await db.exec('set role service_role');
  await reject(db.query('delete from academyos_academic_period_events'),'42501');
  await reject(db.query("update academyos_academic_period_events set reason='test'"),'42501');
  await reject(db.query('insert into academyos_academic_period_events default values'),'42501');
  await reject(change(1,'term','t1','lock',null,registrar),'42501');
  await reject(change(1,'term','t1','lock',null,owner,other),'42501');
  await reject(change(1,'term','t1','lock','unnecessary'),'22023');
  await reject(change(1,'term','t2','lock'),'22023');
  await reject(change(1,'term','unknown','lock'),'22023');
  await reject(change(1,'other','t1','lock'),'22023');
  await reject(change(1,'term','t1','unlock'),'22023');
  await reject(change(1,'term','t1','reopen','Already open'),'40001');
  await reject(change(0,'term','t1','lock'),'40001');
  assert.equal((await events()).length,3);
  assert.deepEqual(await change(1,'assessment','a1','lock'),{revision:2});
  await reject(change(1,'term','t1','lock'),'40001');
  assert.deepEqual(await change(2,'term','t1','lock'),{revision:3});
  const locked=await read();
  const lockedYear=locked.configuration.academic;
  assert.ok(lockedYear.terms[0].lockedAt);
  assert.ok(lockedYear.assessmentPeriods[0].lockedAt);
  await reject(change(3,'term','t1','lock'),'40001');
  await reject(change(3,'assessment','a1','reopen','Correct dates'),'40001');
  for(const reason of [null,'','   ','  abcd  ','a'.repeat(501),'Line\nfeed'])
    await reject(change(3,'term','t1','reopen',reason),'22023');
  for(const patch of [
    {terms:[term,current]},
    {terms:[{...lockedYear.terms[0],lockedAt:null},current]},
    {terms:[lockedYear.terms[0],{...current,lockedAt:'fake'}]},
    {terms:[{...lockedYear.terms[0],name:'Altered'},current]},
    {terms:[],assessmentPeriods:[]},
    {terms:undefined,assessmentPeriods:undefined,campusExceptions:undefined},
    {assessmentPeriods:undefined},
    {campusExceptions:undefined},
    {assessmentPeriods:[]},
    {assessmentPeriods:[...lockedYear.assessmentPeriods,{...assessment,id:'a2',start:term.start,end:term.start}]},
    {week:[['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(holiday.date).getUTCDay()]]},{holidays:[]},{campusExceptions:[]},
    {holidays:[{...schoolHoliday,date:current.start}]},{campusExceptions:[{...holiday,name:'Changed'}]},
  ]) await reject(save({...baseline,academic:{...lockedYear,...patch}}),'40001');
  assert.deepEqual(await read(),locked);
  assert.equal((await events()).length,5);
  console.log('PASS owner, timezone, revision, lock inheritance, immutable audit and setup write guards');

  await db.exec('reset role');
  const snapshot=(await one("select academyos_school_calendar_snapshot($1,$2,$3,array['n'],false,false) cal",
    [school,locked.configuration,assessment.start.slice(0,7)+'-01'])).cal;
  assert.deepEqual(snapshot.terms,[lockedYear.terms[0]]);
  assert.deepEqual(snapshot.assessmentPeriods,lockedYear.assessmentPeriods);
  await db.exec('set role service_role');
  await change(3,'term','t1','reopen','  Correct a date  ');
  const openTerm=(await read()).configuration;
  assert.equal(openTerm.academic.terms[0].lockedAt,undefined);
  assert.ok(openTerm.academic.assessmentPeriods[0].lockedAt);
  assert.equal((await events()).at(-1).reason,'Correct a date');
  await reject(save(baseline),'40001');
  await reject(save({...openTerm,academic:{...openTerm.academic,holidays:[
    schoolHoliday,{id:'h2',name:'New holiday',date:assessment.start},
  ]}}),'40001');
  // A weekday outside the single-day assessment remains editable, as does an
  // unrelated campus exception. Switching weekdays does not unlock the period.
  const excluded=new Date(assessment.start).getUTCDay() % 7;
  const week=openTerm.academic.week.filter((_,i)=>i!==excluded);
  await db.exec('begin');
  await save({...openTerm,academic:{...openTerm.academic,week,campusExceptions:undefined}});
  assert.deepEqual((await read()).configuration.academic.assessmentPeriods,lockedYear.assessmentPeriods);
  await db.exec('rollback');
  await change(4,'assessment','a1','reopen','Correct the test');
  const renamed=structuredClone(baseline);
  renamed.academic.terms[1].name='Spring';
  renamed.members[0].name='New name';
  await save(renamed);
  const edit=(await events()).at(-1);
  assert.equal(edit.action,'edit');
  assert.equal(edit.before_entry.name,'Current');
  assert.equal(edit.after_entry.name,'Spring');
  assert.equal(edit.actor_name,'Owner');
  assert.equal(edit.actor_id,owner);
  const previous={...renamed,academic:{...renamed.academic,end:await date(-1),terms:[term]}};
  await save(previous);
  assert.equal((await events()).at(-1).action,'remove');
  await change(7,'term','t1','lock');
  assert.equal((await events()).at(-1).actor_name,'New name');
  console.log('PASS shared calendar, independent reopening, reason, create/edit/remove and actor snapshots');

  const rollover=async (action,payload)=> (await one("select academyos_student_rollover($1,8,$2,'m1',$3,$4) result",
    [school,registrar,action,payload])).result;
  const batch=await rollover('preview',{name:'Next',start:await date(0),end:await date(365),rows:[
    {studentId:'a',sourceId:'6a',action:'retain',destinationId:'6a'},
  ]});
  await rollover('approve',{batchId:batch.batchId,startNow:true});
  const archives=(await events()).filter(row=>row.action==='archive');
  assert.equal(archives.length,2);
  assert.ok(archives.every(row=>row.actor_name==='Registrar' && row.actor_id===registrar));
  assert.ok(archives.find(row=>row.period_kind==='term').before_entry.lockedAt);
  const next=(await read()).configuration;
  assert.deepEqual(next.academic.terms,[]);
  await reject(save({...next,academic:{...next.academic,start:term.end}}),'P0001');
  assert.deepEqual((await read()).configuration,next);
  await db.exec('reset role');
  const snapshotAfter=(await one('select source_snapshot from academyos_student_rollovers where id=$1',[batch.batchId])).source_snapshot;
  assert.deepEqual(snapshotAfter.academic.terms[0],archives.find(row=>row.period_kind==='term').before_entry);
  console.log('PASS approved rollover archives lock state and records the actual registrar');
}
check().catch(error=>{
  console.error(error.message,error.code,error.where||'',error.stack?.slice(-550));
  process.exitCode=1;
}).finally(()=>db.close());
