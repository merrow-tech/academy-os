// Isolated PostgreSQL only. Set PGLITE_MODULE to the local @electric-sql/pglite package.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const sql = file => readFileSync(join(__dirname,'../../supabase',file+'.sql'),'utf8');
const migration = file => sql('migrations/'+file);
// Load the calendar's actual campus resolvers without installing unrelated features.
function definition(file,kind,name) {
  const source=migration(file).replaceAll('\r\n','\n');
  const start=source.indexOf('create '+kind+' public.academyos_'+name+(kind==='table'?' (':'('));
  const until=kind==='table'?'\n);':'$$;';
  const end=source.indexOf(until,start);
  assert.ok(start>=0 && end>start,name);
  return source.slice(start,end+until.length);
}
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
    definition('20261126001046_connected_family_portals','table','family_links'),
    definition('20261126012000_school_certificates','function','certificate_campus'),
    definition('20261126021900_shared_approvals','function','approval_campuses'),
  ].join('\n'));
  for (const file of ['20261128164000_house_points','20261203120000_shared_school_calendar','20261204070000_student_master_register',
    '20261206020000_workspace_change_feed','20261206020300_workspace_configuration_hash',
    '20261212010000_student_transfers','20261215010000_student_rollover',
    '20261215070000_academic_periods','20261215080000_academic_period_locks','20261215100000_academic_groups',
    '20261215110000_subject_profiles','20261215120000_board_profiles','20261215130000_teacher_allocations']) {
    await db.exec(migration(file));
  }
}
const [school,empty,owner,other,reviewer,teacher]=[1,2,3,4,5,6].map(uuid);
const dates={start:'2090-06-01',end:'2091-03-31'};
const next={name:'2091',start:'2091-04-01',end:'2092-03-31'};
const changeClock=day=>db.exec("create or replace function academyos_transfer_today(config jsonb) returns date language sql stable set search_path='' as $$ select date '"+day+"' $$;");
function setup(slug,studentIds) {
  return {version:1,school:{slug,email:'admin@example.test',timezone:'Asia/Kolkata'},
    members:[
      {id:'admin',role:'School Admin',status:'Active',email:'admin@example.test',name:'School Owner'},
      {id:'coord',role:'Academics',status:'Active',email:'coord@example.test',name:'Coordinator'},
      {id:'staff',role:'Teacher',status:'Active',email:'staff@example.test',name:'Teacher'},
    ],
    campuses:[{id:'north',name:'North',staffIds:['staff','coord'],studentIds},{id:'south',name:'South',staffIds:[],studentIds:[]}],
    students:studentIds.map(id=>({id,name:'Student',admissionNo:'S001',grade:'Grade 6'})),
    academic:{name:'2090',...dates,grades:['Grade 6','Grade 7'],subjects:['Maths'],
      week:['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],holidays:[]},
    classes:[{id:'6a',campusId:'north',grade:'Grade 6',section:'A',classTeacherId:'staff',studentIds},
      {id:'7b',campusId:'north',grade:'Grade 7',section:'B',studentIds:[]}],
  };
}
async function create(id,user,config) {
  await db.query("insert into academyos_workspaces(id,owner_id,slug,school_name,configuration) values($1,$2,$3,'Example School',$4)",
    [id,user,config.school.slug,config]);
  for (const [member,actor] of [['coord',reviewer],['staff',teacher]]) {
    const m=config.members.find(person=>person.id===member);
    await db.query("insert into academyos_invitations(workspace_id,member_id,email,name,role,user_id,status) values($1,$2,$3,$4,$5,$6,'accepted')",
      [id,m.id,m.email,m.name,m.role,actor]);
  }
}
const state=(id=school)=>one('select configuration,revision from academyos_workspaces where id=$1',[id]);
async function edit(change) {
  const {configuration}=await state();
  change(configuration.academic,configuration);
  await db.query('update academyos_workspaces set configuration=$1,revision=revision+1 where id=$2',[configuration,school]);
}
async function rpc(action='read',values={},actor=owner,member=null,id=school,revision) {
  return (await one('select academyos_academic_publications($1,$2,$3,$4,$5,$6) data',
    [id,actor,member,revision??(await state(id)).revision,action,values])).data;
}
const review=(action='read',values={},id=school)=>rpc(action,values,reviewer,'coord',id);
const snapshot=async(month='2090-09-01',campus='north',id=school)=>(await one(
  'select academyos_school_calendar_snapshot(id,configuration,$1,$2,false,false) data from academyos_workspaces where id=$3',
  [month,[campus],id])).data;
const family=async(month='2090-09-01',actor=other)=>(await one(
  "select academyos_read_family_school_calendar($1,$2,'guardian@example.test',$3,$4) data",
  [uuid(7),actor,(await state()).revision,month])).data;
const staff=async(month='2090-09-01')=>(await one(
  "select academyos_read_staff_school_calendar($1,$2,$3,'staff',false,$4) data",
  [school,(await state()).revision,teacher,month])).data;
const closure={id:'h',name:'Training day',date:'2090-09-01'};
const exception={id:'e',name:'North closure',date:'2090-09-02',campusId:'north',kind:'holiday'};
const term={id:'term',name:'June term',start:'2090-06-01',end:'2090-06-30'};
async function approve(calendar,id=school) {
  const actor=id===school?owner:other;
  const saved=await rpc('save',{version:0,calendar},actor,null,id);
  const submitted=await rpc('submit',{version:saved.draft.version},actor,null,id);
  return (await review('approve',{version:submitted.draft.version,comment:'Looks good.'},id)).draft.version;
}

async function run() {
  await install();
  await db.query('insert into auth.users(id) select unnest($1::uuid[])',[[owner,other,reviewer,teacher]]);
  await changeClock('2090-08-01');
  await create(school,owner,setup('old',['s']));
  await db.query("insert into academyos_family_links(id,workspace_id,student_id,role,email,user_id,accepted_at,consent_version) values ($1,$2,'s','guardian','guardian@example.test',$3,now(),'v1')",
    [uuid(7),school,other]);
  await db.exec(migration('20261215140000_academic_publications'));
  await create(empty,other,setup('new',[]));
  for (const role of ['anon','authenticated','service_role']) {
    await db.exec('set role '+role);
    await reject(db.query('select * from academyos_academic_publications'),'42501');
    await reject(db.query('delete from academyos_academic_publications'),'42501');
    if (role!=='service_role') await reject(rpc('read',{},owner,null,school,1),'42501');
  }
  const base=await rpc();
  await db.exec('reset role');
  assert.equal(base.current.name,'2090');
  assert.equal(base.events.length,1);
  assert.equal(base.events[0].actor,'School register');
  assert.equal(base.allocations.length,1);
  assert.equal(base.draft,null);
  await reject(rpc('read',{},owner,null,empty),'42501');
  await reject(rpc('read',{},teacher,'staff'),'42501');
  await reject(rpc('read',{},owner,'coord'),'42501');
  await reject(rpc('approve',{version:1}),'42501');
  await reject(review('save',{version:0,calendar:base.current}),'42501');
  await reject(rpc('save',{version:0,calendar:base.current},owner,null,school,0),'40001');
  console.log('PASS calendar migration, school isolation, private history, owner and coordinator authorization');

  const change={...base.current,holidays:[closure],campusExceptions:[exception],terms:[term]};
  for (const patch of [{grades:['Grade 3']},{week:[]},{terms:[term,{...term,id:'other'}]},
      {holidays:[{...closure,date:'2090-02-30'}]},{campusExceptions:[{...exception,campusId:'wrong'}]},
      {terms:[{...term,lockedAt:'manual'}]},{subjects:['test']},{holidays:[closure,closure]}]) {
    await assert.rejects(rpc('save',{version:0,calendar:{...change,...patch}}),e=>['40001','22023'].includes(e.code));
  }
  await reject(edit(a=>{a.holidays=[closure]}),'40001');
  await reject(edit(a=>{a.name='Changed'}),'40001');
  await edit(a=>{a.subjects.push('French')});
  let saved=await rpc('save',{version:0,calendar:change});
  assert.equal(saved.draft.version,2);
  assert.equal((await review()).draft,null);
  assert.equal((await review()).events.length,1);
  assert.deepEqual((await snapshot()).holidays,[]);
  assert.deepEqual((await family()).holidays,[]);
  assert.deepEqual((await staff()).holidays,[]);
  assert.equal(await family('2090-09-01',teacher),null);
  await reject(rpc('save',{version:0,calendar:change}),'40001');
  await reject(rpc('publish',{version:2}),'40001');
  await rpc('submit',{version:2});
  await reject(rpc('publish',{version:3}),'40001');
  await reject(rpc('save',{version:3,calendar:change}),'40001');
  await reject(review('return',{version:3,comment:'    '}),'22023');
  await review('return',{version:3,comment:'Review the dates'});
  assert.equal((await rpc()).draft.comment,'Review the dates');
  await reject(rpc('submit',{version:4}),'40001');
  saved=await rpc('save',{version:4,calendar:change});
  await rpc('submit',{version:saved.draft.version});
  const approved=await review('approve',{version:6});
  assert.equal(approved.draft.status,'approved');
  await reject(rpc('publish',{version:6}),'40001');
  await reject(review('publish',{version:7}),'42501');
  await db.query("update academyos_invitations set status='revoked' where workspace_id=$1 and user_id=$2",[school,reviewer]);
  await reject(rpc('publish',{version:7}),'42501');
  await db.query("update academyos_invitations set status='accepted' where workspace_id=$1 and user_id=$2",[school,reviewer]);
  await db.query("insert into academyos_timetable_periods(workspace_id,school_date,class_id) values($1,$2,'6a')",[school,closure.date]);
  await reject(rpc('publish',{version:7}),'40001');
  await db.query('delete from academyos_timetable_periods where workspace_id=$1',[school]);
  const published=await rpc('publish',{version:7});
  assert.equal(published.draft,null);
  assert.deepEqual(published.current,change);
  assert.deepEqual((await state()).configuration.academic.subjects,['Maths','French']);
  assert.deepEqual((await snapshot()).holidays,[closure]);
  assert.deepEqual((await family()).holidays,[closure]);
  assert.deepEqual((await staff()).holidays,[closure]);
  assert.equal((await snapshot()).campusExceptions[0].campusName,'North');
  assert.equal((await snapshot('2090-09-01','south')).campusExceptions.length,0);
  assert.equal((await snapshot('2090-09-01','north',empty)).holidays.length,0);
  console.log('PASS immutable submissions, return and resubmit, revocation, timetable conflicts and scoped publication');

  // Locking is a separate audited path. An earlier review can't now go live.
  const stale=await approve({...change,name:'Reviewed'});
  await db.query("select academyos_change_period_lock($1,$2,$3,'term','term','lock',null)",[school,owner,(await state()).revision]);
  assert.equal((await rpc()).draft.stale,true);
  await reject(rpc('publish',{version:stale}),'40001');
  await rpc('discard',{version:stale});
  const locked=(await rpc()).current;
  assert.ok(locked.terms[0].lockedAt);
  await reject(rpc('save',{version:0,calendar:change}),'40001');
  await reject(edit(a=>{a.holidays.push({...closure,id:'locked',date:'2090-06-05'})}),'40001');
  const lockedClosure=await approve({...locked,holidays:[{...closure,date:'2090-06-02'}]});
  await reject(rpc('publish',{version:lockedClosure}),'40001');
  await rpc('discard',{version:lockedClosure});
  assert.deepEqual((await rpc()).current,locked);

  const rollover=async(action,values)=> (await one('select academyos_student_rollover($1,$2,$3,null,$4,$5) result',
    [school,(await state()).revision,owner,action,values])).result;
  assert.equal((await rollover('read',{})).publishedYear,null);
  await reject(db.query("select academyos_student_rollover($1,$2,$3,null,'read','{}')",
    [school,(await state()).revision,other]),'42501');
  const rows=[{studentId:'s',sourceId:'6a',action:'promote',destinationId:'7b'}];
  const {batchId}=await rollover('preview',{...next,rows});
  await rollover('approve',{batchId,startNow:false});
  await changeClock('2091-04-01');
  const before=await state();
  await reject(rollover('apply',{batchId}),'40001');
  assert.deepEqual(await state(),before);
  assert.equal((await one('select status from academyos_student_rollovers where id=$1',[batchId])).status,'approved');
  console.log('PASS lock authority, stale draft rejection, locked closures and atomic rollback of unreviewed year');

  const proposed={...base.current,...next,holidays:[{...closure,date:'2091-04-02'}]};
  const version=await approve({...proposed,name:'Other year'});
  assert.equal((await rollover('read',{})).publishedYear,null);
  assert.equal((await snapshot('2091-04-01')).holidays.length,0);
  const future=await rpc('publish',{version});
  assert.equal(future.future.name,'Other year');
  assert.deepEqual(future.current,locked);
  assert.equal(future.canActivate,false);
  await reject(rpc('activate',{version:0}),'40001');
  await reject(rollover('apply',{batchId}),'40001');
  const revised=await approve(proposed);
  assert.deepEqual((await rpc()).draft.base,future.future);
  await rpc('publish',{version:revised});
  assert.deepEqual((await rollover('read',{})).publishedYear,next);
  assert.equal((await snapshot('2091-04-01')).academic.name,'2091');
  assert.equal((await staff('2091-04-01')).academic.name,'2091');
  assert.equal((await family('2091-04-01')).academic.name,'2091');
  assert.deepEqual((await snapshot('2091-04-01')).holidays,proposed.holidays);
  assert.equal((await snapshot('2090-09-01')).academic.name,'2090');
  const applied=await rollover('apply',{batchId});
  assert.equal(applied.status,'applied');
  const after=await state();
  assert.deepEqual(after.configuration.academic.holidays,proposed.holidays);
  assert.equal(after.configuration.students[0].grade,'Grade 7');
  assert.equal((await rpc()).future,null);
  assert.equal((await rollover('read',{})).publishedYear,null);
  assert.equal((await snapshot('2090-09-01')).academic.name,'2090');
  assert.equal((await snapshot('2090-06-01')).terms[0].lockedAt,locked.terms[0].lockedAt);
  assert.equal((await one("select count(*)::int n from academyos_academic_period_events where workspace_id=$1 and action='archive'",[school])).n,1);
  const page=await rpc();
  assert.equal(page.hasMore,true);
  assert.equal(page.events.length,20);
  const prior=await rpc('read',{before:page.events.at(-1).id});
  assert.equal(prior.events.at(-1).actor,'School register');
  assert.equal(prior.events[0].id,page.events.at(-1).id-1);
  assert.equal((await review()).events.filter(e=>['saved','discarded'].includes(e.action)).length,0);
  console.log('PASS reviewed future year, exact rollover, published history across years and history pagination');

  await changeClock('2091-03-01');
  const later={...proposed,start:'2091-04-01'};
  const emptyRPC=(action='read',vals={})=>rpc(action,vals,other,null,empty);
  const first=await approve({...base.current,end:'2091-04-05'},empty);
  await emptyRPC('publish',{version:first});
  const emptyVersion=await approve({...later,start:'2091-04-06',holidays:[{...closure,date:'2091-04-07'}]},empty);
  await emptyRPC('publish',{version:emptyVersion});
  assert.equal((await emptyRPC()).canActivate,false);
  await reject(emptyRPC('activate',{version:0}),'40001');
  const split=await snapshot('2091-04-01','north',empty);
  assert.equal(split.otherAcademicYears[0].start,'2091-04-06');
  assert.equal(split.holidays[0].date,'2091-04-07');
  await changeClock('2091-04-07');
  assert.equal((await emptyRPC()).canActivate,true);
  const activated=await emptyRPC('activate',{version:0});
  assert.equal(activated.events[0].action,'activated');
  assert.equal(activated.future,null);
  assert.equal(activated.current.holidays[0].date,'2091-04-07');
  await reject(emptyRPC('activate',{version:0}),'40001');
  console.log('PASS empty-school activation and shared rollover months');

}
run().catch(e=>{console.error(e.message,e.where||e.stack);process.exitCode=1;}).finally(()=>db.close());
