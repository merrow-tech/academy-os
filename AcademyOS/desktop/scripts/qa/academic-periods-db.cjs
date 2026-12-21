// Run locally with PGLITE_MODULE pointing to @electric-sql/pglite. No network or Supabase access.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {dirname, join} = require('node:path');
const mod = process.env.PGLITE_MODULE || '@electric-sql/pglite';
const {PGlite} = require(mod);
const {btree_gist} = require(join(dirname(require.resolve(mod)), 'contrib', 'btree_gist.cjs'));
const db = new PGlite({extensions: {btree_gist}});
const sql = file => readFileSync(join(__dirname, '../../supabase/migrations', file + '.sql'), 'utf8').replaceAll('\r\n', '\n');
const uid = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const [school, other, director, teacher, principal, office, guardian, student, northLink, southLink, studentLink] =
  Array.from({length: 11}, (_, i) => uid(i+1));
const term = {id:'t1',name:'First term',start:'2026-06-01',end:'2026-12-15'};
const second = {id:'t2',name:'Second term',start:'2026-12-16',end:'2027-03-31'};
const review = {id:'a1',name:'Practical assessments',termId:'t1',start:'2026-11-27',end:'2026-12-03'};
const single = {id:'a2',name:'Reading test',termId:'t1',start:'2026-12-04',end:'2026-12-04'};
const schoolHoliday = {id:'h1',name:'Winter holiday',date:'2026-12-25'};
const closure = {id:'x1',name:'Repair work',campusId:'north',date:'2026-12-07',kind:'holiday'};
const makeup = {id:'x2',name:'Extra Saturday',campusId:'south',date:'2026-12-05',kind:'working_day'};
const reopen = {id:'x3',name:'Campus open',campusId:'north',date:schoolHoliday.date,kind:'working_day'};
const academic = {
  name:'2026-27',start:term.start,end:second.end,week:['Mon','Tue','Wed','Thu','Fri'],holidays:[schoolHoliday],
  terms:[second,term], assessmentPeriods:[single,review],
  campusExceptions:[reopen,closure,makeup,{...closure,id:'x4',date:'2027-01-05'}],
};
const members = [[director,'director','Director'],[teacher,'teacher','Teacher'],
  [principal,'principal','Principal'],[office,'office','Front office']];
const state = {
  academic, members:members.map(([,id,role])=>({id,role,status:'Active',email:id+'@example.test',name:id})),
  students:[{id:'first',name:'Alex'},{id:'second',name:'Sam'}],
  campuses:[
    {id:'north',name:'North campus',staffIds:['teacher'],studentIds:['first']},
    {id:'south',name:'South campus',inChargeId:'principal',studentIds:['second']},
  ],
  classes:[{id:'6a',campusId:'north',grade:'Grade 6',section:'A',studentIds:['first'],classTeacherId:'teacher'}],
};
const rpc = async (name, ...args) => (await db.query('select public.academyos_'+name+'('+
  args.map((_, i)=>'$'+(i+1)).join(',')+') result',args)).rows[0].result;
const staff = (who,month='2026-12-01',manage=who===director) =>
  rpc('read_staff_school_calendar',school,1,who,members.find(([id])=>id===who)[1],manage,month);
const family = (link,user=guardian) =>
  rpc('read_family_school_calendar',link,user,user===student?'student@example.test':'guardian@example.test',1,'2026-12-01');
const reject = (promise,code='22023') => assert.rejects(promise, error => {
  assert.equal(error.code,code,error.message);
  return true;
});
const put = (value,workspace=school) => db.query('update academyos_workspaces set configuration=$2 where id=$1',[workspace,value]);

async function install() {
  await db.exec(`
    create role service_role bypassrls; create role anon; create role authenticated;
    create table public.academyos_workspaces(id uuid primary key,owner_id uuid,revision integer,configuration jsonb);
    create table public.academyos_timetable_periods(workspace_id uuid,school_date date,class_id text);
    create table public.academyos_invitations(workspace_id uuid,member_id text,user_id uuid,email text,status text);
    create table public.academyos_family_links(
      id uuid primary key,workspace_id uuid,student_id text,user_id uuid,email text,role text,accepted_at timestamptz,revoked_at timestamptz);
  `);
  // Install the actual scope helpers and calendar RPCs, including their exams and PTM extensions.
  for (const [file,...functions] of [
    ['20261126021900_shared_approvals','approval_campuses','approval_member'],
    ['20261126012000_school_certificates','certificate_campus'],
    ['20261215010000_student_rollover','rollover_config'],
  ]) {
    const source=sql(file);
    for (const name of functions) {
      const start=source.indexOf('create function public.academyos_'+name+'(');
      assert.ok(start>=0,name);
      await db.exec(source.slice(start,source.indexOf('$$;',start)+3));
    }
  }
  await db.exec('revoke all on function academyos_rollover_config(jsonb,jsonb,jsonb) from public');
  for (const file of ['20261203120000_shared_school_calendar','20261203130000_exam_datesheets','20261203140000_parent_teacher_meetings'])
    await db.exec(sql(file));
  const legacy={...state,academic:{name:academic.name,start:academic.start,end:academic.end,
    holidays:[schoolHoliday,{...schoolHoliday,id:'historic'}]}};
  await db.query('insert into academyos_workspaces values($1,$2,1,$3)',[other,uid(15),legacy]);
  await db.exec(sql('20261215070000_academic_periods'));
  await put({...legacy,activity:[]},other); // Leave unrelated legacy settings edits alone.
  await db.query('insert into academyos_workspaces values($1,$2,1,$3)',[school,uid(15),state]);
  for (const [user,member] of members)
    await db.query("insert into academyos_invitations values($1,$2,$3,$4,'accepted')",[school,member,user,member+'@example.test']);
  await db.query(`insert into academyos_family_links values
    ($1,$4,'first',$5,'guardian@example.test','guardian',now(),null),
    ($2,$4,'second',$5,'guardian@example.test','guardian',now(),null),
    ($3,$4,'first',$6,'student@example.test','student',now(),null)`,[northLink,southLink,studentLink,school,guardian,student]);
  await db.query(`insert into academyos_exam_sessions
    (id,workspace_id,campus_id,class_id,title,subject,school_date,starts_at,ends_at,status,published_at,created_by,updated_by)
    values ($1,$2,'north','6a','Final','Math','2026-12-02','10:00','11:00','published',now(),$3,$3)`,[uid(40),school,director]);
  await db.query(`insert into academyos_ptm_slots
    (id,workspace_id,class_id,teacher_id,teacher_user_id,school_date,starts_at,ends_at,booked_link_id,booked_user_id,student_id,booked_at)
    values ($1,$2,'6a','teacher',$3,'2026-12-08','11:30','11:45',$4,$5,'first',now())`,[uid(41),school,teacher,northLink,guardian]);
}

async function conflicts() {
  for(const patch of [
    {start:'2026-06-02'}, {end:'2027-03-30'}, {start:'2026-02-31'}, {terms:null},
    {terms:[term,{...second,start:term.end}]}, {terms:[{...term,name:' '},second]},
    {terms:[term,{...second,id:term.id}]}, {terms:[]}, {assessmentPeriods:[{...single,termId:'t2'}]},
    {assessmentPeriods:[{...review,termId:'unknown'}]}, {assessmentPeriods:[{...review,end:'2026-12-16'}]},
    {assessmentPeriods:[review,{...single,start:review.end}]}, {assessmentPeriods:[{...single,start:'2026-12-06'}]},
    {assessmentPeriods:[{...single,start:'2026-11-31'}]},
    {holidays:[schoolHoliday,{...schoolHoliday,id:'h2'}]}, {holidays:[schoolHoliday,{...schoolHoliday,id:'h2',date:'2027-04-01'}]},
    {holidays:[]}, {campusExceptions:[closure,{...closure,id:'x8'}]}, {campusExceptions:[{...makeup,kind:'holiday'}]},
    {campusExceptions:[{...closure,kind:'working_day'}]}, {campusExceptions:[{...reopen,kind:'holiday'}]},
    {campusExceptions:[{...closure,campusId:'other'}]}, {campusExceptions:[{...closure,date:'2026-05-01'}]},
    {campusExceptions:[{...closure,date:'2027-02-29'}]}, {campusExceptions:[{...closure,kind:'unknown'}]},
    {week:[...academic.week,'Sat']}, {week:[...academic.week,'Fri']}, {week:[...academic.week,'Friday']},
    {terms:[{...term,name:' Test'},second]}, {terms:[{...term,id:'t'.repeat(65)},second]},
    {campusExceptions:[{...closure,campusId:null}]},
  ]) await reject(put({...state,academic:{...academic,...patch}}));
  await reject(put({...state,campuses:[state.campuses[0]]}));
  await reject(db.query('insert into academyos_workspaces values($1,$2,1,$3)',[uid(88),uid(15),
    {...state,academic:{...academic,terms:[term,term]}}]));
  assert.deepEqual((await db.query('select configuration from academyos_workspaces where id=$1',[school])).rows[0].configuration,state);
  await put({...state,academic:{...academic,campusExceptions:[closure,{...closure,campusId:'south',id:'x10'}]}});
  await put(state);
  await db.query("insert into academyos_timetable_periods values ($1,'2026-12-09','6a'),($1,'2026-12-25','6a')",[school]);
  const close = campusId => put({...state,academic:{...academic,campusExceptions:[
    ...academic.campusExceptions,{...closure,campusId,id:'x5',date:'2026-12-09'}]}});
  await reject(close('north'),'P0001');
  await reject(put({...state,academic:{...academic,campusExceptions:[]}}),'P0001');
  await close('south');
  await put(state);
  await db.exec('delete from academyos_timetable_periods');
  console.log('PASS academic dates, inclusive boundaries, parent terms, campus overrides and legacy settings');
}

async function visibility() {
  await db.exec('set role service_role');
  const full=await staff(director);
  assert.deepEqual(full.terms,[term,second]);
  assert.deepEqual(full.assessmentPeriods,[review,single]);
  assert.deepEqual(full.campusExceptions.map(x=>x.id),[makeup.id,closure.id,reopen.id]);
  assert.deepEqual(full.holidays,[schoolHoliday]);
  const first=await staff(teacher);
  assert.deepEqual(first.campusExceptions,[closure,reopen].map(x=>({...x,campusName:'North campus'})));
  assert.deepEqual(first.holidays,[]);
  assert.equal(first.exams.length,1);
  assert.equal(first.meetings.length,1);
  assert.deepEqual((await family(northLink)).campusExceptions,first.campusExceptions);
  assert.deepEqual((await family(studentLink,student)).holidays,[]);
  assert.deepEqual((await family(northLink)).meetings,[{...first.meetings[0],participant:'teacher'}]);
  assert.deepEqual((await family(northLink)).exams,first.exams);
  const south=await staff(principal);
  assert.deepEqual(south.campusExceptions,[{...makeup,campusName:'South campus'}]);
  assert.deepEqual((await family(southLink)).holidays,[schoolHoliday]);
  assert.deepEqual((await family(southLink)).campusExceptions,south.campusExceptions);
  assert.deepEqual((await family(southLink)).exams,[]);
  assert.deepEqual((await family(southLink)).meetings,[]);
  assert.deepEqual((await staff(office)).campusExceptions,[]);
  assert.deepEqual((await staff(office)).holidays,[schoolHoliday]);
  assert.deepEqual((await staff(teacher,'2026-11-01')).assessmentPeriods,[review]);
  const january=await staff(teacher,'2027-01-01');
  assert.deepEqual(january.terms,[second]);
  assert.deepEqual(january.assessmentPeriods,[]);
  assert.deepEqual(january.campusExceptions.map(x=>x.id),['x4']);
  assert.deepEqual((await staff(director,'2027-04-01')).terms,[]);
  await reject(staff(teacher,'2026-12-01',true),'42501');
  assert.equal(await family(studentLink),null);
  await db.exec('reset role');
  await put({...state,academic:{...academic,campusExceptions:[reopen,{...reopen,id:'x9',campusId:'south'}]}});
  assert.deepEqual((await staff(director)).holidays,[]);
  await put(state);
  for (const role of ['anon','authenticated','service_role']) {
    await db.exec('set role '+role);
    await reject(rpc('school_calendar_snapshot',school,state,'2026-12-01',['north'],true,true),'42501');
    await reject(rpc('rollover_config',state,[],{}),'42501');
    if(role!=='service_role') await reject(staff(director),'42501');
    await db.exec('reset role');
  }
  console.log('PASS shared calendar month, campus and family scope, holidays, exams, meetings and permissions');
}

async function check() {
  await install();
  await conflicts();
  await visibility();
  const next=await rpc('rollover_config',state,[],{name:'2027-28',start:'2027-06-01',end:'2028-03-31'});
  for (const key of ['holidays','terms','assessmentPeriods','campusExceptions']) assert.deepEqual(next.academic[key],[]);
  assert.deepEqual(next.academic.week,academic.week);
  await put(next);
  console.log('PASS year rollover keeps the working week and clears year-specific dates');
}
check().catch(error => {
  console.error(error.message, error.code, error.where || '', error.stack?.slice(-450));
  process.exitCode=1;
}).finally(()=>db.close());
